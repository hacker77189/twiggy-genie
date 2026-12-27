# Twiggy Genie architecture

Twiggy serves a food catalogue, a conversational ordering interface and a remote Model Context Protocol (MCP) endpoint from one origin. The browser and external assistants operate on the same PostgreSQL data. The commerce service decides whether a dish can enter a cart and whether a preview can become an order.

Orders and delivery are simulated. A successful checkout records an order in PostgreSQL. There is no payment processor, restaurant dispatch or live courier location.

## Runtime topology

```mermaid
flowchart LR
  Web[Next.js client] -->|Session| API[Express API]
  API -->|Chat turn| Genie[Genie controller]
  Genie -->|Intent extraction| Model[Sarvam]
  API -->|Voice| Model
  Genie -->|Scoped HTTP client| MCP[MCP endpoint]
  External[External assistant] -->|Bearer token| MCP
  API -->|REST| Core[Commerce]
  MCP --> Core
  Core --> DB[(PostgreSQL)]
  API -->|Identity and conversations| DB
  Worker[Optional worker] -->|Advance due orders| DB
```

The Next.js App Router serves the interface. A [catch-all API route](apps/web/pages/api/%5B...route%5D.ts) delegates the original request and response streams to [Express](apps/server/src/app.ts). Next.js body parsing is disabled for this route so Express can handle JSON, audio and streaming responses. [Rewrites](apps/web/next.config.mjs) expose `/mcp`, `/healthz` and `/readyz` at the origin root.

A warm instance reuses its application and PostgreSQL pool. Two consecutive requests can reach different instances. Carts, confirmations, group membership, turn history and delivery deadlines therefore live in PostgreSQL. The standalone Node listener uses the same application factory.

### Responsibilities

| Location | Owns | Key boundary |
|---|---|---|
| [apps/web](apps/web) | Next.js, React, Tailwind, Lucide, chat stream, kitchen ticket and audio playback | Renders server quotes and sends user actions |
| [apps/server](apps/server) | Express, Better Auth, REST, MCP transport, conversation leases and event streams | Derives the actor before invoking commerce |
| [packages/contracts](packages/contracts/src) | Zod schemas, enums, tool definitions and approval vocabulary | Validates input and output at transport boundaries |
| [packages/commerce](packages/commerce/src) | Eligibility, pricing, edits, group policy, checkout and order lifecycle | Rechecks ownership and invariants in transactions |
| [packages/genie](packages/genie/src) | Language handling, intent extraction, turn state and tool sequencing | Receives a typed invocation function without database access |
| [packages/db](packages/db) | PostgreSQL pool, migration runner, fixture audit, seed and verification | Owns schema evolution and source conversion |
| [apps/worker](apps/worker) | Optional background advancement of due orders | Uses the same lifecycle code as request handlers |
| [apps/server/eval](apps/server/eval) | Evaluation drivers, independent expectations and reports | Runs outside the request path |

## Identity and isolation

Browser customers sign up with email and password through Better Auth. Session cookies are HTTP-only, use SameSite Lax and are marked secure for HTTPS origins. Session mutations require a trusted origin. The API checks the configured host and validates supplied origins. An invalid authorization header fails authentication even if a browser session exists.

`POST /api/eval/token` provisions a fresh identity, profile, estimated city-centre address and personal cart. It returns one opaque bearer token. Evaluation credentials expire after 24 hours. The token table stores a SHA-256 digest, expiry, scope and revocation state. Personal token management is separate from the public provisioning endpoint. See [evaluation access](README.md#evaluation-access) for a runnable request.

The [MCP handler](apps/server/src/mcp.ts) authenticates each request. Its tool closures capture the verified user ID and optional group context. The input schemas reject caller-supplied actor overrides. Queries scope private resources by owner or verified membership. A foreign identifier cannot grant access.

Genie issues a short-lived credential scoped to the user and conversation. The internal client supplies the matching conversation header, rejects redirects and closes after the turn. The server removes the credential during cleanup. Its 55-second expiry bounds its lifetime if cleanup fails.

## Catalogue and storage

[Numbered SQL migrations](packages/db/migrations) define the schema. Applied migrations have checksums. Schema changes go in a new file so deployed databases can detect edits to migration history. The seed and migration runners serialize writes with database locks.

| Records | Invariant |
|---|---|
| Users, sessions, profiles, addresses and access tokens | Ownership and profile or address versions are checked against the authenticated identity |
| Restaurants and dishes | Source IDs are stable. Identical display names can represent different dishes |
| Carts and cart items | A personal active cart belongs to one actor. Shared portions also identify their contributor |
| Groups, membership and invitations | A group binds a host, a kitchen and a revision. Invitations are short-lived and single use |
| Previews and approvals | Each confirmation references a priced snapshot and its approval stage |
| Orders, order items and events | Placement copies item names, prices, quantities and destination. Status events form the timeline |
| Conversations, turns and idempotency keys | Distinguish a retry from a new action and protect concurrent turns |

The [source audit](packages/db/src/catalogue.ts) checks 120 restaurants, 3,000 dishes and 40 evaluation intents. The seed writes restaurants and dishes by original ID. Evaluation prompts stay outside the runtime catalogue. Prices cross the API in INR and persist as integer paise. The verifier compares stored fields with the validated source, including duplicate names and zero-spice dishes.

Descriptions are untrusted input. They are preserved for dataset fidelity and excluded from public search and menu projections. The UI renders names as text. The planner receives the user request and limited search context. It has no need for raw restaurant descriptions or checkout credentials.

## Search and cart policy

[Read snapshots](packages/commerce/src/snapshot.ts) use a single PostgreSQL statement for search, menus and cart views. The statement selects the personal cart by owner or the shared cart by active membership. It returns each restaurant once with its dishes and excludes description text. The group UI refreshes membership, contributions, the quote and the menu in the same snapshot. This saves network round trips at the cost of more JSON construction in PostgreSQL.

Only normalized catalogue labels are cached, with a bound of 8,192 entries per process. Prices, eligibility, membership, personal constraints and confirmation state are read afresh. Edits and checkout use the locked transaction path in [context.ts](packages/commerce/src/context.ts). Never use an earlier read snapshot as authority to place an order.

[Search](packages/commerce/src/catalogue.ts) evaluates candidates at dish level before grouping by restaurant. A kitchen with a cheap non-vegetarian dish and a costly vegetarian dish cannot satisfy a low vegetarian budget by combining fields from the two. Results are ranked before pagination, with up to ten kitchens per page and three matches per kitchen. Menus retain unavailable items with machine-readable reasons.

The [policy module](packages/commerce/src/policy.ts) combines the profile, stored cart restrictions and current request. Diet restrictions intersect, allergen exclusions accumulate, upper bounds decrease and minimum spice can increase. Jain requires a vegetarian dish with its Jain flag set. Eggetarian permits vegetarian and egg dishes. The non-vegetarian profile permits all diet categories. A zero budget is a real limit. Allergy checks use the supplied dataset tags and cannot establish cross-contamination safety.

Travel uses great-circle distance from the delivery pin. Travel minutes equal the ceiling of three times the distance in kilometres. Preparation runs in parallel, so the longest preparation time in the basket determines the kitchen component. A 3.2 km trip with 12- and 18-minute items yields 10 minutes of travel and a 28-minute estimate. Estimated pins are identified as such. The simulator's clock is independent of this estimate.

[Cart edits](packages/commerce/src/cart.ts) support add, absolute set, remove and atomic replacement. The service locks the active cart for writes, checks the expected version when supplied and validates the proposed basket before committing. One cart uses one kitchen. The total includes every portion. Clearing the last line releases the personal basket's restaurant and stored restrictions. Removal remains possible when a changed profile blocks checkout.

## MCP interface

The official TypeScript SDK exposes Streamable HTTP at `/mcp`. Each request creates an authenticated server with the same eight tools. The SDK publishes input and output schemas. The handler reapplies Zod refinements at execution and validates successful output. Tool results include structured content and a text representation. Business failures carry a code and recovery information.

| Tool | Behaviour |
|---|---|
| `search_restaurants` | Apply the active city, food preferences, quantity, budget and delivery filters |
| `get_menu` | Return one kitchen's dishes, eligibility and reason codes |
| `view_cart` | Recalculate the active ticket, constraints, version and eligibility |
| `add_to_cart` | Validate and commit one edit, optionally protected by a request ID and expected version |
| `preview_order` | Check the basket and issue an expiring confirmation for the displayed quote |
| `place_order` | Consume a valid confirmation or request a second approval |
| `track_order` | Advance overdue transitions and return an owned order's current timeline |
| `cancel_order` | Reconcile pending transitions before checking the cancellation window |

The REST routes and MCP adapter delegate to the same services. Genie uses the [HTTP client](apps/server/src/remote.ts) against the configured origin. A deployment that blocks requests from its own server to `/mcp` will break chat even when direct REST calls succeed.

## Checkout and retries

A confirmation binds consent to one priced version of the ticket. Asking a language model whether a user approved an order would leave no reliable record of which basket, address or amount they saw. [Checkout](packages/commerce/src/orders.ts) makes the decision against locked database rows.

```mermaid
sequenceDiagram
  participant U as Customer
  participant G as Genie
  participant M as MCP and commerce
  participant P as PostgreSQL
  G->>M: preview_order
  M->>P: Check basket and save snapshot
  M-->>G: Quote, expiry and confirmation ID
  G-->>U: Show items, destination and total
  U->>G: Explicit yes
  G->>M: place_order with confirmation ID
  opt Total above INR 2,000
    M->>P: Record first approval
    M-->>G: Additional confirmation required
    G-->>U: Ask again with exact amount
    U->>G: Second explicit yes
    G->>M: place_order with both IDs
  end
  M->>P: Recheck snapshot and commit once
  M-->>G: Receipt
  G-->>U: Show order timeline
```

1. Preview validates the active cart, delivery destination and constraints. It supersedes older pending previews for that cart and actor. A random confirmation ID is returned once. PostgreSQL stores its digest and a five-minute expiry.
2. Placement checks ownership, expiry, stage, cart version and group revision. It rebuilds the quote and compares the snapshot and total. A modified ticket requires a new preview.
3. Exactly ₹2,000 takes one approval. Above ₹2,000, the first placement request records stage one and returns a challenge. Retrying that step cannot count as the second approval. The next request must include both credentials.
4. Successful placement consumes the preview, records approval, inserts the order and item snapshots, closes the cart and records the initial event in one transaction. A fresh personal basket receives a higher version so stale edits cannot target it.
5. Supply a distinct `request_id` for each intended mutation. Reuse it only for an identical retry. An actor-scoped fingerprint detects conflicting reuse. After a lost response, reconcile the cart and orders before starting a new checkout.

Genie checks the complete original user turn for consent. A tentative “yes?”, a refusal or a combined approval and edit cannot place an order. The browser receives a display preview without the raw confirmation IDs. An external MCP client receives the IDs and must collect genuine consent from its user. The server can verify credential possession and sequence, but cannot observe an external client's conversation.

## Conversation and voice

[Chat](apps/server/src/chat.ts) accepts a conversation ID, unique turn ID, text and optional language. A 90-second database lease serializes turns without holding a database connection during network calls. Concurrent submissions return `TURN_BUSY`. Identical retries replay persisted frames. Reusing the turn ID for different input returns `TURN_CONFLICT`.

The [controller](packages/genie/src/controller.ts) handles consent, cancellation, displayed choices and cart edits before general intent extraction. It retains the last eligible options and cart version, so “the second one” refers to a displayed dish. A changed ticket, uncertain reference or conflicting preference triggers a clarification. An unavailable dish can produce an alternative, which requires a separate selection. A turn permits up to six tool calls and has a 45-second request deadline.

- **Planning.** Sarvam 105B Conversations can propose a bounded search, a menu lookup for an explicit restaurant ID or a clarification. The server validates the proposal. The controller decides whether to browse, edit or request a preview. Optional OpenAI structured extraction and a local parser are configured alternatives.
- **Streaming.** Tool start and result frames leave the server as work progresses. The server then saves the updated conversation and replay frames before sending the remaining display events. Replies stream as events, without token-by-token model output. Private controller state is sealed with AES-256-GCM using a key derived for the user and conversation. Replay frames are stored separately.
- **Presentation.** The desktop ticket and mobile sheet render the same cart and preview data. Edits request a fresh quote. The user can review individual tool inputs and outputs, see guardrail explanations and track an order after confirmation.
- **Voice.** Browser dictation and speech synthesis use device capabilities. In Sarvam mode the server sends recorded speech to Saaras, localizes supported responses and synthesizes spoken replies with Bulbul. Transcription populates an editable draft. Selecting the microphone never sends an order. The waveform uses the recording stream where supported.
- **Preferences.** “My usual” selects the most frequently delivered dish, breaking ties by recency and dish ID. The current basket and profile must still permit it. Time-based suggestions rank eligible matches using India time.

## Group tickets

Group management uses a browser session. The host chooses a kitchen and creates a separate 15-minute invitation for each guest. The browser extracts the invitation from the URL fragment and removes it from the address bar. Redemption checks the signed-in user and membership rules.

A personal ticket stays separate from a shared one. An authenticated external client selects a group using `X-Twiggy-Group`. The server checks membership before operating on it. Guests edit their own portions. The host supplies the address and overall budget. All participants contribute dietary restrictions and exclusions. Removing a guest also removes their portions. Changes to the membership or ticket invalidate earlier review. Only the host can preview and place the group order.

## Delivery lifecycle

| Elapsed simulation time | State | Cancellation |
|---|---|---|
| 0 s | PLACED | Allowed |
| 10 s | ACCEPTED | Allowed |
| 25 s | PREPARING | Closed |
| 55 s | OUT_FOR_DELIVERY | Closed |
| 90 s | DELIVERED | Closed |

`CANCELLED` and `DELIVERED` are terminal. [Scheduling](packages/commerce/src/schedule.ts) uses persisted deadlines so a delayed invocation can advance through several overdue states without stretching the timeline. The optional worker processes up to 16 due rows with `FOR UPDATE SKIP LOCKED`. Without a persistent worker, affected rows catch up when accessed through lifecycle-aware routes. No always-on process runs inside the Next.js function.

The browser subscribes to `GET /api/orders/:id/events`. The server verifies ownership and emits stored status events with IDs. The stream polls at two-second intervals and ends after approximately 20 seconds or at a terminal state. Reconnection uses the event cursor. Clients should reconcile with the order endpoint after interruptions.

## Architectural trade-offs

### One MCP interface for Genie and external assistants

Genie calls the same HTTP endpoint as an external client. This keeps authentication, tool schemas and error handling consistent, and makes integration failures visible during ordinary chat. Each tool call adds a network round trip. A deployment must also allow the server to reach its own public origin. When investigating slow turns, compare the tool trace with planner latency before changing the transport.

### Flexible language, bounded actions

The planner can interpret requests in different languages, but the controller validates its proposals and commerce code enforces eligibility. This can produce an extra question when a user expects an immediate edit. For example, “yes, but make it two” changes the amount under review. Genie requires a fresh preview before accepting approval. The evaluation report counts unresolved catalogue requests separately so a safe clarification does not inflate task success.

### Checkout consistency under concurrent edits

PostgreSQL stores preview digests, expiry times, approval stages and ticket versions. Any server instance can verify a confirmation after a restart or retry. Locking and repricing the ticket adds database work, and simultaneous edits to the same basket can wait on each other. For a shared ticket, a guest edit can invalidate the host’s preview. The host must review the revised total before placement.

### Delivery tracking without a permanent worker

Persisted deadlines let a serverless deployment reconstruct overdue transitions when an order is accessed. Without the optional worker, an unwatched order can retain an older status in the database until the next lifecycle check. The short-lived SSE stream also requires reconnects. Run the worker when downstream consumers need status changes recorded even while no customer is watching.

## Deployment and operations

Use the GitHub monorepo with `apps/web` as the Vercel project root. Include workspace files outside that directory, use Node 24 and install with the pinned pnpm lockfile. The API route declares a 60-second duration. The web project pins Vercel functions to Singapore (`sin1`) near the Neon database in `ap-southeast-1`. Revisit this choice if the database moves. Confirm the deployed environment supports that duration and permits authenticated loopback calls.

| Setting | Purpose |
|---|---|
| `APP_ORIGIN` | Exact reachable origin, including port locally, without a trailing slash |
| `DATABASE_URL` | PostgreSQL connection for the environment. Use separate databases or branches for testing and production |
| `BETTER_AUTH_SECRET` | Stable server secret for authentication and conversation protection. Rotation affects existing state |
| `SARVAM_API_KEY` | Server-only planning, localization and speech access |
| `GENIE_MODE` | Set to `local` for deterministic development without provider calls |
| `OPENAI_API_KEY`, `GENIE_MODEL` | Optional alternative extraction provider and model |
| `TWIGGY_DATA_DIR` | Optional path to extracted source JSON for data tooling and evaluations |

Run migrations, seed and verify against the intended database in a controlled release step. Never seed from a web request. Keep preview and production credentials separate. Check `/healthz` for process availability and `/readyz` for database connectivity. Neither endpoint proves that the catalogue, speech service or checkout path works.

Before opening public traffic, configure provider spending controls and shared rate limits. Current process-local limiters do not enforce an aggregate quota across instances. Keep the evaluation endpoint reachable for testing and plan cleanup of synthetic accounts. Avoid logging bearer tokens, address details, invitation links, confirmation IDs and private chat content.

## Verification and release evidence

[CI](.github/workflows/ci.yml) installs the locked workspace, checks both TypeScript configurations, builds the web project, verifies the source archive checksum and runs contracts, PostgreSQL, HTTP, MCP and browser suites. Paid model calls are a separate explicit run.

The [evaluation harness](apps/server/eval/run.mjs) keeps the 40 source prompts unchanged and reports 40 independent scenarios separately. Strict success retains the full denominator. A safe clarification on an impossible request is reported separately from literal completion. The database driver audits committed changes and approvals, including items removed later. The [README](README.md#live-results) records measured results, limitations and reproduction commands.

The live harness uses loopback HTTP with a disposable database schema. Public deployment verification must separately exercise two isolated tokens, MCP discovery, a complete preview and confirmation, order tracking and browser sign-in on the deployed origin.

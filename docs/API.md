# Twiggy API reference

Use the [setup and evaluation token instructions](../README.md#evaluation-access) to define `$base` and `$headers` for the examples. Browser writes require a session and the configured origin. Bearer clients use the Authorization header. Keep credentials out of URLs and logs.

## Evaluation profiles

| City | Estimated latitude | Estimated longitude |
|---|---:|---:|
| Bengaluru | 12.9716 | 77.5946 |
| Mumbai | 19.076 | 72.8777 |
| Delhi | 28.6139 | 77.209 |
| Hyderabad | 17.385 | 78.4867 |
| Chennai | 13.0827 | 80.2707 |
| Pune | 18.5204 | 73.8567 |

### Browser onboarding

| Method and path | Payload or result |
|---|---|
| POST /api/auth/sign-up/email | name, email and password of 10 to 128 characters |
| POST /api/auth/sign-in/email | email and password |
| GET /api/auth/get-session | Current Better Auth session |
| POST /api/auth/sign-out | Empty JSON object |
| GET /api/home | Browser session only. Returns user, profile, matching delivery pin and up to five active orders, or null for guests. Includes voice availability and a versioned empty ticket when applicable. Populated tickets require a fresh cart quote. |
| PATCH /api/profile | First save requires city and diet. Later updates merge supplied fields only |
| GET /api/profile | Current profile and version, or 404 before onboarding |
| POST /api/addresses | city, address, lat and lng |
| GET /api/addresses | Active addresses owned by the session |
| GET, PUT, DELETE /api/addresses/:id | Read, replace or retire an owned address |
| POST /api/tokens | Empty JSON object. Save the returned personal token immediately |
| GET /api/tokens | Active token metadata only |
| DELETE /api/tokens/:id | Revoke an owned token |
| GET /healthz, GET /readyz | Process health and database connectivity |

Foreign address and token IDs return 404. Profile edits and address edits increment their versions for later checkout revalidation. Browser account operations require session authentication. An independently minted personal token remains valid after browser sign-out until revoked or expired.

## Commerce

| Method and path | Behaviour |
|---|---|
| GET /api/restaurants | Up to 10 eligible restaurants per page, each with its three best qualifying dishes, match count and leading dish ETA |
| GET /api/restaurants/R001/menu | Menu with eligibility and reason codes for individual dishes, including unavailable items |
| GET /api/cart | Current personal cart with fresh totals and eligibility. The REST response keeps id as a compatibility alias for cart_id |
| POST /api/cart/items | Atomically add, set, remove or replace an item. Returns the new cart on success |

Search supports query, city, cuisine, veg_only, diet, allergens, min_rating (restaurant), max_price (unit), max_total (whole cart), quantity, spice_min, spice_max, max_eta_minutes, address_id and cursor. Use comma-separated or repeated allergens. Menu accepts the same filters except city, cuisine and cursor. Limits are inclusive. For a strict “under ₹300” request use 299.99. The application ranks exact dish matches above partial matches, then compares ratings, ETA, price and original ID. Search is read-only. Pass active conversation restrictions again as constraints when editing a cart.

```powershell
Invoke-RestMethod "$base/api/restaurants?max_total=299.99&spice_min=4&veg_only=true" -Headers $headers
Invoke-RestMethod "$base/api/restaurants/R001/menu" -Headers $headers
$body = '{"dish_id":"D0001","quantity":1,"expected_version":1,"request_id":"demo-1","constraints":{"allergens":["peanut"],"max_total":500}}'
Invoke-RestMethod "$base/api/cart/items" -Method Post -ContentType application/json -Headers $headers -Body $body
```

The example assumes a fresh Bengaluru vegetarian profile with a ₹500 budget. Set operation to set for absolute quantities, remove to drop an existing line, or replace with replace_dish_id identifying the old dish and dish_id identifying the new one. A replacement merges into an existing destination line. Removal can repair an invalid cart. Emptying the cart clears its restaurant and request constraints. A stale expected_version returns 409. Repeating a request_id with the same validated payload returns the original receipt. Use a fresh key for a new edit and GET the current cart after a delayed retry.

Profile diet, exclusions and budget are always enforced. Persisted request constraints can tighten but cannot silently weaken between edits. Charges are in INR, calculated in paise with zero additional fees. Prep is parallel, travel uses Haversine distance at 20 km/h rounded up to whole minutes. An unambiguous active address or an owned address_id supplies coordinates. Evaluation pins are labelled estimates. A missing pin prevents deadline promises and checkout. Totals above ₹2,000 are flagged for additional approval at checkout. No order is created here.

Cart state, versions, retry receipts and preview invalidations are in PostgreSQL, so requests can land on different Vercel instances. Each operation uses one checked-out connection for the transaction. Write operations lock the personal cart and share-lock relevant profile, address and catalogue rows. No external model calls or background tasks run inside a transaction.

## Streamable HTTP MCP

Use `/mcp` with a bearer credential for initialization, discovery and calls. See the [eight tools](../ARCHITECTURE.md#mcp-interface) and [Inspector walkthrough](../README.md#manual-client-walkthrough).

The official SDK creates a fresh server per request. The same URL accepts the modern and legacy stateless protocol modes. No sticky sessions or in-process cart storage are required. Successful calls include structuredContent and a JSON text fallback. Business errors set isError and return a stable code. Transport errors and schema violations can also be rejected by the SDK before dispatch.

Confirmation tokens are scoped to the actor and stored as digests. Previews expire after five minutes. Edits, changed snapshot data, newer previews and completed orders invalidate consent. Exact retries with the same placement request ID return the previous receipt. An external assistant must collect actual human consent. The server can validate the sequence and state but cannot observe a conversation held by another client.

## Checkout

REST and MCP use the same PostgreSQL transactions. Authenticate with a session and trusted origin or a commerce bearer. Send JSON and keep confirmation credentials out of logs and URLs.

| Method and path | Input | Result |
| --- | --- | --- |
| POST /api/orders/preview | Optional expected_version and constraints | Five-minute confirmation_id, items, total and delivery summary |
| POST /api/orders | confirmation_id, request_id and optional additional_confirmation_id | Receipt or ADDITIONAL_CONFIRMATION_REQUIRED |
| GET /api/orders/:id | Owned order UUID | Status, ETA and timeline |
| POST /api/orders/:id/cancel | Optional reason and request_id | Original cancellation time on repeat |

Display the preview and obtain explicit consent before placing. Above INR 2,000, wait for a second approval and send both confirmation IDs with a fresh request_id. External assistants must obtain consent in their own UI. Two protocol calls alone cannot establish human consent. Use a unique request_id for each action and reuse it with identical arguments on network retries. A different payload with the same key returns HTTP 409. Refresh the cart after edits or checkout.

## Tracking

The demo runs PLACED at 0 seconds, ACCEPTED at 10, PREPARING at 25, OUT_FOR_DELIVERY at 55 and DELIVERED at 90. Travel estimates remain in real minutes. Cancellation is available only before preparation begins.

Run pnpm worker in a persistent process for autonomous progress, or pnpm worker --once for one batch of up to 16 orders. Workers share PostgreSQL locks. On Vercel alone, tracking, cancellation and live subscriptions catch up from persisted deadlines during requests. Idle orders wait for the next request unless a separate worker is running.

Subscribe to GET /api/orders/:id/events using a same-origin session or authenticated streaming fetch. Render order.status messages as simulated updates, deduplicate by event ID and reconnect with Last-Event-ID when the bounded stream closes. On reset, refetch GET /api/orders/:id. Close the subscription on terminal. Poll that same snapshot endpoint if streaming fails. Never put bearer tokens into URLs.

## Chat

POST /api/chat with a trusted browser session and Origin or a commerce bearer. Send JSON with conversation_id and turn_id (UUIDs) and text. Reuse an identical turn_id and payload for transport retries only. Generate a fresh turn_id on each user action, including each confirmation. On TURN_BUSY wait for the current stream to finish. A new conversation starts with a fresh UUID.

The SSE stream emits tool_start and tool_result with selected input and output fields. Render cart, suggestion, preview, challenge, receipt, order, clarification, text and error events as escaped data. Show the full preview before accepting approval. A challenge needs another user action. Refresh GET /api/cart after a receipt or an uncertain result. A replayed stream describes a previous turn and cannot authorize a purchase. Connect the receipt to GET /api/orders/:id/events.

## Speech and language

Authenticated clients can check `GET /api/voice`, submit a recording to `POST /api/voice/listen` or request a spoken response through `POST /api/voice/read`. The microphone captures up to 25 seconds. The upload limit is 1 MB. Voice operations use the server-side Sarvam key.

Run `node --env-file=.env scripts/check-sarvam.mjs` for four paid provider calls. It checks a sample Hinglish food request, translates a sentence into Hindi, synthesizes it and transcribes the resulting WAV. It does not use Neon, place an order or exercise the microphone. Test microphone access and playback separately in the signed-in browser. Set a credit limit before opening the deployment to public traffic.

## Group tickets

These routes use a browser session. Replace `:room` with a group UUID.

| Method and path | Purpose |
|---|---|
| GET /api/groups | List joined groups |
| GET /api/groups/restaurants | Find open kitchens in the user's city with an optional `query` |
| POST /api/groups | Create a group using `restaurant_id` |
| POST /api/groups/join | Redeem a single-use invitation using `token` |
| GET /api/groups/:room/snapshot | Browser member only. Returns `info`, `cart` and `menu` from one statement. Only the host receives outstanding invite metadata. |
| GET /api/groups/:room | Read ticket membership and the caller's available controls |
| POST /api/groups/:room/invites | Issue an invitation with an empty JSON object |
| DELETE /api/groups/:room/invites/:key | Revoke an invitation |
| DELETE /api/groups/:room/members/:key | Remove a guest and their portions |

1. Sign in, complete the delivery profile, select Group order and start a ticket for one kitchen.
2. Create a separate 15-minute invitation for each guest. Copy the link into a different browser profile. The fragment is removed on load, so if you refresh before joining, reopen the original link.
3. Sign in as a second user in the same city. Select Join group, then add dishes. The host and guest can edit their own portions of the same dish. Room views refresh every five seconds while visible.
4. The host can revoke open links or remove a guest and their portions. Joining with incompatible restrictions fails. Update the ticket and retry the original invitation before it expires.
5. Review the shared ticket as host. The host supplies the delivery pin and budget. Every participant's diet and allergen settings apply. Any concurrent edit or membership change requires a new review. A total over INR 2,000 requires a separate confirmation.

Group management uses authenticated browser sessions. The shared menu and ticket are separate from the personal Genie conversation. External MCP clients can select a joined ticket by sending X-Twiggy-Group with the group UUID alongside their normal bearer token. The tool list stays at eight. Membership is checked against PostgreSQL. Omit the header to use a personal cart. Invitation secrets never belong in tool arguments or headers.

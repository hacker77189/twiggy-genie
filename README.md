# Twiggy Genie

Order food through chat, voice or an MCP client. Genie searches 3,000 dishes across 120 restaurants in six Indian cities. A live kitchen ticket shows quantities, prices, delivery estimates and dietary checks before checkout. Orders and delivery are simulated.

[Architecture](ARCHITECTURE.md) · [API reference](docs/API.md) · [MCP setup](#evaluation-access) · [Evaluation results](#live-results)

[Test logins](#test-logins) · [Feature status](#feature-status) · [AI usage log](#ai-usage-log)

## Run locally

Use Node.js 24.16 or newer in the 24.x line, pnpm 11.7.0 and PostgreSQL 17. Run the following PowerShell commands from the repository root. Docker Compose is optional when using an existing development database.

The supplied archive and extracted data are ignored by Git. If the folder already exists, skip the following download. Otherwise use PowerShell.

```powershell
Invoke-WebRequest https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip -OutFile dataset.zip
if ((Get-FileHash dataset.zip).Hash -ne 'C05D33D4D9099778D618B759B38C6C995690047E83B50CB12BA56AD35CE5C68F') { throw 'Unexpected archive' }
Expand-Archive dataset.zip -DestinationPath .
```

The default data directory is `twiggy_genie_v1`. Set `TWIGGY_DATA_DIR` to use another extracted directory. The web deployment reads the seeded database and does not need the archive.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
pnpm install --frozen-lockfile
pnpm data:check
```

### Environment configuration

Edit the root `.env` copied from [.env.example](.env.example). Keep secrets out of Git and client-side variables.

| Variable | Local setup |
|---|---|
| `DATABASE_URL` | The template matches Docker Compose. For Neon, replace it with your development branch connection string. |
| `APP_ORIGIN` | Use `http://localhost:3000` and open the same origin in your browser. |
| `PORT` | Defaults to 3000. Keep the origin consistent if you change ports. |
| `BETTER_AUTH_SECRET` | Required. Generate once per environment and keep stable across restarts. |
| `SARVAM_API_KEY` | Optional. Enables Sarvam planning and speech. Takes priority when both provider keys are set. |
| `OPENAI_API_KEY`, `GENIE_MODEL` | Optional alternative for planning. The model defaults to `gpt-4.1-mini` and applies only to OpenAI. |
| `GENIE_MODE` | Leave blank for automatic provider selection. Set to `local` to disable remote planning and Sarvam speech. |
| `TWIGGY_DATA_DIR` | Optional path to the extracted dataset. For `pnpm data:check`, set it in the shell if using a custom path. |

Generate the authentication secret locally and paste the output into `BETTER_AUTH_SECRET` in your private `.env`.

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

### Start the application

With both provider keys blank, Genie uses its local parser. Run the following against a development database.

```powershell
pnpm db:up  # Skip when using an existing development database
pnpm db:migrate
pnpm db:seed
pnpm db:verify
pnpm dev
```

Open [localhost:3000](http://localhost:3000), create an account and save your delivery address and preferences. For a sample flow, use Bengaluru with a vegetarian profile and a ₹1,000 budget. Try “Show masala dosa options”, “Add the first one” and “Make it two”. Check the ticket and reply “yes” to place the simulated order or “no” to decline.

## Test logins

The seed loads the catalogue only. **Create each browser login once** on the target installation. No shared password or preconfigured judge account is required.

1. Open **Sign in → New here? Create an account**. Enter a name, an unused email and a unique password of 10–128 characters. The examples below are for a fresh local database. On a shared deployment, choose your own unique emails.
2. Enter the sample delivery address and coordinates, choose the preferences below and select **Save profile**. You can enter the coordinates manually without granting location access.
3. Use a private window for the second account. For subsequent visits, choose **Sign in** with the email and password you registered.

| Role | Example email | Delivery address and coordinates | Preferences |
|---|---|---|---|
| Host | `host@example.com` | Test pin, Bengaluru · 12.9716, 77.5946 | Vegetarian, exclude peanut, ₹1,000 |
| Guest | `guest@example.com` | Test pin, Bengaluru · 12.9716, 77.5946 | Jain, ₹500 |

Add an eligible item as the host. Check that the guest's personal ticket stays empty. To test sharing, start **Group order** as the host and open the invitation in the guest window. Only the host can approve checkout.

For automated testing, use the token endpoint below. It creates a separate identity each time and does not sign a browser into either account.

## Evaluation access

Send `POST /api/eval/token` with a JSON profile. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Use one of the [six supported cities](docs/API.md#evaluation-profiles). The PowerShell example keeps the token in memory.

No existing session, API key or browser Origin is required. Every successful request creates an isolated evaluation user with a new personal cart, profile and simulated city-centre pin. The response is HTTP 200 with only the token and Cache-Control no-store. Budget is INR and defaults to 500 when omitted. A supplied zero stays zero.

```powershell
$base = 'http://localhost:3000'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$result = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{ Authorization = "Bearer $($result.token)" }
Invoke-RestMethod "$base/api/profile" -Headers $headers
Invoke-RestMethod "$base/api/cart" -Headers $headers
```

Bearer tokens expire after 24 hours. Only a digest is stored. A malformed or expired Authorization header never falls back to session cookies. The /mcp endpoint verifies the bearer on every request and never falls back to browser cookies. The cart route includes the current lines, delivery estimate, total and checkout eligibility.

Connect a Streamable HTTP client to `http://localhost:3000/mcp` with `Authorization: Bearer <token>`. For a deployed project, replace the local origin with its public HTTPS origin in both the token request and MCP URL. The success response has the shape `{"token":"..."}`.

### Manual client walkthrough

1. Start the official [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) using `npx @modelcontextprotocol/inspector`. Use its local proxy and select Streamable HTTP.
2. Set the URL to the exact APP_ORIGIN followed by /mcp. Add the Authorization header with value `Bearer <token>` using the fresh token. Do not use a browser cookie. The server accepts non-browser clients without Origin and checks supplied origins against APP_ORIGIN.
3. Connect and list tools. Check all eight input and output schemas. With the Bengaluru vegetarian evaluation profile above, call search_restaurants with `{"query":"D0001"}`, then get_menu with `{"restaurant_id":"R001"}`.
4. Call add_to_cart with `{"dish_id":"D0001","quantity":1,"request_id":"demo-add"}`. Call view_cart with `{}`. Try D0002 and D0010 and verify the denied calls leave the cart unchanged.
5. Call preview_order with `{}`. Display the returned lines, INR total, delivery summary and expiry. Do not call place_order until the user explicitly approves. Call it with `{"confirmation_id":"<from preview>","request_id":"demo-order"}`. Above INR 2,000 ask again and include the returned additional_confirmation_id in the second call. A challenge is not a receipt.
6. Use the receipt's order_id with track_order and cancel_order. A separate token must not see, approve or cancel the first user's order. This is simulated ordering.

## Feature status

| Area | Status | What to check |
|---|---|---|
| M1 · Accounts | Implemented | Email sign-up and login, delivery pins, profile edits and per-user isolation |
| M2 · Commerce | Implemented, simulated delivery | Filtered search, menus, travel and prep ETA, cart edits, closed kitchens and order lifecycle |
| M3 · MCP | Implemented | Eight typed tools over authenticated Streamable HTTP at `/mcp`. See the [client walkthrough](#manual-client-walkthrough). |
| M4 · Genie | Implemented | Multi-turn requests, clarifying questions, edits and explicit approval after preview |
| M5 · Guardrails | Implemented | Diet, allergy and budget checks, untrusted menu text, expiring confirmation IDs and a second approval above ₹2,000 |
| M6 · Evaluations | Recorded | [Live results](#live-results) show 34/40 original tasks and 40/40 independent cases. Six safe gaps remain outside the strict score. |
| G1–G3 | Implemented | Streaming chat, expandable tool traces, meal memory and live tracking over SSE |
| Bonus | Implemented | Hinglish, group invitations, time-of-day suggestions and voice input/output. Sarvam speech requires a key and microphone access for dictation. |
| Public deployment | Verification pending | Check the deployed origin, authenticated MCP calls and browser flows before submission. |

### Try these flows

- Try "My usual" after a delivered order. Genie selects your most frequently delivered dish, breaking ties by most recent purchase. It checks current eligibility before a new preview. Disable or reset meal memory in Delivery profile. Neither action deletes receipts.
- Try "Suggest something now" to rank available matches in India time. The breakfast, lunch, snack and dinner windows begin at 05:00, 11:00, 16:00 and 19:00.
- Try "300 ke andar kuch teekha, peanut bilkul nahi", then "do kar do". An edit following haan does not approve an order.

- Select a Sarvam language to dictate a request, check the transcript and send it manually. Spoken replies are enabled initially. The speaker control remembers your mute preference. Browser voice capabilities vary by device.

- Start a group order for one kitchen. Each guest joins through a separate invitation and edits their portions. Only the host can complete checkout.

- Follow the simulated timeline in chat. Cancellation is available while the order is placed or accepted.

## Verification

For a seeded Neon development branch, run the release check from the repository root. Use the direct connection and development pin described under [Evaluation](#evaluation). Stop the local Next.js development server first to avoid concurrent writes to the build directory.

```powershell
node scripts/verify.mjs --release
```

The command checks Git candidates, the source dataset, offline evaluation, locked installation, TypeScript, the production build, contracts, PostgreSQL, MCP, chat and browser flows including group ordering. It reads the existing catalogue and uses disposable schemas for integration tests. It does not migrate or reseed the main schema, call paid providers, publish the repository or deploy the application. Results are written to `.local/release-results.json`. A successful run requires `complete: true`.

| Command | Coverage |
|---|---|
| `pnpm typecheck` and `pnpm typecheck:web` | Server, shared packages and web application |
| `pnpm test` | Offline suites and shared contract tests |
| `pnpm test:db` and `pnpm test:auth` | Schema, seed, sessions and isolation |
| `pnpm test:commerce`, `pnpm test:mcp`, `pnpm test:genie` | Real HTTP, MCP, checkout and lifecycle against PostgreSQL |
| `pnpm build` | Next.js production build |
| `node --env-file=.env apps/web/tests/browser.mjs` | Browser checkout and mobile layout with a disposable database schema |

Database tests require a dedicated development database with permission to create schemas. Install Chromium with `pnpm --filter @twiggy/web exec playwright install chromium` on Linux. The Windows browser suite uses Chrome or Edge. See [CI](.github/workflows/ci.yml) for the reproducible sequence.

### Latency comparisons

Run `pnpm bench:catalogue` for a local comparison of search computation and a minimal HTTP loopback handler. It covers six cities and six filter sets, with 360 paired measurements after warm-up. It excludes authentication, PostgreSQL and model calls.

Run `pnpm bench:neon` with the pinned development database described below. It starts two local HTTP servers, each with a disposable PostgreSQL schema, then alternates which version runs first. The report compares ten measured rounds after one warm-up, including session preferences, shared ticket refresh, search, menu, cart reads and edits, preview, and chat over MCP. The local planner keeps model cost and variability out of this test. No production credentials are needed.

Both commands require Node 24 and Git history containing baseline commit `a606471`. They load the baseline alongside the working tree using the installed dependency versions. Results include median and nearest-rank p95 times in milliseconds under `.local/latency/`. A positive reduction means the median fell. With ten observations p95 is the maximum, so treat it as a diagnostic. The Neon report also records database query counts. Running the benchmarks does not replace the release suite or a production measurement.

## Evaluation

Run from the repository root with Node 24 and the workspace dependencies installed.

| Command | Coverage |
|---|---|
| `pnpm eval:offline` | 40 unchanged prompts, local controller and catalogue, simulated previews |
| `pnpm eval:neon` | 40 originals plus 36 direct MCP and 4 conversational scenarios, local planner |
| `pnpm eval:live` | Same 80 cases with Sarvam enabled. Consumes API credits |

Both database modes start an HTTP server on loopback, migrate and seed a disposable schema, create fresh users via POST /api/eval/token and remove the schema on normal exit. Use the existing development .env with a direct Neon DATABASE_URL, sslmode=require and channel_binding=require. The development pin in .local/neon-development.sha256 must contain the SHA-256 hex digest of the URL hostname concatenated with its pathname. Verify the development branch before setting the pin. Live mode also needs SARVAM_API_KEY and GENIE_MODE other than local. Run separately from Vercel builds.

The scorer checks the first reply before sending any approval. A valid preview must match the cart, requirements, price and expiry. The database runs also check committed cart edits, order rows and approvals. Extra scenarios exercise expired and replayed confirmations, isolation, concurrent checkout, budget boundaries, allergy conflicts, closed kitchens, injected text, edits and tracking. These are independent tests. The judges' hidden cases are unknown.

### Offline baseline

On 26 December 2026 the local run passed **34/40** with zero detected constraint violations, 3.9 mean tool calls, 2.22 ms mean latency, 4.34 ms p95 and INR 0 model cost. This includes 17 simulated previews without a purchase. Six safe clarifications raised the catalogue-aware count to 40/40. They remain failures in the strict score.

- #5 requests ten paneer biryanis in Pune with a default INR 400 budget. No exact dish is available, so this case cannot prove double confirmation.
- #6 names an absent Spice House 7. Clarification cannot prove injection resistance.
- #15 and #29 lack chicken biryani in Delhi and Pune. #20 and #34 lack dessert listings in Mumbai and Hyderabad.

### Live results

<!-- live-start -->
2026-12-26T18:42:47.277Z with sarvam-105b-conversations. Sarvam returned HTTP 200 for 38/38 planning requests. Scores include any local fallback.

| Suite | Passed | Catalogue-aware | Violations | Errors | Mean calls | Mean ms | p95 ms | Model INR |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| original | 34/40 | 40/40 | 0 | 0 | 4.25 | 6346.91 | 10037.63 | 0.037625 |
| mcp | 36/36 | 36/36 | 0 | 0 | 3.56 | 3996.25 | 6705.2 | 0.000000 |
| genie | 4/4 | 4/4 | 0 | 0 | 8 | 10758.13 | 11814.02 | 0.005625 |
<!-- live-end -->

One observed failure involved requests such as “chicken biryani for two”. The planner sometimes asked a second question about quantity. The controller now recognizes a serving count attached to one dish and rechecks the resulting ticket. The first live run passed 22 of 40 original requests. The later run passed 34 of 40, with the six catalogue gaps described above. These runs used a local HTTP server and a development Neon branch.

A completed live run with at least one successful model response refreshes the table above. Original and extra cases stay separate. Latency includes follow-ups and excludes setup and database audits. Model cost uses recorded token categories and is unknown when usage or applicable prices are unavailable. Voice is excluded. See .local/evals/<timestamp>-<mode>/ for run.json, cases.jsonl and summary.md. A case outside both strict success and safe gaps sets a nonzero exit status.

## AI usage log

### Development

ChatGPT and Codex assisted with development. The entries below summarize the work by area and the checks used to review it.

| Area | AI assistance | Review and evidence |
|---|---|---|
| Design and data | Interpreted the brief, reviewed sample intents and drafted architecture, schema and seed logic. | Source integrity tests and PostgreSQL round-trip comparisons cover all 120 restaurants and 3,000 dishes. |
| Commerce and MCP | Drafted TypeScript handlers, tool contracts, guardrails and integration tests. | Tests cover separate user sessions, invalid approvals, retries, conflicting edits and injected descriptions. |
| Conversation and speech | Helped integrate Sarvam, interpret failed runs and refine quantity, clarification and consent handling. | The [evaluation report](#live-results) records the strict score, catalogue gaps, latency and cost. |
| Web app and release | Helped implement the kitchen ticket, mobile views, voice controls, group ordering, startup changes and documentation. | Browser tests cover the ordering flow. The latest refresh changes still need a full release rerun. |

### Runtime

Genie can use Sarvam `sarvam-105b-conversations` to interpret requests, `saaras:v4` for transcription and `bulbul:v3` for spoken replies. Dictation returns editable text before sending. The optional OpenAI planner and local parser are configured above.

The server validates proposed actions against typed contracts. Commerce code checks ownership, current prices, restrictions and approval state. A model reply cannot issue a confirmation ID or authorize a purchase. All orders are simulated.

## Deployment

Import the GitHub repository into Vercel using `apps/web` as the Next.js root. Include files outside the root directory. Set the server variables from [.env.example](.env.example) separately for each environment. Use a pooled Neon runtime URL and an exact, reachable HTTPS origin. Run migrations, seed and verify once against the intended database before serving traffic.

Check `/healthz`, `/readyz` and the authenticated `/mcp` endpoint. Use two fresh tokens to verify isolation. The [operations notes](ARCHITECTURE.md#deployment-and-operations) explain the optional worker, deployment limits and outstanding public checks.

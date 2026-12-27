# Sarvam product · Phase 1 audit

Baseline cf9a611, 27 December 2026. Scope covers the submitted implementation, the optional product catalogue and the proposed deployment boundary. The original app remains on main. Do not merge this branch into the hackathon release during judging.

## What works today

A signed-in user can dictate a draft, review it, send a turn, see commerce tool calls, choose a dish, review an order and hear the reply. The product is a turn-based assistant. It does not yet support a hands-free conversation. The restaurant data and order simulator do not represent fulfilment by merchants.

| Stage | Current implementation | Important boundary |
| --- | --- | --- |
| Availability | packages/genie/src/sarvam.ts checks a trimmed SARVAM_API_KEY and GENIE_MODE other than local. The signed-in home response and GET /api/voice expose a flag. | A configured key is no proof of entitlement, remaining credits or successful calls. Guest home returns null. |
| Capture | apps/web/app/chat.tsx starts in browser en-IN. Selecting a Sarvam option enables apps/web/lib/voice.ts MediaRecorder, a level meter and a 25 second stop. | Speaker preference and choice of provider are different. Browser speech can process audio outside Sarvam. No always-on microphone. |
| Recognition | POST /api/voice/listen accepts webm, mp4, ogg or wav, up to 1 MB. Server posts multipart speech-to-text with saaras:v4 in codemix mode. | Only the transcript survives, bounded to 1,600 characters. No interim results, detected-language routing or speaker identity. Draft must be submitted separately. |
| Understanding | apps/server/src/chat.ts passes extract to the controller. packages/genie/src/provider.ts sends the user turn and prior search context to v2/chat/completions using sarvam-105b-conversations, required tool selection and a 1,024 token cap. | One allowed function only. Strict schema validation, no raw assistant prose. Search and clarification are always offered. Menu requires an explicit restaurant ID in the message. Invalid provider output yields PLANNER_UNAVAILABLE. |
| Execution | packages/genie/src/controller.ts handles deterministic actions and pending consent. Search, cart and order actions run through MCP under the actor. | A plan may lead to a cart edit. The planner has no checkout tool. Preview IDs stay server-side. The controller checks expiry and handles a separate extra confirmation above ₹2,000. Keep code-level dietary, budget, ownership and freshness checks. |
| Conversation | apps/server/src/chat.ts issues a temporary MCP credential, uses a conversation lease, seals state and records frames keyed by client turn ID. | Tool frames stream early. Non-tool frames wait for localization and persistence. Retried identical turns can replay without repeating the purchase. This is SSE event streaming, not model-token audio streaming. |
| Translation | apps/server/src/localize.ts translates controller text and clarifications, adding summaries for selected events. mayura:v1 uses native script or Roman code-mixed Hinglish. sarvam-translate:v1 retries a native-script mismatch. | Twelve selectable reply modes include English and Hinglish. English skips translation. A shared 4.5 second deadline and digit/script checks protect totals. Failure keeps English. Script and matching digits cannot prove that negation or allergy meaning survived. |
| Playback | POST /api/voice/read accepts up to 1,200 characters. bulbul:v3, Priya, pace 0.92, returns base64 audio. The browser waits for a complete WAV blob. | Clicking the microphone, muting or starting work can stop local playback. There is no continuous speech detection or server-side synthesis cancellation on interruption. |

Sarvam takes precedence over the optional OpenAI extractor. With only OPENAI_API_KEY set the latter can still run. With neither key, or GENIE_MODE=local, the local parser runs. Leave OpenAI unset on the product deployment. Deterministic commands can skip inference even with Sarvam configured.

## Findings in priority order

1. **Protect the paid APIs before public launch.** /api/eval/token is intentionally public for judging. An evaluation bearer can reach chat, while voice routes require browser sessions. Voice shares a ten-request per minute per-user limiter across listen and read. The default process-local limiters cannot enforce a project-wide spend cap. Gate evaluation access on the product deployment only, enforce shared account and project budgets, and count translation retries, synthesis characters and recognition seconds. Keep main's evaluator contract unchanged.
2. **Make consent unambiguous.** Never submit partial transcripts, synthesized audio, an echoed prompt or model-produced text as approval. The controller already rejects a tentative yes with a question mark (tests/genie.test.ts). Test recognition that drops punctuation and retain explicit review when the user sounds uncertain. Keep a visible ticket, review step and separate high-value approval. Test double delivery of a final speech event, stale revisions, edited prices, cross-user sessions and interrupted readback. Investigate any unexplained order via redacted turn IDs before enabling hands-free checkout.
3. **Reduce perceived delay.** A full recording upload precedes recognition. Planning and MCP then run, translation precedes release of suggestions, and complete audio download precedes playback. Each provider request has an 18 second timeout, chat has a 45 second signal and the web API route declares 60 seconds. Avoid stacking fresh deadlines. Persist authoritative commerce results before showing them, then deliver translations as amendments keyed to the same committed turn. Never retry a cart write because speech failed.
4. **Handle languages explicitly.** Use detected language as a hint with a visible override. Preserve the original transcript, addresses and dish IDs. Show fallback status when the response remains English. Test Indian scripts, Roman Hinglish, code-switching, quantities, decimal prices and restrictive phrases with native speakers. A single shared profile cannot safely represent multiple diners. Ask who an item is for and validate per diner before mixing tickets.
5. **Define privacy and operational limits.** Server-only keys and no-store responses are already present. A user can say personal information in a draft that is later sent to the planner. A prompt asking the model to exclude personal data from its output does not redact its input. Disclose the selected speech provider before capture, minimize outgoing context, review persisted turn frames and set retention. Keep keys, raw recordings, addresses and transcripts out of metrics. Do not promise provider-side deletion without checking account terms.

## Evidence and remaining tests

- Node 24.16 ran 82 existing offline cases and two new product tests. Transport tests simulate provider responses. They verify local disablement, malformed and parallel tool rejection, and receipt preservation. They cannot establish live accuracy.
- Earlier production browser observations with muted speech on the submitted app gave English time to Add of 1,164 / 909 / 830 ms and Hindi-selected time to Add of 2,167 / 1,490 / 2,145 ms. One Hindi-selected result stayed in English. These six turns include browser overhead and cannot isolate translation latency. No production p95 or voice benchmark is inferred.
- scripts/check-sarvam.mjs exercises planning, translation, synthesis and transcription. apps/web/tests/browser.mjs --sarvam covers browser chat. apps/server/eval/live.mjs captures usage of chat completions only. The existing text eval is insufficient for speech costs or recognition quality.
- On a separate development database, first run pnpm typecheck, pnpm test and pnpm test:db. With a funded test key run node --env-file=.env scripts/check-sarvam.mjs and node scripts/verify.mjs --neon --sarvam against the original fixture profile. Do not run the development verifier on production. These live checks were not rerun during this audit.
- Next benchmark 30 distinct turns per language across English, Hindi and Hinglish. Record cold and warm separately. Track end of speech to final transcript, first tool, first actionable dish, persisted preview, first audible sample, audio stop, fallback reason and total spend per completed task. Report p50/p95 with sample sizes. Include a noisy room, denied microphone, offline, provider timeout, duplicate turn, allergen conflict and interrupted approval. Require zero unauthorized orders and zero known constraint violations.

## Product catalogue

The default seed still audits 120 restaurants, 3,000 dishes and 40 intents. With TWIGGY_CATALOGUE=sarvam the seed appends packages/db/src/product.ts after the original audit. Both seed and verification use the same schema parsing and exact INR conversion. The URL must identify twiggy_sarvam and the seed checks current_database() in the transaction before writing. The migration command is independent of this guard. Verify the target before running it.

The combined demo has 228 kitchens and 4,080 listings. Six fictional brands each have ten recipes repeated at three neighbourhoods in each of six cities. R121–R228 and D3001–D4080 use fixed slots. Do not reorder the cities, areas, kitchens or recipes when adding data. Keep previous IDs stable. The switch changes expected rows and does not remove seeded rows. Use separate databases for each fixture.

Ratings, availability, prices, coordinates and allergen lists are synthetic. Show a demo label before public use. Real onboarding needs licensed menus, merchant-confirmed allergen and cross-contact data, opening schedules, stock updates, delivery zones, fees and verified order fulfilment. Do not claim allergy safety for fictional data. The current SQL, contracts and planner assume three-digit restaurant and four-digit dish IDs. Plan a coordinated migration before exceeding those ranges.

## Separate deployment runbook

1. Keep the original Vercel project's production branch on main. Check that its preview environment has no production secrets before publishing this branch. A branch push can create a preview in the existing project.
2. Create a separate Neon project with an empty database named twiggy_sarvam and a dedicated role. Do not clone customer data. Use a direct connection for migrations and seeding, a pooled connection at runtime. Keep all secrets outside Git. Use a fresh auth secret and separate Sarvam key with spending limits.
3. In this checkout install dependencies with pnpm install --frozen-lockfile. Place the three original JSON files in twiggy_genie_v1. Use a private .env.product with the direct DATABASE_URL and TWIGGY_CATALOGUE=sarvam. Ensure no inherited DATABASE_URL overrides the file. Confirm the Neon host and database in the dashboard. Run each command only after the previous succeeds.

```powershell
Remove-Item Env:DATABASE_URL,Env:TWIGGY_CATALOGUE -ErrorAction SilentlyContinue
node --env-file=.env.product -e "if(new URL(process.env.DATABASE_URL).pathname!='/twiggy_sarvam'||process.env.TWIGGY_CATALOGUE!=='sarvam') throw Error('Wrong target')"
node --env-file=.env.product packages/db/src/migrate.ts
node --env-file=.env.product packages/db/src/seed.ts
node --env-file=.env.product packages/db/src/verify.ts
```

4. Import the GitHub repository as a **new** Vercel project, proposed name twiggy-sarvam, root apps/web, Next.js with workspace files included. Skip the initial deployment if offered. Set Production → Branch Tracking to sarvam-product. Verify the branch and commit before adding production credentials or promoting a deployment. Do not relink the submitted project or move its domain.
5. Configure the new project's Production environment only with its pooled DATABASE_URL, BETTER_AUTH_SECRET, SARVAM_API_KEY, GENIE_MODE=sarvam and APP_ORIGIN equal to its exact stable HTTPS origin without a trailing slash. Keep previews isolated. The catalogue flag is for seed and verification. Never expose keys through NEXT_PUBLIC variables.
6. Validate health, readiness, signup in a clean browser, a new listing, rejected cross-user access, Hindi dictation, translated output, audio interruption and preview expiry. Compare main's origin and original counts independently. Roll back only the new project if any check fails.

## Next implementation

First introduce privacy-safe timings, credit limits and explicit voice consent. Then prototype Saaras v4 real-time input through an authenticated server-side relay with short-lived sessions. Keep the provider key off the client. Test the hosting transport before committing to a persistent relay. Start with Bulbul HTTP streaming for output, cancel stale audio on interruption, and keep text and push-to-talk fallback. Retain deterministic checkout. Build household preferences and multilingual shared carts after the single-user path passes the safety suite.

References: [Saaras realtime](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming), [Bulbul streaming choices](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/bulbul-v3-best-practices), [Vercel Git deployment](https://vercel.com/docs/git).

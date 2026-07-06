# Plan: Strip Google telemetry from fork (branch `fork/K8Gen-Dev`)

> Status: **proposed — revised after Codex review.** Implementation plan only; no telemetry code changed yet.

## Context
Fork of upstream `dev-3.0`. A security audit found the app sends usage data to Google Analytics (GA4 Measurement Protocol) on every launch — OS, app version, screen size, user-agent, a persistent client id, usage events, error/stack fragments, and the machine's **public IP** (from `api.ipify.org`) — with **no opt-out**. Goal: remove that telemetry from our fork while keeping future `git merge upstream/main` low-conflict so our security-posture changes stay isolated.

All Google/telemetry code is confined to one leaf module, `src/mainview/analytics.ts`, but its exports are called from ~50 sites across 15 files. Strategy: **gut the module into a no-op stub that preserves every export signature** — call sites stay byte-identical, upstream commits adding new `trackEvent(...)` calls merge cleanly, conflicts confined to this one file and resolved "keep ours". Confirmed with the user:
- **Delete** the Google network code + embedded credentials (not commented out).
- **Keep** local renderer error logging (`logRendererError` → local log file, no network).
- **Keep** `agentNameFromId` / `registerAgents` (pure, local; callers depend on them).

## Constraint
`tsconfig.json` has `strict`, `noUnusedLocals`, `noUnusedParameters` all `true`. A plain comment-out fails `bun run lint` (orphaned helpers/constants). The stub must **remove** every now-unused helper/const/module-var/import and **prefix unused params with `_`**.

## Change 1 — Gut `src/mainview/analytics.ts` into a no-op stub

Keep exports with identical signatures: `registerAgents`, `agentNameFromId`, `initAnalytics`, `destroyAnalytics`, `trackPageView`, `trackAgentLaunched`, `trackEvent`.

**Preserve real logic:**
- `registerAgents` + `agentNameFromId` + `knownAgents` var + `CodingAgent` type import — unchanged.
- Local error forwarding: keep `logToBackend`, `extractFilename`, `extractStackLine`, `setupErrorTracking`, `errorTrackingSetup` guard, and **both** window listeners (`error` **and** `unhandledrejection`) — but remove the two `trackEvent("app_exception", …)` GA calls, keeping only the `logToBackend(...)` call in each. Keep the `api` import (used by `logToBackend`).
- `initAnalytics(_appVersion)` — body reduced to `setupErrorTracking();` (drop GA init, ipify, heartbeat). Unused param → `_appVersion`.

**Make no-op:** `trackEvent(_name, _params)`, `trackPageView(_screenName)`, `trackAgentLaunched(_agents, _agentId, _configId)`, `destroyAnalytics()` → empty bodies.
- **Note (per review):** `trackPageView` **intentionally** does not preserve screen state. `currentScreen` is deleted because its only consumers were the heartbeat and GA payloads, which are gone — this is deliberate, not an oversight.

**Delete entirely (Google/ipify code + orphaned helpers + creds):**
- `GA_MEASUREMENT_ID`, `GA_API_SECRET`, `GA_ENDPOINT` (lines 9-11), `HEARTBEAT_INTERVAL_MS`.
- `sendToGA` (the `mp/collect` POST), `resolvePublicIp` (the ipify fetch), all IP-cache keys/consts.
- `getOrCreateClientId`, `getOrCreateSessionId`, `getOS`, `getScreenResolution`, `getLanguage`, `isFirstOpen`, `getSessionDurationSec`.
- Now-unused module vars: `clientId`, `sessionId`, `userProperties`, `currentScreen`, `heartbeatInterval`, `sessionStartTime`, `ipOverride`.
- Remove the `randomUUID` import (only used by the deleted client-id helper).
- Replace top comment with: `// Telemetry removed in fork/K8Gen-Dev — see decisions/111. Exports kept as no-ops so upstream call sites merge cleanly.`

`src/mainview/main.tsx` needs **no change** — `initAnalytics(version)` still exists, now a safe no-op wiring only local error logging.

## Change 2 — Rewrite `src/mainview/__tests__/analytics.test.ts`

Assert the new contract (spy on `global.fetch`, mock `../rpc`):
- After `initAnalytics("1.0.0")`, `trackEvent(...)`, `trackPageView(...)`, `trackAgentLaunched(...)`: **fetch never called**.
- `agentNameFromId` / `registerAgents` still resolve names correctly (port existing pure-logic assertions).
- **Both** global handlers still forward locally and never hit the network:
  - the `error` listener calls `api.request.logRendererError` and does **not** call `fetch`;
  - **the `unhandledrejection` listener** (currently at `analytics.ts:322`, heavily covered today) calls `api.request.logRendererError` and does **not** call `fetch`. *(Added per Codex P1 — do not drop this coverage.)*

Component tests using `vi.mock("../analytics")` need no change (same export names). Spot-check only if lint/test flags: `moveTaskToStatus.test.ts`, `App.test.tsx`, `components/__tests__` task/modal tests.

## Change 3 — Regression guard `src/mainview/__tests__/no-telemetry.test.ts` (strict)

Read `analytics.ts` as text; fail if it matches **any** of:
- `/fetch\s*\(/` — **any** network call (strict blocking; the module's only legitimate remaining I/O is local logging via `api.request` RPC, not fetch). *(User chose strict over endpoint-only.)*
- `/google-analytics|ipify|mp\/collect/` — known telemetry endpoints.
- `/GA_MEASUREMENT_ID|GA_API_SECRET|api_secret|G-[A-Z0-9]{8,}/` — GA credential identifiers + the known measurement-id pattern. *(Added per Codex P2 — endpoints alone wouldn't catch a reintroduced `GA_MEASUREMENT_ID` / `G-L1NSQH6FGY`.)*

This makes any future upstream merge that drags GA code back into the stub fail CI loudly. If a legitimate non-telemetry `fetch` is ever needed from this module, the guard is updated deliberately in that same change.

## Change 4 — Required CI artifacts (per AGENTS.md)
- **Changelog:** `change-logs/2026/07/06/fix-remove-google-telemetry.md` — 1-3 plain-text sentences, no frontmatter. `fix-` chosen (removes outbound telemetry = observable network/security behavior change). Adjust date folder to actual merge day if it slips.
- **Decision record:** `decisions/111-fork-strip-google-telemetry.md` — Context / Investigation / Decision / Risks / Alternatives. Record: no-op stub over deletion/settings-gate (merge isolation), what was kept (local error log, both handlers), the strict guard. (Confirm `111` unused: highest current is `110`.)
- **No feature tip** — refactor/removal, never gets a tip.

## Branch / merge workflow (isolation strategy)
1. `git switch -c fork/K8Gen-Dev`. *(Done — this branch.)*
2. Changes 1-4 in one focused commit, English message. Do not push automatically.
3. Upstream sync: `git fetch upstream && git merge upstream/main`. Expected conflicts limited to `analytics.ts` (+ its test if upstream touches it). Resolve `analytics.ts` as "keep ours" (stub), then re-stub any newly added exports. The guard test fails the build if GA code slipped back in.
4. ~50 call sites and `main.tsx` untouched, so upstream feature work adding `trackEvent(...)` merges without conflict and calls the no-op.

> **Remotes caveat:** at plan time `origin` and `upstream` both point to `h0x91b/dev-3.0.git`. For the workflow to work, `origin` should be your own fork and `upstream` the original. Fix with `git remote set-url origin <your-fork-url>` before pushing.

## Verification
- `bun run lint` — passes (no orphaned symbols / unused params).
- `bun run test` — full suite green end-to-end (component tests assert against sibling files).
- Manual: `bun run dev`, exercise the app (create/move task, launch agent, change setting), confirm via devtools/network monitor **no requests to `google-analytics.com` or `api.ipify.org`**. Trigger a renderer error **and an unhandled promise rejection**; confirm both still land in the local log file.
- Grep sanity: `rg -n "google-analytics|api\.ipify|mp/collect|GA_MEASUREMENT_ID|GA_API_SECRET" src/mainview/analytics.ts` returns nothing. (Scope to the module — a repo-wide `src/` grep intentionally matches the guard test `no-telemetry.test.ts`, which contains these literals by design.)

## Delivery of this revision
The reviewable copy lives in the repo at `.kiro/plans/remove-google-telemetry.md` on `fork/K8Gen-Dev`. On approval, update that file with the four revisions above and commit it (plan-only; no `src/` changes yet) so Codex re-reviews the corrected plan.

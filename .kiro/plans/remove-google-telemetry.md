# Plan: Strip Google telemetry from fork (branch `fork/K8Gen-Dev`)

> Status: **proposed — for review (e.g. by Codex) before implementation.**
> This document is the implementation plan only; no telemetry code has been changed yet.

## Context
This is a fork of upstream `dev-3.0`. A security audit found the app sends usage data to Google Analytics (GA4 Measurement Protocol) on every launch — OS, app version, screen size, user-agent, a persistent client id, usage events, error/stack fragments, and the machine's **public IP** (fetched from `api.ipify.org`) — with **no opt-out**. We want that telemetry gone from our fork, while keeping future `git merge upstream/main` as low-conflict as possible so our security-posture changes stay isolated.

All Google/telemetry code is confined to **one leaf module**, `src/mainview/analytics.ts`, but its exported functions are called from ~50 sites across 15 files. Therefore the chosen strategy is to **gut the module into a no-op stub that preserves every export signature** — call sites stay byte-identical, so upstream commits that add new `trackEvent(...)` calls merge cleanly. Merge conflicts are confined to this single file and resolve as "keep ours". Confirmed decisions with the user:
- **Delete** the Google network code + embedded credentials (do not leave them commented out — a strip-telemetry fork must not ship GA creds even in comments).
- **Keep** local renderer error logging (`logRendererError` → local log file, no network — not telemetry).
- **Keep** `agentNameFromId` / `registerAgents` (pure, no network; callers depend on them).

## Constraint that shapes the implementation
`tsconfig.json` has `strict`, `noUnusedLocals`, and `noUnusedParameters` all `true`. A plain comment-out fails `bun run lint`, because deleting a function body orphans its helpers/constants. The stub must therefore **remove** every now-unused helper, constant, module variable, and import, and **prefix unused parameters with `_`**.

## Change 1 — Gut `src/mainview/analytics.ts` into a no-op stub

Keep these exports with identical signatures (callers unchanged):
`registerAgents`, `agentNameFromId`, `initAnalytics`, `destroyAnalytics`, `trackPageView`, `trackAgentLaunched`, `trackEvent`.

**Preserve real logic:**
- `registerAgents` + `agentNameFromId` + the `knownAgents` module var and the `CodingAgent` type import — unchanged (pure, local).
- Local error forwarding: keep `logToBackend`, `extractFilename`, `extractStackLine`, `setupErrorTracking`, and the `errorTrackingSetup` guard — **but remove the two `trackEvent("app_exception", …)` GA calls** inside the two window listeners; keep only the `logToBackend(...)` call. Keep the `api` import (used by `logToBackend`).
- `initAnalytics(_appVersion)` — body reduced to just `setupErrorTracking();` (drop GA init, ipify, heartbeat). Parameter is now unused → rename to `_appVersion`.

**Make no-op:**
- `trackEvent(_name, _params)`, `trackPageView(_screenName)`, `trackAgentLaunched(_agents, _agentId, _configId)`, `destroyAnalytics()` → empty bodies.

**Delete entirely (all Google/ipify code + orphaned helpers + their creds):**
- `GA_MEASUREMENT_ID`, `GA_API_SECRET`, `GA_ENDPOINT` (lines 9-11), `HEARTBEAT_INTERVAL_MS`.
- `sendToGA` (the `google-analytics.com/mp/collect` POST), `resolvePublicIp` (the `api.ipify.org` fetch), all IP-cache keys/consts.
- `getOrCreateClientId`, `getOrCreateSessionId`, `getOS`, `getScreenResolution`, `getLanguage`, `isFirstOpen`, `getSessionDurationSec`.
- Module vars now unused: `clientId`, `sessionId`, `userProperties`, `currentScreen`, `heartbeatInterval`, `sessionStartTime`, `ipOverride`.
- Remove the `randomUUID` import (only used by the deleted client-id helper).
- Replace the file's top comment with a one-line marker, e.g. `// Telemetry removed in fork/K8Gen-Dev — see decisions/111. Exports kept as no-ops so upstream call sites merge cleanly.`

`src/mainview/main.tsx` needs **no change** — `initAnalytics(version)` (lines 88/92) still exists and is now a safe no-op that only wires local error logging. Leaving main.tsx untouched keeps the merge surface minimal.

## Change 2 — Rewrite the dedicated test `src/mainview/__tests__/analytics.test.ts`

The existing test asserts GA sends and ipify fetches; it will fail against the stub. Rewrite it to assert the **new** contract:
- Spy on `global.fetch` — after `initAnalytics("1.0.0")`, `trackEvent(...)`, `trackPageView(...)`, `trackAgentLaunched(...)`, assert **fetch was never called** (no network at all).
- `agentNameFromId` / `registerAgents` still resolve names correctly (port the existing pure-logic assertions).
- The global `error` listener still calls `api.request.logRendererError` (mock `../rpc`) and does **not** call fetch.

Component tests that do `vi.mock("../analytics")` need **no change** — the mocked module keeps the same export names. (Spot-check the list from exploration only if lint/test flags them: `moveTaskToStatus.test.ts`, `App.test.tsx`, and the `components/__tests__` task/modal tests.)

## Change 3 — Regression guard (defense-in-depth, recommended)

Because `noUnusedLocals` can't catch reintroduced telemetry, add a tiny guard test (e.g. `src/mainview/__tests__/no-telemetry.test.ts`) that reads `analytics.ts` as text and fails if it contains `google-analytics.com`, `api.ipify.org`, or `mp/collect`. This makes any future upstream merge that drags GA code back into our stub fail CI loudly instead of silently re-enabling telemetry — directly serving the "isolate our security posture" goal.

## Change 4 — Required CI artifacts (per AGENTS.md)
- **Changelog** (mandatory): `change-logs/2026/07/06/refactor-remove-google-telemetry.md` — 1-3 plain-text sentences, no frontmatter. Adjust the date folder to the actual PR/merge day if it slips.
- **Decision record** (this is exactly the "non-obvious approach / trade-off" case): `decisions/111-fork-strip-google-telemetry.md` with sections Context / Investigation / Decision / Risks / Alternatives considered. Record: why no-op stub over deletion or settings-gate (merge isolation), what was kept (local error log), and the regression guard. (Confirm `111` is unused: highest current is `110`.)
- **No feature tip** — this is a refactor/removal, tips are never added for these.

## Branch / merge workflow (isolation strategy)
1. `git switch -c fork/K8Gen-Dev` (from your current fork main). *(Done — this branch.)*
2. Make Changes 1-4 in one focused commit on that branch (English commit message, per repo policy). Do not push automatically — user pushes.
3. Future upstream sync: `git fetch upstream && git merge upstream/main`. Expected conflicts are limited to `analytics.ts` (and `analytics.test.ts` if upstream touches it). Resolve `analytics.ts` as **"keep ours"** (the stub), then re-apply the stub over any newly added exports upstream introduced. The regression guard test (Change 3) will fail the build if GA code slipped back in, catching mistakes automatically.
4. Because ~50 call sites and `main.tsx` are untouched, upstream feature work that adds new `trackEvent(...)` calls merges without conflict and simply calls our no-op.

> Note on remotes: at plan time `origin` and `upstream` both point to `h0x91b/dev-3.0.git`. For the isolation workflow to work as written, `origin` should be your own fork and `upstream` the original repo. Fix with e.g. `git remote set-url origin <your-fork-url>` before pushing.

## Verification
- `bun run lint` — must pass (proves no orphaned symbols / unused params after gutting).
- `bun run test` — full suite green end-to-end (not just the analytics file; component tests assert against sibling files).
- Manual/behavioral: launch the app (`bun run dev`), exercise it (create a task, move it, launch an agent, change a setting), and confirm via a network monitor / devtools that **no requests go to `google-analytics.com` or `api.ipify.org`**. Trigger a renderer error and confirm it still lands in the local log file (local logging preserved).
- Grep sanity: `rg -n "google-analytics|ipify|mp/collect" src/` returns nothing.

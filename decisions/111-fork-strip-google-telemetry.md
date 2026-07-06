# 111 — Fork: strip Google Analytics telemetry from analytics.ts

## Context
This fork (`fork/K8Gen-Dev`) must not send usage telemetry to Google. Upstream's `src/mainview/analytics.ts` reported to GA4 (Measurement Protocol) on every launch — OS, app version, screen size, user-agent, a persistent client id, usage events, error/stack fragments, and the machine's public IP (fetched from `api.ipify.org`) — with no opt-out. The fork also needs to keep merging `upstream/main` with minimal conflict.

## Investigation
All Google/telemetry code was confined to the single leaf module `analytics.ts`, but its exports (`trackEvent`, `trackPageView`, `trackAgentLaunched`, `initAnalytics`, `destroyAnalytics`, `agentNameFromId`, `registerAgents`) are called from ~50 sites across 15 renderer files. The module also does local-only error logging (`logRendererError` → local log file) that is not telemetry.

## Decision
Gut `analytics.ts` into a no-op stub that keeps every export signature, so all ~50 call sites and `main.tsx` stay byte-identical and upstream commits adding new `trackEvent(...)` calls merge cleanly (conflicts confined to this one file, resolved "keep ours"). Deleted: the GA endpoint + credentials (`GA_MEASUREMENT_ID`/`GA_API_SECRET`), the `api.ipify.org` lookup, client/session ids, and the heartbeat. Preserved: the pure `agentNameFromId`/`registerAgents` helpers and both global `error`/`unhandledrejection` listeners (now calling only `logToBackend`). Added a regression guard `src/mainview/__tests__/no-telemetry.test.ts` that fails on any `fetch(`, GA endpoint, or GA credential identifier in the module.

## Risks
`tsconfig` has `noUnusedLocals`/`noUnusedParameters`, so orphaned helpers were removed and unused params `_`-prefixed to keep `bun run lint` green. A future upstream merge could reintroduce telemetry into the stub; the guard test is the backstop (and must itself be re-checked if a legitimate non-telemetry `fetch` is ever added here). This diverges from upstream intentionally — expect a recurring "keep ours" resolution on `analytics.ts`.

## Alternatives considered
- **Delete the module + all call sites** — rejected: touches 15 high-churn files, so every upstream edit and every new `trackEvent` becomes a merge conflict.
- **Runtime settings toggle (`telemetryDisabled`)** — rejected: keeps GA code and creds in the tree (opposite of the goal) and touches more files (types, both settings loaders, UI, every entry point).
- **Comment the code out** — rejected: fails `noUnusedLocals` lint and would ship GA credentials in comments.

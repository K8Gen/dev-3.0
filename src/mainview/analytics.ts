// Telemetry removed in fork/K8Gen-Dev — see decisions/111.
// Upstream shipped a usage-analytics client here. In this fork all of it — the
// analytics POST, the public-IP geolocation lookup, the client/session ids, and
// the heartbeat — has been stripped, and the credentials removed. The
// exports are kept as no-ops so the ~50 upstream call sites stay byte-identical
// and future `git merge upstream/main` conflicts stay confined to this one file.
//
// Deliberately preserved: local renderer error logging (logRendererError → local
// log file, no network) via the global error / unhandledrejection listeners, and
// the pure agent-name helpers that callers depend on.

import type { CodingAgent } from "../shared/types";
import { api } from "./rpc";

// Agents registered by the app (App.tsx) so callers like `agentNameFromId` can
// resolve a human-readable agent name by id without threading the list around.
let knownAgents: CodingAgent[] = [];

let errorTrackingSetup = false;

/** Register the current agent list so agent names can be resolved by id. */
export function registerAgents(agents: CodingAgent[]): void {
	knownAgents = agents;
}

/** Resolve an agent's display name from its id, "unknown" if not found/null. */
export function agentNameFromId(agentId: string | null | undefined): string {
	if (!agentId) return "unknown";
	return knownAgents.find((a) => a.id === agentId)?.name ?? "unknown";
}

/**
 * Initialize analytics. Telemetry is removed in this fork, so this only wires
 * up local error logging. The `appVersion` argument is kept for call-site
 * compatibility with upstream (`main.tsx`) but is intentionally unused.
 */
export function initAnalytics(_appVersion: string): void {
	setupErrorTracking();
}

/** No-op (telemetry removed). Kept for call-site compatibility. */
export function destroyAnalytics(): void {}

/**
 * No-op (telemetry removed). Screen state is intentionally NOT preserved: its
 * only upstream consumers were the heartbeat and the GA page_view payload, both
 * of which are gone — so there is no remaining consumer to track it for.
 */
export function trackPageView(_screenName: string): void {}

/** No-op (telemetry removed). Kept for call-site compatibility. */
export function trackAgentLaunched(
	_agents: CodingAgent[],
	_agentId: string | null,
	_configId: string | null,
): void {}

/** No-op (telemetry removed). Kept for call-site compatibility. */
export function trackEvent(
	_name: string,
	_params?: Record<string, string | number | boolean>,
): void {}

// ── Local error logging (NOT telemetry — writes to a local log file only) ──

/** Send an error description to the backend for local log-file persistence. */
function logToBackend(description: string, source: "error" | "unhandledrejection"): void {
	api.request.logRendererError({ description, source }).catch(() => {});
}

/** Extract just the filename from a URL or path. */
function extractFilename(raw: string): string {
	if (!raw) return "unknown";
	try {
		return raw.split("/").pop() || raw;
	} catch {
		return raw;
	}
}

/** Extract the first meaningful stack frame (skip the error message line). */
function extractStackLine(stack: string | undefined): string {
	if (!stack) return "no stack";
	const lines = stack.split("\n");
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].trim();
		if (line) return line;
	}
	return "no stack";
}

function setupErrorTracking(): void {
	if (errorTrackingSetup) return;
	errorTrackingSetup = true;

	window.addEventListener("error", (event) => {
		const file = extractFilename(event.filename);
		const description = `${event.message} at ${file}:${event.lineno}:${event.colno}`;
		logToBackend(description, "error");
	});

	window.addEventListener("unhandledrejection", (event) => {
		const reason = event.reason;
		const isError = reason instanceof Error;
		const message = isError ? reason.message : String(reason);
		const stackLine = isError ? extractStackLine(reason.stack) : "no stack";
		const description = `Unhandled rejection: ${message} | ${stackLine}`;
		logToBackend(description, "unhandledrejection");
	});
}

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Polyfill PromiseRejectionEvent for happy-dom (not natively available)
if (typeof globalThis.PromiseRejectionEvent === "undefined") {
	(globalThis as any).PromiseRejectionEvent = class PromiseRejectionEvent extends Event {
		reason: unknown;
		promise: Promise<unknown>;
		constructor(type: string, init: { reason: unknown; promise: Promise<unknown> }) {
			super(type, { cancelable: true });
			this.reason = init.reason;
			this.promise = init.promise;
		}
	};
}

vi.mock("../rpc", () => ({
	api: {
		request: {
			logRendererError: vi.fn().mockResolvedValue(undefined),
		},
	},
}));

// Spy on fetch — telemetry is removed in this fork, so it must NEVER be called.
globalThis.fetch = vi.fn().mockResolvedValue(undefined) as unknown as typeof fetch;

import {
	initAnalytics,
	destroyAnalytics,
	trackAgentLaunched,
	trackEvent,
	trackPageView,
	registerAgents,
	agentNameFromId,
} from "../analytics";
import type { CodingAgent } from "../../shared/types";

const fetchMock = () => fetch as unknown as ReturnType<typeof vi.fn>;

describe("no telemetry (fork/K8Gen-Dev)", () => {
	beforeEach(() => {
		fetchMock().mockClear();
		initAnalytics("1.0.0");
	});

	afterEach(() => {
		destroyAnalytics();
	});

	it("initAnalytics performs no network request", () => {
		expect(fetch).not.toHaveBeenCalled();
	});

	it("trackEvent is a no-op and never calls fetch", () => {
		trackEvent("task_created", { source: "test" });
		expect(fetch).not.toHaveBeenCalled();
	});

	it("trackPageView is a no-op and never calls fetch", () => {
		trackPageView("dashboard");
		expect(fetch).not.toHaveBeenCalled();
	});

	it("trackAgentLaunched is a no-op and never calls fetch", () => {
		const agents: CodingAgent[] = [
			{ id: "builtin-claude", name: "Claude", baseCommand: "claude", configurations: [] },
		];
		trackAgentLaunched(agents, "builtin-claude", null);
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe("registerAgents / agentNameFromId (pure helpers, preserved)", () => {
	it("resolves a registered agent's display name by id", () => {
		registerAgents([
			{ id: "builtin-claude", name: "Claude", baseCommand: "claude", configurations: [] },
			{ id: "builtin-codex", name: "Codex", baseCommand: "codex", configurations: [] },
		]);
		expect(agentNameFromId("builtin-codex")).toBe("Codex");
	});

	it("returns 'unknown' for null / undefined / unregistered ids", () => {
		registerAgents([]);
		expect(agentNameFromId(null)).toBe("unknown");
		expect(agentNameFromId(undefined)).toBe("unknown");
		expect(agentNameFromId("nope")).toBe("unknown");
	});
});

describe("local error logging (preserved — no network)", () => {
	let logRendererError: ReturnType<typeof vi.fn>;

	beforeEach(async () => {
		const rpcMod = await import("../rpc");
		logRendererError = rpcMod.api.request.logRendererError as ReturnType<typeof vi.fn>;
		logRendererError.mockClear();
		fetchMock().mockClear();
		initAnalytics("1.0.0"); // idempotent — registers the global listeners once
	});

	afterEach(() => {
		destroyAnalytics();
	});

	it("global 'error' events are logged locally and never hit the network", () => {
		const evt: any = new Event("error");
		evt.message = "boom";
		evt.filename = "views://mainview/assets/index-abc123.js";
		evt.lineno = 42;
		evt.colno = 7;
		window.dispatchEvent(evt);

		expect(logRendererError).toHaveBeenCalledWith(
			expect.objectContaining({
				description: expect.stringContaining("boom"),
				source: "error",
			}),
		);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("'unhandledrejection' (Error reason) is logged locally and never hits the network", () => {
		const event = new PromiseRejectionEvent("unhandledrejection", {
			reason: new Error('RPC "getBranchStatus" timed out (120 000 ms)'),
			promise: Promise.resolve(),
		});
		window.dispatchEvent(event);

		expect(logRendererError).toHaveBeenCalledWith(
			expect.objectContaining({
				description: expect.stringContaining("getBranchStatus"),
				source: "unhandledrejection",
			}),
		);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("'unhandledrejection' (non-Error string reason) is logged locally and never hits the network", () => {
		const event = new PromiseRejectionEvent("unhandledrejection", {
			reason: "some string error",
			promise: Promise.resolve(),
		});
		window.dispatchEvent(event);

		expect(logRendererError).toHaveBeenCalledWith(
			expect.objectContaining({
				description: expect.stringContaining("some string error"),
				source: "unhandledrejection",
			}),
		);
		expect(fetch).not.toHaveBeenCalled();
	});
});

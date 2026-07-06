import { describe, it, expect } from "vitest";
// Vite `?raw` import — yields analytics.ts's source as a string (typed via
// vite/client). Used instead of fs because import.meta.url is an http:// URL
// under the vite/happy-dom test environment, not a file:// path.
import analyticsSource from "../analytics.ts?raw";

// Regression guard for the fork's telemetry removal (see decisions/111).
//
// analytics.ts was gutted into a no-op stub. Because tsconfig's noUnusedLocals
// cannot catch telemetry code that a future `git merge upstream/main` drags back
// into the stub, this test reads the module as text and fails loudly if any
// network call or Google Analytics identifier reappears. If a legitimate
// non-telemetry `fetch` is ever needed here, update this guard deliberately in
// the same change.

describe("analytics.ts telemetry guard", () => {
	it("contains no network call (any fetch())", () => {
		expect(analyticsSource).not.toMatch(/fetch\s*\(/);
	});

	it("contains no known telemetry endpoints", () => {
		expect(analyticsSource).not.toMatch(/google-analytics|ipify|mp\/collect/i);
	});

	it("contains no GA credential identifiers or measurement id", () => {
		expect(analyticsSource).not.toMatch(/GA_MEASUREMENT_ID|GA_API_SECRET|api_secret|G-[A-Z0-9]{8,}/);
	});
});

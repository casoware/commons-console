import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	// Vite devtools broadcast server logs from every test to all connected tabs.
	// Isolate browser console assertions when sharing a development server.
	workers: process.env.E2E_BASE_URL ? undefined : 1,
	testMatch: "**/*.e2e.ts",
	use: { baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:3000" },
	webServer: process.env.E2E_BASE_URL ? undefined : {
		command: "bun run dev",
		env: { REALTIME_TRANSPORTS: "sse,websocket" },
		url: "http://127.0.0.1:3000",
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
	},
});

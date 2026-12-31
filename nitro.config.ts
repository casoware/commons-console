import { defineConfig } from "nitro/config";
export default defineConfig({ features: { websocket: true }, serverDir: "./server", routeRules: { "/pwa-offline-sw.js": { headers: { "cache-control": "no-cache" } } } });

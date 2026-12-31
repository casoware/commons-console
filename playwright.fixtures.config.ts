import {defineConfig} from "@playwright/test"

export default defineConfig({
 testDir:"./fixtures/browser/e2e",
 testMatch:"**/*.e2e.ts",
 workers:1,
 timeout:60000,
 expect:{timeout:15000},
 use:{baseURL:"http://127.0.0.1:3011"},
 webServer:{
  command:"node scripts/browser-fixture.mjs",
  url:"http://127.0.0.1:3011",
  reuseExistingServer:false,
  timeout:120000,
  gracefulShutdown:{signal:"SIGTERM",timeout:10000}
 }
})

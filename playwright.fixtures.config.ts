import {defineConfig} from "@playwright/test"

// A run has its own database beside the one in DATABASE_URL, which
// scripts/browser-fixture.mjs makes and removes, so nothing that other tests
// left shows up in it. The workers read this file again with the changed value.
const port=process.env.FIXTURES_PORT||"3011"
const origin=`http://127.0.0.1:${port}`
const database=new URL(process.env.DATABASE_URL??"postgresql://starter:starter@localhost:5432/starter")
const suffix=`_fixtures_${port}`
if(!database.pathname.endsWith(suffix))database.pathname+=suffix
for(const name of ["DATABASE_URL","PGBOSS_DATABASE_URL","E2E_DATABASE_URL"])process.env[name]=database.toString()

export default defineConfig({
 testDir:"./fixtures/browser/e2e",
 testMatch:"**/*.e2e.ts",
 workers:1,
 timeout:60000,
 expect:{timeout:15000},
 use:{baseURL:origin},
 webServer:{
  command:"node scripts/browser-fixture.mjs",
  url:origin,
  reuseExistingServer:false,
  timeout:120000,
  gracefulShutdown:{signal:"SIGTERM",timeout:10000}
 }
})

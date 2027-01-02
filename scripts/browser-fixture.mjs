// Run integration examples in their own temporary Vite root. These routes and
// server functions never enter the application route tree or deployment.
import {spawn} from "node:child_process"
import {cp, mkdir, mkdtemp, readdir, rm, symlink} from "node:fs/promises"
import {join, resolve} from "node:path"
import {once} from "node:events"
import pg from "pg"

const port=process.env.FIXTURES_PORT||"3011"
// playwright.fixtures.config.ts gives the run this database of its own.
const url=new URL(process.env.DATABASE_URL??"")
const name=url.pathname.slice(1)
if(!name.endsWith(`_fixtures_${port}`))throw new Error("Start the browser fixtures with bun run test:fixtures")
const main=new URL(url)
main.pathname=`/${name.slice(0,-`_fixtures_${port}`.length)}`
async function database(...statements){
 const client=new pg.Client({connectionString:main.toString()})
 await client.connect()
 try{for(const statement of statements)await client.query(statement)}finally{await client.end()}
}
const quoted=pg.escapeIdentifier(name)
const drop=`drop database if exists ${quoted} with (force)`

await mkdir(".tanstack",{recursive:true})
const root=await mkdtemp(".tanstack/browser-")
try {
 await database(drop,`create database ${quoted}`)
 for(const task of ["db:migrate","jobs:migrate"]){
 const [code]=await once(spawn("bun",["run",task],{stdio:"inherit"}),"exit")
 if(code!==0)throw new Error(`${task} failed`)
 }
 for(const path of ["src","server","vite.config.ts","nitro.config.ts","tsr.config.json","tsconfig.json","package.json","scripts/vite-client-disconnect.ts"]){
 await cp(path,join(root,path),{recursive:true})
 }
 await cp("fixtures/projects",join(root,"src/features/projects"),{recursive:true})
 await symlink(resolve("node_modules"),join(root,"node_modules"),"dir")
 const files="fixtures/browser/overlay"
 for(const file of await readdir(files,{recursive:true})){
 if(!file.endsWith(".fixture"))continue
 await cp(join(files,file),join(root,file.slice(0,-8)))
 }
 const child=spawn("bun",["run","dev","--port",port,"--strictPort"],{
 cwd:root,stdio:"inherit",env:{...process.env,APP_BASE_URL:`http://127.0.0.1:${port}`,REALTIME_TRANSPORTS:"sse,websocket"}
 })
 const stop=()=>child.kill("SIGTERM")
 process.once("SIGTERM",stop)
 process.once("SIGINT",stop)
 const [code]=await once(child,"exit")
 if(code)process.exitCode=code
} finally{
 await rm(root,{recursive:true,force:true})
 await database(drop)
}

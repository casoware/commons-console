// Run integration examples in their own temporary Vite root. These routes and
// server functions never enter the application route tree or deployment.
import {spawn} from "node:child_process"
import {cp, mkdir, mkdtemp, readdir, rm, symlink} from "node:fs/promises"
import {join, resolve} from "node:path"
import {once} from "node:events"

await mkdir(".tanstack",{recursive:true})
const root=await mkdtemp(".tanstack/browser-")
try {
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
 const child=spawn("bun",["run","dev","--port","3011","--strictPort"],{
 cwd:root,stdio:"inherit",env:{...process.env,APP_BASE_URL:"http://127.0.0.1:3011",REALTIME_TRANSPORTS:"sse,websocket"}
 })
 const stop=()=>child.kill("SIGTERM")
 process.once("SIGTERM",stop)
 process.once("SIGINT",stop)
 const [code]=await once(child,"exit")
 if(code)process.exitCode=code
} finally{
 await rm(root,{recursive:true,force:true})
}

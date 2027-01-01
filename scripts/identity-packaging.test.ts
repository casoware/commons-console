import {readFile,readdir} from 'node:fs/promises';
import {expect,test} from 'vitest';
test('authorization: application source, packaged assets, retained distribution and catalog agree',async()=>{
 const base='capabilities/authorization',compiled=JSON.parse(await readFile(`${base}/add-on.json`,'utf8')),manifest=JSON.parse(await readFile(`${base}/.add-on/info.json`,'utf8'));
 const runtime=(await readdir('src/integrations/authorization')).filter(file=>!file.endsWith('.test.ts')).map(file=>`src/integrations/authorization/${file}`);
 const paths=[`${base}/CAPABILITY.md`,...runtime,...(await readdir(`${base}/test`)).filter(file=>file!=='clean-install.json').map(file=>`${base}/test/${file}`)];
 for(const path of paths){const source=await readFile(path,'utf8');expect(await readFile(`${base}/.add-on/assets/${path}`,'utf8')).toBe(source);expect(compiled.files[path]).toBe(source);}
 const catalog=JSON.parse(await readFile('capabilities/catalog.json','utf8')).capabilities.find((entry:{id:string})=>entry.id==='authorization');expect(catalog.defaultInstalled).toBe(false);expect(catalog.requires).toEqual([]);expect(manifest.dependsOn).toEqual(['better-auth','drizzle']);
 for(const path of runtime)expect(await readFile(path,'utf8')).not.toMatch(/from ["'][^"']*integrations\/(?!authorization\/)/);
});

import {execFileSync} from 'node:child_process';
import {rm} from 'node:fs/promises';
const output='capabilities/authorization/test/.node-contract.mjs';
try{
 execFileSync('node',['-e',"if(process.versions.node.split('.')[0]!== '26')throw new Error('Node 26 required');console.log('Node '+process.version)"],{stdio:'inherit'});
 execFileSync(process.execPath,['build','capabilities/authorization/test/contract.ts','--target=node','--define','process.env.NODE_ENV=process.env.NODE_ENV',`--outfile=${output}`],{stdio:'inherit'});
 execFileSync('node',[output],{stdio:'inherit',env:process.env});
}finally{await rm(output,{force:true});}

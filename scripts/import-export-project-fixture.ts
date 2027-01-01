import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import pg from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {PgBoss} from 'pg-boss';
import {trackFixturePool} from './import-export-fixture-pool';
assert(process.env.DATABASE_URL);const admin=new pg.Pool({connectionString:process.env.DATABASE_URL});const name=`project_transfer_${randomUUID().replaceAll('-','')}`;const url=new URL(process.env.DATABASE_URL);url.pathname=`/${name}`;
process.env.DATABASE_URL=url.toString();process.env.PGBOSS_DATABASE_URL=url.toString();process.env.BETTER_AUTH_SECRET=`fixture-only-${randomUUID()}`;process.env.APP_BASE_URL='http://127.0.0.1:3100';
const pool=new pg.Pool({connectionString:url.toString()});const closePool=trackFixturePool(pool);const migrationBoss=new PgBoss({connectionString:url.toString(),migrate:true});
const workingDirectory=process.cwd();
const root=await mkdtemp(join(tmpdir(),'csv-project-'));
let cleanup:(()=>Promise<void>)|undefined;
try {
 await admin.query(`CREATE DATABASE "${name}"`);await migrate(drizzle(pool),{migrationsFolder:'drizzle'});await migrationBoss.start();await migrationBoss.stop();
 await mkdir(join(root,'private'),{mode:0o700});process.chdir(root);
 const {applicationTransfers}=await import('../fixtures/projects/transfers.server');const {db}=await import('../src/db');const closeAppPool=trackFixturePool(db.$client);const {stopJobsClient}=await import('../src/integrations/jobs/client.server');
 cleanup=async()=>{const rows=await pool.query('select id,status from import_export_transfer');for(const row of rows.rows){if(!['succeeded','failed','cancelled'].includes(row.status))await pool.query("update import_export_transfer set status='cancelled' where id=$1",[row.id]);await applicationTransfers.purgeTransferArtifacts([row.id],{execute:true});}await stopJobsClient();await closeAppPool();};
 const owner=`project-owner-${randomUUID()}`;const other=`project-other-${randomUUID()}`;
 await pool.query('INSERT INTO "user"(id,name,email) VALUES($1,$1,$1||\'@example.test\'),($2,$2,$2||\'@example.test\')',[owner,other]);
 await pool.query('INSERT INTO project(id,owner_id,name,description) VALUES($1,$2,$3,NULL),($4,$5,\'private-other\',\'secret\')',[randomUUID(),owner,'Personal, "quoted"',randomUUID(),other]);
 const ctx={requesterId:owner,scope:{kind:'user' as const,id:owner}};
 const execute=(id:string)=>applicationTransfers.run(id);
 const exported=await applicationTransfers.requestExport(ctx,{definition:'projects',idempotencyKey:'project-export'});await execute(exported.id);const download=await applicationTransfers.getExportDownload(ctx,exported.id);const csv=download.toString();assert.equal(csv,'name,description\r\n"Personal, ""quoted""",\r\n');assert(!csv.includes('private-other'));
 const imported=await applicationTransfers.stageImport(ctx,{definition:'projects',body:Readable.from([Buffer.from(csv)])});await applicationTransfers.startImport(ctx,{transferId:imported.id,idempotencyKey:'project-import'});await execute(imported.id);assert.equal((await applicationTransfers.getTransfer(ctx,imported.id)).status,'succeeded');assert.equal((await pool.query('select * from project where owner_id=$1',[owner])).rowCount,2);assert.equal((await pool.query('select * from project where owner_id=$1',[other])).rowCount,1);assert.equal((await pool.query('select * from audit_event')).rowCount,1);
 const zero=await applicationTransfers.stageImport(ctx,{definition:'projects',body:Readable.from([Buffer.from('name,description\r\n')])});await applicationTransfers.startImport(ctx,{transferId:zero.id,idempotencyKey:'project-zero'});await execute(zero.id);assert.equal((await applicationTransfers.getTransfer(ctx,zero.id)).rowCount,0);assert.equal((await pool.query('select * from audit_event')).rowCount,1);
 await pool.query("insert into project(id,owner_id,name,description) values($1,$2,'lf-description',$3),($4,$2,'cr-description',$5)",[randomUUID(),owner,'line1\nline2',randomUUID(),'line1\rline2']);const multilineExport=await applicationTransfers.requestExport(ctx,{definition:'projects',idempotencyKey:'multiline-projects'});await execute(multilineExport.id);const multilineBytes=await applicationTransfers.getExportDownload(ctx,multilineExport.id);const multilineCSV=multilineBytes.toString();const multilineRows=parse(multilineCSV) as string[][];assert.equal(multilineRows.length,5);assert.equal(multilineRows.find(row=>row[0]==='lf-description')?.[1],'line1\nline2');assert.equal(multilineRows.find(row=>row[0]==='cr-description')?.[1],'line1\rline2');const multilineImport=await applicationTransfers.stageImport(ctx,{definition:'projects',body:Readable.from([Buffer.from(multilineCSV)])});await applicationTransfers.startImport(ctx,{transferId:multilineImport.id,idempotencyKey:'multiline-roundtrip'});await execute(multilineImport.id);assert.equal((await applicationTransfers.getTransfer(ctx,multilineImport.id)).rowCount,4);assert.equal((await pool.query("select count(*)::integer as count from project where owner_id=$1 and description=$2",[owner,'line1\nline2'])).rows[0].count,2);assert.equal((await pool.query("select count(*)::integer as count from project where owner_id=$1 and description=$2",[owner,'line1\rline2'])).rows[0].count,2);console.info('Real Projects lone LF/CR descriptions export quoted and reimport exactly with four logical rows');
 // More than one export page shares the exact PostgreSQL microsecond; adjacent microseconds and UUID ties delimit the snapshot.
 await pool.query("insert into project(id,owner_id,name,description,created_at,updated_at) select ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,'micro-'||lpad(i::text,3,'0'),null,'2026-01-01T00:00:00.123456Z'::timestamptz,now() from generate_series(1,205) i",[owner]);
 await pool.query("insert into project(id,owner_id,name,description,created_at,updated_at) values('00000000-0000-4000-8000-000000000000',$1,'micro-before',null,'2026-01-01T00:00:00.123455Z',now()),('00000000-0000-4000-8000-000000000206',$1,'micro-after',null,'2026-01-01T00:00:00.123457Z',now())",[owner]);
 assert.equal((await pool.query("select count(*)::integer as count from project where owner_id=$1 and to_char(created_at,'US')='123456'",[owner])).rows[0].count,205);
 const paginated=await applicationTransfers.requestExport(ctx,{definition:'projects',idempotencyKey:'microsecond-pagination'});await execute(paginated.id);const paginatedBytes=await applicationTransfers.getExportDownload(ctx,paginated.id);const content=paginatedBytes.toString();const actual=(parse(content) as string[][]).slice(1).map(row=>row[0]);const expected=(await pool.query('select name from project where owner_id=$1 order by created_at asc,id asc',[owner])).rows.map(row=>row.name);assert.deepEqual(actual,expected);const micro=actual.filter(name=>name.startsWith('micro-'));assert.equal(micro.length,207);assert.equal(new Set(micro).size,207);console.info('Project export preserves 205 same-microsecond UUID ties and adjacent timestamp boundaries across 100-row pages, with exact complete ordered output');
 console.info('Real personal Projects CSV round-trip: quoted name/null description, fresh IDs/current owner, other owner excluded, atomic Audit and zero-row no mutations passed');
} finally {await cleanup?.();process.chdir(workingDirectory);await rm(root,{recursive:true,force:true});await migrationBoss.stop({graceful:false});try{await closePool();await admin.query(`DROP DATABASE IF EXISTS "${name}"`);}finally{await admin.end();}}

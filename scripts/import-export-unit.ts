import { mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTransferStorage } from '../src/integrations/import-export/artifacts.server';
import { PrivateFileError } from '../src/lib/private-files.server';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parseImport,exportCsv,spreadsheetSafe } from '../src/integrations/import-export/csv.server';
import { transferConfig } from '../src/integrations/import-export/config.server';
const config=transferConfig({});const schema=z.object({name:z.string().trim().min(1),description:z.string()});
assert.deepEqual(parseImport(Buffer.from('\ufeffname,description\r\n"one","line\n""two"""\r\n'),['name','description'],schema,config),[{name:'one',description:'line\n"two"'}]);
assert.deepEqual(parseImport(Buffer.from('name,description\n'),['name','description'],schema,config),[]);
for(const value of ['name,name\na,b','name,description\n\n','name,description\n"unterminated','name,description\na,b,c'])assert.throws(()=>parseImport(Buffer.from(value),['name','description'],schema,config));
assert.throws(()=>parseImport(Buffer.from([0xff]),['name','description'],schema,config));
for(const value of ['=x','+x','-x','@x','\tx','\rx','\nx','  =x','＝x','＋x','－x','＠x'])assert.equal(spreadsheetSafe(value),"'"+value);
assert.equal(exportCsv([[-2,'-2',null]],['a','b','c'],config).toString(),"a,b,c\r\n-2,'-2,\r\n");
console.info('Independent CSV format, UTF8, validation and formula vectors passed');

const root = await mkdtemp(join(tmpdir(), 'csv-unit-'));
try {
 const storage = createTransferStorage(root);
 const key = storage.createKey('transfer-sources');
 const data = Buffer.from('name,description\n');
 await storage.putObject(key, data);
 assert.equal((await stat(join(root, key))).mode & 0o777, 0o600);
 await assert.rejects(storage.putObject(key, data), PrivateFileError);
 await assert.rejects(storage.getObject('../' + key), PrivateFileError);
 await assert.rejects(storage.deleteObject('../' + key), PrivateFileError);
 const alias = storage.createKey('transfer-exports');
 await symlink(join(root, key), join(root, alias));
 await assert.rejects(storage.getObject(alias), PrivateFileError);
 const controller = new AbortController();
 const {body} = await storage.getObject(key, {signal: controller.signal});
 controller.abort();
 assert(body.destroyed);
 await assert.rejects(storage.getObject(key, {signal: controller.signal}), PrivateFileError);
 await storage.deleteObject(key);
 await storage.deleteObject(key);
 console.info('Private file isolation, exclusive writes, cancellation and scoped cleanup passed');
} finally {
 await rm(root, {recursive: true, force: true});
}

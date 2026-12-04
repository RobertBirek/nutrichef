import { DatabaseSync } from "node:sqlite";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { decryptRecoveryPayload, recoveryEnvelope, recoverySchemaVariant, recoveryAssert, recoveryBytes, recoveryDigest, recoveryTablesFor, verifyRecovery } from "../public/recovery.mjs";

import { testBinding } from "../tests/database.mjs";

const project=dirname(dirname(fileURLToPath(import.meta.url)));

class RecoveryStageError extends Error {}

export async function recoveryStage(label, operation) {
  try { return await operation(); }
  catch (error) {
    if(error instanceof RecoveryStageError) throw error;
    throw new RecoveryStageError("Błąd odtworzenia — "+label+".");
  }
}

export async function restoreInMemory(bundle) {
  const manifest=await verifyRecovery(bundle);
  recoveryAssert(manifest.status==="logically-complete" && manifest.includesHealth===true &&
    manifest.scope==="single-account" && manifest.consistency==="single-d1-batch","Kopia nie jest pełna w zakresie konta.");
  const definitions=recoveryTablesFor(manifest.schemaVariant ?? "base");
  const db=new DatabaseSync(":memory:");
  try {
    await recoveryStage("zgodność schematu",async()=>{
      const dir=resolve(project,"drizzle");
      const names=(await readdir(dir)).filter(name=>/^000[0-4]_.*\.sql$/.test(name)).sort();
      recoveryAssert(names.length===5,"Brak zaufanego schematu 5.");
      for(const name of names) db.exec(await readFile(resolve(dir,name),"utf8"));
      if(["hydration-0005","medications-0006"].includes(manifest.schemaVariant))
        db.exec(await readFile(resolve(project,"drizzle/0005_nutrichef_hydration.sql"),"utf8"));
      if(manifest.schemaVariant==="medications-0006")
        db.exec(await readFile(resolve(project,"drizzle/0006_nutrichef_medications.sql"),"utf8"));
      const schema=db.prepare("SELECT name,tbl_name,type,sql FROM sqlite_master WHERE tbl_name IN ("+
        Object.keys(definitions).map(()=>"?").join(",")+") AND sql IS NOT NULL AND type IN ('table','index') ORDER BY type,name")
        .all(...Object.keys(definitions));
      recoveryAssert(JSON.stringify(schema)===JSON.stringify(bundle.schema),"Struktura tabel lub indeksów nie odpowiada zaufanemu wariantowi.");
    });
    db.exec("BEGIN");
    try {
      for(const [name,{columns}] of Object.entries(definitions)) {
        const keys=Object.keys(columns);
        const insert=db.prepare("INSERT INTO "+name+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")");
        for(const row of bundle.tables[name]) insert.run(...keys.map(key=>row[key]));
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new Error("Konflikt kluczy lub typów w izolowanej bazie.",{cause:error});
    }
    recoveryAssert(db.prepare("PRAGMA integrity_check").get().integrity_check==="ok" &&
      db.prepare("PRAGMA foreign_key_check").all().length===0,"SQLite zgłasza błąd integralności.");
    for(const [name,{columns,key}] of Object.entries(definitions)) {
      const rows=db.prepare("SELECT "+Object.keys(columns).join(",")+" FROM "+name+" ORDER BY "+key.join(",")).all();
      recoveryAssert(rows.length===manifest.tables[name].count &&
        await recoveryDigest(recoveryBytes(rows))===manifest.tables[name].sha256,"Odtworzone dane różnią się od kopii.");
    }
    return db;
  } catch(error) {
    db.close();
    throw error;
  }
}

export async function smokeRecovery(db,bundle) {
  const {default:worker}=await import("../dist/server/index.js");
  const env=testBinding(db);
  for(const [name,args] of [["health_check",{}],["get_registry",{collection:"recipes",limit:1}],
    ["get_week",bundle.tables.nutrichef_weeks[0]?{week:bundle.tables.nutrichef_weeks[0].week}:{}],["get_history",{}]]) {
    const response=await worker.fetch(new Request("https://nutrichef.local/mcp",{
      method:"POST",headers:{"Content-Type":"application/json","oai-authenticated-user-id":bundle.owner},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})
    }),env);
    const reply=await response.json();
    recoveryAssert(response.ok && reply.result?.structuredContent && !reply.result.isError,"Niepowodzenie odczytu MCP.");
  }
}

async function main() {
  const [, , filename,...extra]=process.argv;
  recoveryAssert(filename && !extra.length,"Użycie: node scripts/recovery-restore.mjs <zaszyfrowana-kopia.json>");
  recoveryAssert(process.stdin.isTTY,"Uruchom w lokalnym terminalu. Hasło nie jest argumentem ani zmienną środowiskową.");
  const input=await recoveryStage("odczyt pliku",async()=>{
    recoveryAssert((await stat(filename)).size<16*1024*1024,"Plik przekracza limit weryfikacji.");
    return readFile(filename,"utf8");
  });
  const envelope=await recoveryStage("format archiwum",()=>{
    const parsed=JSON.parse(input);
    recoveryEnvelope(parsed);
    return parsed;
  });
  const silent=new Writable({write(_chunk,_encoding,callback){callback();}});
  const prompt=createInterface({input:process.stdin,output:silent,terminal:true});
  process.stderr.write("Hasło kopii (ukryte): ");
  let password;
  try { password=await prompt.question(""); }
  finally { prompt.close(); process.stderr.write("\n"); }
  const bundle=await recoveryStage("odszyfrowanie",()=>decryptRecoveryPayload(envelope,password));
  await recoveryStage("zgodność schematu",()=>recoveryAssert(
    recoverySchemaVariant(bundle?.manifest?.schemaSha256),"Nieznany schemat kopii."));
  await recoveryStage("integralność",()=>verifyRecovery(bundle));
  const db=await recoveryStage("odtworzenie SQLite",()=>restoreInMemory(bundle));
  try { await recoveryStage("test MCP",()=>smokeRecovery(db,bundle)); } finally { db.close(); }
  const {id,manifestSha256,tables}=bundle.manifest;
  console.log(JSON.stringify({id,manifestSha256,status:"restore-verified",target:"isolated-memory",mcp:"passed",checkedAt:new Date().toISOString(),
    counts:Object.fromEntries(Object.entries(tables).map(([name,value])=>[name,value.count]))},null,2));
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  main().catch(error=>{console.error(error instanceof RecoveryStageError ? error.message : "Uruchom skrypt w lokalnym terminalu i podaj ścieżkę do jednej kopii.");process.exitCode=1;});
}

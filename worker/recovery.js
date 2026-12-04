const recoveryTableLimit=1024*1024;
const recoveryRowLimit=5000;

function recoverySchemaQuery(db) {
  return db.prepare("SELECT name, tbl_name, type, sql FROM sqlite_master WHERE tbl_name GLOB 'nutrichef_*' "+
    "AND sql IS NOT NULL AND type IN ('table','index','trigger','view') ORDER BY type,name").bind();
}

async function readRecoverySchema(result) {
  check(result?.success!==false && Array.isArray(result?.results),"Nie można odczytać schematu kopii.");
  const schema=result.results.map(({name,tbl_name,type,sql})=>({name,tbl_name,type,sql}));
  const hash=await recoveryDigest(recoveryBytes(schema));
  return {schema,hash,variant:recoverySchemaVariant(hash)};
}

async function exportRecovery(db,user,includeHealth) {
  const startedAt=new Date().toISOString();
  const detected=await readRecoverySchema(await recoverySchemaQuery(db).all());
  check(detected.variant,"Schemat produkcyjny nie odpowiada zakresowi formatu kopii.");
  const definitions=recoveryTablesFor(detected.variant);
  const names=Object.keys(definitions);
  const values=names.map(name=>{
    const {columns,key}=definitions[name];
    const fields=Object.keys(columns);
    const select=fields.join(",");
    const order=key.join(",");
    const size=fields.map(field=>"COALESCE(length(CAST("+field+" AS BLOB)),0)").join("+");
    const scoped=" FROM "+name+" WHERE user_id=?";
    const stats="SELECT COUNT(*) AS count,COALESCE(SUM("+size+"),0) AS bytes"+scoped;
    return [
      db.prepare(stats).bind(user),
      db.prepare("SELECT "+select+scoped+" AND EXISTS (SELECT 1 FROM ("+stats+
        ") WHERE count<=? AND bytes<=?) ORDER BY "+order).bind(user,user,recoveryRowLimit,recoveryTableLimit)
    ];
  });
  // The initial read selects statements. The batch validates the same schema and captures the rows atomically.
  const [schemaResult,...results]=await db.batch([recoverySchemaQuery(db),...values.flat()]);
  const {schema,hash,variant}=await readRecoverySchema(schemaResult);
  check(hash===detected.hash,"Schemat zmienił się podczas tworzenia kopii.");
  const tables={}, summaries={};
  let dataBytes=0;
  for(const [index,name] of names.entries()) {
    const stats=results[index*2], data=results[index*2+1], totals=stats?.results?.[0];
    check(stats?.success!==false && data?.success!==false && totals && totals.count<=recoveryRowLimit &&
      totals.bytes<=recoveryTableLimit && data?.results?.length===totals.count,
      "Kopia przekracza limit odczytu lub jest niekompletna. Nie utworzono pliku.");
    // Normalize property order, without reserializing the original SQLite TEXT values.
    let rows=data.results.map(row=>Object.fromEntries(Object.keys(definitions[name].columns).map(key=>[key,row[key]])));
    recoveryCheckRows(name,rows,user);
    const actualBytes=rows.reduce((sum,row)=>sum+Object.values(row).reduce((total,value)=>
      total+(value===null?0:recoveryEncoder.encode(String(value)).length),0),0);
    check(actualBytes===totals.bytes,"Niezgodny rozmiar odczytanych wartości. Nie utworzono pliku.");
    if (!includeHealth) {
      if(name==="nutrichef_registry") rows=rows.map(row=>{
        const state=JSON.parse(row.state);
        delete state.logs;
        return {...row,state:JSON.stringify(state)};
      });
      if(name==="nutrichef_history") rows=rows.filter(row=>!JSON.parse(row.changes).some(([path])=>path[0]==="logs"));
      if(name==="nutrichef_plan_runs" || name.startsWith("nutrichef_hydration") || name.startsWith("nutrichef_medications")) rows=[];
    }
    tables[name]=rows;
    const bytes=recoveryBytes(rows);
    dataBytes+=bytes.length;
    summaries[name]={count:rows.length,bytes:bytes.length,sha256:await recoveryDigest(bytes)};
  }
  check(dataBytes<=recoveryLimit,"Kopia przekracza limit pliku.");
  const fields={
    format:"nutrichef-logical-backup",formatVersion:1,schemaVersion:5,schemaVariant:variant,appVersion:"2.43.2",
    id:crypto.randomUUID(),sourceSha:recoverySourceSha,startedAt,finishedAt:new Date().toISOString(),
    scope:"single-account",includesHealth:includeHealth,ownerSha256:await recoveryDigest(recoveryBytes(user)),
    consistency:"single-d1-batch",status:includeHealth?"logically-complete":"incomplete",
    restoreTest:"unverified",schemaSha256:hash,tables:summaries,dataBytes,
    files:await recoveryFiles(tables),
    exclusions:["other-accounts","platform-management","secrets","browser-local-cache","source-assets-by-sha",
      ...(!includeHealth?["monitoring-and-its-history","transient-planning-runs",...(variant!=="base"?["hydration-and-its-history"]:[]),...(variant==="medications-0006"?["medications-and-their-history"]:[])]:[])]
  };
  return {owner:user,schema,tables,manifest:{...fields,manifestSha256:await recoveryDigest(recoveryBytes(fields))}};
}

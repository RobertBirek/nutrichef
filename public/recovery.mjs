const recoveryEncoder = new TextEncoder();
const recoveryDecoder = new TextDecoder("utf-8",{fatal:true});
export const recoveryLimit = 8 * 1024 * 1024;
export const recoveryTables = {
  nutrichef_weeks: {key:["user_id","week"],columns:{user_id:"text",week:"text",revision:"integer",state:"text"}},
  nutrichef_registry: {key:["user_id"],columns:{user_id:"text",revision:"integer",state:"text"}},
  nutrichef_history: {key:["id"],columns:{id:"integer",user_id:"text",week:"text",title:"text",
    changes:"text",at:"text",undone:"integer"}},
  nutrichef_recipe_versions: {key:["user_id","recipe_id","revision"],columns:{user_id:"text",recipe_id:"text",
    revision:"integer",state:"text",archived_at:"text"}},
  nutrichef_plan_runs: {key:["user_id","id"],columns:{user_id:"text",id:"text",week:"text",week_revision:"integer",
    registry_revision:"integer",state:"text",expires_at:"integer",commit_key:"nullable-text"}}
};

const recoveryHydrationTables = {
  nutrichef_hydration_revision: {key:["user_id"],columns:{user_id:"text",revision:"integer"}},
  nutrichef_hydration: {key:["user_id","kind","id"],columns:{user_id:"text",kind:"text",id:"text",day:"text",state:"text"}},
  nutrichef_hydration_events: {key:["user_id","id"],columns:{user_id:"text",id:"text",revision:"integer",
    request:"text",changes:"text",undone:"integer"}}
};

const recoveryMedicationTables = {
  nutrichef_medications_revision: {key:["user_id"],columns:{user_id:"text",revision:"integer"}},
  nutrichef_medications: {key:["user_id","kind","id"],columns:{user_id:"text",kind:"text",id:"text",day:"text",state:"text"}},
  nutrichef_medications_events: {key:["user_id","id"],columns:{user_id:"text",id:"text",revision:"integer",
    request:"text",changes:"text",undone:"integer"}}
};

// Hashes of the ordered SQLite schema metadata from trusted SQL files.
const recoverySchemaHashes = {
  "40a82c50bc8a55e1e915a48509789f5f56358a62c4f36551e64d273d6fee81ea":"base",
  "3248645dc4df0eb206bb9a2e385800a187cd7927d9b6519e6ed6309f535e6dfa":"hydration-0005",
  "f33315774a0f4806e82b737313391ff31c8545bfed06b000b68b7624668c67c7":"medications-0006"
};

export function recoverySchemaVariant(hash) {
  return Object.hasOwn(recoverySchemaHashes,hash) ? recoverySchemaHashes[hash] : null;
}

export function recoveryTablesFor(variant) {
  recoveryAssert(["base","hydration-0005","medications-0006"].includes(variant),"Nieznany schemat kopii.");
  return variant==="base" ? recoveryTables : {...recoveryTables,...recoveryHydrationTables,...(variant==="medications-0006"?recoveryMedicationTables:{})};
}

export const recoveryBytes = value=>recoveryEncoder.encode(JSON.stringify(value));

export async function recoveryDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export function recoveryAssert(condition,message) {
  if(!condition) throw new Error(message);
}

export function recoveryCheckRows(name,rows,owner) {
  const shape=(recoveryTables[name] ?? recoveryHydrationTables[name] ?? recoveryMedicationTables[name]).columns, columns=Object.keys(shape);
  recoveryAssert(Array.isArray(rows),"Nieprawidłowa tabela kopii.");
  for(const row of rows) {
    recoveryAssert(row && row.user_id===owner && Object.keys(row).join()===columns.join(),
      "Nieoczekiwane kolumny lub różni właściciele.");
    for(const [column,type] of Object.entries(shape)) {
      const value=row[column];
      recoveryAssert(type==="integer" ? Number.isSafeInteger(value) :
        typeof value==="string" || (type==="nullable-text" && value===null),"Niezgodny typ danych kopii.");
      if(column==="state" || column==="changes") JSON.parse(value);
    }
  }
}

export function recoveryBase64(bytes) {
  let chunks="";
  for(let offset=0;offset<bytes.length;offset+=8192)
    chunks+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(chunks);
}

export function recoveryUnbase64(value) {
  return Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
}

export async function recoveryFiles(tables) {
  const photos=new Map();
  function scan(value,location) {
    if(typeof value==="string" && value.startsWith("data:image/")) {
      const match=/^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
      recoveryAssert(match,"Nieznany format załącznika.");
      const bytes=recoveryUnbase64(match[1]);
      recoveryAssert(bytes.length>=12 && String.fromCharCode(...bytes.subarray(0,4))==="RIFF" &&
        String.fromCharCode(...bytes.subarray(8,12))==="WEBP","Nieprawidłowy nagłówek załącznika WebP.");
      if(!photos.has(value)) photos.set(value,{bytes,locations:[]});
      photos.get(value).locations.push(location);
    } else if(value && typeof value==="object") {
      for(const [key,item] of Object.entries(value)) scan(item,[...location,key]);
    }
  }
  for(const [table,rows] of Object.entries(tables)) rows.forEach((row,index)=>{
    for(const column of ["state","changes"]) if(row[column]) scan(JSON.parse(row[column]),[table,index,column]);
  });
  return Promise.all([...photos.values()].map(async ({bytes,locations})=>({
    type:"image/webp",storage:"inline-d1",bytes:bytes.length,sha256:await recoveryDigest(bytes),locations
  })));
}

export async function verifyRecovery(bundle) {
  const m=bundle?.manifest;
  recoveryAssert(m?.format==="nutrichef-logical-backup" && m.formatVersion===1 && m.schemaVersion===5 &&
    ["2.41.3","2.41.4","2.42.1","2.43.0","2.43.1","2.43.2","2.43.3"].includes(m.appVersion) && /^[0-9a-f]{40}$/.test(m.sourceSha) &&
    typeof bundle.owner==="string" && bundle.owner.length>0 && Array.isArray(bundle.schema),
    "Nieobsługiwany format, schemat lub brak identyfikacji źródeł.");
  const {manifestSha256,...fields}=m;
  recoveryAssert(await recoveryDigest(recoveryBytes(fields))===manifestSha256,"Niezgodna suma manifestu.");
  recoveryAssert(await recoveryDigest(recoveryBytes(bundle.owner))===m.ownerSha256,"Niezgodny właściciel kopii.");
  recoveryAssert(await recoveryDigest(recoveryBytes(bundle.schema))===m.schemaSha256,"Niezgodna suma schematu.");
  const variant=recoverySchemaVariant(m.schemaSha256);
  recoveryAssert(m.appVersion==="2.41.3" ? variant==="base" && m.schemaVariant===undefined :
    variant!==null && m.schemaVariant===variant && (variant!=="medications-0006" || ["2.43.0","2.43.1","2.43.2","2.43.3"].includes(m.appVersion)),"Nieznany schemat kopii.");
  const definitions=recoveryTablesFor(variant);
  recoveryAssert(Object.keys(bundle.tables??{}).sort().join()===Object.keys(definitions).sort().join() &&
    Object.keys(m.tables??{}).sort().join()===Object.keys(definitions).sort().join(),"Brak wymaganych tabel.");
  let size=0;
  for(const name of Object.keys(definitions)) {
    const rows=bundle.tables[name], meta=m.tables[name];
    recoveryCheckRows(name,rows,bundle.owner);
    const bytes=recoveryBytes(rows);
    size+=bytes.length;
    recoveryAssert(meta.count===rows.length && meta.bytes===bytes.length &&
      meta.sha256===await recoveryDigest(bytes),"Niezgodna liczba rekordów, rozmiar lub suma tabeli.");
  }
  recoveryAssert(size===m.dataBytes && size<=recoveryLimit && JSON.stringify(await recoveryFiles(bundle.tables))===JSON.stringify(m.files),
    "Niezgodny rozmiar danych lub manifest załączników.");
  return m;
}

const recoveryRounds=600000;

async function recoveryKey(password,salt,usage) {
  recoveryAssert(typeof password==="string" && password.length>=16,"Hasło kopii musi mieć co najmniej 16 znaków.");
  const input=await crypto.subtle.importKey("raw",recoveryEncoder.encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:recoveryRounds,hash:"SHA-256"},input,
    {name:"AES-GCM",length:256},false,[usage]);
}

export async function encryptRecovery(bundle,password) {
  await verifyRecovery(bundle);
  const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  const header={format:"nutrichef-recovery-encrypted",version:1,salt:recoveryBase64(salt),iv:recoveryBase64(iv)};
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:recoveryBytes(header)},
    await recoveryKey(password,salt,"encrypt"),recoveryBytes(bundle));
  return {...header,ciphertext:recoveryBase64(new Uint8Array(cipher))};
}

export function recoveryEnvelope(envelope) {
  recoveryAssert(envelope?.format==="nutrichef-recovery-encrypted" && envelope.version===1 &&
    typeof envelope.ciphertext==="string" && envelope.ciphertext.length<16*1024*1024,"Nieobsługiwana lub za duża kopia.");
  const {format,version,salt,iv,ciphertext}=envelope;
  const nonce=recoveryUnbase64(iv), keySalt=recoveryUnbase64(salt);
  recoveryAssert(nonce.length===12 && keySalt.length===16,"Nieprawidłowy nagłówek kryptograficzny.");
  return {format,version,salt,iv,ciphertext,nonce,keySalt};
}

export async function decryptRecoveryPayload(envelope,password) {
  const {format,version,salt,iv,ciphertext,nonce,keySalt}=recoveryEnvelope(envelope);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:nonce,additionalData:recoveryBytes({format,version,salt,iv})},
    await recoveryKey(password,keySalt,"decrypt"),recoveryUnbase64(ciphertext));
  return JSON.parse(recoveryDecoder.decode(plain));
}

export async function decryptRecovery(envelope,password) {
  const bundle=await decryptRecoveryPayload(envelope,password);
  await verifyRecovery(bundle);
  return bundle;
}

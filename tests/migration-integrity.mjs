// Test-only verifier. The manifest is a reviewed historical contract, never regenerated here.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const defaults = {
  drizzleDir: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  manifestPath: fileURLToPath(new URL("./fixtures/migration-integrity-v1.json", import.meta.url))
};
const names = ["0000_nutrichef_weeks","0001_nutrichef_registry","0002_nutrichef_history","0003_nutrichef_plan_runs","0004_nutrichef_recipe_versions","0005_nutrichef_hydration","0006_nutrichef_medications"];
const paths = names.map(name => name + ".sql");
const journalPath = "meta/_journal.json";
const hex = (s,n) => typeof s === "string" && s.length === n && /^[0-9a-f]+$/.test(s);
const hash = data => createHash("sha256").update(data).digest("hex");
const keys = (value,expected) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  isDeepStrictEqual(Object.keys(value).sort(),[...expected].sort());
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function loadManifest(path) {
  let m;
  try {
    if (!lstatSync(path).isFile()) fail("MANIFEST_INVALID");
    m = JSON.parse(readFileSync(path,"utf8"));
  } catch (e) {
    fail(e.code === "ENOENT" ? "MANIFEST_MISSING" : "MANIFEST_INVALID");
  }
  if (!keys(m,["schemaVersion","sources","migrations","journal"]) || m.schemaVersion !== 1 ||
      !Array.isArray(m.sources) || m.sources.length !== 3 ||
      !Array.isArray(m.migrations) || m.migrations.length !== paths.length ||
      !keys(m.journal,["path","sha256","value"]) || m.journal.path !== journalPath || !hex(m.journal.sha256,64))
    fail("MANIFEST_INVALID");
  const stages = [[2,"2.41.4",5],[7,"2.42.1",6],[8,"2.43.3",7]];
  for (const [i,s] of m.sources.entries()) {
    if (!keys(s,["issue","version","commit","tree","journalSha256","entryCount"]) ||
        !isDeepStrictEqual([s.issue,s.version,s.entryCount],stages[i]) ||
        !hex(s.commit,40) || !hex(s.tree,40) || !hex(s.journalSha256,64)) fail("MANIFEST_INVALID");
  }
  for (const [i,f] of m.migrations.entries()) {
    if (!keys(f,["path","sha256","sourceIssue"]) || f.path !== paths[i] ||
        !hex(f.sha256,64) || f.sourceIssue !== (i < 5 ? 2 : i === 5 ? 7 : 8)) fail("MANIFEST_INVALID");
  }
  const j = m.journal.value;
  if (!keys(j,["version","dialect","entries"]) || j.version !== "7" || j.dialect !== "sqlite" ||
      !Array.isArray(j.entries) || j.entries.length !== names.length ||
      m.journal.sha256 !== m.sources[2].journalSha256) fail("MANIFEST_INVALID");
  for (const [i,e] of j.entries.entries()) {
    if (!keys(e,["idx","version","when","tag","breakpoints"]) || e.idx !== i ||
        e.version !== "6" || !Number.isSafeInteger(e.when) || e.tag !== names[i] ||
        e.breakpoints !== true) fail("MANIFEST_INVALID");
  }
  return m;
}
export function verifyMigrationIntegrity({drizzleDir = defaults.drizzleDir,manifestPath = defaults.manifestPath} = {}) {
  const m = loadManifest(manifestPath);
  const files = [];
  const directories = [];
  function walk(dir,prefix="") {
    for (const name of readdirSync(dir)) {
      const rel = prefix + name;
      const full = join(dir,name);
      const st = lstatSync(full);
      if (st.isDirectory()) { directories.push(rel); walk(full,rel+"/"); }
      else if (st.isFile()) files.push(rel);
      else fail("MIGRATION_UNSAFE_ENTRY");
    }
  }
  try {
    if (!lstatSync(drizzleDir).isDirectory()) fail("MIGRATION_UNSAFE_ENTRY");
    walk(drizzleDir);
  } catch (e) {
    if (e.code === "MIGRATION_UNSAFE_ENTRY") throw e;
    fail("MIGRATION_FILE_SET");
  }
  if (!isDeepStrictEqual(files.sort(),[...paths,journalPath].sort()) ||
      !isDeepStrictEqual(directories.sort(),["meta"])) fail("MIGRATION_FILE_SET");
  for (const f of m.migrations) {
    if (hash(readFileSync(join(drizzleDir,f.path))) !== f.sha256) fail("MIGRATION_HASH");
  }
  const raw = readFileSync(join(drizzleDir,journalPath));
  let j;
  try { j = JSON.parse(raw.toString("utf8")); } catch { fail("JOURNAL_ENTRIES"); }
  if (!isDeepStrictEqual(j,m.journal.value)) fail("JOURNAL_ENTRIES");
  if (hash(raw) !== m.journal.sha256) fail("JOURNAL_HASH");
  return { migrations: m.migrations.length, journalEntries: j.entries.length };
}

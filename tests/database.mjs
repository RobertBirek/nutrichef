import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const migrations = ["0000_nutrichef_weeks.sql", "0001_nutrichef_registry.sql"];

export function testDatabase(beforeUpgrade = () => {}, sqlite = new DatabaseSync(":memory:")) {
  sqlite.exec(readFileSync(new URL("../drizzle/" + migrations[0], import.meta.url), "utf8"));
  beforeUpgrade(sqlite);
  sqlite.exec(readFileSync(new URL("../drizzle/" + migrations[1], import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../drizzle/0002_nutrichef_history.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../drizzle/0003_nutrichef_plan_runs.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../drizzle/0004_nutrichef_recipe_versions.sql", import.meta.url), "utf8"));
  return testBinding(sqlite);
}

export function testBinding(sqlite, betweenStatements=()=>{}) {
  return { DB: { async batch(statements) {
    sqlite.exec("BEGIN");
    try { const results = statements.map((s,index) => {const result=s.execute(); betweenStatements(index); return result;}); sqlite.exec("COMMIT"); return results; }
    catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  }, prepare(sql) {
    const statement = sqlite.prepare(sql);
    return { bind(...values) {
      return {
        execute() {
          if (/^SELECT\b/i.test(sql)) return {results:statement.all(...values)};
          return {meta:statement.run(...values)};
        },
        async all() { return {results:statement.all(...values)}; },
        async first() { return statement.get(...values); },
        async run() { return { meta: statement.run(...values) }; }
      };
    } };
  } } };
}

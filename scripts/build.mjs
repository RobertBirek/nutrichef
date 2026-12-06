import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";

const types = {
  "manifest.webmanifest":"application/manifest+json",
  "sw.js":"text/javascript; charset=utf-8",
  "offline.html":"text/html; charset=utf-8",
  "offline.js":"text/javascript; charset=utf-8",
  "index.html": "text/html; charset=utf-8",
  "style.css": "text/css; charset=utf-8",
  "medications.js":"text/javascript; charset=utf-8",
  "hydration.js": "text/javascript; charset=utf-8",
  "app.js": "text/javascript; charset=utf-8",
  "recipe-pagination.js": "text/javascript; charset=utf-8",
  "domain.js": "text/javascript; charset=utf-8",
  "recovery.mjs": "text/javascript; charset=utf-8",
  "receipt-scan.mjs": "text/javascript; charset=utf-8",
  "icons.js": "text/javascript; charset=utf-8",
  "icons.LICENSE.txt": "text/plain; charset=utf-8",
  "views.js": "text/javascript; charset=utf-8",
  "recipes.js": "text/javascript; charset=utf-8"
};
const assets = Object.fromEntries(await Promise.all(
  Object.entries(types).map(async ([file, type]) => [
    "/" + file, { type, body: await readFile("public/" + file, "utf8") }
  ])
));
for(const [file,type] of [["app-icon.png","image/png"],["app-icon-192.png","image/png"],["recipe-illustrations.webp","image/webp"],["chlebki-twarogowe.webp","image/webp"]]) {
  assets["/"+file]={binary:true,type,body:(await readFile("public/"+file)).toString("base64")};
}
for (const file of await (await import("node:fs/promises")).readdir("public/ocr")) {
  const binary = /\.(wasm|gz)$/.test(file);
  const bytes = await readFile("public/ocr/" + file);
  assets["/ocr/" + file] = {binary, type: file.endsWith(".wasm") ? "application/wasm" : binary ? "application/octet-stream" : file.endsWith(".js") ? "text/javascript" : "text/plain", body: bytes.toString(binary ? "base64" : "utf8")};
}
const recipes = assets["/recipes.js"].body.replace(/^export const recipes/, "const recipes");
const server = await readFile("worker/index.js", "utf8");
const registry = await readFile("worker/registry.js", "utf8");
const domain = assets["/domain.js"].body.replace(/^export /gm, "");
await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");
const recoverySourceSha = execFileSync("git", ["rev-parse","HEAD"], {encoding:"utf8"}).trim();
const recovery = assets["/recovery.mjs"].body.replace(/^export /gm, "");
await writeFile("dist/server/index.js", ["const recoverySourceSha = "+JSON.stringify(recoverySourceSha)+";", recovery,"const assets = " + JSON.stringify(assets) + ";", recipes, domain, server, registry, await readFile("worker/workflows.js","utf8"), await readFile("worker/planning.js","utf8"), await readFile("worker/backup.js","utf8"), await readFile("worker/recovery.js","utf8"), await readFile("worker/hydration.js","utf8"), await readFile("worker/medications.js","utf8")].join("\n"));

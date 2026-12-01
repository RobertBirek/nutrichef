import { createServer } from "node:http";
import worker from "../dist/server/index.js";
import { testDatabase } from "./database.mjs";

const db = testDatabase();
const mobile = '<!doctype html><meta charset="utf-8"><title>NutriChef · 390 px</title><body style="margin:12px;background:#a2aab3"><iframe title="Podgląd telefonu" src="/" style="width:390px;height:780px;border:1px solid #54645b;border-radius:20px"></iframe></body>';

createServer(async (req, res) => {
  try {
    if (req.url === "/__mobile") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(mobile);
      return;
    }
    const parts = [];
    for await (const part of req) parts.push(part);
    const headers = new Headers(req.headers);
    // This identity and in-memory database exist only in the preview process.
    headers.set("oai-authenticated-user-id", "local-browser-test");
    const result = await worker.fetch(new Request("http://local.test" + req.url, {
      method: req.method, headers, body: parts.length ? Buffer.concat(parts) : undefined
    }), db);
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    res.writeHead(500).end(error.message);
  }
}).listen(Number(process.env.PORT || 4173), process.env.HOST || "127.0.0.1");

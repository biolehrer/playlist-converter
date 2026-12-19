// Lokaler Server: liefert die Seite aus und führt /api/* wie auf Vercel aus.
//   node dev-server.mjs  →  http://127.0.0.1:8000/
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT || 8000);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    const api = url.pathname.match(/^\/api\/([a-z]+)$/);
    if (api) {
      const mod = await import(`./api/${api[1]}.js`);
      const handler = mod[req.method];
      if (!handler) { res.writeHead(405).end(); return; }
      const response = await handler(new Request(url, { method: req.method, headers: req.headers }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "") || "index.html";
    const file = join(ROOT, rel.endsWith(sep) || rel === "" ? "index.html" : rel);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch (err) {
    const notFound = err.code === "ENOENT" || err.code === "ERR_MODULE_NOT_FOUND";
    res.writeHead(notFound ? 404 : 500, { "content-type": "text/plain; charset=utf-8" });
    res.end(notFound ? "Nicht gefunden" : String(err));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`→ http://127.0.0.1:${PORT}/`));

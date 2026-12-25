// test/_standins.mjs: local stand-ins for three outside services, only for the checks on GitHub (.github/workflows/full-checks.yml).
// That way those tests run without any secret key. They prove OUR side (requests, handling of answers, storage, search); they don't
// prove that Google, Didit or Vercel are up or that the live keys work. Loaded with --import; does nothing in normal test runs.
import http from "node:http"; import https from "node:https"; import { syncBuiltinESMExports } from "node:module"; import { createHash, randomUUID } from "node:crypto"; import { MockAgent, setGlobalDispatcher } from "undici";
process.env.GEMINI_API_KEY ||= "stand-in"; process.env.DIDIT_API_KEY ||= "stand-in"; process.env.DIDIT_WORKFLOW_ID ||= randomUUID(); process.env.BLOB_READ_WRITE_TOKEN ||= "vercel_blob_rw_standin_0000";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Embeddings: words that two texts share bring them close together. Good enough to test storing and searching, not the quality of Google's model.
const SMALL = new Set("a an and any are as at be by do does ever for from how in into is it its no of on or so than that the them then this to two up what with s".split(" "));
function vector(text, size) {
  const v = new Array(size).fill(0); for (const w of String(text).toLowerCase().match(/[a-z0-9]+/g) || []) if (!SMALL.has(w)) v[1 + createHash("md5").update(w.slice(0, 5)).digest().readUInt32LE(0) % (size - 1)] = 1;
  const n = Math.hypot(...v) || 1; v[0] = n * 0.9; const m = Math.hypot(...v) || 1; return v.map((x) => x / m);
}
const sessions = new Map(); const real = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url || String(input)); const body = async () => JSON.parse(typeof init.body === "string" ? init.body : await new Response(init.body ?? input.body).text());
  if (url.host === "generativelanguage.googleapis.com" && /embedContent/i.test(url.pathname)) { const b = await body(); const one = (r) => ({ values: vector((r.content?.parts || []).map((p) => p.text).join(" "), r.outputDimensionality || r.embedContentConfig?.outputDimensionality || 768) }); return json(b.requests ? { embeddings: b.requests.map(one) } : { embedding: one(b) }); }
  if (url.host === "verification.didit.me") {
    if ((init.method || "GET") === "POST") { const id = randomUUID(); sessions.set(id, { session_id: id, status: "Not Started", url: `https://verify.didit.me/session/${id}`, session_token: "x", ...(await body()) }); return json(sessions.get(id), 201); }
    const s = sessions.get(url.pathname.split("/").filter(Boolean).at(-2)); return s ? json(s) : json({ detail: "Not found." }, 404);
  }
  return real(input, init);
};

// Vercel Blob: its writing and listing address can be changed; reading goes to the store's own https address, which is answered here.
const blobs = new Map(); const HOST = "standin.private.blob.vercel-storage.com";
const show = (p, b) => ({ url: `https://${HOST}/${p}`, downloadUrl: `https://${HOST}/${p}?download=1`, pathname: p, contentType: b.type, contentDisposition: "inline", size: b.data.length, uploadedAt: b.at, etag: "e" });
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"); const l = []; for await (const c of req) l.push(c); const end = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
  if (req.method === "PUT") { const p = u.searchParams.get("pathname") || decodeURIComponent(u.pathname.slice(1)); blobs.set(p, { data: Buffer.concat(l), type: req.headers["x-content-type"] || "application/json", at: new Date().toISOString() }); return end(show(p, blobs.get(p))); }
  if (req.method === "POST") { for (const x of JSON.parse(Buffer.concat(l).toString() || "{}").urls || []) blobs.delete(new URL(x).pathname.slice(1)); return end({}); }
  end({ blobs: [...blobs].filter(([p]) => p.startsWith(u.searchParams.get("prefix") || "")).map(([p, b]) => show(p, b)), hasMore: false });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r)); server.unref(); process.env.VERCEL_BLOB_API_URL = `http://127.0.0.1:${server.address().port}`;
const agent = new MockAgent(); agent.enableNetConnect((h) => !h.startsWith(HOST)); setGlobalDispatcher(agent);
agent.get(`https://${HOST}`).intercept({ path: () => true, method: "GET" }).reply((o) => { const b = blobs.get(decodeURIComponent(o.path.split("?")[0].slice(1))); return b ? { statusCode: 200, data: b.data, responseOptions: { headers: { "content-type": b.type, "content-length": String(b.data.length), "last-modified": new Date().toUTCString(), etag: "e", "content-disposition": "inline", "cache-control": "no-store" } } } : { statusCode: 404, data: "" }; }).persist();

// S3 storage (the NAS cloud backup test writes to s3.filebase.com): sent to a real S3-compatible server (SeaweedFS) on this machine when S3_STANDIN is set. Same protocol, signatures checked.
if (process.env.S3_STANDIN) {
  const to = new URL(process.env.S3_STANDIN); const realHttps = https.request;
  https.request = function (options, ...rest) { const h = options?.hostname || options?.host; return h === "s3.filebase.com" ? http.request({ ...options, protocol: "http:", hostname: to.hostname, host: to.hostname, port: to.port, agent: undefined }, ...rest) : realHttps.call(https, options, ...rest); };
  syncBuiltinESMExports();
}

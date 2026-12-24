// src/machine/door.mjs -- the only way out for a build that may use the internet. It runs in a small container of its own, next to
// the build. The build has no other network: it can ask this door for a connection to a host on the approved list, nothing else.
// Addresses inside the customer's own network and cloud metadata addresses are refused, whatever a host name points to.
import http from "node:http"; import net from "node:net"; import dns from "node:dns/promises"; import { pathToFileURL } from "node:url";
export function inside(ip) {
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); const m = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); return m ? inside(m[1]) : !/^[23]/.test(l) || l.startsWith("2002:") || l.startsWith("2001:0:") || l.startsWith("2001::"); }
  const [a, b] = ip.split(".").map(Number); return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
}
export function door({ hosts, lan = false, via = null, look = (h) => dns.lookup(h, { all: true }), say = () => {} }) {
  const ok = new Set(hosts.map((h) => (h.includes(":") ? h : `${h}:443`).toLowerCase())); const server = http.createServer((q, r) => { r.writeHead(403).end("Only secure connections to the hosts in the pipeline file are allowed.\n"); });
  server.on("connect", async (q, s, head) => {
    s.on("error", () => {}); const at = String(q.url).toLowerCase(); const no = (why) => { say(`refused ${at}: ${why}`); s.end(`HTTP/1.1 403 Forbidden\r\nX-Reason: ${why}\r\n\r\n`); }; if (!ok.has(at)) return no("not in the hosts of the pipeline file"); const i = at.lastIndexOf(":"); const host = at.slice(0, i), port = Number(at.slice(i + 1));
    try {
      let to, first; if (via) { const u = new URL(via); to = { host: u.hostname, port: Number(u.port) || 3128 }; first = `CONNECT ${at} HTTP/1.1\r\nHost: ${at}\r\n${u.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64")}\r\n` : ""}\r\n`; }
      else { const l = await look(host); if (!l.length || (!lan && l.some((x) => inside(x.address)))) return no("an address inside your own network"); to = { host: l[0].address, port }; }
      const o = net.connect(to, () => { if (first) o.write(first); else s.write("HTTP/1.1 200 OK\r\n\r\n"); if (head.length) o.write(head); o.pipe(s); s.pipe(o); }); o.on("error", () => no("no answer")); s.on("close", () => o.destroy()); o.on("close", () => s.destroy());
    } catch { no("the host wasn't found"); }
  }); return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) door({ hosts: JSON.parse(process.env.DOOR_HOSTS || "[]"), lan: process.env.DOOR_LAN === "1", via: process.env.DOOR_VIA || null, say: (t) => console.log(t) }).listen(3128, () => console.log("open"));

// src/machine/sandbox.js -- runs commands of a project in a throwaway container. Everything in a project is treated as untrusted.
// No root, no extra rights, no container engine inside, a read-only system, its own folder, limits on time, memory, processors,
// processes and disk, and no network unless the approved pipeline file lists hosts (then only through door.mjs).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chown, lchown, readdir } from "node:fs/promises";
import path from "node:path";
/** Our own helper images, pinned to an exact content. */
export const HELPER = "docker.io/library/node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400";
const root = () => process.getuid?.() === 0; export const USER = () => (root() ? [10001, 10001] : [process.getuid(), process.getgid()]);
const small = { cmd: null };
export const engine = () => small.cmd || process.env.INAYA_CODE_ENGINE || "docker"; export const useEngine = (cmd) => { small.cmd = cmd; };

/** Runs the engine. { code, out, err }. `env` goes to the engine's own surroundings, never on the command line. */
export function tool(args, { env, onOut, onErr, signal, input, max = 32e6 } = {}) {
  return new Promise((res) => {
    const p = spawn(engine(), args, { env: { ...process.env, ...env }, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] }); const got = { out: [], err: [], n: 0 }; const take = (k, f) => (b) => { if (f) return f(b); if ((got.n += b.length) < max) got[k].push(b); }; p.stdout.on("data", take("out", onOut)); p.stderr.on("data", take("err", onErr)); if (input) { p.stdin.on("error", () => {}); input.pipe(p.stdin); }
    const halt = () => p.kill("SIGKILL"); signal?.addEventListener("abort", halt, { once: true }); p.on("error", (e) => res({ code: 127, out: "", err: e.message })); p.on("close", (code) => { signal?.removeEventListener("abort", halt); res({ code: code ?? 137, out: Buffer.concat(got.out).toString("utf8"), err: Buffer.concat(got.err).toString("utf8") }); });
  });
}
export async function ready() { const r = await tool(["version", "--format", "{{.Server.Version}}"]); if (r.code) throw new Error(`This machine needs Docker (or Podman, with INAYA_CODE_ENGINE=podman), and this user has to be allowed to use it. ${r.err.trim().split("\n")[0]}`); return r.out.trim(); }
/** Gives the folder to the user inside the container. Links are never followed. */
export async function own(dir) { if (!root()) return; const [u, g] = USER(); await chown(dir, u, g); for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) await lchown(path.join(e.parentPath, e.name), u, g); }
async function fetchImage(image, log) { if ((await tool(["image", "inspect", image])).code) { log(`getting the image ${image}\n`); const r = await tool(["pull", "-q", image]); if (r.code) throw new Error(`The image ${image} couldn't be fetched. ${r.err.trim().slice(0, 300)}`); } return (await tool(["image", "inspect", "--format", "{{.Id}}", image])).out.trim(); }

const SAFE = ["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only", "--pids-limit", "1024", "--init", "--log-driver", "none", "--ulimit", "nofile=65536:65536"];
/**
 * o = { id, label, image, script, args, env, secrets, dir, readOnly, mounts, hosts, open, minutes, memory, cpus, diskMb, lan, via, log, signal, onOut }
 * Returns { code, why } where why is "time", "stopped", "disk" or null. Always leaves nothing behind.
 */
export async function run(o) {
  const name = `inaya-${o.id}`; const net = `${name}-net`; const doorName = `${name}-door`; const log = o.log || (() => {}); const [u, g] = USER(); const end = new AbortController(); let why = null; const stop = (w) => { why ||= w; end.abort(); }; const asked = () => stop("stopped"); if (o.signal?.aborted) return { code: 137, why: "stopped" };
  const digest = await fetchImage(o.image, log); let network = ["--network", o.open ? "bridge" : "none"]; const env = { HOME: "/tmp", ...o.env }; const secrets = o.secrets || {}; let timer, watch;
  try {
    if (!o.open && o.hosts?.length) {
      await fetchImage(HELPER, log); const n = await tool(["network", "create", "--internal", ...(engine().endsWith("podman") ? [] : ["-o", "com.docker.network.bridge.gateway_mode_ipv4=isolated"]), "--label", `inaya=${o.label}`, net]); if (n.code) throw new Error(`The closed network couldn't be made (Docker 27 or newer is needed for builds that use "hosts"). ${n.err.trim().slice(0, 200)}`);
      const d = await tool(["run", "-d", "--rm", "--name", doorName, "--label", `inaya=${o.label}`, ...SAFE, "--user", "65534:65534", "--memory", "128m", "--cpus", "0.5", "-v", `${fileURLToPath(new URL("./door.mjs", import.meta.url))}:/door.mjs:ro`, "-e", "DOOR_HOSTS", "-e", "DOOR_LAN", "-e", "DOOR_VIA", "--entrypoint", "node", HELPER, "/door.mjs"].map((x) => (x === "none" ? "json-file" : x)), { env: { DOOR_HOSTS: JSON.stringify(o.hosts), DOOR_LAN: o.lan ? "1" : "", DOOR_VIA: o.via || "" } }); if (d.code) throw new Error(`The network door didn't start. ${d.err.trim().slice(0, 200)}`);
      const j = await tool(["network", "connect", "--alias", "door", net, doorName]); if (j.code) throw new Error(`The network door didn't open. ${j.err.trim().slice(0, 200)}`); for (let i = 0; !(await tool(["logs", doorName])).out.includes("open"); i++) { if (i > 40) throw new Error("The network door didn't open."); await new Promise((r) => setTimeout(r, 150)); }
      network = ["--network", net]; for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) env[k] = "http://door:3128"; env.NO_PROXY = env.no_proxy = "localhost,127.0.0.1";
    }
    const all = { ...env, ...secrets }; const args = ["run", "--rm", "--name", name, "--label", `inaya=${o.label}`, ...SAFE, ...network, "--user", `${u}:${g}`, "--memory", `${o.memory || 2048}m`, "--memory-swap", `${o.memory || 2048}m`, "--cpus", String(o.cpus || 2), "--tmpfs", "/tmp:rw,exec,nosuid,size=1g,mode=1777", "--workdir", "/work", "-v", `${o.dir}:/work${o.readOnly ? ":ro" : ""}${engine().endsWith("podman") ? (o.readOnly ? ",Z" : ":Z") : ""}`, ...(o.mounts || []).flatMap(([a, b]) => ["-v", `${a}:${b}`]), ...Object.keys(all).flatMap((k) => ["-e", k]), ...(o.entry ? ["--entrypoint", o.entry] : []), o.image, ...(o.args || [])];
    o.signal?.addEventListener("abort", asked, { once: true }); timer = setTimeout(() => stop("time"), (o.minutes || 15) * 60_000); if (!o.readOnly) watch = setInterval(async () => { const kb = await new Promise((r) => { let s = ""; const p = spawn("du", ["-skx", o.dir]); p.stdout.on("data", (b) => { s += b; }); p.on("error", () => r(0)); p.on("close", () => r(parseInt(s, 10) || 0)); }); if (kb > (o.diskMb || 10_240) * 1024) stop("disk"); }, 10_000);
    end.signal.addEventListener("abort", () => { tool(["kill", name]).catch(() => {}); }, { once: true }); const r = await tool(args, { env: all, signal: AbortSignal.any([end.signal]), onOut: o.onOut || ((b) => log(b)), onErr: (b) => log(b) }); return { code: why ? 137 : r.code, why, digest };
  } finally { clearTimeout(timer); clearInterval(watch); o.signal?.removeEventListener("abort", asked); await tool(["rm", "-f", name, doorName]); if (network[1] === net || (await tool(["network", "inspect", net])).code === 0) await tool(["network", "rm", net]); }
}
/** Whatever an earlier, interrupted start of this machine left running. */
export async function sweep(label) { const l = (await tool(["ps", "-aq", "--filter", `label=inaya=${label}`])).out.split("\n").filter(Boolean); if (l.length) await tool(["rm", "-f", ...l]); const n = (await tool(["network", "ls", "-q", "--filter", `label=inaya=${label}`])).out.split("\n").filter(Boolean); if (n.length) await tool(["network", "rm", ...n]); }

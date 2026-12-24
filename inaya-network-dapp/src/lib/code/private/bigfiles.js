// src/lib/code/private/bigfiles.js -- finds the big files a project still needs. Runs on the owner's device.
// Needed = every big file that any branch, tag or earlier version (30 days) can reach, through its whole history. If anything
// can't be read, this stops with an error: "not sure" is never treated as "not needed".
import { getObject, openVersion, readHead } from "./client.js";
import { aliasFor, PrivateError } from "./core.js";
import { GitObjects, lfsPointer } from "./gitread.js";

export const LOOK_MAX = 250 * 1024 * 1024;
export async function lookForBigFiles(call, ring, repoId, { seen, trust, onProgress } = {}) {
  const head = await readHead(call, ring, repoId, seen, trust); const { versions } = await call("versions", { repoId }); const all = [head.manifest];
  for (const v of versions) try { all.push(await openVersion(call, ring, repoId, v.gen)); } catch (e) { if (!(e instanceof PrivateError) || e.status || e.code === "NOT_FOUND") throw e; } // damaged: nobody can go back to it
  const packs = new Map(all.flatMap((m) => m.packs).map((p) => [p.id, p])); const total = [...packs.values()].reduce((n, p) => n + p.size, 0); if (total > LOOK_MAX) throw new PrivateError("This project's history is too big to look through in a browser.", "TOO_BIG");
  const git = new GitObjects(); let got = 0; for (const p of packs.values()) { const b = new Uint8Array(p.size); let at = 0; await getObject(call, ring, repoId, { id: p.id }, (x) => { b.set(x, at); at += x.length; got += x.length; onProgress?.(got / total); }); await git.addPack(b); }
  const needed = needs(git, all.flatMap((m) => Object.values(m.refs))); const names = new Set(await Promise.all([...needed].map((oid) => aliasFor(ring, repoId, oid))));
  const { files, gen, days } = await call("big.list", { repoId }); if (gen !== head.gen) throw new PrivateError("Someone saved meanwhile. Look again.", "CONFLICT");
  const unused = files.filter((f) => !names.has(f.alias)); return { gen, days, files, unused, missing: names.size - (files.length - unused.length) };
}
/** Every big file that can be reached from these tips. */
export function needs(git, tips) {
  const out = new Set(); const done = new Set(); const todo = [...new Set(tips)];
  while (todo.length) {
    const oid = todo.pop(); if (done.has(oid)) continue; done.add(oid); const { type } = git.read(oid);
    if (type === "tag" || type === "commit") { const c = git.commit(oid); todo.push(c.tree, ...c.parents); if (c.oid !== oid) todo.push(c.oid); }
    else if (type === "tree") for (const e of git.tree(oid)) { if (e.mode !== "160000") todo.push(e.oid); }
    else { const p = lfsPointer(git.blob(oid)); if (p) out.add(p.oid); }
  }
  return out;
}

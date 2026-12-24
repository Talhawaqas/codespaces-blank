// src/lib/code/private/bigServer.js -- removing big files (Git LFS) that no version of a project uses any more.
// The server can't know which ones are needed: that is written in encrypted files. So the owner's own device looks through
// the project and everything it can go back to (bigfiles.js) and sends the list. Nothing is removed at once:
//   big.list    what is stored
//   big.mark    notes that these are unused since today. A file that is sent again loses the note by itself.
//   big.remove  after 30 days, with a new list from a new look: only what was unused then and is unused now
// `gen` is the version the device looked at. If someone saved meanwhile, it has to look again. Not possible with an access code.
export const IDLE_DAYS = 30; const DAY = 86400_000; const ALIAS = /^[0-9a-f]{64}$/;
const json = async (store, key) => { const t = await store.get(key); return t ? JSON.parse(t) : null; };
async function each(list, job) { let next = 0; await Promise.all(Array.from({ length: 12 }, async () => { while (next < list.length) await job(list[next++]); })); }

async function stored(c, r) {
  const at = `${c.root}/${r.id}`; const files = (await c.d.store.list(`${at}/l/`)).map((f) => f.key.split("/").at(-1)).filter((a) => ALIAS.test(a)); const out = [];
  await each(files, async (alias) => { const id = await c.d.store.get(`${at}/l/${alias}`); const o = id && (await json(c.d.store, `${at}/o/${id}.json`)); if (o?.done) out.push({ alias, id, o }); }); return out;
}
function asked(c, no) {
  c.needManager(); const r = c.repo(true); if (Number(c.body.gen) !== r.gen) no(409, "Someone saved meanwhile. Look again first.", "CONFLICT");
  const l = c.body.unused; if (!Array.isArray(l) || l.length > 50_000 || l.some((a) => !ALIAS.test(a))) no(400, "The list is not valid."); return { r, unused: new Set(l) };
}
/** Notes for the project page: how many wait, how much that is, and from when the first can go. */
async function note(c, r) {
  const w = (await stored(c, r)).filter((x) => x.o.idle); const idle = w.length ? { n: w.length, bytes: w.reduce((n, x) => n + x.o.size, 0), since: w.map((x) => x.o.idle).sort()[0] } : null;
  await c.d.orgs.updateOne({ _id: c._id, "code.vault.repos.id": r.id }, idle ? { $set: { "code.vault.repos.$.idle": idle } } : { $unset: { "code.vault.repos.$.idle": "" } }); return idle;
}
async function mark(c, r, x, idle) { const { idle: _, ...rest } = x.o; await c.d.store.put(`${c.root}/${r.id}/o/${x.id}.json`, JSON.stringify(idle ? { ...rest, idle } : rest)); }

export const bigActions = (dropObjects, no) => ({
  async "big.list"(c) { c.needManager(); const r = c.repo(); return { gen: r.gen, days: IDLE_DAYS, files: (await stored(c, r)).map(({ alias, o }) => ({ alias, size: o.size, idle: o.idle || null })) }; },
  async "big.mark"(c) {
    const { r, unused } = asked(c, no); await each(await stored(c, r), async (x) => { const want = unused.has(x.alias); if (want !== !!x.o.idle) await mark(c, r, x, want ? c.now : null); });
    const idle = await note(c, r); await c.log("code.private.big_files_marked", { project: r.id, files: idle?.n || 0 }); return { idle };
  },
  async "big.remove"(c) {
    const { r, unused } = asked(c, no); const { store } = c.d; let files = 0; let bytes = 0;
    for (const x of await stored(c, r)) {
      if (!x.o.idle) continue; if (!unused.has(x.alias)) { await mark(c, r, x, null); continue; } if (+c.d.now() - +new Date(x.o.idle) < IDLE_DAYS * DAY) continue;
      // First the name goes, then we look whether someone started using it at this very moment (inUseAgain does it the other way round).
      const name = `${c.root}/${r.id}/l/${x.alias}`; await store.remove([name]); if (!(await json(store, `${c.root}/${r.id}/o/${x.id}.json`))?.idle) { await store.put(name, x.id); continue; }
      await dropObjects(c, r.id, [x.id]); files++; bytes += x.o.size;
    }
    const idle = await note(c, r); await c.log("code.private.big_files_removed", { project: r.id, files, bytes }); return { files, bytes, idle };
  },
});
/** Someone sends or opens a big file that was noted as unused: it is in use. Returns false if it was removed just now. */
export async function inUseAgain(c, r, alias, o) {
  if (!o.idle) return true; const { id, dir, ...rest } = o; await mark(c, r, { id, o: rest }, null); return !!(await c.d.store.get(`${c.root}/${r.id}/l/${alias}`));
}

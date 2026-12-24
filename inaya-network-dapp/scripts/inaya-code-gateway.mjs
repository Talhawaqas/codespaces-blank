// scripts/inaya-code-gateway.mjs -- runs the Inaya Code gateway on the code server (docs/inaya-code/reserve-storage.md).
//   node scripts/inaya-code-gateway.mjs               serve
//   node scripts/inaya-code-gateway.mjs recover       new server: mark every stored repository as resting
//   node scripts/inaya-code-gateway.mjs save-engine <file>            store the engine's database dump, encrypted
//   node scripts/inaya-code-gateway.mjs load-engine <file>            fetch the latest dump back
import { createReadStream, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { createReserve, folderBackend, s3Backend } from "../src/lib/code/reserve.js";
import { createGateway } from "../src/lib/code/gateway.js";

const env = process.env;
const need = (k) => { if (!env[k]) { console.error(`${k} is not set.`); process.exit(2); } return env[k]; };
const hours = (k) => (env[k] ? Number(env[k]) * 3600e3 : undefined);
const gb = (k) => (env[k] ? Number(env[k]) * 1024 ** 3 : undefined);

const backend = env.INAYA_CODE_RESERVE_DIR
  ? folderBackend(env.INAYA_CODE_RESERVE_DIR)
  : await s3Backend({ endpoint: env.INAYA_CODE_S3_ENDPOINT || "https://s3.filebase.io", bucket: need("INAYA_CODE_S3_BUCKET"), accessKeyId: need("INAYA_CODE_S3_ACCESS_KEY"), secretAccessKey: need("INAYA_CODE_S3_SECRET_KEY") });
const reserve = createReserve({ backend, masterKey: need("INAYA_CODE_STORAGE_KEY") });

const [cmd, file] = process.argv.slice(2);
if (cmd === "save-engine" && file) {
  const h = createHash("sha256"); for await (const b of createReadStream(file)) h.update(b);
  const r = await reserve.putFile({ slug: "engine", kind: "engine", name: "database", path: file, size: statSync(file).size, sha256: h.digest("hex"), keep: 14 });
  console.log(`stored and checked: ${r.size} bytes, ${r.savedAt}`);
} else if (cmd === "load-engine" && file) {
  const r = await reserve.record("engine", "engine", "database"); if (!r) { console.error("No stored database."); process.exit(1); }
  await reserve.getToFile(r, file); console.log(`restored ${r.size} bytes from ${r.savedAt}`);
} else {
  const gw = createGateway({
    engineUrl: need("INAYA_CODE_ENGINE_URL"), publicUrl: need("INAYA_CODE_PUBLIC_URL"), repoRoot: need("INAYA_CODE_REPO_ROOT"), stateDir: need("INAYA_CODE_STATE_DIR"),
    reserve, adminKey: need("INAYA_CODE_GATEWAY_KEY"), signingKey: need("INAYA_CODE_SIGNING_KEY"),
    idleMs: hours("INAYA_CODE_IDLE_HOURS"), maxObjectBytes: gb("INAYA_CODE_MAX_FILE_GB"), defaultLimitBytes: gb("INAYA_CODE_DEFAULT_LIMIT_GB"),
    log: (m) => console.log(new Date().toISOString(), m),
  });
  if (cmd === "recover") { console.log(`${await gw.recover()} repositories will return from the reserve when they are first opened.`); process.exit(0); }
  const port = Number(env.INAYA_CODE_PORT) || 8090; const host = env.INAYA_CODE_HOST || "127.0.0.1";
  gw.start(); gw.server.listen(port, host, () => console.log(`Inaya Code gateway on ${host}:${port}`));
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { gw.stop(); process.exit(0); });
}

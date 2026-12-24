// Run by the release job in the folder with the finished installers: node scripts/release-files.mjs <folder> <version> <counter>
// Writes SHA256SUMS.txt always, and updates.json when INAYA_CODE_UPDATE_KEY (Ed25519 private key, PEM) is there.
import { createHash, createPrivateKey, createPublicKey } from "node:crypto"; import { createReadStream, readdirSync, statSync, writeFileSync } from "node:fs"; import path from "node:path";
import { openList, signList, UPDATE_KEYS } from "../src/updates.js";
const [folder, version, n] = process.argv.slice(2); const files = [];
for (const name of readdirSync(folder).filter((f) => /\.(exe|dmg|AppImage|deb)$/.test(f)).sort()) { const h = createHash("sha256"); for await (const b of createReadStream(path.join(folder, name))) h.update(b); files.push({ name, size: statSync(path.join(folder, name)).size, sha256: h.digest("hex") }); }
if (!files.length) throw new Error("There are no installers in this folder."); writeFileSync(path.join(folder, "SHA256SUMS.txt"), files.map((f) => `${f.sha256}  ${f.name}\n`).join("")); console.log(`${files.length} fingerprints written.`);
const pem = process.env.INAYA_CODE_UPDATE_KEY; if (!pem) console.log("No update key: apps are not told about this version.");
else { const key = createPrivateKey(pem); const pub = createPublicKey(key).export({ format: "jwk" }).x; if (!UPDATE_KEYS.includes(pub)) throw new Error("This key isn't one the app accepts. Nothing was signed."); const text = signList({ version, n: Number(n), date: new Date().toISOString().slice(0, 10), files }, key); openList(text); writeFileSync(path.join(folder, "updates.json"), text); console.log("Update list signed."); }

// The encryption code has one home: the website's src/lib/code/private. This copies it here; the tests fail if the copies differ.
import { copyFileSync } from "node:fs";
for (const f of ["core.js", "client.js", "trust.js", "together.js", "statements.js", "pipeline.js", "ai.js"]) copyFileSync(new URL(`../../inaya-network-dapp/src/lib/code/private/${f}`, import.meta.url), new URL(`../src/${f}`, import.meta.url));
copyFileSync(new URL("../../inaya-network-dapp/src/lib/pqc/mlkem768.js", import.meta.url), new URL("../src/mlkem768.js", import.meta.url));

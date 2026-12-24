#!/usr/bin/env node
// Started by Git LFS for big files (argument: the project's address).
import { lfsAgent } from "../src/git.js";
try { await lfsAgent(process.argv[2]); process.stdin.destroy(); } catch (e) { process.stderr.write(`inaya: ${e.message}\n`, () => process.exit(1)); }

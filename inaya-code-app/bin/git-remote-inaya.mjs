#!/usr/bin/env node
// Started by git for addresses like inaya://company/project (arguments: remote name, address).
import { remoteHelper } from "../src/git.js";
try { await remoteHelper(process.argv[3] || process.argv[2]); process.stdin.destroy(); } catch (e) { process.stderr.write(`inaya: ${e.message}\n`, () => process.exit(1)); }

// src/lib/jobs/steps.js
//
// Runs the steps of one background pass in order, inside a time budget. A step that fails doesn't stop the others. When the budget is
// used up, the steps that are left wait for the next pass, so the pass always finishes, records its result and frees its lease.

export async function runSteps(steps, { budgetMs = 35000, slowMs = 15000, label = "job", now = () => Date.now() } = {}) {
  const out = {}; const t0 = now(); const waiting = [];
  for (const [name, fn] of steps) {
    if (now() - t0 >= budgetMs) { out[name] = { skipped: "next pass" }; waiting.push(name); continue; }
    const t = now();
    try { out[name] = await fn(); } catch (e) { console.error(`${label} ${name} failed:`, e?.message); out[name] = { error: String(e?.message || e).slice(0, 200) }; }
    if (now() - t >= slowMs) console.warn(`${label} ${name} was slow: ${Math.round((now() - t) / 1000)} s`);
  }
  if (waiting.length) console.warn(`${label}: out of time, left for the next pass: ${waiting.join(", ")}`);
  return out;
}

// lib/finishLater.js -- work that may finish after the reply has gone out: a notice, an automation, a webhook, a log line.
// On Vercel the machine can be paused as soon as the reply is sent, so work nobody waits for could stop halfway.
// finishLater(promise) asks the host to keep the machine awake until it is done. Anywhere else it changes nothing.
// It never throws and never slows the reply. Work the reply depends on must be awaited, not handed to this.
export function finishLater(work) {
  const done = Promise.resolve(work).catch((err) => { console.error("finishLater: background work failed:", err?.message); });
  for (const name of ["@vercel/request-context", "@next/request-context"]) {
    try { const wait = globalThis[Symbol.for(name)]?.get?.()?.waitUntil; if (typeof wait === "function") { wait(done); break; } } catch { /* the work goes on as before */ }
  }
  return done;
}

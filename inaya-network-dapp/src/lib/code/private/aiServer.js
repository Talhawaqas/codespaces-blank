// src/lib/code/private/aiServer.js -- Inaya Code AI, server side: the switch, the monthly count, and passing a question on.
//
// This is the one place where readable text from a project reaches our server, and only because a person picked it, saw it and
// pressed Send. It goes to the AI (Google) and the answer goes back. Neither is stored or logged here: we keep numbers only.
// With the customer's own AI key, or their own AI tools, the app talks to that AI directly and nothing passes through here.
//
//   orgs.code.ai = { on, own, off: [repoId], by, at, month: "2026-12", used, people: { memberId: n } }
import { AI_QUESTIONS, MAX_TEXT, SYSTEM } from "./ai.js";
import { AI_PACK, aiPaid } from "./levels.js";

const MODEL = "gemini-3.5-flash-lite"; const MAX_ANSWER = 8192; const TIME = 50_000;
export const aiOffered = () => process.env.INAYA_CODE_AI !== "off";
const monthOf = (c) => c.now.slice(0, 7); const need = (c) => (c.space ? `This is part of ${AI_PACK.name}. ${c.manager ? "You can add it under AI, on the first page of your space." : "Ask the owner of this space to add it."}` : `This is part of ${AI_PACK.name}. ${c.manager ? "Add it in Billing > Add-ons." : "Ask your company owner to add it."}`);
const paid = (c) => aiPaid(c.record, c.d.now());

export function aiView(c) {
  if (!aiOffered()) return {}; const a = c.record?.code?.ai || {}; const now = a.month === monthOf(c);
  return { ai: { paid: paid(c), on: !!a.on && paid(c), switchedOn: !!a.on, own: a.own !== false, off: a.off || [], used: now ? a.used || 0 : 0, limit: AI_QUESTIONS, price: AI_PACK.USD, owner: c.member?.role === "owner", ...(c.manager && !c.scope ? { people: now ? a.people || {} : {} } : {}) } };
}

/** Asks Google. Answers { text, cut } or throws a plain error that never repeats any of the question. */
export async function askGoogle(prompt) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error("off"), { status: 0 });
  const { GoogleGenAI } = await import("@google/genai"); const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }); const until = Date.now() + TIME;
  for (let n = 0; ; n++) {
    const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), until - Date.now());
    try {
      const r = await ai.models.generateContent({ model: MODEL, contents: [{ role: "user", parts: [{ text: prompt }] }], config: { systemInstruction: SYSTEM, maxOutputTokens: MAX_ANSWER, thinkingConfig: { thinkingLevel: "low" }, abortSignal: stop.signal } });
      return { text: r.text || "", cut: r.candidates?.[0]?.finishReason === "MAX_TOKENS" };
    } catch (e) { if (n < 2 && [429, 500, 503].includes(e?.status) && until - Date.now() > 20_000) { await new Promise((x) => setTimeout(x, 800 * (n + 1))); continue; } throw Object.assign(new Error("ai"), { status: e?.status || 0 }); } finally { clearTimeout(timer); }
  }
}

export const aiActions = {
  /** Off until the owner turns it on. Only the owner decides this, not an admin. */
  async "ai.set"(c) {
    if (!aiOffered()) c.no(404, "Not available."); if (c.member?.role !== "owner") c.no(403, "Only the owner can change this."); const { on, own, off } = c.body; if (typeof on !== "boolean" || typeof own !== "boolean") c.no(400, "Choose on or off.");
    if (on && !paid(c)) c.no(402, need(c), "NEEDS_LEVEL"); if (!Array.isArray(off) || off.length > 200) c.no(400, "The list of projects isn't valid."); const known = new Set(c.vault.repos.map((r) => r.id)); const list = [...new Set(off)].filter((id) => known.has(id));
    await c.d.orgs.updateOne({ _id: c._id }, { $set: { "code.ai.on": on, "code.ai.own": own, "code.ai.off": list, "code.ai.by": c.email, "code.ai.at": c.now } }); await c.log(on ? "code.ai.on" : "code.ai.off", { own, projectsKeptAway: list.length }); return { saved: true };
  },
  /** One question with our AI. Counted before it is asked, so two people can't both take the last one; given back if no answer came. */
  async "ai.ask"(c) {
    if (!aiOffered()) c.no(404, "Not available."); const r = c.repo(false); const a = c.record.code?.ai || {}; if (!paid(c)) c.no(402, need(c), "NEEDS_LEVEL"); if (!a.on) c.no(403, "AI is switched off. The owner can turn it on in Inaya Code on the website.", "AI_OFF"); if ((a.off || []).includes(r.id)) c.no(403, "The owner keeps this project away from AI.", "AI_OFF");
    const { prompt } = c.body; if (typeof prompt !== "string" || !prompt.trim()) c.no(400, "Write a question first."); if (prompt.length > MAX_TEXT) c.no(413, "That is too much text for one question. Choose fewer files."); const { orgs } = c.d; const month = monthOf(c); const mine = `code.ai.people.${c.me}`;
    const more = () => orgs.updateOne({ _id: c._id, "code.ai.on": true, "code.ai.month": month, "code.ai.used": { $lt: AI_QUESTIONS } }, { $inc: { "code.ai.used": 1, [mine]: 1 } });
    let took = (await more()).matchedCount; if (!took) took = (await orgs.updateOne({ _id: c._id, "code.ai.on": true, "code.ai.month": { $ne: month } }, { $set: { "code.ai.month": month, "code.ai.used": 1, "code.ai.people": { [c.me]: 1 } } })).matchedCount; if (!took) took = (await more()).matchedCount;
    if (!took) c.no(429, `The ${AI_QUESTIONS.toLocaleString("en-US")} questions of this month are used up. They start again on the 1st. Until then you can use your own AI key in the app.`, "AI_USED_UP");
    const back = () => orgs.updateOne({ _id: c._id, "code.ai.month": month, "code.ai.used": { $gt: 0 } }, { $inc: { "code.ai.used": -1, [mine]: -1 } });
    let out; try { out = await (c.d.askAi || askGoogle)(prompt); } catch (e) { await back(); c.no(502, e.status === 429 ? "The AI is very busy right now. Your question wasn't counted. Try again in a minute." : "The AI didn't answer. Your question wasn't counted. Try again in a moment.", "AI_FAILED"); }
    if (!out.text.trim()) { await back(); c.no(502, "The AI gave no answer to this. Your question wasn't counted. Try asking it differently.", "AI_FAILED"); }
    return { text: out.text, cut: !!out.cut, left: Math.max(0, AI_QUESTIONS - (a.month === month ? (a.used || 0) + 1 : 1)) };
  },
};

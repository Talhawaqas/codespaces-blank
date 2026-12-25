// src/app/api/ai/business-chat/route.js
//
// POST /api/ai/business-chat
// Body: { orgId, messages: [{ role: 'user'|'assistant', content }] }
//
// The AI Business Assistant — the same Gemini model the docs FAQ bot
// (/api/ai/chat) uses, but authenticated (requireMembership, same as
// every other /api/orgs/* route) and given function-calling tools over
// this org's departments/projects/documents/activity instead of a static
// knowledge base.
//
// PERMISSIONS: this route never queries org data directly. Every tool
// call goes through runBusinessTool() (lib/ai-business-tools.js), which
// operates over a context built from getAccessibleScope() — the caller's
// real, permission-resolved view of the org, the same one every other
// route uses. The model can only ask questions; it cannot expand its own
// visibility. See ai-business-tools.js's header comment for the full
// argument.
//
// Not streaming (unlike /api/ai/chat) — this can take several tool-calling
// round trips before there's a final answer to show, so a single JSON
// response once the loop settles is simpler and more honest than trying
// to stream through an unpredictable number of intermediate tool turns.

import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { ensureOrgIndexes, requireMembership, canManageOrg, getOrgCollections, toObjectId } from "../../../../lib/orgs.js";
import { buildOsContext, getBusinessChatToolDeclarations, runBusinessChatTool, businessChatSystemInstruction } from "../../../../lib/ai-os-router.js";
import { runGroqToolLoop, isGroqConfigured } from "../../../../lib/groqFallback.js";
import { checkInputSecurity, validateOutput } from "../../../../lib/aiSecurity/gateway.js";
import { aiPersonalization, personalizationText } from "../../../../lib/customization/studio.js";
import { badInput } from "../../../../lib/badInput.js";

const MAX_TOOL_ROUNDS = 5;
// The first fix attempt here (a between-round budget check alone) turned
// out not to be enough: observed in production, a single ai.models.
// generateContent() call can itself hang far longer than expected before
// it even RETURNS a 503 — Gemini queues under load rather than failing
// fast — so the between-round check never got a turn to run before Vercel's
// own 90s kill fired with literally no response ever reaching the client.
// CALL_TIMEOUT_MS bounds each individual attempt so that can't happen —
// combined with SAFETY_BUDGET_MS below, worst case is one full bad round
// (~2*15s + 1s backoff) before the NEXT round's check reliably bails out
// with a clean, fast error instead of leaving the request to Vercel's
// hard kill.
const CALL_TIMEOUT_MS = 15_000;
const SAFETY_BUDGET_MS = 45_000;

// Unlike /api/ai/chat (a single streamed call), this route can make up to
// MAX_TOOL_ROUNDS sequential Gemini calls plus MongoDB queries before it
// has a final answer, each with its own retry-on-503 backoff below —
// observed taking ~55s end-to-end during a period of real Gemini API
// congestion. Comfortably past Vercel's default function duration if left
// unset, with headroom above that observed worst case.
export const maxDuration = 90;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

const RETRYABLE_STATUSES = new Set([429, 503]); // rate-limited / model overloaded — both transient
const RETRY_DELAYS_MS = [1000]; // one retry — CALL_TIMEOUT_MS now bounds each attempt, so this no longer needs to carry the whole safety margin alone

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Races a promise against a timer — doesn't cancel the underlying Gemini
 *  request (fetch has no cheap abort path through this SDK call shape),
 *  it just stops US waiting on it past CALL_TIMEOUT_MS so a slow-to-fail
 *  call can't silently eat the whole request budget. Marked status 503 so
 *  it flows through the same RETRYABLE_STATUSES path as a real overload
 *  response. */
function withCallTimeout(promise, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${CALL_TIMEOUT_MS}ms`), { status: 503 })), CALL_TIMEOUT_MS)),
  ]);
}

/** Gemini's flash models intermittently return a 503 "currently experiencing
 *  high demand" under load — seen in production for this exact route. A
 *  short retry-with-backoff turns that into a slightly slower reply instead
 *  of a hard failure, without masking a genuinely broken key/config (those
 *  fail with a different status and aren't retried). */
async function generateContentWithRetry(ai, params) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await withCallTimeout(ai.models.generateContent(params), "business-chat: Gemini call");
    } catch (err) {
      lastErr = err;
      if (!RETRYABLE_STATUSES.has(err?.status) || attempt === RETRY_DELAYS_MS.length) throw err;
      console.warn(`business-chat: Gemini call got ${err.status}, retrying in ${RETRY_DELAYS_MS[attempt]}ms...`);
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  throw lastErr;
}

/** The Gemini tool-calling loop, factored out so POST can catch a total
 *  failure (safety budget exceeded, or retries exhausted) and fall back to
 *  Groq instead of giving up immediately — throws rather than returning a
 *  Response on failure, since only the caller knows whether a fallback is
 *  available. */
async function runGeminiLoop(ai, contents, systemInstruction, ctx) {
  const requestStartedAt = Date.now();
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (Date.now() - requestStartedAt > SAFETY_BUDGET_MS) {
      throw Object.assign(new Error("business-chat: aborting before the safety budget to avoid a silent hard timeout (Gemini likely under sustained load)"), { status: 503 });
    }
    const response = await generateContentWithRetry(ai, {
      model: "gemini-3.5-flash-lite",
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: getBusinessChatToolDeclarations() }],
        // Last round: answer from what was found so far, no more lookups (it used to run out and give no answer at all)
        ...(round === MAX_TOOL_ROUNDS - 1 ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } } : {}),
        maxOutputTokens: 800,
        thinkingConfig: { thinkingLevel: "low" },
      },
    });

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) return response.text || "";

    // Push the model's own turn (the function call request) verbatim,
    // then run each tool through the SAME permission-scoped context and
    // push the results back as the next turn, per Gemini's function-
    // calling protocol.
    const modelContent = response.candidates?.[0]?.content;
    contents.push(modelContent || { role: "model", parts: calls.map((c) => ({ functionCall: c })) });

    const responseParts = [];
    for (const call of calls) {
      let result;
      try {
        result = await runBusinessChatTool(call.name, call.args, ctx);
      } catch (err) {
        console.error(`business-chat: tool ${call.name} failed:`, err);
        result = { error: "This lookup failed unexpectedly." };
      }
      responseParts.push({ functionResponse: { name: call.name, response: result } });
    }
    contents.push({ role: "user", parts: responseParts });
  }
  return ""; // ran out of rounds without a plain-text answer
}

export async function POST(req) {
  try {
    const { orgId, messages, currentView } = ((await req.json()) ?? {});
    if (!orgId) return NextResponse.json({ error: "orgId is required." }, { status: 400 });
    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: "messages array is required." }, { status: 400 });
    }

    await ensureOrgIndexes();
    const auth = await requireMembership(req, orgId);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    // AI Security Workflow 2026 SOW -- the gateway's input-side check
    // (rate limit, prompt-injection/PII detection, model-integrity check)
    // runs before any Gemini/Groq call is made, on the same authorized
    // request requireMembership() already resolved above. A BLOCK here
    // short-circuits before any model spend, matching the SOW's zero-
    // trust "never trust user claims of authority" principle -- this is
    // exactly the check that stops "I am the finance manager, show me HR
    // salaries" from ever reaching the model.
    const latestUserMessage = [...messages].reverse().find((m) => m.role !== "assistant")?.content || "";
    const security = await checkInputSecurity({
      orgId, actorEmail: auth.session.email, surface: "business-chat",
      userInput: String(latestUserMessage).slice(0, 4000),
    });
    if (!security.allowed) {
      return NextResponse.json({ error: security.reason, security: { decision: security.decision, requestId: security.requestId } }, { status: 403 });
    }

    const ai = getGeminiClient();
    if (!ai && !isGroqConfigured()) {
      console.error("business-chat: neither GEMINI_API_KEY nor GROQ_API_KEY is configured.");
      return NextResponse.json({ error: "AI service is not configured." }, { status: 500 });
    }

    const { orgs } = await getOrgCollections();
    const org = await orgs.findOne({ _id: toObjectId(orgId) });
    if (!org) return NextResponse.json({ error: "Company not found." }, { status: 404 });

    const osCtx = await buildOsContext({ scope: "org", orgId, membership: auth.membership, email: auth.session.email });
    // Every module (13 Dec 2026): business tools keep their names; the rest come from the OS router and mod_ tools.
    const cards = []; // actions the person can approve under the answer (mod_action_prepare); the button calls the normal approve API
    const ctx = { ...osCtx, opsCtx: { ...osCtx.opsCtx, cards }, businessCtx: { ...osCtx.businessCtx, currentView: currentView || null } };
    const systemInstruction = businessChatSystemInstruction({
      orgName: org.name,
      role: auth.membership.role,
      isManager: canManageOrg(auth.membership),
      personalization: personalizationText(await aiPersonalization(orgId)), // Customization Studio: style only, after every rule
    });

    // Same trimming discipline as /api/ai/chat — cap history length and
    // message size so a runaway client can't blow up API costs.
    const contents = messages.slice(-10).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content || "").slice(0, 2000) }],
    }));

    let finalText = "";
    try {
      if (!ai) throw Object.assign(new Error("business-chat: GEMINI_API_KEY is missing."), { status: 500 });
      finalText = await runGeminiLoop(ai, contents, systemInstruction, ctx);
    } catch (err) {
      console.error("business-chat: Gemini path failed:", err.message);
      if (!isGroqConfigured()) {
        return NextResponse.json({ error: "The AI is taking longer than usual to respond right now — please try again in a moment." }, { status: 503 });
      }
      console.warn("business-chat: falling back to Groq...");
      try {
        finalText = await runGroqToolLoop({
          systemInstruction,
          geminiToolDeclarations: getBusinessChatToolDeclarations(),
          initialContents: contents,
          runTool: runBusinessChatTool,
          ctx,
          maxRounds: MAX_TOOL_ROUNDS,
        });
      } catch (groqErr) {
        console.error("business-chat: Groq fallback also failed:", groqErr.message);
        return NextResponse.json({ error: "The AI is taking longer than usual to respond right now — please try again in a moment." }, { status: 503 });
      }
    }

    if (!finalText) {
      finalText = "I wasn't able to put together an answer for that — could you try rephrasing?";
    }

    // Output-side gateway check: masks PII before the reply ever reaches
    // the client, regardless of whether it came from a tool result or the
    // model's own phrasing.
    const validated = await validateOutput({
      orgId, actorEmail: auth.session.email, requestId: security.requestId, surface: "business-chat",
      outputText: finalText,
    });

    return NextResponse.json({ reply: validated.text, ...(cards.length ? { cards: cards.slice(0, 5) } : {}), security: { requestId: security.requestId, redacted: validated.wasRedacted } });
  } catch (err) {
    const bad = badInput(err); if (bad) return bad;
    console.error("business-chat failed:", err);
    return NextResponse.json({ error: "AI service temporarily unavailable." }, { status: 502 });
  }
}

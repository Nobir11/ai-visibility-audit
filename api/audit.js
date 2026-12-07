// /api/audit.js — Vercel serverless function for the AI Visibility Audit.
// Purpose: let visitors run the AI deep-dive WITHOUT their own OpenRouter key.
// Nobir's key lives only as the Vercel env var OPENROUTER_API_KEY (server-side).
// It is never sent to the browser, never logged, and never appears in any response.
// Free tier: 50 requests/day on the key, so this function guards usage and
// fails honestly (local scoring fallback on the page still works) when the
// quota is gone or every free model refuses.
//
// Deploy: put this file at api/audit.js in the Vercel project root, set
// OPENROUTER_API_KEY in Vercel Dashboard > Project > Settings > Environment
// Variables (Production), then redeploy. No paid plan needed (Hobby).

const MODELS = [
  "recursive/flint-v1.1:free",
  "liquid/lfm-3-1.7b:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
];
// Updated 2026-12-07 ~13:25: ernie-5.5-flash-preview retired from OpenRouter free list (404 on 2026-12-07) — removed. flint-v1.1 + liquid/lfm-3-1.7b verified working same day; gemma models 429ing at midday but still listed. flint first because it answers fastest.

// Best-effort guards. Serverless instances do not share memory, so these are
// per-instance, not a hard global cap. The real hard cap is OpenRouter's
// 50 free requests/day on the key; when it is hit the function says so.
let dayCount = 0;
let dayStamp = new Date().toISOString().slice(0, 10);
const ipHits = new Map(); // ip -> { count, resetAt }

function text(v, max) {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max);
}

function rateLimited(ip) {
  const now = Date.now();
  const rec = ipHits.get(ip) || { count: 0, resetAt: now + 60 * 60 * 1000 };
  if (now > rec.resetAt) { rec.count = 0; rec.resetAt = now + 60 * 60 * 1000; }
  rec.count += 1;
  ipHits.set(ip, rec);
  return rec.count > 10; // 10 deep-dives per IP per hour
}

async function callModel(key, model, prompt) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://ai-visibility-audit-growthy.vercel.app/",
        "X-Title": "AI Visibility Audit (Growthy Social)",
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content:
              "You are a blunt, practical visibility analyst. Write plain English, short sentences, no hype, no invented facts about the business. Only use the details given. If a detail is missing, say so instead of guessing it.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: 900,
        temperature: 0.7,
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error("model refused");
      err.status = r.status;
      err.detail = (data && data.error && data.error.message) || "";
      throw err;
    }
    const out = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
    if (!out || !out.trim()) throw new Error("empty reply");
    return out.trim();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "POST only." });
  }

  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return res.status(503).json({
      ok: false,
      error: "Deep-dive is not connected yet. The free score and prompts above still work.",
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  if (today !== dayStamp) { dayStamp = today; dayCount = 0; }
  if (dayCount >= 45) {
    // Keep 5/day headroom for Nobir's own tests.
    return res.status(429).json({
      ok: false,
      error: "Today's free deep-dives are used up. Try again tomorrow — your score, fixes and test prompts still work.",
    });
  }

  const ip =
    (req.headers["x-forwarded-for"] || "").toString().split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "unknown";
  if (rateLimited(ip)) {
    return res.status(429).json({
      ok: false,
      error: "Too many deep-dives from this connection this hour. Try again later.",
    });
  }

  const b = req.body || {};
  const business = text(b.business, 120);
  const website = text(b.website, 200);
  const niche = text(b.niche, 120);
  const location = text(b.location, 120);
  const offer = text(b.offer, 500);
  const competitors = Array.isArray(b.competitors)
    ? b.competitors.map((c) => text(c, 120)).filter(Boolean).slice(0, 3)
    : [];
  const weakest = Array.isArray(b.weakest)
    ? b.weakest.map((w) => text(w, 200)).filter(Boolean).slice(0, 5)
    : [];
  const score = typeof b.score === "number" ? Math.max(0, Math.min(100, b.score)) : null;

  if (!business || !offer) {
    return res.status(400).json({
      ok: false,
      error: "Business name and main offer are needed for the deep-dive.",
    });
  }

  const prompt =
    "Business: " + business + "\n" +
    (website ? "Website: " + website + "\n" : "") +
    (niche ? "Niche: " + niche + "\n" : "") +
    (location ? "Location: " + location + "\n" : "") +
    "Main offer: " + offer + "\n" +
    (competitors.length ? "Competitors AI might name instead: " + competitors.join(", ") + "\n" : "") +
    (score !== null ? "Readiness score: " + score + "/100\n" : "") +
    (weakest.length ? "Weakest signals: " + weakest.join(" | ") + "\n" : "") +
    "\nWrite exactly these sections, nothing else:\n" +
    "VERDICT: 2-3 sentences on how AI would see this offer.\n" +
    "WHY AI WOULD SKIP YOU: 3 short reasons.\n" +
    "HEADLINE: one rewritten homepage headline AI could quote.\n" +
    "FAQ: 3 questions to add to the website this week.\n" +
    "FIRST 3 MOVES: 3 steps, in order.";

  let lastStatus = 0;
  for (const model of MODELS) {
    try {
      const analysis = await callModel(key, model, prompt);
      dayCount += 1;
      return res.status(200).json({ ok: true, model, analysis });
    } catch (e) {
      lastStatus = e.status || 0;
      if (e.status === 401 || e.status === 403) {
        return res.status(503).json({
          ok: false,
          error: "Deep-dive is not connected right now. Your score, fixes and test prompts still work.",
        });
      }
      // 429 / 5xx / timeout / empty reply: try the next free model.
    }
  }

  return res.status(502).json({
    ok: false,
    error:
      lastStatus === 429
        ? "The free models are busy right now. Try again in a few minutes — your score, fixes and test prompts still work."
        : "The free models did not answer. Try again in a few minutes — your score, fixes and test prompts still work.",
  });
};

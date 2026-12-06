# AI Visibility Audit — /api/audit server function

Prepared 2026-12-02 ~18:10 Dhaka, after the live site was verified.
Live site checked 2026-12-02 12:05 UTC: https://ai-visibility-audit-growthy.vercel.app/
still asks every visitor for their own OpenRouter key
("Your OpenRouter API key", "bring your free key", FAQ "You paste your own
free OpenRouter API key"). The score, fixes, sprint and test prompts work
without a key; only the deep-dive needs one. That is the gap this closes.

## What this file is

`api/audit.js` — a Vercel serverless function. It calls OpenRouter with
Nobir's key from the server env var `OPENROUTER_API_KEY`, so the key never
reaches the browser. Model chain, same as verified 2026-12-02:
recursive/flint-v1.0:free first, then llama-3.3-70b-instruct:free,
qwen-2.5-72b-instruct:free, gemma-4-26b-a4b-it:free.
Free tier is 50 requests/day, so the function caps at 45/day (5 kept for
Nobir's own tests) and 10/hour per IP, and fails honestly when the quota
is gone instead of breaking the page.

## What it does NOT do

- It does NOT contain Nobir's key. The key he supplied via secure card on
  2026-12-02 is not in this file and must never be pasted into it.
- It does NOT change the live site by itself. The artifact's deep-dive
  call site still has to be wired to try `/api/audit` first (snippet below),
  then the project redeployed.

## Deploy steps (main agent / side chat, needs Vercel access)

1. Vercel Dashboard > project `ai-visibility-audit` > Settings >
   Environment Variables: add `OPENROUTER_API_KEY` = Nobir's OpenRouter
   free key (the one verified 2026-12-02, 50/day free), Production only.
2. Add this file to the project as `api/audit.js` (project root).
3. Redeploy (Production). Hobby plan, no payment.
4. Test: `curl -X POST https://ai-visibility-audit-growthy.vercel.app/api/audit
   -H 'Content-Type: application/json' -d '{"business":"Test Bakery","offer":"Fresh sourdough for offices in Dhaka"}'`
   Expect `{ok:true, model:..., analysis:...}`. Then test the page's
   deep-dive with no key entered: it should return the analysis.
5. If the key ever leaks or the quota is abused, rotate it at
   openrouter.ai/keys and update the env var; nothing in the page changes.

## Frontend wiring (apply to the artifact's deep-dive call site)

Try the server first; keep the visitor-key path only as fallback:

```js
async function runDeepDive(payload) {
  try {
    const r = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), // {business, website, niche, location, offer, competitors[], weakest[], score}
    });
    const d = await r.json();
    if (d.ok) return d.analysis;
    if (r.status === 429 || r.status === 503) return { error: d.error }; // show honestly, fall back to local scoring
  } catch (e) { /* fall through to visitor-key path */ }
  return runDeepDiveWithVisitorKey(payload); // existing behaviour
}
```

Then update the deep-dive copy: remove "bring your free key" / the key
input as the default path, and keep it only as the fallback note.
Do NOT claim the deep-dive is a live ChatGPT rank — the page's honest
wording ("readiness audit, not a fake score") stays.

## Honest limits

- The 45/day and per-IP caps are per serverless instance (memory does not
  share across instances), so they are best-effort; the hard cap is
  OpenRouter's 50/day. If the quota is hit, the page must say so and the
  local score/fixes/prompts keep working.
- If Vercel env var is missing, the function returns 503 with a plain
  message; the page must not break.

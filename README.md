# AI Visibility Audit

Free 2-minute audit: check whether ChatGPT, Perplexity and Gemini mention your business. Score out of 100, priority fixes and a 7-day sprint. Free, no sign-up.

**Live:** https://nobir11.github.io/ai-visibility-audit/

## What is in this repo

- `index.html` — the whole audit tool (single file, runs in the browser)
- `api/audit.js` — optional server function (Vercel/Netlify) for keyless deep-dive; needs `OPENROUTER_API_KEY` as an env var. It does NOT run on GitHub Pages.
- `api/README.md` — deploy steps for the server function

## How the deep-dive works

The audit form, 20 signals, score, fixes, sprint, test prompts, report download and lead form all run in the browser. The deep-dive calls `/api/audit` first; on static hosting (like GitHub Pages) that call fails and the visitor can run it with their own free OpenRouter key instead.

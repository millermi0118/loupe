# Loupe: project guide for Claude

Loupe culls a photo shoot, retouches faces the creator's way, and recommends covers per platform
(Instagram, TikTok, Douyin, Xiaohongshu). Two people build it together, each with their own Claude.

## Layout

- `app/`: the frontend. Plain ES modules, no build step, served as static files (Vercel).
  `js/app.js` is the UI and workflow; see README.md for every module.
- `server/`: Node backend (Render). Claude calls (`/api/select`, `/api/trends`), Supabase token
  checks, quotas, `/api/config`. Node 22+.
- `supabase/migrations/`: database schema and Row Level Security. `docs/supabase-setup.md` explains setup.

## Run and test

```bash
cd server && npm install && npm start   # app + API on http://localhost:5179
```

```bash
cd server && npm test                    # must pass before every pull request
```

Tests use a fake Anthropic client and PGlite: no network, no keys, no cost. Check UI changes in a browser
at http://localhost:5179 (desktop and phone width), in English and 简体中文.

## How we work

- Never push to `main`. Make a branch, commit, push, open a pull request; the other person reviews.
  Merging to `main` deploys automatically (Vercel for `app/`, Render for `server/`).
- Keep pull requests focused, and say in the description what was tested and what wasn't.
- Don't change the visual design or the photo-selection workflow unless the task asks for it.

## Secrets

- Never commit or paste keys: `server/.env`, `client_secret_*.json`, Anthropic or Supabase secret keys.
  `.gitignore` covers these; still check `git diff --cached` before committing.
- Each developer uses their own `server/.env` (copy `server/.env.example`) and their own Anthropic key.
  Without the `SUPABASE_*` values the app runs guest-only, which is enough for most work.
- Production settings live in Render → Environment. The page gets public values from `/api/config`.
- The repository is public.

## Conventions

- **Text shown to users** goes through `t()` / `tp()` from `app/js/i18n.js`, with a 简体中文 entry in the
  `ZH` dictionary for every new string. English text is the key.
- **Claude API:** official `@anthropic-ai/sdk`, model `claude-opus-5-5` unless told otherwise. Real Claude
  calls cost money: test with the fake client, and run a live call only with the owner's OK. If Claude
  fails, show the error and offer local-only selection; never fall back silently.
- **Database:** never edit a migration that has been applied. Add a new file in `supabase/migrations/`,
  with RLS on every new table, and extend `server/test/rls.test.js`. Migrations are applied to the live
  Supabase project only after review and with the owner's OK.
- **Privacy:** original photos never leave the browser; only small previews and measurements do.
- Leave the untracked `package-lock.json` at the repo root out of commits.

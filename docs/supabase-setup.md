# Accounts with Supabase: setup

Loupe uses Supabase for Google sign-in, saved style profiles and personalized Claude picks.
Until the three `SUPABASE_*` variables are set on the backend, Loupe runs exactly as before
(guests only, profiles saved in the browser).

## What you get

| | Guest | Signed in with Google |
|---|---|---|
| Try everything, pick photos locally | yes | yes |
| Claude selection and trends | yes, small daily quota | yes, larger daily quota |
| Profile (past edits, taste, "Your aesthetic") | this browser only | saved to the account, every device |
| Claude uses your saved aesthetic | yes (sent from the browser) | yes (read from your account by the server) |
| Learns from what you keep / remove | no | yes |

On the first Google sign-in in a browser that already has a guest profile, the profile is copied
into the account automatically. If the account already has a profile, Loupe asks before adding the
browser's extra photos. The browser copy is never deleted.

## Data and security

- Tables (`supabase/migrations/20261208000000_accounts_profiles.sql`): `profiles`, `style_preferences`
  (explicit / inferred / taste), `reference_photos` (measurements + thumbnail path), `selection_sessions`,
  `selection_feedback`, `ai_usage`, plus a private storage bucket `reference-thumbs`.
- Row Level Security on every table: a user reads and writes only rows with their own user id, and only
  their own `<user id>/` folder in the bucket. Guests (anonymous sessions) can't save anything. Logged-out
  requests get nothing.
- `selection_sessions`, `ai_usage` and learned (`inferred`) preferences are written only by the backend.
- Original photos are never stored. Reference thumbnails are the 320px JPEG previews the app already keeps.
- The backend verifies every Supabase access token (signature via the project's published keys, issuer,
  audience, expiry) before any Claude call, and counts a daily quota per user in the database.
- The secret (service-role) key and the Anthropic key exist only in the backend's environment.

`server/test/rls.test.js` applies the migration to a real Postgres (PGlite) and checks these rules:
users can't read or change each other's data, guests can't save, nobody but the backend can write
sessions, usage or learned preferences, quotas stop at the limit.

## Setup (once per Supabase project)

### 1. Supabase dashboard

1. **Project Settings → JWT Keys**: make sure the project uses **asymmetric signing keys** (ECC/RSA).
   The backend verifies tokens with the published public keys, so it needs no JWT secret.
2. **Authentication → Sign In / Providers**
   - **Google**: turn on and paste the Client ID and Client Secret from step 2.
   - **Allow anonymous sign-ins**: turn on (guest sessions for Claude).
3. **Authentication → Attack Protection → CAPTCHA** (recommended for anonymous sign-ins): enable
   Cloudflare Turnstile and paste its **secret key** there. The **site key** (public) goes in Render as
   `TURNSTILE_SITE_KEY`.
4. **Authentication → URL Configuration**
   - Site URL: `https://loupe-app-eta.vercel.app`
   - Redirect URLs: `https://loupe-app-eta.vercel.app`, `http://localhost:5179`,
     and your Vercel preview pattern, e.g. `https://loupe-app-*-loupe8.vercel.app/**`

### 2. Google Cloud console

APIs & Services → Credentials → **Create OAuth client ID** → Web application.
- Authorized JavaScript origins: `https://loupe-app-eta.vercel.app`, `http://localhost:5179`
- Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`

Paste the client ID and secret into Supabase (step 1.2). Loupe itself never sees them.

### 3. Apply the migration (only after reviewing it)

With the [Supabase CLI](https://supabase.com/docs/guides/cli), from the repo root:

```bash
supabase login
```

```bash
supabase link --project-ref <project-ref>
```

```bash
supabase db push
```

`supabase link` asks for the database password; type it yourself. Alternatively paste the migration
file into the dashboard's SQL editor and run it.

### 4. Backend environment (Render → Environment, and `server/.env` locally)

| Variable | Value | Secret? |
|---|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | no |
| `SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → publishable (or legacy `anon`) | no, safe in the browser |
| `SUPABASE_SECRET_KEY` | Project Settings → API Keys → secret (or legacy `service_role`) | **yes: Render and local `.env` only** |
| `TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key, if CAPTCHA is on | no |
| `QUOTA_SELECT_USER` / `QUOTA_SELECT_GUEST` | daily Claude selections (default 30 / 3) | no |
| `QUOTA_TRENDS_USER` / `QUOTA_TRENDS_GUEST` | daily trend lookups (default 10 / 2) | no |

The browser gets the public values from `GET /api/config`, so nothing is hard-coded in the page and each
environment is configured only on its backend. Render must run Node 22 or newer (`server/package.json`
says so; Render reads it).

## Local development

```bash
cd server && npm install && npm start
```

Open http://localhost:5179. With the `SUPABASE_*` variables in `server/.env`, sign-in works locally
(add `http://localhost:5179` to Supabase's redirect URLs). Without them, Loupe runs guest-only as before.

Tests (no network, no keys):

```bash
cd server && npm test
```

## Turning it on in production

1. Apply the migration, configure Google and URLs (above).
2. Try it locally against the project: sign in, upload past edits, check the profile appears on a second
   browser, run a selection, remove a pick, sign out.
3. Add the variables in Render and redeploy. The live site picks up accounts from `/api/config`; no
   Vercel change is needed.

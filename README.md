# Loupe

Cull, edit and cover. Loupe picks the best photos from a shoot, retouches faces the way you do, and recommends the best cover for each platform (Instagram, TikTok, Douyin, Xiaohongshu).

Built for creators (Gen Z, Gen Alpha) and the entertainment industry.

**Live prototype (Claude artifact, invite only):** https://claude.ai/artifact/U3jDFajm2Ggiphw8AfJQUB

## How it works

1. **Your look:** upload past edited photos once. Loupe learns your face retouching (skin brightness, warmth, smoothness) and your overall style, and saves the profile for next time.
2. **New shoot:** drop a whole shoot with a short brief, like "6 picks, warm film vibe, no closed eyes".
3. **Pick:** photos are grouped into scenes by capture time and GPS, near-duplicate bursts are collapsed, and every frame is scored on your taste, faces (eyes open, smile, head turn), sharpness, exposure, framing and color. Picks learn from This or That and from every pick or un-pick you make.
4. **Edit:** Match my look retouches faces only, to match your past edits: skin (brightness, warmth, smoothness) and proportions (eye and nose size relative to the face, face width, jaw, lower face), nudged toward the median of your past edits. Face shape sliders (slim face, V-line jaw, chin, eyes, nose, lips) and photo sliders handle the rest. Enlarge opens a zoomable before/after view to check detail.
5. **Cover:** each pick is reframed per app around the face (eye height, face size, UI safe zones, title space) and ranked on what that feed rewards.

The full design, including what changes for production, is in [`app/blueprint.html`](app/blueprint.html) (also linked as "How it works" in the app).

## Accounts and personalized picks

Guests can try everything, with a small daily Claude quota, and their profile stays in their browser.
**Sign in with Google** to save the profile (past edits, taste, "Your aesthetic") to the account and use it
on every device; a guest profile is moved in on first sign-in. Claude's picks follow the saved aesthetic and
what the creator kept or removed in past selections. Supabase (Auth + Postgres + private storage, Row Level
Security on everything) is optional: without its settings Loupe runs guest-only. Setup:
[`docs/supabase-setup.md`](docs/supabase-setup.md).

## Languages, briefs, formats, shot types

- **Languages:** English and 简体中文, picked from the browser language or the switcher in the header. Briefs can be written in either; Claude answers in the chosen language. Strings live in `app/js/i18n.js` (English text is the key; add a language by adding a dictionary).
- **Brief library:** tap-to-add descriptions (count, look, moments, shot types, platform) under the brief, plus **Suggest trending briefs**: Claude searches the web through the backend (`POST /api/trends`, cached) or, inside the artifact, suggests from its own knowledge.
- **Uploads:** JPEG, PNG, WebP, HEIC (converted in the browser when it can't decode it natively; capture time kept) and PDF (each page becomes a frame, up to 40 pages). Converters load from the CDN only when needed; originals never leave the device.
- **Shot types:** close-up, half body, full body, side profile, group, scene. Estimated on the device from face size, head turn and face count; replaced by Claude's classification once Claude has looked. Filter by them on the Pick step, or ask for them in the brief ("3 close-ups, 2 full body", "2张特写 3张全身").

## Run it locally

No build step. Serve the `app` folder and open it in a browser:

```bash
python3 -m http.server 5178 -d app
```

Then open http://localhost:5178. The app opens with a sample profile and a sample shoot so you can click through every step.

If your browser caches old JavaScript while you edit, hard-reload (Cmd+Shift+R).

### Claude selection (Node backend)

When a backend is connected, **Cull frames** sends small previews to it and Claude chooses the picks; the page shows each stage, and if Claude fails it asks before falling back to local scoring. Deployed, the Vercel site calls the Render backend set in the `loupe-api-base` meta tag in `app/index.html`. Locally, start the backend; it keeps your Anthropic API key on the server and serves the app on the same origin:

```bash
cd server && npm install && cp .env.example .env   # then add ANTHROPIC_API_KEY to server/.env
npm start                                          # http://localhost:5179
```

Deployment settings, API contract, logs, tests and what's needed before a real public service: [`server/README.md`](server/README.md). It is a prototype with no user sign-in, not a production service.

### What only works inside the Claude artifact

The published artifact gets two extra abilities from claude.ai:

- **Claude judging:** taste and face scoring that compares each frame with your past posts.
- **Account-synced profile:** saved privately to your Claude account, so it follows you to other devices.

Run locally (or on any other host), Loupe falls back to in-browser scoring and saves the profile in that browser. Everything else works the same.

## Project layout

```
app/
  index.html        page, styles, layout
  blueprint.html    product + architecture doc
  js/
    app.js          UI and workflow (all five steps)
    engine.js       profile, brief parsing, clustering, bursts, scoring, ranker, selection
    analyze.js      per-photo measurements, embeddings, skin stats
    faces.js        face detection + 68 landmarks (face-api / TF.js)
    auth.js         Supabase sign-in (Google, guest sessions)
    i18n.js         interface languages (English, 简体中文)
    shots.js        shot categories (close-up, full body, ...)
    formats.js      HEIC and PDF uploads
    edit.js         face-only retouch, manual adjustments (3D LUT), grain
    shape.js        face reshape warps, face proportions, proportion matching
    covers.js       per-platform framing and cover ranking
    vault.js        saved profile (Claude account db, or browser IndexedDB)
    exif.js         capture time, camera, GPS
    demo.js         procedurally drawn sample photos
  models/           face detector + landmark weights (JSON)
server/             local Node backend: POST /api/select judges photos via the Anthropic API
  src/              config, validation, prompt, judge (SDK call), HTTP server
  test/             node --test suite (fake Anthropic client, PGlite for RLS, no network)
supabase/migrations/  database schema, Row Level Security, quota functions
docs/supabase-setup.md  accounts setup
ROADMAP.md          ideas and next steps
```

## Working together

- **Branch for each change:** `git switch -c your-name/short-description`, commit, push, and open a pull request. The other person reviews before merging into `main`.
- **Ideas and bugs** go in GitHub Issues, or in [`ROADMAP.md`](ROADMAP.md) for bigger direction.
- **Never commit real photos, API keys or `.env` files.** Use the sample shoot for testing.
- **Publishing:** `main` is the source of truth. When a version is ready, publish it to the artifact link (ask Claude Code to republish `app/index.html` with its `js/` and `models/` files to the URL above).

## Credits

Face detection uses [@vladmandic/face-api](https://github.com/vladmandic/face-api) (MIT), loaded from jsDelivr, with its model weights repacked as JSON in `app/models/`. Zipping uses [JSZip](https://stuk.github.io/jszip/) (MIT).

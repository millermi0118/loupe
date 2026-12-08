import { readExif } from './exif.js';
import { detectFaces } from './faces.js';
import { openVault, cloudBackend, serializeRef, hydrateRef, MAX_REFS } from './vault.js';
import { initAuth } from './auth.js';
import { decode, scaledCanvas, analyzeCanvas, canvasBlob, skinStats, labToRgb } from './analyze.js';
import {
  buildProfile, profileStrength, describeProfile, parseDirection, clusterScenes, findBursts,
  scoreShots, selectPicks, reasonsFor, updateWeights, nextPair, FEATURES, DEFAULT_WEIGHTS, styleMatch, learnFromOverride,
} from './engine.js';
import { ADJUST, defaultAdjust, renderEdit, facePlan, shapeAmounts } from './edit.js';
import { measureShape, solveShape, toPx, buildOps, forwardPts } from './shape.js';
import { PLATFORMS, rankCovers, FACTOR_COPY } from './covers.js';
import { sampleReferences, sampleShoot } from './demo.js';
import { t, tp, getLang, setLang, LANGS } from './i18n.js';
import { SHOTS, localShot, shotOf, shotSource } from './shots.js';
import { ACCEPT, isSupported, expandFile } from './formats.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STEPS = [
  { id: 'look', label: 'Your look' },
  { id: 'brief', label: 'New shoot' },
  { id: 'pick', label: 'Pick' },
  { id: 'edit', label: 'Edit' },
  { id: 'cover', label: 'Cover' },
];
const EXAMPLES = {
  en: ['6 picks, warm golden film vibe, no closed eyes', '10 for a carousel, bright and airy', '3 moody b&w portraits', '8 picks: 3 close-ups, 2 full body, candid'],
  zh: ['选6张，暖色胶片感，不要闭眼', '10张轮播，明亮清新', '3张暗调黑白人像', '选8张：3张特写、2张全身，自然抓拍'],
};
const examples = () => EXAMPLES[getLang()] || EXAMPLES.en;

// Brief library: tap to add. Each phrase is written in both languages and parsed by parseDirection().
const BRIEF_PRESETS = [
  { group: 'Count', items: [['3 picks', '选3张'], ['6 picks', '选6张'], ['9 picks', '选9张'], ['12 picks', '选12张']] },
  { group: 'Look', items: [
    ['warm golden hour', '暖色金调'], ['moody cinematic', '暗调电影感'], ['film / vintage', '胶片复古'], ['bright & airy', '明亮清新'],
    ['soft pastel', '柔和低饱和'], ['vivid neon', '鲜艳霓虹'], ['black & white', '黑白'], ['clean girl', '干净韩系'],
    ['old money', '老钱风'], ['Y2K', '千禧Y2K'], ['HK retro', '港风'], ['Japanese film', '日系胶片'],
    ['French chic', '法式'], ['Maillard tones', '美拉德'], ['dopamine colors', '多巴胺撞色'], ['dark academia', '暗黑学院'],
  ] },
  { group: 'Moments', items: [['candid laughs', '自然抓拍大笑'], ['no closed eyes', '不要闭眼'], ['natural smile', '自然笑容'], ['looking away', '看向别处'], ['editorial, serious', '高级冷脸']] },
  { group: 'Shots', items: [['close-ups', '特写'], ['side profile', '侧脸'], ['half body', '半身'], ['full body', '全身'], ['group shots', '合照'], ['scenery & details', '风景细节']] },
  { group: 'For', items: [['IG carousel', 'IG轮播'], ['TikTok cover', 'TikTok封面'], ['Xiaohongshu cover', '小红书封面'], ['Douyin cover', '抖音封面'], ['profile picture', '头像']] },
];
const STATED = {
  looks: { label: 'Looks you like', items: [['warm', 'warm'], ['cool', 'cool'], ['moody', 'moody'], ['bright', 'bright & airy'], ['film', 'film'], ['vivid', 'vivid'], ['muted', 'soft & muted'], ['b&w', 'black & white'], ['clean', 'clean girl'], ['old money', 'old money'], ['y2k', 'Y2K'], ['hk retro', 'HK retro'], ['japanese film', 'Japanese film'], ['french', 'French chic'], ['maillard', 'Maillard tones'], ['dopamine', 'dopamine colors'], ['dark academia', 'dark academia'], ['editorial', 'editorial']], max: 8 },
  shots: { label: 'Shots you like', items: [['close_up', 'Close-up'], ['half_body', 'Half body'], ['full_body', 'Full body'], ['side_profile', 'Side profile'], ['group', 'Group'], ['scene', 'Scene']], max: 6 },
  avoid: { label: 'Always avoid', items: [['closed eyes', 'closed eyes'], ['motion blur', 'motion blur'], ['cut-off heads', 'cut-off heads'], ['busy backgrounds', 'busy backgrounds'], ['heavy filters', 'heavy filters'], ['awkward expressions', 'awkward expressions'], ['harsh shadows', 'harsh shadows'], ['tilted horizons', 'tilted horizons']], max: 8 },
  platforms: { label: 'Where you post', items: [['ig', 'Instagram'], ['tt', 'TikTok'], ['xhs', 'Xiaohongshu'], ['dy', 'Douyin']], max: 4 },
};
const cleanStated = (x) => {
  const o = x && typeof x === 'object' ? x : {};
  const out = {};
  for (const [k, g] of Object.entries(STATED)) {
    const ok = new Set(g.items.map((i) => i[0]));
    out[k] = Array.isArray(o[k]) ? [...new Set(o[k].filter((v) => ok.has(v)))].slice(0, g.max) : [];
  }
  out.notes = typeof o.notes === 'string' ? o.notes.slice(0, 300) : '';
  return out;
};
const statedCount = (x) => Object.keys(STATED).reduce((n, k) => n + (x[k]?.length || 0), 0) + (x.notes?.trim() ? 1 : 0);

const SHOT_LABEL = { close_up: 'Close-up', half_body: 'Half body', full_body: 'Full body', side_profile: 'Side profile', group: 'Group', scene: 'Scene' };
const TAG_LABEL = { moody: 'moody', bright: 'bright', warm: 'warm', cool: 'cool', film: 'film', vivid: 'vivid', muted: 'muted', 'b&w': 'b&w', candid: 'candid', 'no closed eyes': 'no closed eyes' };

const S = {
  step: 'look', refs: [], profile: null, sampleRefs: false, vault: null, booting: true, confirmDelete: false,
  weights: { ...DEFAULT_WEIGHTS }, duels: 0,
  seen: new Set(), brief: '', dir: parseDirection(''), target: 6,
  shots: [], scenes: [], picks: [], locked: new Set(), banned: new Set(), inspect: null, sampleShots: false, culled: false,
  adj: {}, active: null, split: 0.5, safe: true, coverChoice: {}, editedCache: {}, busy: null,
  sample: null, sampleImages: null, useClaude: true, judging: null,
  server: null, // backend limits from /api/health, fetched when a cull starts
  selMode: 'local', // 'claude': picks come from Claude's selection; 'local': on-device scoring
  ai: null, // Claude selection run: { state: 'preparing'|'analyzing'|'done'|'failed', ... }
  auth: null, // Supabase accounts (null when not configured): Google sign-in or guest session
  localVault: null, // this browser's store, kept for moving a guest profile into an account
  migrate: null, // { refs, taste, stated }: browser profile items not yet in the signed-in account
  stated: {}, // "Your aesthetic": the creator's explicit preferences
  shotFilter: null, // Pick step: show only one shot category
  trends: null, // brief step: { state: 'loading'|'done'|'failed', list, ... }
};
S.brief = examples()[0];
S.dir = parseDirection(S.brief);

const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
const mainFaceObj = (faces) => (faces?.length ? faces.reduce((a, b) => (area(b.box) > area(a.box) ? b : a)) : null);
const shapeOf = (faces, W, H) => { const f = mainFaceObj(faces); return f?.pts ? measureShape(toPx(f.pts, W, H)) : null; };

// Sample photos carry their true landmarks: attach them to the detected face (or stand in for it).
function withKnownFace(faces, pts, isRef) {
  const f = mainFaceObj(faces);
  if (f) { f.pts = pts; return faces; }
  if (faces?.length === 0 && !isRef) return faces; // detector ran and saw no usable face (a blink): keep that
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const brow = Math.min(...ys.slice(17, 27)), chin = Math.max(...ys.slice(0, 17));
  return [{ box: [Math.min(...xs), brow - 0.3 * (chin - brow), Math.max(...xs), chin], eyeY: (pts[37][1] + pts[44][1]) / 2, eyesOpen: 1, smile: 0.5, yaw: 0, conf: 1, pts }];
}
const mainFace = (boxes) => boxes.slice().sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0] || null;
let uid = 0;
window.loupe = S; // handy for poking at state from devtools
const capability = (name) => (window.claude?.use ? window.claude.use(name).catch(() => null) : Promise.resolve(null));
const downloadsP = capability('downloads');
capability('sample').then(async (s) => {
  if (!s) return;
  S.sample = s;
  const lim = await s.limits().catch(() => null);
  S.sampleImages = lim?.images || null;
  if (S.step === 'pick') render();
});
// Where the Loupe backend lives (it holds the Anthropic key; the browser never does):
//  - running locally (localhost): the same origin, i.e. the Node server in server/ serving this page
//  - deployed (e.g. Vercel): the URL in <meta name="loupe-api-base"> in index.html (the Render service)
//  - localStorage "loupe.apiBase" overrides both, for testing against another backend
const IN_ARTIFACT = !!window.claude?.use;
const API_BASE = (() => {
  if (IN_ARTIFACT) return null; // the published artifact uses its own Claude capability
  try { const o = localStorage.getItem('loupe.apiBase'); if (o) return o.trim().replace(/\/+$/, ''); } catch (e) { /* storage blocked */ }
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return '';
  const meta = document.querySelector('meta[name="loupe-api-base"]')?.content?.trim().replace(/\/+$/, '');
  return meta || null;
})();
const apiUrl = (path) => API_BASE + path;
// Claude selection through the backend, or (in the artifact) Claude judging through the sample capability.
const claudeRoute = () => (API_BASE !== null ? 'server' : S.sample && S.sampleImages ? 'artifact' : null);
const canJudge = () => !!claudeRoute();

/* ---------------- ingest ---------------- */

async function ingest(blob, name, extra = {}) {
  const exif = extra.exif || (/jpe?g$/i.test(blob.type) || /\.jpe?g$/i.test(name) ? await readExif(blob) : {});
  const bmp = await decode(blob);
  const mid = scaledCanvas(bmp, 480);
  const feat = analyzeCanvas(scaledCanvas(mid, 400));
  let faces = null;
  try { faces = await detectFaces(scaledCanvas(bmp, 640)); } catch (e) { faces = null; }
  if (extra.facePts) faces = withKnownFace(faces, extra.facePts, !!extra.ref);
  const main = faces ? mainFace(faces.map((f) => f.box)) : feat.faceBox;
  const skin = skinStats(bmp, main);
  const origW = bmp.width, origH = bmp.height;
  const shape = shapeOf(faces, origW, origH);
  if (bmp.close) bmp.close();
  const thumb = await canvasBlob(mid, 'image/jpeg', 0.84);
  const small = extra.ref ? scaledCanvas(mid, 320).toDataURL('image/jpeg', 0.8) : null;
  return {
    id: extra.ref ? 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) : 'p' + ++uid, small, name, blob, feat, faces, faceChecked: faces !== null, skin, shape, shapeChecked: faces !== null, origW, origH, thumb, url: URL.createObjectURL(thumb), exif,
    time: extra.time ?? exif.time ?? null,
    gps: exif.lat != null ? { lat: exif.lat, lon: exif.lon } : null,
    source: extra.source || null, // { kind: 'heic' } or { kind: 'pdf', page, pages }
  };
}

async function ingestMany(list, label) {
  const out = [], failed = [];
  // HEIC and PDF become browser-decodable JPEG frames first (a PDF gives one frame per page)
  const frames = [];
  let skippedPages = 0;
  for (const it of list) {
    if (!(it.blob instanceof File)) { frames.push(it); continue; }
    try {
      const r = await expandFile(it.blob, (what) => setBusy(t('Converting {what}…', { what })));
      skippedPages += r.skipped;
      frames.push(...r.frames.map((f) => ({ ...it, ...f })));
    } catch (e) { failed.push(it.name); }
  }
  for (let i = 0; i < frames.length; i++) {
    setBusy(`${t(label)} ${i + 1}/${frames.length}`);
    try { out.push(await ingest(frames[i].blob, frames[i].name, frames[i])); } catch (e) { failed.push(frames[i].name); }
  }
  setBusy(null);
  if (failed.length) toast(tp(failed.length, "Couldn't read {n} file ({names}).", "Couldn't read {n} files ({names}).", { names: failed.slice(0, 2).join(', ') }));
  if (skippedPages) toast(t('PDF: only the first {max} pages were added ({skipped} skipped).', { max: 40, skipped: skippedPages }));
  return out;
}

function filesFrom(fileList) {
  return Array.from(fileList).filter(isSupported).map((f) => ({ blob: f, name: f.name }));
}

/* ---------------- profile ---------------- */

function rebuildProfile() {
  S.profile = buildProfile(S.refs);
}

function saveTaste() {
  S.vault?.saveTaste({ weights: S.weights, duels: S.duels });
}

// Upload once: every real reference photo is kept (thumbnail + measurements) for next time.
async function persistRefs(refs) {
  if (!S.vault) return 0;
  let saved = 0;
  for (const r of refs) {
    setBusy(t('Saving to your profile {i}/{n}', { i: saved + 1, n: refs.length }));
    try { await S.vault.putRef(serializeRef(r)); r.stored = true; saved++; }
    catch (e) {
      toast(e?.code === 'quota_exceeded' ? t('Profile storage is full. {saved} of {n} new photos were saved.', { saved, n: refs.length }) : t("Couldn't save {name} to your profile.", { name: r.name }));
      break;
    }
  }
  setBusy(null);
  return saved;
}

/* ---------------- culling ---------------- */

function cull() {
  S.dir = parseDirection(S.brief);
  S.target = S.dir.count || 6;
  S.locked = new Set(); S.banned = new Set(); S.seen = new Set();
  S.scenes = clusterScenes(S.shots);
  findBursts(S.scenes);
  S.shots.forEach((x) => (x.shotLocal = localShot(x)));
  refreshShots();
  S.shotFilter = null;
  rescore();
  S.inspect = S.picks[0]?.id || null;
  S.culled = true;
  S.adj = {}; S.editedCache = {}; S.coverChoice = {};
  S.active = S.picks[0]?.id || null;
}

// "Cull frames": local preprocessing (scenes, bursts, technical scores) always runs; the final
// choice then comes from Claude when it's connected and enabled, or from local scoring by choice.
function startCull() {
  S.ai?.ctrl?.abort();
  S.ai = null;
  const route = claudeRoute();
  S.selMode = route === 'server' && S.useClaude ? 'claude' : 'local';
  if (S.selMode === 'local' && route === 'server') S.ai = { state: 'local' };
  cull();
  go('pick');
  if (S.selMode === 'claude') runClaudeSelection();
  else if (route === 'artifact' && S.useClaude) judgeWithClaude();
}

// Claude's shot category when it has one, the on-device estimate otherwise (used by scoring and filters).
function refreshShots() { for (const x of S.shots) x.shot = shotOf(x); }

function rescore() {
  scoreShots(S.shots, S.profile, S.dir);
  S.picks = selectPicks(S.shots, S.weights, Math.max(S.target, S.locked.size), S.locked, S.banned);
  if (S.selMode === 'claude') S.picks = claudePicks();
  S.picks.sort((a, b) => (a.time || 0) - (b.time || 0) || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

// Picks from Claude's answer: its selection first, then its ranking if the creator removed some;
// manual adds (locked) and removals (banned) still apply. Nothing until Claude has answered.
function claudePicks() {
  const ai = S.ai;
  if (!ai?.ranking) return [];
  const rank = new Map(ai.ranking.map((id, i) => [id, i]));
  // near-duplicates follow Claude's choice: the best-ranked frame in each burst leads it
  const lead = {};
  for (const s of S.shots) {
    if (!rank.has(s.id)) continue;
    const cur = lead[s.burst];
    if (!cur || rank.get(s.id) < rank.get(cur.id)) lead[s.burst] = s;
  }
  const chosen = new Set(ai.selected.map((x) => x.id));
  for (const s of S.shots) {
    if (!rank.has(s.id)) continue; // not sent: keeps the local burst grouping
    s.dupOf = !chosen.has(s.id) && lead[s.burst] && lead[s.burst] !== s ? lead[s.burst].id : null;
  }
  const want = Math.max(S.target, S.locked.size);
  const out = S.shots.filter((s) => S.locked.has(s.id));
  const add = (id) => { const s = byId(id); if (s && out.length < want && !out.includes(s) && !S.banned.has(id)) out.push(s); };
  ai.selected.forEach((x) => add(x.id));
  ai.ranking.forEach((id) => { if (!byId(id)?.dupOf) add(id); });
  ai.ranking.forEach(add);
  return out;
}

const byId = (id) => S.shots.find((s) => s.id === id);
const isPicked = (s) => S.picks.some((p) => p.id === s.id);

/* ---------------- UI helpers ---------------- */

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg; el.setAttribute('role', 'status');
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function setBusy(msg) {
  S.busy = msg;
  const b = document.getElementById('busy');
  if (b) { b.textContent = msg || ''; b.hidden = !msg; }
}

async function saveFile(name, data) {
  const dl = await downloadsP;
  if (dl) {
    try { await dl.save({ filename: name, data }); toast(t('Saved {name}', { name })); }
    catch (e) { if (e?.code !== 'declined') toast(t("Couldn't save {name}: {err}", { name, err: e?.message || e?.code })); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const locale = () => (getLang() === 'zh' ? 'zh-CN' : undefined);
const fmtTime = (x) => (x ? new Date(x).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : t('no timestamp'));
const fmtClock = (x) => (x ? new Date(x).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--:--');
const pct = (v) => Math.round(v * 100);
const LOOP = '<svg class="loop" viewBox="0 0 150 200" preserveAspectRatio="none" aria-hidden="true"><path d="M78 7 C 128 4, 146 46, 144 100 C 142 158, 118 195, 72 193 C 24 191, 6 150, 7 98 C 8 46, 32 9, 92 12"/></svg>';

function wireDrop(zone, onFiles) {
  const input = zone.querySelector('input');
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { onFiles(filesFrom(input.files)); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); onFiles(filesFrom(e.dataTransfer.files)); });
}

/* ---------------- render ---------------- */

function canGo(id) {
  if (id === 'look' || id === 'brief') return true;
  if (id === 'pick') return S.culled;
  return S.culled && S.picks.length > 0;
}

function renderSteps() {
  const idx = STEPS.findIndex((s) => s.id === S.step);
  $('#steps').innerHTML = STEPS.map((s, i) => `
    <button class="step ${i < idx ? 'done' : ''}" data-go="${s.id}" ${S.step === s.id ? 'aria-current="step"' : ''} ${canGo(s.id) ? '' : 'disabled'}>
      <b>${i + 1}</b><span>${t(s.label)}</span></button>`).join('');
  renderChrome();
}

// Header bits outside #app: language switcher, "How it works" link text.
function renderChrome() {
  const sel = $('#langSel');
  if (sel && !sel.dataset.wired) {
    sel.innerHTML = LANGS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
    sel.addEventListener('change', () => {
      const before = examples();
      setLang(sel.value);
      if (before.includes(S.brief)) { S.brief = examples()[0]; if (!S.culled) S.dir = parseDirection(S.brief); }
      S.trends = null;
      render();
    });
    sel.dataset.wired = '1';
  }
  if (sel) sel.value = getLang();
  const how = $('#howLink');
  if (how) how.textContent = t('How it works');
  const tag = $('#brandTag');
  if (tag) tag.textContent = t('cull · edit · cover');
  const acct = $('#acct');
  if (acct) {
    if (!S.auth) acct.innerHTML = '';
    else if (S.auth.registered()) {
      const name = S.auth.displayName(), av = S.auth.avatar();
      acct.innerHTML = `<span class="acct-chip" title="${esc(t('Signed in as {name}', { name }))}">${av ? `<img src="${esc(av)}" alt="" referrerpolicy="no-referrer">` : `<i>${esc((name || '?').slice(0, 1).toUpperCase())}</i>`}<span class="acct-name">${esc(name)}</span></span>
        <button class="btn sm ghost" data-act="signOut">${t('Sign out')}</button>`;
    } else acct.innerHTML = `<button class="btn sm primary" data-act="signIn">${t('Sign in with Google')}</button>`;
  }
}

// Requests to Claude carry the user's Supabase session (a guest session is started if needed).
async function authHeaders() {
  if (!S.auth) return {};
  return { Authorization: `Bearer ${await S.auth.accessToken()}` };
}

// Feedback on Claude's picks, saved for signed-in users; it shapes their learned preferences.
function recordFeedback(action, frames) {
  if (!S.auth?.registered() || S.vault?.kind !== 'cloud' || !S.ai?.sessionId || !frames.length) return;
  const rows = frames.map((x) => ({
    session_id: S.ai.sessionId, action, frame_key: String(x.name).slice(0, 255),
    ai_rank: S.ai.rankOf?.[x.id] ?? null, shot: x.shot || null, tags: (S.dir.tags || []).slice(0, 20),
  }));
  S.vault.addFeedback(rows).catch(() => {});
}

function saveStated() {
  S.vault?.saveStated?.(cleanStated(S.stated));
}

function migrateHTML() {
  const m = S.migrate;
  if (!m) return '';
  return `<div class="ai-banner busy" role="status"><div><b>${tp(m.refs.length, 'This browser has {n} past edit that isn\'t in your account yet.', 'This browser has {n} past edits that aren\'t in your account yet.')}</b>
    <div class="note">${t('Add them to keep them on every device where you sign in. The copy in this browser stays as it is.')}</div></div>
    <div class="row"><button class="btn sm primary" data-act="migrate">${t('Add to my account')}</button><button class="btn sm" data-act="migrateLater">${t('Not now')}</button></div></div>`;
}

// Moves this browser's profile into the signed-in account (refs, and taste/aesthetic if the
// account has none yet). Never deletes the browser copy.
async function migrateProfile() {
  const m = S.migrate;
  if (!m || S.vault?.kind !== 'cloud') return;
  S.migrate = null;
  render();
  let done = 0;
  for (const r of m.refs) {
    setBusy(t('Saving to your profile {i}/{n}', { i: done + 1, n: m.refs.length }));
    try { await S.vault.putRef(r); done++; } catch (e) { toast(t("Couldn't save {name} to your profile.", { name: r.name })); break; }
  }
  if (m.taste) await S.vault.saveTaste(m.taste);
  if (m.stated) { S.stated = cleanStated(m.stated); await S.vault.saveStated(S.stated); }
  setBusy(null);
  const have = new Set(S.refs.map((r) => r.id));
  S.refs.push(...m.refs.slice(0, done).filter((r) => !have.has(r.id)).map(hydrateRef));
  if (S.sampleRefs && done) { S.refs = S.refs.filter((r) => r.stored); S.sampleRefs = false; }
  rebuildProfile();
  if (S.culled) rescore();
  if (done) toast(tp(done, 'Added {n} photo to your account.', 'Added {n} photos to your account.'));
  render();
}

function go(id) {
  if (!canGo(id)) return;
  if (id === 'edit' && S.selMode === 'claude' && S.ai?.sessionId && !S.ai.accepted) {
    S.ai.accepted = true;
    recordFeedback('accept', S.picks.filter((x) => aiPick(x.id)));
  }
  S.step = id;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function render() {
  renderSteps();
  const app = $('#app');
  ({ look: renderLook, brief: renderBrief, pick: renderPick, edit: renderEdit_, cover: renderCover })[S.step](app);
}

function weightsHTML(w) {
  const max = Math.max(...Object.values(w));
  return `<div class="wts">${FEATURES.map((f) => `
    <div class="wt"><span>${t(f.label)}</span><div class="bar"><i style="width:${(w[f.key] / max) * 100}%"></i></div><span class="mono">${w[f.key].toFixed(2)}</span></div>`).join('')}</div>`;
}

function curveSVG(q) {
  const pts = q.map((v, i) => `${(i / 16) * 200},${100 - v}`).join(' ');
  return `<svg class="curve" viewBox="-4 -4 208 108" role="img" aria-label="${t('Where your tones sit, from shadows to highlights')}">
    <rect x="0" y="0" width="200" height="100" fill="var(--surface-2)" rx="6"/>
    ${[25, 50, 75].map((y) => `<line x1="0" x2="200" y1="${y}" y2="${y}" stroke="var(--line)" stroke-width=".6"/>`).join('')}
    <line x1="0" y1="100" x2="200" y2="0" stroke="var(--muted)" stroke-dasharray="3 3" stroke-width=".8"/>
    <polyline points="${pts}" fill="none" stroke="var(--marker)" stroke-width="2.4" stroke-linejoin="round"/>
    <circle cx="0" cy="${100 - q[0]}" r="3" fill="var(--marker)"/><circle cx="200" cy="${100 - q[16]}" r="3" fill="var(--marker)"/>
  </svg>`;
}

/* ---- step 1: your look ---- */

function renderLook(app) {
  const p = S.profile;
  const n = p?.n || 0;
  const st = profileStrength(n);
  app.innerHTML = `
  <section class="view">
    <div class="head">
      <div>
        <div class="eyebrow">${t('Step 1 · Style profile')}</div>
        <h1>${t('Teach Loupe <em>your look</em>')}</h1>
        <p class="lede">${t("Drop photos you've already edited and posted. Loupe learns your tones, color, contrast and framing, and uses them to pick and edit every new shoot. More photos make a sharper profile.")}</p>
      </div>
      <div class="row"><span id="busy" class="busy" hidden></span>
        <button class="btn primary" data-go="brief">${t('Next: new shoot →')}</button></div>
    </div>
    ${migrateHTML()}
    <div class="grid2">
      <div class="panel">
        <label class="drop" id="refDrop" tabindex="0">
          <input type="file" accept="${ACCEPT}" multiple>
          <strong>${S.refs.length && !S.sampleRefs ? t('Add more past edits') : t('Drop your past edits')}</strong>
          <span>${t('JPEG, PNG, WebP, HEIC or PDF · 20+ photos recommended · upload once, Loupe keeps your profile')}</span>
        </label>
        ${savedLine()}
        ${S.refs.length ? `<div class="row" style="justify-content:space-between;margin-top:16px">
            <span class="eyebrow">${tp(S.refs.length, '{n} reference photo', '{n} reference photos')} ${S.sampleRefs ? `<span class="sample-flag">${t('SAMPLE')}</span>` : ''}</span>
            ${S.sampleRefs ? '' : S.confirmDelete ? `<span class="row"><span class="note">${t("Delete all {n} photos from your profile? This can't be undone.", { n: S.refs.length })}</span>
                <button class="btn sm hot" data-act="deleteProfile">${t('Delete')}</button><button class="btn sm" data-act="keepProfile">${t('Keep')}</button></span>`
              : `<button class="btn sm ghost" data-act="askDelete">${t('Delete profile')}</button>`}</div>
          <div class="mosaic">${S.refs.map((r) => `<figure><img src="${r.url}" alt="${esc(r.name)}" loading="lazy">
            ${S.sampleRefs ? '' : `<button class="rm" data-act="removeRef" data-id="${r.id}" aria-label="${esc(t('Remove {name} from your profile', { name: r.name }))}">×</button>`}</figure>`).join('')}</div>`
          : `<div class="row" style="margin-top:14px"><button class="btn" data-act="sampleRefs">${t('Use a sample profile')}</button></div>`}
      </div>
      <aside class="side">
        <div class="panel stack">
          <div class="row" style="justify-content:space-between"><h2>${t('Your profile')}</h2><span class="chip ${n ? 'hot' : ''}">${t(st.tier)}</span></div>
          <div class="meter" aria-label="${t('Profile strength')}"><i style="width:${pct(st.value)}%"></i></div>
          <div class="note mono">${tp(n, '{n} photo · {pct}% confident', '{n} photos · {pct}% confident', { pct: pct(st.value) })}</div>
          ${p ? `
            <div class="stack" style="gap:8px"><div class="eyebrow">${t('Face look · used by Match my look')}</div>
              ${p.face?.n ? `<div class="row"><i style="width:36px;height:36px;border-radius:50%;border:1px solid var(--line);background:rgb(${labToRgb(p.face.L, p.face.a, p.face.b).map((v) => v | 0).join(',')})"></i>
                <div class="note">${t(p.face.tex < 0.8 ? 'Heavily smoothed skin' : p.face.tex < 1.6 ? 'Smoothed skin' : 'Natural skin texture')} · ${t(p.face.b > 18 ? 'warm tone' : p.face.b < 10 ? 'cool tone' : 'neutral tone')} · ${tp(p.face.n, 'learned from {n} photo with a face', 'learned from {n} photos with a face')}</div></div>`
              : `<p class="note">${t('No faces found in your past edits yet. Match my look needs a few photos where your face is clearly visible.')}</p>`}
              ${p.face?.shape ? proportionsHTML(p.face.shape) : ''}</div>
            <div class="eyebrow">${t('Overall style · used for picking')}</div>
            <div class="swatches">${p.palette.map((c) => `<i style="background:rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})"></i>`).join('')}</div>
            <div class="chips">${describeProfile(p).map((x) => `<span class="chip">${t(x)}</span>`).join('')}</div>
            <div><div class="eyebrow" style="margin-bottom:6px">${t('Tone curve')}</div>${curveSVG(p.q)}
              <div class="note">${t('Pink is where your tones sit, dashed is a straight scan. Raised left end = lifted blacks.')}</div></div>
            <dl class="kv mono">
              <dt>${t('Brightness')}</dt><dd>L* ${p.meanL.toFixed(0)}</dd>
              <dt>${t('Contrast')}</dt><dd>σ ${p.stdL.toFixed(1)}</dd>
              <dt>${t('Warmth')}</dt><dd>b* ${p.meanB >= 0 ? '+' : ''}${p.meanB.toFixed(1)}</dd>
              <dt>${t('Saturation')}</dt><dd>C* ${p.chroma.toFixed(1)}</dd>
            </dl>` : `<p class="note">${t('Add photos to see your palette, tone curve and color stats.')}</p>`}
        </div>
        ${aestheticHTML()}
        <div class="panel stack">
          <div class="row" style="justify-content:space-between"><h2>${t('Taste model')}</h2><span class="note mono">${tp(S.duels, '{n} comparison', '{n} comparisons')}</span></div>
          ${weightsHTML(S.weights)}
          <p class="note">${t('What Loupe weighs when picking. It retrains every time you play This or That on the Pick step.')}</p>
          ${S.duels ? `<button class="btn sm ghost" data-act="resetTaste">${t('Reset taste')}</button>` : ''}
        </div>
      </aside>
    </div>
  </section>`;
  $('#statedNotes')?.addEventListener('input', (e) => {
    S.stated = { ...cleanStated(S.stated), notes: e.target.value.slice(0, 300) };
    clearTimeout(S.statedTimer);
    S.statedTimer = setTimeout(saveStated, 700);
  });
  wireDrop($('#refDrop'), async (files) => {
    if (!files.length) return;
    if (S.sampleRefs) { S.refs = []; S.sampleRefs = false; }
    const room = MAX_REFS - S.refs.length;
    if (room <= 0) { toast(t('Your profile already holds {max} photos. Remove some to add new ones.', { max: MAX_REFS })); return; }
    if (files.length > room) toast(t('Only the first {room} photos fit (a profile holds {max}).', { room, max: MAX_REFS }));
    const added = await ingestMany(files.slice(0, room).map((f) => ({ ...f, ref: true })), 'Reading');
    S.refs.push(...added);
    rebuildProfile();
    render();
    const saved = await persistRefs(added);
    if (saved) toast(`${tp(saved, 'Saved {n} photo to your profile.', 'Saved {n} photos to your profile.')} ${t(S.vault.kind === 'account' ? "It'll be here next time, on any device." : "It'll be here next time you open Loupe in this browser.")}`);
    if (S.culled) rescore();
    render();
  });
  setBusy(S.busy);
}

// "Your aesthetic": explicit preferences Claude follows on every selection.
function aestheticHTML() {
  const st = cleanStated(S.stated);
  const where = S.vault?.kind === 'cloud' ? t('Saved to your account') : S.auth ? t('Saved in this browser. Sign in to sync.') : t('Saved in this browser');
  return `<div class="panel stack" id="aesthetic">
    <div class="row" style="justify-content:space-between"><h2>${t('Your aesthetic')}</h2><span class="note mono">${statedCount(st) ? where : ''}</span></div>
    <p class="note">${t('Tell Claude what you like. It follows these every time it picks; a brief can still ask for something different.')}</p>
    ${Object.entries(STATED).map(([k, g]) => `<div class="pgroup"><span class="eyebrow">${t(g.label)}</span><div class="pchips">${g.items.map(([id, label]) =>
      `<button class="pchip" data-stated="${k}" data-val="${esc(id)}" aria-pressed="${st[k].includes(id)}">${esc(t(label))}</button>`).join('')}</div></div>`).join('')}
    <label class="pgroup"><span class="eyebrow">${t('In your words')}</span>
      <textarea id="statedNotes" maxlength="300" rows="2" placeholder="${esc(t('e.g. I like natural light and real laughs, not posed smiles'))}">${esc(st.notes)}</textarea></label>
  </div>`;
}

function savedLine() {
  const line = (x) => `<p class="note" style="margin-top:14px">${x}</p>`;
  if (S.booting) return line(t('Loading your saved profile…'));
  if (S.sampleRefs) return line(t("This is a sample profile and isn't saved. Drop your own past edits to replace it. You only need to do this once."));
  if (!S.refs.length) return '';
  if (!S.vault) return line(t('This browser blocks storage, so the profile lasts until you close the page.'));
  if (S.vault.kind === 'cloud') return line(t('✓ Saved to your account. It loads automatically on every device where you sign in. Only small thumbnails and measurements are kept, never the original files.'));
  if (S.auth) return `<p class="note" style="margin-top:14px">${t('Saved in this browser only. Sign in with Google to keep your profile on every device.')} <button class="btn sm" data-act="signIn">${t('Sign in with Google')}</button></p>`;
  return line(t(S.vault.kind === 'account'
    ? '✓ Saved to your account. It loads automatically next time, on any device. Only small thumbnails and measurements are kept, never the original files.'
    : '✓ Saved in this browser. It loads automatically next time. Only small thumbnails and measurements are kept, never the original files.'));
}

/* ---- step 2: brief + upload ---- */

function renderBrief(app) {
  const d = parseDirection(S.brief);
  const lang = getLang();
  app.innerHTML = `
  <section class="view">
    <div class="head">
      <div>
        <div class="eyebrow">${t('Step 2 · Brief + upload')}</div>
        ${S.profile && !S.sampleRefs ? `<div class="row" style="margin-bottom:10px"><span class="chip hot">${t('✓ Your profile · {n} photos', { n: S.profile.n })}${S.vault ? ' · ' + t('saved') : ''}</span><button class="btn sm ghost" data-go="look">${t('Edit profile')}</button></div>` : ''}
        <h1>${t('Drop the <em>whole shoot</em>')}</h1>
        <p class="lede">${t('Tell Loupe how many photos you want and the vibe. It groups the shoot into scenes by capture time and location, collapses bursts, and ranks every frame.')}</p>
      </div>
      <div class="row"><span id="busy" class="busy" hidden></span>
        <button class="btn hot" data-act="cull" ${S.shots.length ? '' : 'disabled'}>${S.shots.length ? t('Cull {n} frames →', { n: S.shots.length }) : t('Cull frames →')}</button></div>
    </div>
    ${migrateHTML()}
    <div class="grid2">
      <div class="stack">
        <div class="panel brief">
          <label class="eyebrow" for="briefText">${t('The brief')}</label>
          <textarea id="briefText" style="margin-top:8px" placeholder="${esc(t('e.g. 8 pics, warm film vibe, no closed eyes'))}">${esc(S.brief)}</textarea>
          <div class="examples">${examples().map((e) => `<button data-example="${esc(e)}">${esc(e)}</button>`).join('')}</div>
          <div class="row" style="margin-top:14px" id="parsed">${parsedChips(d)}</div>
          <details class="presets" ${S.presetsOpen ? 'open' : ''}><summary>${t('More descriptions')}</summary>
            ${BRIEF_PRESETS.map((g) => `<div class="pgroup"><span class="eyebrow">${t(g.group)}</span><div class="pchips">${g.items.map(([en, zh]) => {
              const phrase = lang === 'zh' ? zh : en;
              return `<button class="pchip" data-preset="${esc(phrase)}">${esc(phrase)}</button>`;
            }).join('')}</div></div>`).join('')}
          </details>
          ${trendsHTML()}
        </div>
        <div class="panel">
          <label class="drop" id="shotDrop" tabindex="0">
            <input type="file" accept="${ACCEPT}" multiple>
            <strong>${t('Drop the shoot')}</strong>
            <span>${t('Straight off the camera or phone: JPEG, HEIC, PNG, WebP, or a PDF of proofs (one frame per page). Original files keep the capture times Loupe uses to find scenes.')}</span>
          </label>
          ${S.shots.length ? `<div class="row" style="justify-content:space-between;margin-top:16px">
              <span class="eyebrow">${tp(S.shots.length, '{n} frame loaded', '{n} frames loaded')} ${S.sampleShots ? `<span class="sample-flag">${t('SAMPLE')}</span>` : ''}</span>
              <button class="btn sm ghost" data-act="clearShots">${t('Clear')}</button></div>
            <div class="mosaic">${S.shots.map((x) => `<img src="${x.url}" alt="${esc(x.name)}" loading="lazy">`).join('')}</div>`
            : `<div class="row" style="margin-top:14px"><button class="btn" data-act="sampleShoot">${t('Load the 16-frame sample shoot')}</button></div>`}
        </div>
      </div>
      <aside class="side">
        <div class="panel stack">
          ${claudeRoute() === 'server' ? `<label class="row" style="font-weight:600"><input type="checkbox" id="useClaude" ${S.useClaude ? 'checked' : ''}> ${t('Let Claude choose the picks')}</label>
            <p class="note">${t('Loupe checks the shoot on your device first, then sends small previews (480px JPEGs, no originals, no location) of up to {max} frames and 3 of your past edits to the Loupe server, which asks Claude to look at every frame and choose. Each run uses Anthropic API credits.', { max: S.server?.maxCandidates || 40 })}</p>`
          : claudeRoute() === 'artifact' ? `<label class="row" style="font-weight:600"><input type="checkbox" id="useClaude" ${S.useClaude ? 'checked' : ''}> ${t('Let Claude judge faces and your taste')}</label>
            <p class="note">${t("Claude sees small thumbnails of the shoot next to 3 of your past edits and rates each frame on how likely you'd post it, plus eyes, expression and angle. It asks permission the first time.")}</p>`
          : `<p class="note"><b>${t("Claude isn't connected on this page")}</b>, ${t('so picks use on-device scoring: similarity to your past posts plus sharpness, exposure, faces and framing.')}</p>`}
          <h2>${t('What happens next')}</h2>
          <dl class="kv">
            <dt class="mono">1</dt><dd style="text-align:left">${t('Cluster by capture time and GPS into scenes')}</dd>
            <dt class="mono">2</dt><dd style="text-align:left">${t('Merge near-duplicates into bursts and sort shots: close-up, half body, full body, side profile, group, scene')}</dd>
            <dt class="mono">3</dt><dd style="text-align:left">${t('Check sharpness, exposure, eyes and faces on your device')}</dd>
            <dt class="mono">4</dt><dd style="text-align:left">${claudeRoute() === 'server' ? t('Claude looks at every frame and chooses, following your brief') : t("Score your taste, faces, sharpness, exposure, framing and color, weighted by what you've taught Loupe")}</dd>
          </dl>
        </div>
      </aside>
    </div>
  </section>`;
  $('#useClaude')?.addEventListener('change', (e) => (S.useClaude = e.target.checked));
  const ta = $('#briefText');
  ta.addEventListener('input', () => { S.brief = ta.value; $('#parsed').innerHTML = parsedChips(parseDirection(S.brief)); });
  app.querySelector('.presets')?.addEventListener('toggle', (e) => (S.presetsOpen = e.target.open));
  wireDrop($('#shotDrop'), async (files) => {
    if (!files.length) return;
    if (S.sampleShots) { S.shots = []; S.sampleShots = false; }
    S.shots.push(...(await ingestMany(files, 'Analyzing')));
    S.culled = false;
    render();
  });
  setBusy(S.busy);
}

// Adds a preset phrase to the brief; a count preset replaces any count already there.
function addToBrief(phrase) {
  let b = S.brief.trim();
  if (/^(\d+ picks|选\d+张)$/.test(phrase)) b = b.replace(/\b\d{1,2}\s*(picks?|pics?|photos?)\b|选?\d{1,2}张/gi, '').replace(/^[\s,，、:：]+|[\s,，、]+$/g, '');
  const sep = getLang() === 'zh' ? '，' : ', ';
  S.brief = b ? (/^(\d+ picks|选\d+张)$/.test(phrase) ? phrase + sep + b : b + sep + phrase) : phrase;
}

function parsedChips(d) {
  return `<span class="chip hot">${d.count ? tp(d.count, '{n} pick', '{n} picks') : t('6 picks (default)')}</span>` +
    d.tags.map((x) => `<span class="chip">${esc(t(TAG_LABEL[x] || x))}</span>`).join('') +
    (d.shots || []).map((x) => `<span class="chip shotchip">${esc(t(SHOT_LABEL[x]))}</span>`).join('') +
    (d.tags.length || d.shots?.length ? '' : `<span class="note">${t('Add a vibe like warm, moody, film, bright, vivid or b&w, or a shot like close-ups or full body.')}</span>`);
}

/* ---- what's trending: Claude searches the web through our API (or, in the artifact, its own Claude) ---- */

function trendsHTML() {
  const route = claudeRoute();
  if (!route) return '';
  const tr = S.trends;
  const head = `<div class="row" style="justify-content:space-between;margin-top:12px">
    <span class="eyebrow">${t("What's trending")}</span>
    ${tr?.state === 'loading' ? `<span class="busy">${t('Claude is looking…')}</span>`
      : `<button class="btn sm" data-act="trends">✨ ${t(tr?.state === 'done' ? 'Refresh ideas' : 'Suggest trending briefs')}</button>`}</div>`;
  if (!tr) return head + `<p class="note">${t(route === 'server' ? 'Claude searches the web for photo styles trending on Instagram, TikTok, Xiaohongshu and Douyin and turns them into briefs. Uses Anthropic API credits; results are cached for a few hours.' : "Claude suggests trending briefs from what it knows (no live web search here).")}</p>`;
  if (tr.state === 'loading') return head;
  if (tr.state === 'failed') return head + `<p class="note err-text">${t('Couldn\'t get trends: {msg}', { msg: esc(tr.message) })}</p>`;
  return head + `<div class="trends">${tr.list.map((x, i) => `
    <div class="trend"><div><b>${esc(x.title)}</b>${x.platforms?.length ? ` <span class="mono note">${x.platforms.map((p) => ({ ig: 'IG', tt: 'TikTok', xhs: t('Xiaohongshu'), dy: t('Douyin') }[p])).join(' · ')}</span>` : ''}
      <div class="note">${esc(x.why || '')}</div><div class="mono" style="font-size:12px;margin-top:2px">“${esc(x.brief)}”</div>
      ${x.sources?.length ? `<div class="note">${x.sources.map((u, j) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t('source')} ${j + 1}</a>`).join(' · ')}</div>` : ''}</div>
      <button class="btn sm" data-trend="${i}">${t('Use')}</button></div>`).join('')}</div>
    <p class="note mono">${tr.live ? t('Live web search') : t('From Claude\'s knowledge, not live data')}${tr.cached ? ' · ' + t('cached') : ''}${tr.costUsd != null ? ' · ' + t('est. {cost}', { cost: fmtUsd(tr.costUsd) }) : ''}</p>`;
}

async function loadTrends() {
  const route = claudeRoute();
  if (!route || S.trends?.state === 'loading') return;
  S.trends = { state: 'loading' };
  render();
  try {
    if (route === 'server') {
      const r = await fetch(apiUrl('/api/trends'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ lang: getLang() }), signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw await apiError(r);
      const out = await r.json();
      S.trends = { state: 'done', list: out.trends || [], live: true, cached: out.cached, costUsd: out.cached ? null : out.costUsd };
    } else {
      const res = await S.sample.json(`List 6 photo styles and poses that are popular with creators on Instagram, TikTok, Xiaohongshu and Douyin. For each give title (max 5 words), brief (a culling brief for a photo app, max 14 words, with a photo count, the look and the kind of shot) and why (max 20 words). Write them in ${getLang() === 'zh' ? 'Simplified Chinese' : 'English'}. Output only a JSON array of {"title","brief","why"}.`, { modelTier: 'default' });
      S.trends = { state: 'done', list: (Array.isArray(res) ? res : []).slice(0, 8).map((x) => ({ title: String(x.title || '').slice(0, 60), brief: String(x.brief || '').slice(0, 160), why: String(x.why || '').slice(0, 200) })).filter((x) => x.title && x.brief), live: false };
    }
    if (!S.trends.list.length) S.trends = { state: 'failed', message: t('no usable ideas came back') };
  } catch (e) {
    S.trends = { state: 'failed', message: e?.name === 'TimeoutError' ? t('the Loupe server took too long to answer') : e instanceof TypeError ? t("couldn't reach the Loupe server") : e?.message || String(e) };
  }
  if (S.step === 'brief') render();
}

/* ---- step 3: pick ---- */

function renderPick(app) {
  const bursts = new Set(S.shots.filter((x) => x.burstSize > 1).map((x) => x.burst)).size;
  const dups = S.shots.filter((x) => x.dupOf).length;
  const ins = byId(S.inspect);
  const counts = {};
  for (const x of S.shots) if (x.shot) counts[x.shot] = (counts[x.shot] || 0) + 1;
  const visible = (x) => !S.shotFilter || x.shot === S.shotFilter;
  app.innerHTML = `
  <section class="view">
    <div class="head">
      <div>
        <div class="eyebrow">${t('Step 3 · Contact sheet')} ${S.sampleShots ? `<span class="sample-flag">${t('SAMPLE SHOOT')}</span>` : ''}</div>
        <h1>${t('<em>{picks}</em> picks from {n} frames', { picks: S.picks.length, n: S.shots.length })}</h1>
        <p class="lede">${tp(S.scenes.length, '{n} scene', '{n} scenes')} · ${tp(bursts, '{n} burst collapsed', '{n} bursts collapsed')} (${tp(dups, '{n} near-duplicate set aside', '{n} near-duplicates set aside')}). ${t('Circled frames are picks. Tap a frame to see why. Tap ＋ / ✓ to override, and Loupe learns from every change.')}</p>
      </div>
      <div class="row"><span id="busy" class="busy" hidden></span>
        <button class="btn" data-act="duel">${t('This or that')}</button>
        ${claudeRoute() === 'server' ? (aiBusy() ? `<button class="btn" data-act="stopAi">${t('Cancel')}</button>` : `<button class="btn" data-act="runAi">${t(S.selMode === 'claude' && S.ai?.state === 'done' ? 'Ask Claude again' : 'Select with Claude')}</button>`)
          : canJudge() ? (S.judging ? `<button class="btn" data-act="stopJudge">${t('Stop Claude')}</button>` : `<button class="btn" data-act="faces">${t(S.shots.some((x) => x.judge) ? 'Re-judge with Claude' : 'Judge with Claude')}</button>`) : ''}
        <button class="btn hot" data-go="edit" ${S.picks.length ? '' : 'disabled'}>${t('Edit picks →')}</button></div>
    </div>
    ${aiBannerHTML()}
    <div class="shotbar" role="group" aria-label="${t('Filter by shot')}">
      <button class="pchip" data-shot="" aria-pressed="${!S.shotFilter}">${t('All')} <span class="mono">${S.shots.length}</span></button>
      ${SHOTS.filter((k) => counts[k]).map((k) => `<button class="pchip" data-shot="${k}" aria-pressed="${S.shotFilter === k}">${t(SHOT_LABEL[k])} <span class="mono">${counts[k]}</span></button>`).join('')}
      <span class="note">${t(S.shots.some((x) => shotSource(x) === 'claude') ? 'Shot types from Claude' : 'Shot types estimated on your device')}</span>
    </div>
    <div class="grid2">
      <div>${S.scenes.map((sc, i) => sceneHTML(sc.filter(visible), i, sc)).join('')}</div>
      <aside class="side">
        <div class="panel stack">
          <div class="row" style="justify-content:space-between;align-items:flex-end">
            <div class="count">${S.picks.length}<small> / ${t('{n} asked', { n: S.target })}</small></div>
            <div class="chips">${S.dir.tags.map((x) => `<span class="chip">${esc(t(TAG_LABEL[x] || x))}</span>`).join('')}${(S.dir.shots || []).map((x) => `<span class="chip shotchip">${esc(t(SHOT_LABEL[x]))}</span>`).join('')}</div>
          </div>
          <div class="picklist">${S.picks.length ? S.picks.map((p) => {
            const c = S.selMode === 'claude' && aiPick(p.id);
            return `
            <div class="pick"><img src="${p.url}" alt="">
              <div><div class="mono" style="font-size:12px">${esc(p.name)} · ${c ? t('Claude #{n}', { n: c.rank }) : S.locked.has(p.id) ? t('your pick') : pct(p.score)}${p.shot ? ` · ${t(SHOT_LABEL[p.shot])}` : ''}</div>
              ${c?.reason ? `<div class="note" style="margin-top:2px">${esc(c.reason)}</div>`
                : S.selMode === 'claude' ? '' : `<div class="chips">${reasonsFor(p, S.weights, S.profile).map((r) => `<span class="chip">${esc(t(r))}</span>`).join('')}</div>`}</div></div>`;
          }).join('') : `<p class="note">${t(aiBusy() ? 'Claude is choosing…' : S.ai?.state === 'failed' ? 'No picks yet. Try Claude again, or use local-only selection.' : 'No picks yet.')}</p>`}</div>
        </div>
        ${ins ? inspectorHTML(ins) : ''}
      </aside>
    </div>
  </section>`;
  app.querySelectorAll('[data-shot]').forEach((b) => b.addEventListener('click', () => { S.shotFilter = b.dataset.shot || null; render(); }));
  setBusy(S.busy);
}

function sceneHTML(sc, i, all = sc) {
  if (!sc.length) return '';
  const t0 = all[0].time, t1 = all[all.length - 1].time;
  const cam = all.find((x) => x.exif.model)?.exif.model;
  return `<div class="scene">
    <div class="scene-h"><h2>${t('Scene {x}', { x: String.fromCharCode(65 + (i % 26)) })}</h2>
      <span class="mono note">${t0 ? `${fmtTime(t0)}${t1 && t1 - t0 > 60000 ? ' – ' + fmtClock(t1) : ''}` : t('grouped by look (no timestamps)')} · ${tp(sc.length, '{n} frame', '{n} frames')}${sc.length < all.length ? ' ' + t('of {n}', { n: all.length }) : ''}${cam ? ' · ' + esc(cam) : ''}</span></div>
    <div class="strip"><div class="frames">${sc.map((x) => frameHTML(x)).join('')}</div></div>
  </div>`;
}

function frameHTML(s) {
  const picked = isPicked(s);
  const num = S.shots.indexOf(s) + 1;
  const dupOf = s.dupOf && byId(s.dupOf);
  const flags = [];
  if (s.eyes != null && s.eyes < 0.4) flags.push(`<span class="tag amber">${t('EYES SHUT')}</span>`);
  else if (s.burstSize > 1 && !s.dupOf) flags.push(`<span class="tag amber">${t('BEST ×{n}', { n: s.burstSize })}</span>`);
  else if (dupOf) flags.push(`<span class="tag">${t('DUP {n}', { n: S.shots.indexOf(dupOf) + 1 })}</span>`);
  return `<div class="frame ${picked ? 'picked' : ''} ${s.dupOf ? 'dup' : ''} ${S.inspect === s.id ? 'inspect' : ''}">
    <button class="shot" data-act="inspect" data-id="${s.id}" style="border:0;padding:0;background:none;display:block;width:100%" aria-label="${t('Inspect frame {n}', { n: num })}">
      <img src="${s.url}" alt="" loading="lazy"></button>
    ${flags.join('')}
    <button class="x" data-act="toggle" data-id="${s.id}" aria-label="${t(picked ? 'Remove from picks' : 'Add to picks')}" aria-pressed="${picked}">${picked ? '✓' : '＋'}</button>
    ${picked ? LOOP : ''}
    <div class="meta"><span>${num}${s.burstSize > 1 ? 'A' : ''}${s.shot ? ` · ${t(SHOT_LABEL[s.shot])}` : ''}</span><span>${S.selMode === 'claude' && S.ai?.rankOf?.[s.id] ? '#' + S.ai.rankOf[s.id] : pct(s.score)}</span></div>
  </div>`;
}

function inspectorHTML(s) {
  const e = s.exif;
  const cam = [e.model, e.focal && `${Math.round(e.focal)}mm`, e.fnum && `f/${e.fnum.toFixed(1)}`, e.iso && `ISO ${e.iso}`].filter(Boolean).join(' · ');
  const src = s.source?.kind === 'pdf' ? t('PDF page {p} of {n}', { p: s.source.page, n: s.source.pages }) : s.source?.kind === 'heic' ? t('converted from HEIC') : '';
  return `<div class="panel stack">
    <div class="row" style="justify-content:space-between"><h2>${t('Frame {n}', { n: S.shots.indexOf(s) + 1 })}</h2><span class="score">${pct(s.score)}<small> /100</small></span></div>
    <div class="note mono">${esc(s.name)} · ${fmtClock(s.time)}${cam ? '<br>' + esc(cam) : ''}${src ? '<br>' + esc(src) : ''}</div>
    ${s.shot ? `<div class="note"><b>${t('Shot')}:</b> ${t(SHOT_LABEL[s.shot])} <span class="mono">(${t(shotSource(s) === 'claude' ? 'Claude' : 'estimated')})</span></div>` : ''}
    <div class="feat">${FEATURES.map((f) => `<div class="wt"><span>${t(f.label)}</span><div class="bar"><i style="width:${pct(s.x[f.key])}%"></i></div><span class="mono">${pct(s.x[f.key])}</span></div>`).join('')}</div>
    ${S.selMode === 'claude' && S.ai?.rankOf?.[s.id] ? `<p class="note"><b>${t('Claude ranked this #{r} of {n}.', { r: S.ai.rankOf[s.id], n: S.ai.ranking.length })}</b>${aiPick(s.id)?.reason ? ' ' + esc(aiPick(s.id).reason) : ''}</p>` : ''}
    ${s.judge ? `<p class="note">Claude: ${esc(s.judge.note || '')}</p>` : `<p class="note">${t('Taste and face scores are estimates (similarity to your past posts, skin regions) until Claude judges this frame.')}</p>`}
    ${s.dupOf ? `<p class="note">${t(S.selMode === 'claude' ? 'Near-duplicate of frame {n}, which Claude ranked higher.' : 'Near-duplicate of frame {n}, which scored higher.', { n: S.shots.indexOf(byId(s.dupOf)) + 1 })}</p>` : ''}
  </div>`;
}

function togglePick(id) {
  const s = byId(id);
  const added = !isPicked(s);
  if (S.selMode === 'claude' && S.ai?.state === 'done') {
    if (!added && aiPick(id)) { S.ai.rejects = (S.ai.rejects || 0) + 1; recordFeedback('reject', [s]); }
    else if (added) { const replacing = (S.ai.rejects || 0) > 0; if (replacing) S.ai.rejects--; recordFeedback(replacing ? 'replace' : 'add', [s]); }
  }
  const learned = learnFromOverride(S.weights, S.shots, S.picks, s, added);
  if (learned.pairs) {
    S.weights = learned.weights; S.duels += learned.pairs;
    saveTaste();
    toast(tp(learned.pairs, 'Noted. Your taste model learned from {n} comparison.', 'Noted. Your taste model learned from {n} comparisons.'));
  }
  if (!added) {
    S.locked.delete(id); S.banned.add(id);
  } else {
    S.banned.delete(id); S.locked.add(id);
    if (S.picks.length >= S.target) S.target++;
  }
  rescore();
  render();
}

/* ---- this or that ---- */

function openDuel() {
  const pair = nextPair(S.shots, S.seen, S.target);
  const layer = $('#layer');
  if (!pair) { layer.innerHTML = ''; toast(t('No close calls left to compare.')); render(); return; }
  const [a, b, key] = pair;
  layer.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${t('This or that')}">
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <div><div class="eyebrow">${t('Train your taste · {n} so far', { n: S.duels })}</div><h2 style="font-size:20px;margin-top:4px">${t('Which one would you post?')}</h2></div>
        <button class="btn sm" data-act="closeDuel">${t('Done')}</button></div>
      <div class="duel">
        <button data-win="a"><img src="${a.url}" alt="${t('Option A')}"><span>${t('A · ← key')}</span></button>
        <button data-win="b"><img src="${b.url}" alt="${t('Option B')}"><span>${t('B · → key')}</span></button>
      </div>
      <div class="row" style="justify-content:space-between">
        <span class="note">${t('Loupe asks about the closest calls, where your answer teaches it the most.')}</span>
        <button class="btn sm ghost" data-act="skipDuel">${t('Skip')}</button></div>
      ${weightsHTML(S.weights)}
    </div></div>`;
  const choose = (win) => {
    const [w, l] = win === 'a' ? [a, b] : [b, a];
    S.weights = updateWeights(S.weights, w.x, l.x);
    S.duels++; S.seen.add(key);
    saveTaste();
    rescore();
    openDuel();
  };
  layer.querySelectorAll('[data-win]').forEach((btn) => btn.addEventListener('click', () => choose(btn.dataset.win)));
  layer.querySelector('[data-act="skipDuel"]').addEventListener('click', () => { S.seen.add(key); openDuel(); });
  layer.querySelector('[data-act="closeDuel"]').addEventListener('click', closeDuel);
  duelKeys = (e) => { if (e.key === 'ArrowLeft') choose('a'); else if (e.key === 'ArrowRight') choose('b'); else if (e.key === 'Escape') closeDuel(); };
}
let duelKeys = null;
document.addEventListener('keydown', (e) => { if (duelKeys && $('#layer .modal')) duelKeys(e); });
function closeDuel() { $('#layer').innerHTML = ''; duelKeys = null; render(); }

/* ---- Claude judge: faces + taste, shown the creator's own posts as examples ---- */

const spread = (arr, k) => (arr.length <= k ? arr : Array.from({ length: k }, (_, i) => arr[Math.floor((i * arr.length) / k)]));
const clamp01 = (v) => Math.max(0, Math.min(1, +v || 0));

function judgePrompt(nRefs, n) {
  return `You are culling a photo shoot for a content creator.
${nRefs ? `Images 1 to ${nRefs} are photos this creator already edited and posted. Study them for the creator's taste: subjects, poses, angles, expressions, framing and mood.
Images ${nRefs + 1} to ${nRefs + n} are candidates from a new shoot. Call them photo 1 to ${n}.` : `The ${n} images are candidates from a new shoot, photo 1 to ${n}.`}
The creator's brief: "${S.brief.replace(/"/g, "'")}"
Return a JSON array with one object per candidate, in order:
{"photo": number, "person": boolean, "eyes_open": 0-1, "expression": 0-1, "angle": 0-1, "taste": 0-1, "faces": [[x0, y0, x1, y1]], "note": string}
taste: how likely this creator would pick this frame to post, judged against their posted examples and the brief.
Be strict: blinks, half-closed eyes, awkward mid-expressions, motion blur, unflattering angles and cut-off heads score low. Rank near-duplicates against each other honestly.
faces: a box around each visible face (forehead to chin) as fractions of image width and height, 0 to 1. Empty array if none.
note: at most 8 words on the deciding reason.
Output only the JSON array.`;
}

const validBoxes = (arr) => (Array.isArray(arr) ? arr : [])
  .filter((b) => Array.isArray(b) && b.length === 4 && b.every((v) => v >= 0 && v <= 1) && b[2] > b[0] && b[3] > b[1]);

// Measure how faces were retouched in the past edits, using Claude's face boxes on the full-size originals.
async function findRefFaces(signal) {
  const todo = S.refs.filter((r) => !r.faceChecked);
  if (!todo.length) return;
  const per = Math.max(1, Math.min(S.sampleImages.maxCount || 8, 16));
  for (let i = 0; i < todo.length && !signal.aborted; i += per) {
    const batch = todo.slice(i, i + per);
    setBusy(t('Claude is finding faces in your past edits ({i}/{n})…', { i, n: todo.length }));
    const res = await S.sample.json(`These ${batch.length} photos are numbered 1 to ${batch.length}. For each, return {"photo": number, "faces": [[x0, y0, x1, y1]]}: a box around each visible face (forehead to chin) as fractions of image width and height, 0 to 1. Empty array if there is no face. Output only the JSON array.`,
      { images: batch.map((r) => r.thumb), modelTier: 'default', signal });
    for (const [j, r] of (Array.isArray(res) ? res : []).entries()) {
      const ref = batch[(r.photo | 0) - 1] || batch[j];
      if (!ref) continue;
      ref.faceChecked = true;
      const boxes = validBoxes(r.faces);
      if (!boxes.length) { ref.skin = null; if (ref.stored) S.vault?.putRef(serializeRef(ref)).catch(() => {}); continue; }
      const bmp = await decode(ref.blob || ref.thumb);
      ref.skin = skinStats(bmp, mainFace(boxes));
      if (bmp.close) bmp.close();
      if (ref.stored) S.vault?.putRef(serializeRef(ref)).catch(() => {});
    }
  }
  rebuildProfile();
}

function applyJudgments(batch, res) {
  (Array.isArray(res) ? res : []).forEach((r, i) => {
    // backend results carry the frame id; artifact results carry the photo number
    const s = r.id != null ? batch.find((b) => b.id === r.id) : batch[(r.photo | 0) - 1] || batch[i];
    if (!s) return;
    const boxes = validBoxes(r.faces);
    const eyes = clamp01(r.eyes_open), ex = clamp01(r.expression), an = clamp01(r.angle);
    s.judge = { taste: clamp01(r.taste), note: String(r.note || '').slice(0, 70), shot: SHOTS.includes(r.shot) ? r.shot : null };
    s.face = r.person === false ? { score: 0.5, eyes: 1, boxes: [] } : { score: 0.4 * eyes + 0.35 * ex + 0.25 * an, eyes, boxes };
  });
  refreshShots(); // Claude's shot categories replace the on-device estimates
}

/* ---- Claude selection through the Loupe backend ---- */

const aiBusy = () => S.ai?.state === 'preparing' || S.ai?.state === 'analyzing';
const aiPick = (id) => S.ai?.selected?.find((x) => x.id === id) || null;
const fmtUsd = (v) => (v == null ? '' : v < 0.01 ? '<$0.01' : '$' + v.toFixed(2));
const fmtK = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));

// Simple on-device checks sent as hints. Claude is told to trust the image over these.
function localFlags(s) {
  const f = [];
  if (s.x?.sharp != null && s.x.sharp < 0.2) f.push('blurry');
  if (s.feat.meanL < 22 || s.feat.clipLo > 0.25) f.push('dark');
  if (s.feat.clipHi > 0.12) f.push('bright');
  if (s.eyes != null && s.eyes < 0.4) f.push('eyes_closed');
  if (Array.isArray(s.faces) && !s.faces.length && s.feat.skinFrac < 0.01) f.push('no_face');
  return f;
}

// Which frames to send when the shoot is bigger than one request allows: whole bursts in
// order of their best local score, so near-duplicates are always compared side by side.
function aiCandidates(max) {
  if (S.shots.length <= max) return S.shots.slice();
  const byBurst = new Map();
  for (const s of S.shots) (byBurst.get(s.burst) || byBurst.set(s.burst, []).get(s.burst)).push(s);
  const groups = [...byBurst.values()].map((g) => g.sort((a, b) => b.score - a.score)).sort((a, b) => b[0].score - a[0].score);
  const out = [];
  for (const g of groups) for (const s of g) if (out.length < max) out.push(s);
  return out;
}

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function apiError(r) {
  const out = await r.json().catch(() => null);
  const e = new Error(out?.error?.message || t('The Loupe server answered {status}.', { status: r.status }));
  e.code = out?.error?.code || `http_${r.status}`;
  e.requestId = out?.requestId;
  return e;
}

// Cull with Claude: local preprocessing already ran in cull(); this sends previews + metadata
// to POST /api/select and shows Claude's choice. Failure never falls back to local scoring on its own.
async function runClaudeSelection() {
  if (claudeRoute() !== 'server' || aiBusy()) return;
  const ctrl = new AbortController();
  S.selMode = 'claude';
  S.ai = { state: 'preparing', ctrl, startedAt: Date.now(), detail: t('Checking the shoot on your device…') };
  S.picks = [];
  render();
  try {
    // limits (and a wake-up call: free Render services sleep and can take ~a minute to start)
    if (!S.server) {
      S.ai.detail = t('Connecting to the Loupe server…');
      render();
      const h = await fetch(apiUrl('/api/health'), { cache: 'no-store', signal: AbortSignal.any ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(90000)]) : ctrl.signal });
      if (!h.ok) throw await apiError(h);
      const health = await h.json();
      if (!health?.ok || !health.limits) throw Object.assign(new Error(t('The Loupe server did not answer as expected.')), { code: 'bad_health' });
      S.server = { ...health.limits, model: health.model };
    }
    const max = S.server.maxCandidates;
    const cands = aiCandidates(max);
    const refs = spread(S.refs, Math.min(3, S.server.maxReferences));
    const target = Math.min(S.target, cands.length);
    S.ai.detail = t(refs.length ? 'Compressing {n} previews and {r} past edits…' : 'Compressing {n} previews…', { n: cands.length, r: refs.length });
    render();
    const tooBig = (b) => b.size > S.server.maxImageBytes;
    const body = {
      brief: S.brief.slice(0, 500),
      target,
      lang: getLang(),
      // a guest's aesthetic lives in their browser; a signed-in user's is read from their account by the server
      ...(S.auth?.registered() ? {} : statedCount(cleanStated(S.stated)) ? { stated: cleanStated(S.stated) } : {}),
      styleTags: S.profile ? describeProfile(S.profile).slice(0, 12) : [],
      references: await Promise.all(refs.filter((r) => !tooBig(r.thumb)).map(async (r, i) => ({ id: `ref-${i + 1}`, data: await toBase64(r.thumb) }))),
      candidates: await Promise.all(cands.filter((s) => !tooBig(s.thumb)).map(async (s) => ({
        id: s.id,
        data: await toBase64(s.thumb),
        meta: {
          ...(s.time ? { takenAt: new Date(s.time).toISOString() } : {}),
          ...(s.origW ? { width: s.origW, height: s.origH } : {}),
          scene: s.scene ?? 0, burst: s.burst ?? 0, burstSize: s.burstSize || 1,
          flags: localFlags(s),
        },
      }))),
    };
    if (ctrl.signal.aborted) throw Object.assign(new Error(t('Cancelled.')), { name: 'AbortError' });
    const payloadKb = Math.round(JSON.stringify(body).length / 1024);
    S.ai = { ...S.ai, state: 'analyzing', sent: body.candidates.length, total: S.shots.length, refs: body.references.length, payloadKb, sentAt: Date.now(),
      detail: [tp(body.candidates.length, 'Claude is looking at {n} photo', 'Claude is looking at {n} photos'),
        body.candidates.length < S.shots.length ? t('(of {n}; the rest were set aside by local checks)', { n: S.shots.length }) : '',
        body.references.length ? t('next to {n} of your past edits', { n: body.references.length }) : ''].filter(Boolean).join(' ') + (getLang() === 'zh' ? '。' : '.') };
    render();
    const r = await fetch(apiUrl('/api/select'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify(body),
      signal: AbortSignal.any ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(240000)]) : ctrl.signal,
    });
    if (!r.ok) throw await apiError(r);
    const out = await r.json();
    if (!Array.isArray(out?.selected) || !Array.isArray(out.ranking)) throw Object.assign(new Error(t('The Loupe server returned an unexpected answer.')), { code: 'bad_response' });
    const sentIds = new Set(body.candidates.map((c) => c.id));
    const ranking = out.ranking.filter((id) => sentIds.has(id));
    applyJudgments(cands, out.results || []);
    S.ai = {
      state: 'done', ctrl: null, sent: body.candidates.length, total: S.shots.length,
      selected: out.selected.filter((x) => sentIds.has(x.id)), ranking,
      rankOf: Object.fromEntries(ranking.map((id, i) => [id, i + 1])),
      usage: out.usage, costUsd: out.costUsd, model: out.model, requestId: out.requestId,
      sessionId: out.sessionId || null, quota: out.quota || null, personalized: !!out.personalized,
      seconds: Math.round((Date.now() - S.ai.startedAt) / 100) / 10,
    };
    S.lastUsage = out.usage;
    S.editedCache = {};
    rescore();
    S.inspect = S.picks[0]?.id || S.inspect;
    S.active = S.picks[0]?.id || null;
  } catch (e) {
    const cancelled = ctrl.signal.aborted;
    const timedOut = e?.name === 'TimeoutError';
    const offline = e instanceof TypeError; // network or CORS failure
    S.ai = {
      state: 'failed', ctrl: null,
      cancelled,
      message: cancelled ? t('You cancelled the Claude selection.')
        : timedOut ? t('The Loupe server took too long to answer.')
        : offline ? t("Couldn't reach the Loupe server{at}. It may be asleep, down, or not allowing this site (CORS).", { at: API_BASE ? ` (${API_BASE})` : '' })
        : e?.message || t('Something went wrong.'),
      code: cancelled ? 'cancelled' : timedOut ? 'timeout' : offline ? 'unreachable' : e?.code,
      requestId: e?.requestId,
    };
    S.picks = [];
  }
  render();
}

function useLocalSelection() {
  S.ai?.ctrl?.abort();
  S.selMode = 'local';
  S.ai = { state: 'local' };
  for (const s of S.shots) s.dupOf = null;
  rescore();
  S.inspect = S.picks[0]?.id || null;
  S.active = S.picks[0]?.id || null;
  render();
}

function aiBannerHTML() {
  const a = S.ai;
  if (!a) {
    if (!S.culled || claudeRoute()) return '';
    return `<div class="ai-banner local" role="status"><div><b>${t('Local-only selection.')}</b> ${t("Claude isn't connected on this page, so these picks come from on-device scoring.")}</div></div>`;
  }
  if (a.state === 'preparing') return `<div class="ai-banner busy" role="status" aria-live="polite"><span class="spin" aria-hidden="true"></span><div><b>${t('Preparing photos')}</b><div class="note">${esc(a.detail || '')}</div></div></div>`;
  if (a.state === 'analyzing') return `<div class="ai-banner busy" role="status" aria-live="polite"><span class="spin" aria-hidden="true"></span><div><b>${t('Analyzing with Claude')}</b><div class="note">${esc(a.detail || '')} ${t('Sent {kb} KB. This usually takes 20 to 60 seconds.', { kb: a.payloadKb })}</div></div></div>`;
  if (a.state === 'done') {
    const u = a.usage || {};
    return `<div class="ai-banner ok" role="status"><div><b>${t('Selection complete.')}</b> ${t('Claude chose {k} of {n} photos.', { k: a.selected.length, n: a.sent })}${a.sent < a.total ? ' ' + t('({n} set aside by local checks)', { n: a.total - a.sent }) : ''}
      <div class="note mono">${esc(a.model || '')} · ${t('{in} in / {out} out tokens', { in: fmtK(u.input_tokens || 0), out: fmtK(u.output_tokens || 0) })} · ${t('est. {cost}', { cost: fmtUsd(a.costUsd) })} · ${a.seconds}s${a.quota ? ` · ${t('{used} of {limit} today', a.quota)}` : ''}${a.requestId ? ` · ${t('request')} ${esc(a.requestId.slice(0, 8))}` : ''}</div>
      ${a.personalized ? `<div class="note">${t(S.auth?.registered() ? 'Picked with your saved aesthetic and past choices.' : 'Picked with your saved aesthetic.')}</div>` : ''}</div></div>`;
  }
  if (a.state === 'failed') return `<div class="ai-banner err" role="alert"><div><b>${t('AI selection failed.')}</b> ${esc(a.message)}${a.code && !a.cancelled ? ` <span class="mono note">(${esc(a.code)}${a.requestId ? ' · ' + esc(a.requestId.slice(0, 8)) : ''})</span>` : ''}
      <div class="note">${t('No photos were picked. Nothing is chosen for you until you decide.')}</div></div>
      <div class="row">${S.auth && !S.auth.registered() && /auth|session|quota|guest/.test(a.code || '') ? `<button class="btn sm primary" data-act="signIn">${t('Sign in with Google')}</button>` : ''}<button class="btn sm ${S.auth && !S.auth.registered() && /auth|session|quota|guest/.test(a.code || '') ? '' : 'primary'}" data-act="runAi">${t('Try Claude again')}</button><button class="btn sm" data-act="localSelect">${t('Use local-only selection')}</button></div></div>`;
  if (a.state === 'local') {
    const why = a.auto ? t("This sample was picked on your device when the page opened; Claude hasn't looked at it yet.")
      : !claudeRoute() ? t("Claude isn't connected on this page, so these picks come from on-device scoring.")
      : t('Claude was not used for these picks.');
    return `<div class="ai-banner local" role="status"><div><b>${t('Local-only selection.')}</b> ${why}</div>${claudeRoute() === 'server' ? `<div class="row"><button class="btn sm primary" data-act="runAi">${t('Select with Claude')}</button></div>` : ''}</div>`;
  }
  return '';
}

async function judgeWithClaude() {
  if (claudeRoute() !== 'artifact' || S.judging) return;
  const per = Math.max(4, Math.min(S.sampleImages.maxCount || 8, 16));
  const refs = spread(S.refs, Math.min(3, per - 3));
  const perBatch = per - refs.length;
  // judge everything that could make the cut, with whole bursts so a blink can lose to its sibling
  const ranked = S.shots.filter((s) => !s.dupOf).sort((a, b) => b.score - a.score);
  const bursts = new Set(ranked.slice(0, Math.max(24, S.target * 3)).map((s) => s.burst));
  const pool = S.shots.filter((s) => bursts.has(s.burst)).slice(0, 72);
  const ctrl = new AbortController();
  S.judging = ctrl;
  render();
  let done = 0, failed = null;
  try { await findRefFaces(ctrl.signal); } catch (e) { failed = e; }
  for (let i = 0; i < pool.length && !ctrl.signal.aborted && !failed; i += perBatch) {
    const batch = pool.slice(i, i + perBatch);
    setBusy(t('Claude has judged {done} of {n} frames…', { done, n: pool.length }));
    try {
      const res = await S.sample.json(judgePrompt(refs.length, batch.length), {
        images: [...refs.map((r) => r.thumb), ...batch.map((b) => b.thumb)], modelTier: 'default', signal: ctrl.signal,
      });
      applyJudgments(batch, res);
      done += batch.length;
      rescore();
    } catch (e) { failed = e; break; }
  }
  S.judging = null;
  S.editedCache = {}; // face boxes may have changed
  setBusy(null);
  if (failed && !ctrl.signal.aborted) toast(failed.code === 'not_granted' ? t('Claude access was declined, so picks use local scores only.') : t("Claude couldn't finish judging: {err}", { err: failed.message || failed.code }));
  else if (done) toast(t('Claude judged {n} frames against your past posts. Picks updated.', { n: done }));
  rescore();
  render();
}

/* ---- step 4: edit ---- */

const adjFor = (id) => (S.adj[id] ||= defaultAdjust());

// best available face boxes: landmark detector, then Claude, then the skin-color guess
const facesOf = (s) => {
  if (s.faces?.length) return s.faces.map((f) => f.box);
  if (s.face?.boxes) return s.face.boxes;
  if (s.faces === null && s.feat.faceBox) return [s.feat.faceBox];
  return [];
};

function faceFor(s, src) {
  const boxes = facesOf(s);
  const key = JSON.stringify(boxes);
  if (s.faceKey !== key) { s.faceKey = key; s.faceStats = boxes.length ? skinStats(src, mainFace(boxes)) : null; }
  const a = adjFor(s.id);
  const plan = facePlan(S.profile?.face?.n ? S.profile.face : null, s.faceStats, a);
  // reshape: main face only, from its landmarks. Auto amounts move its proportions toward the profile's.
  const f = mainFaceObj(s.faces);
  if (!f?.pts) return { boxes, stats: s.faceStats, plan, warp: null };
  const target = S.profile?.face?.shape || null;
  const tkey = target ? JSON.stringify(target) : '';
  if (s.shapeKey !== tkey) { s.shapeKey = tkey; s.shapeAuto = target ? solveShape(toPx(f.pts, s.origW, s.origH), target) : null; }
  return { boxes, stats: s.faceStats, plan, warp: { pts: f.pts, amounts: shapeAmounts(a, s.shapeAuto) }, auto: s.shapeAuto };
}

const PROPS = [
  ['eye', 'Eyes', 'width ÷ face width'], ['nose', 'Nose', 'width ÷ face width'],
  ['width', 'Face', 'cheek width ÷ height'], ['jaw', 'Jaw', 'lower ÷ cheek width'], ['chin', 'Lower face', 'nose-to-chin ÷ face height'],
];
const fmtProp = (k, v) => (k === 'width' || k === 'jaw' ? v.toFixed(2) : Math.round(v * 100) + '%');

function proportionsHTML(sh) {
  return `<div class="eyebrow" style="margin-top:6px">${t('Face proportions · used by Match my proportions')}</div>
    <dl class="kv mono props">${PROPS.map(([k, label, how]) => `<dt>${t(label)} <small>${t(how)}</small></dt><dd>${fmtProp(k, sh.show[k])}</dd>`).join('')}</dl>
    <div class="note">${tp(sh.n, 'Median of {n} past edit with a front-facing face.', 'Median of {n} past edits with a front-facing face.')}</div>`;
}

// This photo's proportions, after the edit, and the creator's typical ones.
function shapeStatus(s, face) {
  if (!face.warp) return `<p class="note">${t("Face shape tools need the face landmarks, which weren't found in this photo.")}</p>`;
  const P = toPx(face.warp.pts, s.origW, s.origH);
  const before = measureShape(P), after = measureShape(forwardPts(P, buildOps(P, face.warp.amounts)));
  const target = S.profile?.face?.shape;
  const turned = Math.abs(before.yaw) > 0.3;
  return `<table class="props-table mono"><thead><tr><th></th><th>${t('Photo')}</th><th>${t('Edited')}</th><th>${t('Your look')}</th></tr></thead><tbody>
    ${PROPS.map(([k, label]) => `<tr><th>${t(label)}</th><td>${fmtProp(k, before.show[k])}</td><td>${fmtProp(k, after.show[k])}</td><td>${target ? fmtProp(k, target.show[k]) : '–'}</td></tr>`).join('')}
    </tbody></table>
    <p class="note">${!target ? t('None of your past edits had a clear front-facing face yet, so only the manual shape sliders apply.')
      : turned ? t("Head is turned, so proportions can't be compared fairly. Auto-match is off for this photo; manual sliders still work.")
      : tp(target.n, 'Proportions are nudged toward the median of {n} past edit, capped to stay subtle. Main face only.', 'Proportions are nudged toward the median of {n} past edits, capped to stay subtle. Main face only.')}</p>`;
}
const previewCache = new Map();

async function previewSource(s, side = 1200) {
  const key = s.id + ':' + side;
  if (previewCache.has(key)) return previewCache.get(key);
  const bmp = await decode(s.blob);
  const c = scaledCanvas(bmp, side);
  if (bmp.close) bmp.close();
  if (previewCache.size > 6) previewCache.delete(previewCache.keys().next().value);
  previewCache.set(key, c);
  return c;
}

let editTimer = 0, lastAfter = null, lastBefore = null, lastFaces = [];

function faceStatus(face) {
  if (!face.boxes.length) return t('No face found in this photo, so Match my look leaves it unchanged.') + (canJudge() ? ' ' + t('Judging with Claude finds faces more reliably.') : '');
  if (!S.profile?.face?.n) return t('Face found, but none of your past edits had a detectable face yet. Add a few where your face is visible.');
  if (!face.stats) return t('Face found, but too little visible skin to measure.');
  const p = face.plan, sg = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);
  return tp(S.profile.face.n, 'Face: brightness {dL} · warmth {db} · rosiness {da} · {smooth}% smoothing, matched to {n} past edit.', 'Face: brightness {dL} · warmth {db} · rosiness {da} · {smooth}% smoothing, matched to {n} past edits.',
    { dL: sg(p.dL), db: sg(p.db), da: sg(p.da), smooth: Math.round(p.smooth * 100) });
}

function renderEdit_(app) {
  if (!S.active || !isPicked(byId(S.active))) S.active = S.picks[0]?.id;
  const s = byId(S.active);
  const a = adjFor(s.id);
  app.innerHTML = `
  <section class="view">
    <div class="head">
      <div>
        <div class="eyebrow">${t('Step 4 · Auto-edit')}</div>
        <h1>${t('Faces edited to <em>your look</em>')}</h1>
        <p class="lede">${t('Match my look only touches faces: skin brightness, color and smoothness, and face proportions like eye, nose and face size, move toward how you retouched your past photos. The rest of each photo keeps its original tone unless you change it with the sliders. Drag the divider to compare, or enlarge to check the detail.')}</p>
      </div>
      <div class="row"><span id="busy" class="busy" hidden></span>
        <button class="btn" data-act="exportAll">${t('Export all')}</button>
        <button class="btn hot" data-go="cover">${t('Pick covers →')}</button></div>
    </div>
    <div class="editor">
      <div class="reel">${S.picks.map((p) => `<button data-act="active" data-id="${p.id}" aria-pressed="${p.id === s.id}"><img src="${p.url}" alt="${esc(p.name)}"></button>`).join('')}</div>
      <div class="stage"><span class="lbl" style="left:24px">${t('BEFORE')}</span><span class="lbl" style="right:24px">${t('AFTER')}</span>
        <div class="compare" id="compare"><canvas id="view" width="10" height="10"></canvas></div>
        <button class="zoom-btn" data-act="zoom" aria-label="${t('Enlarge photo to see detail')}">⤢ ${t('Enlarge')}</button></div>
      <div class="panel stack">
        <div class="row" style="justify-content:space-between"><h2>${esc(s.name)}</h2><span class="note mono">${S.profile ? t('profile · {n} refs', { n: S.profile.n }) : t('no profile yet')}</span></div>
        <section class="esec">
          <div class="eyebrow">${t('Match my look')}</div>
          <div class="sliders">${ADJUST.filter((d) => d.group === 'match').map((d) => sliderHTML(d, a)).join('')}</div>
          <p class="note" id="faceStatus">${t('Reading the face…')}</p>
          <div id="shapeStatus"></div>
          <label class="row" style="font-size:13px;font-weight:600"><input type="checkbox" id="showFaces" ${S.showFaces ? 'checked' : ''}> ${t('Outline detected faces')}</label>
        </section>
        <details class="esec" open><summary class="eyebrow">${t('Face shape')}</summary>
          <p class="note">${t('Adds to Match my proportions. Applies to the main face.')}</p>
          <div class="sliders">${ADJUST.filter((d) => d.group === 'shape').map((d) => sliderHTML(d, a)).join('')}</div>
        </details>
        <details class="esec" open><summary class="eyebrow">${t('Skin & photo')}</summary>
          <div class="sliders">${ADJUST.filter((d) => d.group === 'photo').map((d) => sliderHTML(d, a)).join('')}
            <label class="row" style="font-size:13px;font-weight:600"><input type="checkbox" id="adj-mono" ${a.mono ? 'checked' : ''}> ${t('Black & white')}</label></div>
        </details>
        <div class="row">
          <button class="btn sm" data-act="resetAdj">${t('Reset')}</button>
          <button class="btn sm" data-act="applyAll">${t('Apply to all picks')}</button>
        </div>
        <div class="row">
          <button class="btn sm primary" data-act="exportOne">${t('Export this photo')}</button>
        </div>
      </div>
    </div>
  </section>`;
  app.querySelectorAll('[data-adj]').forEach((inp) => inp.addEventListener('input', () => {
    const d = ADJUST.find((x) => x.key === inp.dataset.adj);
    a[d.key] = +inp.value;
    $('#v-' + d.key).textContent = fmtAdj(d, a[d.key]);
    delete S.editedCache[s.id];
    scheduleEdit(s);
  }));
  $('#showFaces').addEventListener('change', (e) => { S.showFaces = e.target.checked; compose(); });
  $('#adj-mono').addEventListener('change', (e) => { a.mono = e.target.checked ? 1 : 0; delete S.editedCache[s.id]; scheduleEdit(s); });
  wireCompare();
  setBusy(S.busy);
  scheduleEdit(s, 0);
}

const sliderHTML = (d, a) => `
  <div class="slider ${d.group === 'match' ? 'key' : ''}"><label for="adj-${d.key}">${t(d.label)}<span id="v-${d.key}">${fmtAdj(d, a[d.key])}</span></label>
  <input type="range" id="adj-${d.key}" data-adj="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${a[d.key]}"></div>`;

function fmtAdj(d, v) {
  if (d.min === 0) return `${Math.round(v * 100)}%`;
  return `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
}

function scheduleEdit(s, delay = 70) {
  clearTimeout(editTimer);
  editTimer = setTimeout(async () => {
    const src = await previewSource(s, 1100);
    if (S.step !== 'edit' || S.active !== s.id) return;
    lastBefore = src;
    const face = faceFor(s, src);
    lastAfter = renderEdit(src, adjFor(s.id), face);
    lastFaces = face.boxes;
    const st = $('#faceStatus');
    if (st) st.textContent = faceStatus(face);
    const ss = $('#shapeStatus');
    if (ss) ss.innerHTML = shapeStatus(s, face);
    compose();
  }, delay);
}

function compose() {
  const v = $('#view');
  if (!v || !lastAfter) return;
  const w = lastAfter.width, h = lastAfter.height;
  if (v.width !== w || v.height !== h) { v.width = w; v.height = h; }
  const ctx = v.getContext('2d');
  const x = Math.round(w * S.split);
  ctx.drawImage(lastAfter, 0, 0);
  ctx.drawImage(lastBefore, 0, 0, x, h, 0, 0, x, h);
  if (S.showFaces) {
    ctx.save(); ctx.strokeStyle = '#ffbf2e'; ctx.lineWidth = Math.max(2, w / 300); ctx.setLineDash([8, 6]);
    for (const b of lastFaces) ctx.strokeRect(b[0] * w, b[1] * h, (b[2] - b[0]) * w, (b[3] - b[1]) * h);
    ctx.restore();
  }
  ctx.fillStyle = '#fff';
  ctx.fillRect(x - 1, 0, 2, h);
  ctx.beginPath(); ctx.arc(x, h / 2, Math.max(12, w * 0.022), 0, 7); ctx.fill();
  const r = Math.max(12, w * 0.022) * 0.45, cy = h / 2;
  ctx.fillStyle = '#111';
  for (const dir of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x + dir * r * 1.2, cy); ctx.lineTo(x + dir * r * 0.25, cy - r * 0.8); ctx.lineTo(x + dir * r * 0.25, cy + r * 0.8); ctx.fill();
  }
}

function wireCompare() {
  const el = $('#compare');
  let drag = false;
  const move = (e) => {
    const r = $('#view').getBoundingClientRect();
    S.split = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    compose();
  };
  el.addEventListener('pointerdown', (e) => { drag = true; el.setPointerCapture(e.pointerId); move(e); });
  el.addEventListener('pointermove', (e) => drag && move(e));
  el.addEventListener('pointerup', () => (drag = false));
  el.addEventListener('dblclick', () => openZoom(byId(S.active)));
}

/* ---- enlarge: full-screen viewer with zoom + pan, before / after / split ---- */

let zoomKeys = null, zoomToken = null;

async function openZoom(s) {
  if (!s || !lastAfter) return;
  const layer = $('#layer');
  layer.innerHTML = `<div class="zoomer" role="dialog" aria-modal="true" aria-label="${t('Enlarged photo')}">
    <div class="zbar">
      <strong class="zname">${esc(s.name)}</strong>
      <div class="seg" role="group" aria-label="${t('Show')}">
        <button data-zmode="after" aria-pressed="true">${t('After')}</button><button data-zmode="before" aria-pressed="false">${t('Before')}</button><button data-zmode="split" aria-pressed="false">${t('Split')}</button></div>
      <input type="range" id="zsplit" min="0" max="1" step="0.01" value="${S.split}" aria-label="${t('Split position')}" hidden>
      <div class="seg"><button data-z="out" aria-label="${t('Zoom out')}">−</button><span class="zpct mono" id="zpct">${t('Fit')}</span><button data-z="in" aria-label="${t('Zoom in')}">+</button></div>
      <button class="btn sm" data-z="fit">${t('Fit')}</button>
      <button class="btn sm" data-z="face">${t('Face')}</button>
      <span class="busy" id="zbusy">${t('Rendering full detail…')}</span>
      <button class="btn sm primary zclose" data-z="close" aria-label="${t('Close enlarged view')}">${t('Done')}</button>
    </div>
    <div class="zview" id="zview"><canvas id="zc"></canvas></div>
    <div class="zhint note">${t('Scroll or pinch to zoom · drag to move · double-click to zoom in · hold B for before · Esc to close')}</div>
  </div>`;
  const token = (zoomToken = {});
  const view = $('#zview'), cv = $('#zc'), ctx = cv.getContext('2d');
  const V = { mode: 'after', peek: false, z: 1, tx: 0, ty: 0, fit: 1, after: lastAfter, before: lastBefore };
  const draw = () => {
    const { after, before } = V, w = after.width, h = after.height;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const mode = V.peek ? 'before' : V.mode;
    ctx.drawImage(mode === 'before' ? before : after, 0, 0, w, h);
    if (mode === 'split') {
      const x = Math.round(w * S.split);
      ctx.drawImage(before, 0, 0, before.width * S.split, before.height, 0, 0, x, h);
      ctx.fillStyle = '#fff'; ctx.fillRect(x - Math.max(1, w / 1200), 0, Math.max(2, w / 600), h);
    }
  };
  const apply = () => {
    const vw = view.clientWidth, vh = view.clientHeight, w = cv.width * V.z, h = cv.height * V.z;
    V.tx = w <= vw ? (vw - w) / 2 : Math.min(0, Math.max(vw - w, V.tx));
    V.ty = h <= vh ? (vh - h) / 2 : Math.min(0, Math.max(vh - h, V.ty));
    cv.style.transform = `translate(${V.tx}px, ${V.ty}px) scale(${V.z})`;
    cv.classList.toggle('px', V.z * devicePixelRatio > 2.5); // show real pixels when far in
    $('#zpct').textContent = V.z <= V.fit * 1.01 ? t('Fit') : Math.round((V.z / V.fit) * 100) + '%';
  };
  const fit = () => {
    V.fit = Math.min(view.clientWidth / cv.width, view.clientHeight / cv.height);
    V.z = V.fit; apply();
  };
  const zoomAt = (factor, cx = view.clientWidth / 2, cy = view.clientHeight / 2) => {
    const z = Math.max(V.fit, Math.min(V.fit * 16, V.z * factor));
    V.tx = cx - ((cx - V.tx) * z) / V.z; V.ty = cy - ((cy - V.ty) * z) / V.z; V.z = z;
    apply();
  };
  const toFace = () => {
    const b = mainFace(facesOf(s));
    if (!b) { toast(t('No face found to zoom to.')); return; }
    const fw = (b[2] - b[0]) * cv.width, fh = (b[3] - b[1]) * cv.height;
    V.z = Math.max(V.fit, Math.min(V.fit * 16, Math.min(view.clientWidth / fw, view.clientHeight / fh) * 0.6));
    V.tx = view.clientWidth / 2 - ((b[0] + b[2]) / 2) * cv.width * V.z;
    V.ty = view.clientHeight / 2 - ((b[1] + b[3]) / 2) * cv.height * V.z;
    apply();
  };
  draw(); fit();

  // pan, pinch, wheel, double-click
  const pts = new Map();
  let last = null;
  const rel = (e) => { const r = view.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const pinch = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  view.addEventListener('pointerdown', (e) => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); last = pts.size === 2 ? pinch() : rel(e); });
  view.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, rel(e));
    if (pts.size === 2) {
      const p = pinch();
      V.tx += p.m[0] - last.m[0]; V.ty += p.m[1] - last.m[1];
      zoomAt(p.d / (last.d || p.d), p.m[0], p.m[1]);
      last = p;
    } else if (pts.size === 1 && last && !last.m) {
      const p = rel(e);
      V.tx += p[0] - last[0]; V.ty += p[1] - last[1]; last = p; apply();
    }
  });
  const up = (e) => { pts.delete(e.pointerId); last = pts.size === 1 ? [...pts.values()][0] : null; };
  view.addEventListener('pointerup', up);
  view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = rel(e); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), x, y); }, { passive: false });
  view.addEventListener('dblclick', (e) => { const [x, y] = rel(e); if (V.z > V.fit * 1.05) fit(); else zoomAt(3, x, y); });

  const setMode = (m) => {
    V.mode = m;
    layer.querySelectorAll('[data-zmode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.zmode === m));
    $('#zsplit').hidden = m !== 'split';
    draw();
  };
  layer.querySelectorAll('[data-zmode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.zmode)));
  $('#zsplit').addEventListener('input', (e) => { S.split = +e.target.value; draw(); });
  const close = () => { layer.innerHTML = ''; zoomKeys = null; zoomToken = null; window.removeEventListener('resize', onResize); compose(); };
  layer.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => {
    ({ in: () => zoomAt(1.5), out: () => zoomAt(1 / 1.5), fit, face: toFace, close })[b.dataset.z]();
  }));
  const onResize = () => { const was = V.z / V.fit; V.fit = Math.min(view.clientWidth / cv.width, view.clientHeight / cv.height); V.z = V.fit * was; apply(); };
  window.addEventListener('resize', onResize);
  zoomKeys = (e) => {
    if (e.type === 'keyup') { if (e.key === 'b' || e.key === 'B') { V.peek = false; draw(); } return; }
    if (e.key === 'Escape') close();
    else if (e.key === '+' || e.key === '=') zoomAt(1.5);
    else if (e.key === '-') zoomAt(1 / 1.5);
    else if (e.key === '0') fit();
    else if ((e.key === 'b' || e.key === 'B') && !V.peek) { V.peek = true; draw(); }
  };
  layer.querySelector('[data-z="close"]').focus();

  // swap in a sharper render, keeping the same view
  const src = await previewSource(s, 2400);
  if (zoomToken !== token) return;
  const after = renderEdit(src, adjFor(s.id), faceFor(s, src));
  if (zoomToken !== token) return;
  const r = V.after.width / after.width;
  V.after = after; V.before = src; V.z *= r; V.fit *= r;
  draw(); apply();
  $('#zbusy').hidden = true;
}
document.addEventListener('keydown', (e) => zoomKeys?.(e));
document.addEventListener('keyup', (e) => zoomKeys?.(e));

async function fullRender(s, side = 4096) {
  const bmp = await decode(s.blob);
  const c = scaledCanvas(bmp, side);
  if (bmp.close) bmp.close();
  return renderEdit(c, adjFor(s.id), faceFor(s, c));
}

const outName = (s, suffix = 'loupe') => s.name.replace(/\.[^.]+$/, '') + `-${suffix}.jpg`;

async function exportOne(s) {
  if (S.selMode === 'claude' && S.ai?.rankOf?.[s.id]) recordFeedback('export', [s]);
  setBusy(t('Rendering full size…'));
  const blob = await canvasBlob(await fullRender(s), 'image/jpeg', 0.93);
  setBusy(null);
  await saveFile(outName(s), blob);
}

async function exportAll() {
  if (!window.JSZip) { for (const s of S.picks) await exportOne(s); return; }
  if (S.selMode === 'claude') recordFeedback('export', S.picks.filter((x) => S.ai?.rankOf?.[x.id]));
  const zip = new window.JSZip();
  for (let i = 0; i < S.picks.length; i++) {
    const s = S.picks[i];
    setBusy(t('Rendering {i}/{n}…', { i: i + 1, n: S.picks.length }));
    zip.file(outName(s), await canvasBlob(await fullRender(s), 'image/jpeg', 0.93));
  }
  setBusy(t('Zipping…'));
  const blob = await zip.generateAsync({ type: 'blob' });
  setBusy(null);
  await saveFile(`loupe-picks-${S.picks.length}.zip`, blob);
}

/* ---- step 5: covers ---- */

async function editedVersion(s) {
  if (S.editedCache[s.id]) return S.editedCache[s.id];
  const src = await previewSource(s, 720);
  const c = renderEdit(src, adjFor(s.id), faceFor(s, src));
  const feat = analyzeCanvas(scaledCanvas(c, 400));
  return (S.editedCache[s.id] = { canvas: c, feat });
}

async function renderCover(app) {
  app.innerHTML = `<section class="view"><div class="head"><div><div class="eyebrow">${t('Step 5 · Cover')}</div>
    <h1>${t('Finding your <em>covers</em>')}</h1></div><span class="busy">${t('Scoring edited picks for each platform…')}</span></div></section>`;
  const items = [];
  for (const s of S.picks) {
    const e = await editedVersion(s);
    items.push({ id: s.id, s, feat: e.feat, canvas: e.canvas, score: s.score, x: s.x, faceBox: mainFace(facesOf(s)), origW: s.origW });
  }
  if (S.step !== 'cover') return;
  const sim = (it) => (S.profile ? styleMatch(it.feat, S.profile) : 0.5);
  const ranked = PLATFORMS.map((p) => ({ p, list: rankCovers(items, p, sim) }));
  app.innerHTML = `
  <section class="view">
    <div class="head">
      <div>
        <div class="eyebrow">${t('Step 5 · Cover')}</div>
        <h1>${t('Your <em>covers</em>, per platform')}</h1>
        <p class="lede">${t("Every edited pick is reframed for each app on its own: Loupe moves and zooms the crop so the eyes, face size and title space land where that feed wants them, clear of the app's buttons and captions. Then it ranks the picks on what that feed rewards.")}</p>
      </div>
      <div class="row"><span id="busy" class="busy" hidden></span>
        <label class="row" style="font-size:13px;font-weight:600"><input type="checkbox" id="safeToggle" ${S.safe ? 'checked' : ''}> ${t('Show app UI zones')}</label></div>
    </div>
    <div class="platforms ${S.safe ? '' : 'safe-off'}" id="plats">${ranked.map(({ p, list }) => coverCardHTML(p, list)).join('')}</div>
    <p class="note" style="margin-top:20px;max-width:75ch">${t("Ranking weights start from public creator guidance for each platform. Once your accounts are connected, they're retrained on the views your own covers actually got.")}</p>
  </section>`;
  ranked.forEach(({ p, list }) => drawCover(p, list[S.coverChoice[p.id] || 0]));
  $('#safeToggle').addEventListener('change', (e) => { S.safe = e.target.checked; $('#plats').classList.toggle('safe-off', !S.safe); });
  app.querySelectorAll('[data-alt]').forEach((b) => b.addEventListener('click', () => {
    S.coverChoice[b.dataset.plat] = +b.dataset.alt;
    renderCover(app);
  }));
  app.querySelectorAll('[data-export-cover]').forEach((b) => b.addEventListener('click', () => {
    const { p, list } = ranked.find((r) => r.p.id === b.dataset.exportCover);
    exportCover(p, list[S.coverChoice[p.id] || 0]);
  }));
  setBusy(S.busy);
}

// framingNote() from covers.js, composed here so it can be translated
const framingText = (r) => (!r.it.faceBox ? t('No face found: framed on the strongest subject')
  : [t('Eyes at {p}% height', { p: Math.round(r.crop.eyeY * 100) }), t('face fills {p}%', { p: Math.round(r.crop.fh * 100) }),
    r.crop.zoom < 0.97 ? t('{p}% zoom', { p: Math.round(100 / r.crop.zoom) }) : ''].filter(Boolean).join(' · '));

function coverCardHTML(p, list) {
  const i = S.coverChoice[p.id] || 0;
  const r = list[i];
  const ar = `${p.ratio[0]} / ${p.ratio[1]}`;
  const zones = p.safe.top + p.safe.bottom + p.safe.left + p.safe.right > 0.1 ? `
    <div class="zone" style="left:0;right:0;top:0;height:${p.safe.top * 100}%"></div>
    <div class="zone" style="left:0;right:0;bottom:0;height:${p.safe.bottom * 100}%"></div>
    <div class="zone" style="right:0;top:${p.safe.top * 100}%;bottom:${p.safe.bottom * 100}%;width:${p.safe.right * 100}%"></div>
    <div class="uirail"><i></i><i></i><i></i><i></i></div>
    <div class="uicap"><i></i><i></i></div>` : '';
  return `<article class="pcard">
    <header><h2>${t(p.name)}</h2><span class="surface">${t(p.surface)} · ${p.ratio.join(':')}</span></header>
    <div class="phone" style="aspect-ratio:${ar}"><canvas id="cv-${p.id}" width="${p.ratio[0] * 60}" height="${p.ratio[1] * 60}"></canvas><div class="ui">${zones}</div></div>
    ${p.id === 'xhs' ? '<div class="xhs-title" aria-hidden="true"><i style="width:90%"></i><i style="width:55%"></i></div>' : ''}
    <div class="row" style="justify-content:space-between;align-items:flex-end">
      <div class="score">${pct(r.score)}<small> /100</small></div>
      ${i === 0 ? `<span class="pinned">${t('top pick')}</span>` : `<span class="note mono">${t('#{i} of {n}', { i: i + 1, n: list.length })}</span>`}
    </div>
    <div class="note mono">${esc(framingText(r))}</div>
    <div class="chips">${r.top.map((k) => `<span class="chip">${t(FACTOR_COPY[k][0])}</span>`).join('')}</div>
    ${r.m[r.weak] < 0.45 && p.w[r.weak] >= 0.7 ? `<p class="why meh">${t('Watch out: {x}.', { x: t(FACTOR_COPY[r.weak][1]) })}</p>` : ''}
    <p class="why"><b>${t('Framing rule:')}</b> ${t(p.frame.rule)}. ${t(p.why)}</p>
    <div class="alts">${list.slice(0, 5).map((x, j) => `<button data-alt="${j}" data-plat="${p.id}" aria-pressed="${i === j}" aria-label="${t('Option {n}', { n: j + 1 })}"><img src="${x.it.s.url}" alt=""></button>`).join('')}</div>
    <button class="btn sm primary" data-export-cover="${p.id}">${t('Export {r} cover', { r: p.ratio.join(':') })}</button>
  </article>`;
}

function drawCover(p, r) {
  const cv = document.getElementById('cv-' + p.id);
  if (!cv) return;
  const src = r.it.canvas, c = r.crop;
  cv.getContext('2d').drawImage(src, c.x * src.width, c.y * src.height, c.w * src.width, c.h * src.height, 0, 0, cv.width, cv.height);
}

async function exportCover(p, r) {
  setBusy(t('Rendering cover…'));
  const full = await fullRender(r.it.s, 2600);
  const W = 1080, H = Math.round((1080 * p.ratio[1]) / p.ratio[0]);
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const c = r.crop, ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, c.x * full.width, c.y * full.height, c.w * full.width, c.h * full.height, 0, 0, W, H);
  setBusy(null);
  await saveFile(outName(r.it.s, `${p.id}-cover`), await canvasBlob(out, 'image/jpeg', 0.94));
}

/* ---------------- actions ---------------- */

document.addEventListener('click', async (e) => {
  const goBtn = e.target.closest('[data-go]');
  if (goBtn) { go(goBtn.dataset.go); return; }
  const ex = e.target.closest('[data-example]');
  if (ex) { S.brief = ex.dataset.example; $('#briefText').value = S.brief; $('#parsed').innerHTML = parsedChips(parseDirection(S.brief)); return; }
  const st = e.target.closest('[data-stated]');
  if (st) {
    const k = st.dataset.stated, v = st.dataset.val, cur = cleanStated(S.stated);
    cur[k] = cur[k].includes(v) ? cur[k].filter((x) => x !== v) : [...cur[k], v].slice(0, STATED[k].max);
    S.stated = cur;
    saveStated();
    st.setAttribute('aria-pressed', cur[k].includes(v));
    return;
  }
  const pre = e.target.closest('[data-preset]');
  if (pre) { addToBrief(pre.dataset.preset); $('#briefText').value = S.brief; $('#parsed').innerHTML = parsedChips(parseDirection(S.brief)); return; }
  const tr = e.target.closest('[data-trend]');
  if (tr) { const x = S.trends?.list?.[+tr.dataset.trend]; if (x) { S.brief = x.brief; $('#briefText').value = S.brief; $('#parsed').innerHTML = parsedChips(parseDirection(S.brief)); $('#briefText').focus(); } return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'sampleRefs': await loadSampleRefs(); render(); break;
    case 'askDelete': S.confirmDelete = true; render(); break;
    case 'keepProfile': S.confirmDelete = false; render(); break;
    case 'deleteProfile':
      S.confirmDelete = false;
      setBusy(t('Deleting your profile…'));
      try { await S.vault?.clear(); } catch (e) { toast(t("Couldn't delete everything. Try again.")); }
      setBusy(null);
      S.refs = []; S.sampleRefs = false;
      rebuildProfile(); if (S.culled) rescore(); render();
      toast(t('Profile deleted.'));
      break;
    case 'removeRef': {
      const ref = S.refs.find((r) => r.id === id);
      try { await S.vault?.delRef(id); } catch (e) { toast(t("Couldn't remove {name}.", { name: ref?.name })); break; }
      S.refs = S.refs.filter((r) => r.id !== id);
      rebuildProfile(); if (S.culled) rescore(); render();
      break;
    }
    case 'resetTaste': S.weights = { ...DEFAULT_WEIGHTS }; S.duels = 0; saveTaste(); if (S.culled) rescore(); render(); break;
    case 'sampleShoot': await loadSampleShoot(); render(); break;
    case 'clearShots': S.shots = []; S.sampleShots = false; S.culled = false; S.picks = []; render(); break;
    case 'cull': startCull(); break;
    case 'runAi': runClaudeSelection(); break;
    case 'trends': loadTrends(); break;
    case 'signIn': {
      const { error } = (await S.auth?.signInWithGoogle()) || {};
      if (error) toast(t("Couldn't start Google sign-in: {err}", { err: error.message }));
      break;
    }
    case 'signOut': await S.auth?.signOut(); location.reload(); break;
    case 'migrate': migrateProfile(); break;
    case 'migrateLater':
      try { localStorage.setItem(`loupe.migrateLater.${S.auth?.user()?.id}`, String(S.migrate?.refs.length || 0)); } catch (e) { /* storage blocked */ }
      S.migrate = null; render(); break;
    case 'stopAi': S.ai?.ctrl?.abort(); break;
    case 'localSelect': useLocalSelection(); break;
    case 'inspect': S.inspect = id; render(); break;
    case 'toggle': togglePick(id); break;
    case 'duel': openDuel(); break;
    case 'faces': judgeWithClaude(); break;
    case 'stopJudge': S.judging?.abort(); break;
    case 'active': S.active = id; render(); break;
    case 'resetAdj': S.adj[S.active] = defaultAdjust(); delete S.editedCache[S.active]; render(); break;
    case 'applyAll': {
      const a = adjFor(S.active);
      S.picks.forEach((p) => { S.adj[p.id] = { ...a }; delete S.editedCache[p.id]; });
      toast(t('Applied to {n} picks', { n: S.picks.length })); break;
    }
    case 'exportOne': exportOne(byId(S.active)); break;
    case 'zoom': openZoom(byId(S.active)); break;
    case 'exportAll': exportAll(); break;
  }
});

async function loadSampleRefs() {
  const refs = await ingestMany(await sampleReferences(), 'Reading sample');
  S.refs = refs; S.sampleRefs = true;
  rebuildProfile();
}

async function loadSampleShoot() {
  S.shots = await ingestMany(await sampleShoot(), 'Analyzing sample');
  S.sampleShots = true; S.culled = false;
}

// Profiles saved before proportions existed: measure them from the stored thumbnails, once.
async function backfillShapes() {
  const todo = S.refs.filter((r) => !r.shapeChecked && !S.sampleRefs);
  if (!todo.length) return;
  let found = 0;
  for (const r of todo) {
    try {
      const bmp = await decode(r.thumb);
      const faces = await detectFaces(scaledCanvas(bmp, 640));
      if (faces === null) return; // no face model here; try again next visit
      r.shape = shapeOf(faces, bmp.width, bmp.height);
      r.shapeChecked = true;
      if (r.shape) found++;
      if (bmp.close) bmp.close();
      S.vault?.putRef(serializeRef(r)).catch(() => {});
    } catch (e) { /* skip this one */ }
  }
  rebuildProfile();
  if (found) { if (S.culled) rescore(); render(); }
}

/* ---------------- boot ---------------- */

(async function boot() {
  render();
  const local = await openVault(capability);
  S.localVault = local;
  S.vault = local;
  // Accounts (Supabase) when the backend has them configured; not inside the Claude artifact.
  if (API_BASE !== null) {
    try { S.auth = await initAuth(apiUrl); } catch (e) { S.auth = null; }
    if (S.auth) {
      const was = S.auth.registered();
      S.auth.onChange(() => { if (S.auth.registered() !== was) location.reload(); }); // sign-in/out in another tab
      if (was) S.vault = cloudBackend(S.auth.client, S.auth.user().id);
      renderChrome();
    }
  }
  let stored = [], taste = null;
  try {
    stored = (await S.vault?.loadRefs()) || [];
    taste = await S.vault?.loadTaste();
    S.stated = cleanStated(await S.vault?.loadStated?.());
  } catch (e) {
    if (S.vault?.kind === 'cloud') {
      // don't silently show an empty account: say so and use this browser's copy for now
      toast(t("Couldn't load your account's profile ({err}). Showing this browser's copy.", { err: e.message }));
      S.vault = local;
      try { stored = (await local?.loadRefs()) || []; taste = await local?.loadTaste(); S.stated = cleanStated(await local?.loadStated?.()); } catch (e2) { /* start fresh */ }
    }
  }
  if (S.vault?.kind === 'cloud' && local) {
    // the browser may hold a profile from before signing in: never lose it
    try {
      const have = new Set(stored.map((r) => r.id));
      const localRefs = ((await local.loadRefs()) || []).filter((r) => !have.has(r.id));
      const localTaste = await local.loadTaste(), localStated = cleanStated(await local.loadStated?.());
      const m = { refs: localRefs, taste: !taste && localTaste?.duels ? localTaste : null, stated: !statedCount(S.stated) && statedCount(localStated) ? localStated : null };
      let later = null;
      try { later = localStorage.getItem(`loupe.migrateLater.${S.auth.user().id}`); } catch (e) { /* storage blocked */ }
      if (!stored.length && (m.refs.length || m.taste || m.stated)) {
        // first sign-in on this browser: move it all in automatically
        S.migrate = m; await migrateProfile();
        stored = (await S.vault.loadRefs()) || [];
        taste = m.taste || taste;
      } else if (m.refs.length && String(m.refs.length) !== later) S.migrate = m;
    } catch (e) { /* nothing to move */ }
  }
  if (taste?.weights) { S.weights = { ...DEFAULT_WEIGHTS, ...taste.weights }; S.duels = taste.duels || 0; }
  S.booting = false;
  if (stored.length) {
    // returning creator: profile is ready, go straight to the new shoot
    S.refs = stored.sort((a, b) => a.addedAt - b.addedAt).map(hydrateRef);
    rebuildProfile();
    S.step = 'brief';
    render();
    backfillShapes();
    return;
  }
  // first visit: open in a working state with a sample profile + sample shoot, already culled
  await loadSampleRefs();
  await loadSampleShoot();
  S.selMode = 'local';
  cull();
  // labelled, never silent: Claude isn't called on page load (it costs API credits per run)
  S.ai = { state: 'local', auto: true };
  S.step = 'pick';
  render();
})();

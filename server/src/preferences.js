// Style preferences for personalized curation.
//   explicit: what the creator chose in "Your aesthetic". Always wins.
//   inferred: what their feedback on Claude's picks suggests (kept / removed / added frames),
//             with older feedback counting less. Never overwrites explicit choices.
// Everything read from the database is re-validated here before it reaches a prompt, since
// users can write their own explicit preferences through the API.

export const LOOKS = ['warm', 'cool', 'moody', 'bright', 'film', 'vivid', 'muted', 'b&w', 'clean', 'old money', 'y2k', 'hk retro', 'japanese film', 'french', 'maillard', 'dopamine', 'dark academia', 'editorial'];
export const SHOTS = ['close_up', 'half_body', 'full_body', 'side_profile', 'group', 'scene'];
export const AVOID = ['closed eyes', 'motion blur', 'cut-off heads', 'busy backgrounds', 'heavy filters', 'awkward expressions', 'harsh shadows', 'tilted horizons'];
export const PLATFORMS = ['ig', 'tt', 'xhs', 'dy'];
const PLATFORM_NAME = { ig: 'Instagram', tt: 'TikTok', xhs: 'Xiaohongshu', dy: 'Douyin' };
const SHOT_NAME = { close_up: 'close-ups', half_body: 'half-body shots', full_body: 'full-body shots', side_profile: 'side profiles', group: 'group shots', scene: 'scenes without a main person' };

const pickList = (v, allowed, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && allowed.includes(x)))].slice(0, max) : []);
const cleanNotes = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '');

export function sanitizeExplicit(e) {
  const x = e && typeof e === 'object' && !Array.isArray(e) ? e : {};
  return {
    looks: pickList(x.looks, LOOKS, 8),
    shots: pickList(x.shots, SHOTS, 6),
    avoid: pickList(x.avoid, AVOID, 8),
    platforms: pickList(x.platforms, PLATFORMS, 4),
    notes: cleanNotes(x.notes),
  };
}

export const isEmptyExplicit = (e) => !e.looks.length && !e.shots.length && !e.avoid.length && !e.platforms.length && !e.notes;

// Feedback rows -> per-shot preference scores. Keeping or adding a frame counts +1, removing it
// -1; a replacement is a removal plus an addition. Each row's weight halves every 30 days.
export function inferPreferences(rows, now = Date.now()) {
  const HALF_LIFE = 30 * 24 * 3600 * 1000;
  const sign = { accept: 1, export: 1, add: 1, replace: 1, reject: -1 };
  const shots = {};
  let n = 0;
  for (const r of rows || []) {
    const s = sign[r.action];
    if (!s || !SHOTS.includes(r.shot)) continue;
    const age = Math.max(0, now - Date.parse(r.created_at || 0));
    const w = Math.pow(0.5, age / HALF_LIFE);
    const e = (shots[r.shot] ||= { score: 0, kept: 0, removed: 0 });
    e.score += s * w;
    if (s > 0) e.kept++; else e.removed++;
    n++;
  }
  for (const k of Object.keys(shots)) shots[k].score = Math.round(shots[k].score * 100) / 100;
  return { version: 1, feedback: n, shots, updatedAt: new Date(now).toISOString() };
}

// Prompt section for selectPrompt(). Empty string when there is nothing to say.
export function preferencesText(explicitIn, inferred) {
  const e = sanitizeExplicit(explicitIn);
  const lines = [];
  if (!isEmptyExplicit(e)) {
    lines.push("The creator's stated preferences (they chose these; follow them unless the brief says otherwise):");
    if (e.looks.length) lines.push(`- looks they like: ${e.looks.join(', ')}`);
    if (e.shots.length) lines.push(`- shots they like: ${e.shots.map((s) => SHOT_NAME[s]).join(', ')}`);
    if (e.avoid.length) lines.push(`- avoid: ${e.avoid.join(', ')}`);
    if (e.platforms.length) lines.push(`- they post on: ${e.platforms.map((p) => PLATFORM_NAME[p]).join(', ')}`);
    if (e.notes) lines.push(`- in their words: "${e.notes.replace(/"/g, "'")}"`);
  }
  const learned = Object.entries(inferred?.shots || {})
    .filter(([k, v]) => SHOTS.includes(k) && Math.abs(v.score) >= 2)
    .sort((a, b) => Math.abs(b[1].score) - Math.abs(a[1].score)).slice(0, 4)
    .map(([k, v]) => `- tends to ${v.score > 0 ? 'keep' : 'remove'} ${SHOT_NAME[k]} (kept ${v.kept}, removed ${v.removed})`);
  if (learned.length) {
    lines.push("Learned from what they kept and removed in past selections (a weaker signal; the brief and stated preferences win):", ...learned);
  }
  return lines.join('\n');
}

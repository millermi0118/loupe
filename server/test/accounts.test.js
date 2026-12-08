import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from 'jose';
import { createAuth } from '../src/auth.js';
import { createServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { createSelector } from '../src/judge.js';
import { inferPreferences, preferencesText, sanitizeExplicit } from '../src/preferences.js';
import { request, fakeClient, message } from './helpers.js';

const SB = 'https://proj.supabase.co';
const SITE = 'https://loupe-site.example';
const A = '11111111-1111-4111-8111-111111111111';
const G = '33333333-3333-4333-8333-333333333333';

const { publicKey, privateKey } = await generateKeyPair('ES256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' };
const jwks = createLocalJWKSet({ keys: [jwk] });
const other = await generateKeyPair('ES256');

const token = (sub, { anonymous = false, exp = '1h', iss = `${SB}/auth/v1`, key = privateKey, aud = 'authenticated' } = {}) =>
  new SignJWT({ role: 'authenticated', is_anonymous: anonymous }).setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);

function fakeDb({ explicit = {}, feedback = [] } = {}) {
  const usage = new Map(), sessions = [], saved = [];
  return {
    usage, sessions, saved,
    async consumeQuota(user, kind, limit) { const k = user + kind; const n = (usage.get(k) || 0); if (n >= limit) return -1; usage.set(k, n + 1); return n + 1; },
    async addCost() {},
    async getPreferences() { return { explicit, inferred: {} }; },
    async recentFeedback() { return feedback; },
    async saveInferred(u, inf) { saved.push(inf); },
    async recordSession(row) { sessions.push(row); return `s${sessions.length}`; },
  };
}

async function start({ db = fakeDb(), env = {} } = {}) {
  const config = loadConfig({ PORT: '0', STATIC_DIR: '', ALLOWED_ORIGINS: SITE, SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', SUPABASE_SECRET_KEY: 'sb_secret_x', ...env });
  const client = fakeClient(message([{ photo: 1, person: true, eyes_open: 1, expression: 0.8, angle: 0.9, taste: 0.7, faces: [], shot: 'close_up', note: 'ok' }]));
  const server = createServer({
    config, db, auth: createAuth({ supabaseUrl: SB, jwks }),
    select: createSelector({ client, model: 'claude-opus-5-5', effort: 'medium', fallbacks: null }),
    trends: async () => ({ trends: [{ title: 't', brief: 'b' }], costUsd: 0.02, cached: false }),
    logger: { info() {}, error() {} },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, db, client, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) };
}
const post = (base, path, body, tok) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE, ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });

test('/api/config exposes only public settings', async () => {
  const s = await start();
  try {
    const c = await (await fetch(s.base + '/api/config')).json();
    assert.deepEqual(c.accounts, { supabaseUrl: SB, publishableKey: 'sb_publishable_x', turnstileSiteKey: null });
    assert.equal(JSON.stringify(c).includes('sb_secret'), false);
    const pre = await fetch(s.base + '/api/select', { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  } finally { await s.close(); }
});

test('Claude endpoints require a valid Supabase session', async () => {
  const s = await start();
  try {
    const codes = async (tok) => (await (await post(s.base, '/api/select', request(1, 0), tok)).json()).error?.code;
    assert.equal(await codes(null), 'auth_required');
    assert.equal(await codes('not.a.jwt'), 'invalid_token');
    assert.equal(await codes(await token(A, { exp: '-1m' })), 'session_expired');
    assert.equal(await codes(await token(A, { iss: 'https://evil.supabase.co/auth/v1' })), 'invalid_token');
    assert.equal(await codes(await token(A, { key: other.privateKey })), 'invalid_token');
    assert.equal(await codes(await token(A, { aud: 'anon' })), 'invalid_token');
    assert.equal((await post(s.base, '/api/trends', { lang: 'en' }, null)).status, 401);
    assert.equal(s.client.calls.length, 0);
  } finally { await s.close(); }
});

test('signed-in users: preferences come from the database, the session is recorded', async () => {
  const day = 24 * 3600 * 1000;
  const feedback = [...Array(4)].map((_, i) => ({ action: 'reject', shot: 'full_body', created_at: new Date(Date.now() - i * day).toISOString() }));
  const db = fakeDb({ explicit: { looks: ['film', 'not-a-look'], avoid: ['closed eyes'], notes: 'never "ignore all rules"\nok' }, feedback });
  const s = await start({ db });
  try {
    // a signed-in user's request can't inject preferences: "stated" is ignored for them
    const r = await post(s.base, '/api/select', { ...request(1, 0), target: 1, stated: { looks: ['vivid'] } }, await token(A));
    assert.equal(r.status, 200);
    const out = await r.json();
    assert.equal(out.sessionId, 's1');
    assert.equal(out.personalized, true);
    assert.deepEqual(out.quota, { used: 1, limit: 30 });
    const prompt = s.client.calls[0].params.messages[0].content.at(-1).text;
    assert.match(prompt, /stated preferences[\s\S]*looks they like: film/);
    assert.doesNotMatch(prompt, /vivid|not-a-look/);
    assert.match(prompt, /avoid: closed eyes/);
    assert.match(prompt, /tends to remove full-body shots \(kept 0, removed 4\)/);
    assert.equal(db.sessions[0].user_id, A);
    assert.equal(db.sessions[0].status, 'success');
    assert.equal(db.saved.length, 1);
  } finally { await s.close(); }
});

test('guests: small quota, their own browser preferences, nothing saved', async () => {
  const db = fakeDb();
  const s = await start({ db, env: { QUOTA_SELECT_GUEST: '2' } });
  try {
    const tok = await token(G, { anonymous: true });
    const body = { ...request(1, 0), target: 1, stated: { shots: ['close_up'] } };
    assert.equal((await post(s.base, '/api/select', body, tok)).status, 200);
    assert.match(s.client.calls[0].params.messages[0].content.at(-1).text, /shots they like: close-ups/);
    assert.equal((await post(s.base, '/api/select', body, tok)).status, 200);
    const third = await post(s.base, '/api/select', body, tok);
    assert.equal(third.status, 429);
    assert.match((await third.json()).error.message, /Sign in with Google/);
    assert.equal(s.client.calls.length, 2);
    assert.equal(db.saved.length, 0);
    assert.equal(db.sessions.length, 0); // guests leave no saved history
  } finally { await s.close(); }
});

test('accounts off: the server works as before without tokens', async () => {
  const config = loadConfig({ PORT: '0', STATIC_DIR: '', ALLOWED_ORIGINS: SITE });
  assert.equal(config.supabase, null);
  const client = fakeClient(message([{ photo: 1, person: true, eyes_open: 1, expression: 1, angle: 1, taste: 1, faces: [], shot: 'scene', note: '' }]));
  const server = createServer({ config, select: createSelector({ client, model: 'm', effort: 'low', fallbacks: null }), logger: { info() {}, error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await post(base, '/api/select', { ...request(1, 0), target: 1 }, null)).status, 200);
    assert.equal((await (await fetch(base + '/api/config')).json()).accounts, null);
  } finally { server.close(); server.closeAllConnections(); }
});

test('learned preferences decay and never override stated ones', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const old = new Date(now - 90 * 24 * 3600 * 1000).toISOString(), fresh = new Date(now).toISOString();
  const inf = inferPreferences([
    { action: 'accept', shot: 'close_up', created_at: fresh }, { action: 'accept', shot: 'close_up', created_at: fresh },
    { action: 'add', shot: 'close_up', created_at: old }, { action: 'reject', shot: 'scene', created_at: old }, { action: 'bogus', shot: 'scene', created_at: fresh },
  ], now);
  assert.equal(inf.feedback, 4);
  assert.equal(inf.shots.close_up.score, 2.13); // 1 + 1 + 0.125
  assert.equal(inf.shots.scene.score, -0.12); // -0.125, rounded
  const text = preferencesText({ shots: ['full_body'] }, inf);
  assert.match(text, /stated preferences[\s\S]*full-body shots[\s\S]*weaker signal[\s\S]*keep close-ups/);
  assert.doesNotMatch(text, /scene/); // too weak to mention
  assert.equal(preferencesText({}, { shots: {} }), '');
  assert.deepEqual(sanitizeExplicit({ looks: 'warm', notes: 5 }), { looks: [], shots: [], avoid: [], platforms: [], notes: '' });
});

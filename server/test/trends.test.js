import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrends, parseTrends, trendsPrompt } from '../src/trends.js';
import { createServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { dailyBudget } from '../src/pricing.js';
import { HttpError } from '../src/validate.js';

const IDEAS = { trends: [
  { title: 'Flash at night', brief: '6 picks, direct flash, candid, close-ups', why: 'Hard flash party shots are everywhere on TikTok', platforms: ['tt', 'ig', 'xx'], sources: ['https://example.com/a', 'javascript:alert(1)'] },
  { title: '', brief: 'missing title is dropped', why: '' },
  { title: '美拉德穿搭', brief: '选9张，美拉德色调，全身', why: '小红书秋季热门', platforms: ['xhs'], sources: [] },
] };

const reply = (text, extra = {}) => ({
  model: 'claude-opus-5-5', stop_reason: 'end_turn',
  content: [{ type: 'server_tool_use', id: 'x', name: 'web_search', input: { query: 'q' } }, { type: 'text', text }],
  usage: { input_tokens: 5000, output_tokens: 800, server_tool_use: { web_search_requests: 2 } },
  ...extra,
});

function client(replies) {
  const calls = [];
  return { calls, messages: { create: async (params) => { calls.push(structuredClone(params)); const r = replies.shift(); if (r instanceof Error) throw r; return r; } } };
}

test('prompt asks for a web search, the language and JSON', () => {
  const p = trendsPrompt('zh', '2026-11-17');
  assert.match(p, /Today is 2026-11-17/);
  assert.match(p, /Instagram, TikTok, Xiaohongshu \(RED\) and Douyin/);
  assert.match(p, /Write title, brief and why in Simplified Chinese/);
});

test('parseTrends keeps valid ideas, platforms and https sources only', () => {
  const out = parseTrends('Here you go:\n' + JSON.stringify(IDEAS) + '\nEnjoy');
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].platforms, ['tt', 'ig']);
  assert.deepEqual(out[0].sources, ['https://example.com/a']);
  assert.equal(out[1].title, '美拉德穿搭');
  assert.equal(parseTrends('no json here'), null);
});

test('one web-search call, resumes pause_turn, logs cost, caches per language', async () => {
  const c = client([reply('', { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 'x', name: 'web_search', input: {} }] }), reply(JSON.stringify(IDEAS))]);
  const lines = [];
  const budget = dailyBudget(5);
  let now = Date.parse('2026-11-17T10:00:00Z');
  const trends = createTrends({ client: c, model: 'claude-opus-5-5', effort: 'medium', logger: { info: (o) => lines.push(o), error: (o) => lines.push(o) }, budget, now: () => now });
  const a = await trends({ lang: 'en' }, { rid: 'r1' });
  assert.equal(a.trends.length, 2);
  assert.equal(a.cached, false);
  assert.equal(a.webSearches, 4);
  assert.ok(a.costUsd > 0.04); // tokens + 4 searches at $0.01
  assert.equal(c.calls.length, 2);
  assert.deepEqual(c.calls[0].tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }]);
  assert.equal(c.calls[1].messages.at(-1).role, 'assistant'); // paused turn sent back to resume
  const log = lines.find((l) => l.kind === 'trends');
  assert.equal(log.status, 'success');
  assert.equal(log.webSearches, 4);
  assert.ok(budget.spent() > 0);

  const b = await trends({ lang: 'en' });
  assert.equal(b.cached, true);
  assert.equal(c.calls.length, 2); // no new call
  now += 7 * 3600 * 1000;
  await assert.rejects(trends({ lang: 'en' })); // cache expired -> new call (fake has no replies left)
  await assert.rejects(trends({ lang: 'fr' }), (e) => e instanceof HttpError && e.code === 'invalid_lang');
});

test('unreadable trends are a clear error', async () => {
  const trends = createTrends({ client: client([reply('sorry, nothing')]), model: 'claude-opus-5-5', effort: 'low' });
  await assert.rejects(trends({ lang: 'zh' }), (e) => e.code === 'bad_model_output');
});

test('POST /api/trends: origin, body and success', async () => {
  const SITE = 'https://loupe-site.example';
  const config = loadConfig({ PORT: '0', STATIC_DIR: '', ALLOWED_ORIGINS: SITE });
  const trends = createTrends({ client: client([reply(JSON.stringify(IDEAS))]), model: 'claude-opus-5-5', effort: 'low' });
  const server = createServer({ config, select: async () => ({}), trends, logger: { info() {}, error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/trends`;
  const post = (body, headers = {}) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers }, body });
  try {
    assert.equal((await post('{"lang":"en"}', { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('{"lang":"en","extra":1}')).status, 400);
    const r = await post('{"lang":"zh"}');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), SITE);
    const out = await r.json();
    assert.equal(out.trends.length, 2);
    assert.equal((await (await fetch(base.replace('trends', 'health'))).json()).trends, true);
  } finally { server.close(); server.closeAllConnections(); }
});

// "What's trending": Claude searches the web for photo styles creators are posting right now
// and turns them into ready-to-use briefs. One call per language, cached for a few hours so a
// busy page doesn't re-search (and re-bill) for every visitor.
import { HttpError } from './validate.js';
import { estimateCostUsd } from './pricing.js';

export const LANGS = { en: 'English', zh: 'Simplified Chinese' };
const PLATFORMS = new Set(['ig', 'tt', 'xhs', 'dy']);
const WEB_SEARCH_USD = 0.01; // per search, list price

export function trendsPrompt(lang, today) {
  return `Today is ${today}. Search the web for what photo styles, edits and poses are trending right now with creators posting photos on Instagram, TikTok, Xiaohongshu (RED) and Douyin. Prefer sources from the last few weeks.

Give 6 to 8 distinct ideas a creator could shoot or pick for this week. For each:
- title: the trend's name, at most 5 words
- brief: a ready-to-use culling brief for a photo app, at most 14 words, including how many photos to pick, the look, and the kind of shot (for example close-ups, full body, candid)
- why: at most 20 words on why it's trending and where
- platforms: which of ig, tt, xhs, dy it's strongest on
- sources: up to 2 URLs you used

Write title, brief and why in ${LANGS[lang]}.
Answer with only this JSON object, no other text:
{"trends": [{"title": "", "brief": "", "why": "", "platforms": [], "sources": []}]}`;
}

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Pull the JSON object out of the final text (web search answers can't use structured outputs,
// because search results come back as citations).
export function parseTrends(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let parsed;
  try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { return null; }
  const list = Array.isArray(parsed?.trends) ? parsed.trends : [];
  const out = [];
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    const title = clean(t.title, 60), brief = clean(t.brief, 160);
    if (!title || !brief) continue;
    out.push({
      title, brief, why: clean(t.why, 200),
      platforms: (Array.isArray(t.platforms) ? t.platforms : []).map((p) => String(p).toLowerCase()).filter((p) => PLATFORMS.has(p)).slice(0, 4),
      sources: (Array.isArray(t.sources) ? t.sources : []).map(String).filter((u) => /^https:\/\/[^\s"<>]{4,300}$/.test(u)).slice(0, 2),
    });
    if (out.length >= 8) break;
  }
  return out.length ? out : null;
}

export function createTrends({ client, model, effort, logger, budget, ttlMs = 6 * 3600 * 1000, now = () => Date.now() }) {
  const cache = new Map();
  const inflight = new Map();

  async function fetchTrends(lang, rid, signal) {
    const today = new Date(now()).toISOString().slice(0, 10);
    const messages = [{ role: 'user', content: trendsPrompt(lang, today) }];
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    let searches = 0, response, servedBy = model;
    const t0 = Date.now();
    const base = { rid, event: 'claude_request', kind: 'trends', lang, requestedModel: model };
    try {
      for (let turn = 0; turn < 4; turn++) {
        response = await client.messages.create({
          model, max_tokens: 16000,
          output_config: { effort },
          tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }],
          messages,
        }, { signal });
        servedBy = response.model;
        for (const k of Object.keys(usage)) usage[k] += response.usage?.[k] ?? 0;
        searches += response.usage?.server_tool_use?.web_search_requests ?? 0;
        // the server-side search loop paused: send the turn back and it resumes
        if (response.stop_reason !== 'pause_turn') break;
        messages.push({ role: 'assistant', content: response.content });
      }
    } catch (e) {
      logger?.error({ ...base, status: 'failure', error: e?.constructor?.name, httpStatus: e?.status, ms: Date.now() - t0 });
      throw e;
    }
    const costUsd = (estimateCostUsd(servedBy, usage) ?? 0) + searches * WEB_SEARCH_USD;
    budget?.add(costUsd);
    const log = (status, extra = {}) => (status === 'success' ? logger?.info : logger?.error)?.({
      ...base, status, model: servedBy, stopReason: response.stop_reason, inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens, webSearches: searches, costUsd: Math.round(costUsd * 1e6) / 1e6, ms: Date.now() - t0, ...extra,
    });
    if (response.stop_reason === 'refusal') { log('failure', { error: 'refused' }); throw new HttpError(502, 'refused', 'Claude declined to look up trends.'); }
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const trends = parseTrends(text);
    if (!trends) { log('failure', { error: 'bad_model_output' }); throw new HttpError(502, 'bad_model_output', 'Claude returned trends that could not be read.'); }
    log('success', { trends: trends.length });
    return { trends, model: servedBy, usage, webSearches: searches, costUsd: Math.round(costUsd * 1e6) / 1e6, fetchedAt: new Date(now()).toISOString() };
  }

  return async function trends({ lang }, { rid, signal } = {}) {
    if (!LANGS[lang]) throw new HttpError(400, 'invalid_lang', `lang must be one of ${Object.keys(LANGS).join(', ')}`);
    const hit = cache.get(lang);
    if (hit && now() - hit.at < ttlMs) return { ...hit.data, cached: true };
    // one search per language at a time; concurrent visitors share it (so one visitor leaving
    // doesn't cancel it for the others: it ends by the client timeout instead of their signal)
    if (!inflight.has(lang)) {
      inflight.set(lang, fetchTrends(lang, rid, undefined)
        .then((data) => { cache.set(lang, { at: now(), data }); return data; })
        .finally(() => inflight.delete(lang)));
    }
    return { ...(await inflight.get(lang)), cached: false };
  };
}

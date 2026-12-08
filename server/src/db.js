// Backend access to Supabase Postgres with the service-role (secret) key. Only the server
// holds that key; it bypasses Row Level Security, so every query here is scoped to the user
// id taken from a verified token, never from the request body.
import { createClient } from '@supabase/supabase-js';

export function createDb({ supabaseUrl, secretKey }) {
  const sb = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const must = ({ data, error }) => { if (error) throw Object.assign(new Error(`database: ${error.message}`), { code: 'db_error' }); return data; };

  return {
    // -1 when the daily limit is reached
    async consumeQuota(userId, kind, limit) {
      return must(await sb.rpc('consume_ai_quota', { p_user: userId, p_kind: kind, p_limit: limit }));
    },
    async addCost(userId, kind, costUsd) {
      must(await sb.rpc('add_ai_cost', { p_user: userId, p_kind: kind, p_cost: costUsd || 0 }));
    },
    async getPreferences(userId) {
      const row = must(await sb.from('style_preferences').select('explicit, inferred, inferred_updated_at').eq('user_id', userId).maybeSingle());
      return row || { explicit: {}, inferred: {}, inferred_updated_at: null };
    },
    async recentFeedback(userId, limit = 500) {
      return must(await sb.from('selection_feedback').select('action, shot, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(limit));
    },
    async saveInferred(userId, inferred) {
      must(await sb.from('style_preferences').upsert({ user_id: userId, inferred, inferred_updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
    },
    async recordSession(row) {
      const out = must(await sb.from('selection_sessions').insert(row).select('id').single());
      return out.id;
    },
  };
}

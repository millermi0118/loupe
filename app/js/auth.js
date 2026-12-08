// Accounts: Supabase Auth with Google sign-in, plus guest sessions.
//  - Signed in with Google: the style profile is saved to the account and syncs across devices.
//  - Guest: a Supabase anonymous session, only so the backend can give Claude a small quota;
//    the profile stays in this browser.
// The public settings (project URL, publishable key) come from the backend's /api/config, so
// each environment is configured in one place (Render) and nothing secret is in the page.

const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';
const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

// Returns null when accounts aren't configured (or the backend can't be reached): the app then
// works as before, with browser-only profiles.
export async function initAuth(apiUrl) {
  let cfg;
  try {
    const r = await fetch(apiUrl('/api/config'), { cache: 'no-store', signal: AbortSignal.timeout(60000) });
    cfg = r.ok ? await r.json() : null;
  } catch (e) { return null; }
  const acc = cfg?.accounts;
  if (!acc?.supabaseUrl || !acc?.publishableKey) return null;

  const { createClient } = await import(SUPABASE_ESM);
  const sb = createClient(acc.supabaseUrl, acc.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'loupe.auth' },
  });
  // finishes a Google redirect (?code=...) before we read the session
  let { data: { session } } = await sb.auth.getSession();
  if (/[?&](code|error)=/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);

  const listeners = new Set();
  sb.auth.onAuthStateChange((event, s) => {
    const was = session;
    session = s;
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || (was?.user?.id !== s?.user?.id)) listeners.forEach((f) => f(event, s));
  });

  async function captchaToken() {
    if (!acc.turnstileSiteKey) return undefined;
    if (!window.turnstile) {
      await new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = TURNSTILE; el.async = true; el.onload = resolve; el.onerror = () => reject(new Error("Couldn't load the robot check"));
        document.head.appendChild(el);
      });
    }
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:70';
    document.body.appendChild(box);
    try {
      return await new Promise((resolve, reject) => {
        window.turnstile.render(box, { sitekey: acc.turnstileSiteKey, callback: resolve, 'error-callback': () => reject(new Error('The robot check failed')), appearance: 'interaction-only' });
      });
    } finally { setTimeout(() => box.remove(), 500); }
  }

  const user = () => session?.user || null;
  return {
    client: sb,
    quotas: cfg.quotas,
    user,
    // a Google (non-guest) user: their profile is saved to the account
    registered: () => Boolean(user() && !user().is_anonymous),
    displayName: () => {
      const m = user()?.user_metadata || {};
      return m.full_name || m.name || user()?.email || '';
    },
    avatar: () => user()?.user_metadata?.avatar_url || null,
    onChange: (f) => listeners.add(f),
    signInWithGoogle: () => sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } },
    }),
    signOut: () => sb.auth.signOut(),
    // A token for the backend. Guests get an anonymous session the first time they use Claude.
    async accessToken() {
      if (!session) {
        const { data, error } = await sb.auth.signInAnonymously({ options: { captchaToken: await captchaToken() } });
        if (error) throw Object.assign(new Error(error.message || "Couldn't start a guest session."), { code: 'guest_session_failed' });
        session = data.session;
      }
      const exp = (session.expires_at || 0) * 1000;
      if (exp && exp - Date.now() < 60000) {
        const { data } = await sb.auth.refreshSession();
        if (data?.session) session = data.session;
      }
      return session.access_token;
    },
  };
}

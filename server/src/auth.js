// Verifies Supabase access tokens (JWTs) on protected routes. Uses the project's published
// signing keys (JWKS), so no shared secret is needed: enable asymmetric JWT signing keys in
// the Supabase dashboard. Tokens are checked for signature, issuer, audience and expiry.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { HttpError } from './validate.js';

export function createAuth({ supabaseUrl, jwks }) {
  const base = supabaseUrl.replace(/\/+$/, '');
  const issuer = `${base}/auth/v1`;
  const keys = jwks || createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), { cooldownDuration: 30000, cacheMaxAge: 600000 });

  return async function verify(req) {
    const h = req.headers.authorization || '';
    const m = h.match(/^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
    if (!m) throw new HttpError(401, 'auth_required', 'Sign in or continue as a guest to use Claude.');
    let payload;
    try {
      ({ payload } = await jwtVerify(m[1], keys, { issuer, audience: 'authenticated', algorithms: ['ES256', 'RS256', 'EdDSA'] }));
    } catch (e) {
      throw new HttpError(401, e?.code === 'ERR_JWT_EXPIRED' ? 'session_expired' : 'invalid_token', 'Your session has expired. Please sign in again.');
    }
    if (typeof payload.sub !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.sub) || payload.role !== 'authenticated') {
      throw new HttpError(401, 'invalid_token', 'Your session is not valid. Please sign in again.');
    }
    return { id: payload.sub, anonymous: payload.is_anonymous === true, email: typeof payload.email === 'string' ? payload.email : null };
  };
}

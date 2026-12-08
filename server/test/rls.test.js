// Runs the real migration in Postgres (PGlite, in-process) with stand-ins for Supabase's auth
// and storage schemas, then checks the security rules as different users would hit them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrations = path.resolve(here, '../../supabase/migrations');

// Minimal Supabase environment: roles, default grants, auth.* helpers, storage tables.
const SUPABASE_STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, is_anonymous boolean not null default false, raw_user_meta_data jsonb not null default '{}');
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(auth.jwt() ->> 'role', '') $$;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
grant select on storage.buckets to authenticated, service_role;
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant all on storage.objects to authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const G = '33333333-3333-4333-8333-333333333333'; // guest (anonymous)

let db;
async function as(user, { anonymous = false, role = 'authenticated' } = {}) {
  await db.exec('reset role');
  const claims = user ? JSON.stringify({ sub: user, role, is_anonymous: anonymous }) : JSON.stringify({ role });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await db.exec(`set role ${role === 'service_role' ? 'service_role' : role}`);
}
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const denied = (p) => assert.rejects(p, /permission denied|row-level security|violates/i);

test.before(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const f of fs.readdirSync(migrations).filter((x) => x.endsWith('.sql')).sort()) await db.exec(fs.readFileSync(path.join(migrations, f), 'utf8'));
  await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values
    ('${A}', 'a@example.com', '{"full_name": "Ava"}'), ('${B}', 'b@example.com', '{"name": "Ben"}');
    insert into auth.users (id, is_anonymous) values ('${G}', true);`);
});

test('sign-up creates profile and preferences rows for Google users only', async () => {
  await as(null, { role: 'service_role' });
  assert.deepEqual((await rows('select id, display_name from public.profiles order by display_name')).map((r) => r.display_name), ['Ava', 'Ben']);
  assert.equal((await rows('select count(*)::int n from public.style_preferences'))[0].n, 2);
  assert.equal((await rows(`select count(*)::int n from public.profiles where id = '${G}'`))[0].n, 0);
});

test('users see and change only their own profile and preferences', async () => {
  await as(A);
  assert.deepEqual((await rows('select id from public.profiles')).map((r) => r.id), [A]);
  assert.equal((await rows(`update public.profiles set display_name = 'x' where id = '${B}' returning id`)).length, 0);
  assert.equal((await rows(`update public.style_preferences set explicit = '{"looks":["warm"]}' where user_id = '${A}' returning user_id`)).length, 1);
  assert.equal((await rows(`update public.style_preferences set explicit = '{"looks":["cool"]}' where user_id = '${B}' returning user_id`)).length, 0);
  await denied(db.query(`insert into public.style_preferences (user_id) values ('${B}')`));
  await as(B);
  assert.deepEqual((await rows('select explicit from public.style_preferences'))[0].explicit, {});
});

test('users cannot write what the backend learned; the backend can', async () => {
  await as(A);
  await db.query(`update public.style_preferences set inferred = '{"hacked": true}', explicit = '{"shots":["close_up"]}' where user_id = '${A}'`);
  let r = (await rows(`select explicit, inferred from public.style_preferences where user_id = '${A}'`))[0];
  assert.deepEqual(r.inferred, {});
  assert.deepEqual(r.explicit, { shots: ['close_up'] });
  await as(null, { role: 'service_role' });
  await db.query(`update public.style_preferences set inferred = '{"feedback": 3}' where user_id = '${A}'`);
  r = (await rows(`select inferred from public.style_preferences where user_id = '${A}'`))[0];
  assert.deepEqual(r.inferred, { feedback: 3 });
});

test('reference photos: own rows only, registered users only, 150 cap', async () => {
  await as(A);
  await db.query(`insert into public.reference_photos (user_id, id, name, feat, thumb_path) values ($1::uuid, 'r1', 'a.jpg', '{"meanL": 50}', $2)`, [A, `${A}/r1.jpg`]);
  await denied(db.query(`insert into public.reference_photos (user_id, id, feat) values ('${B}', 'r9', '{}')`));
  await denied(db.query(`insert into public.reference_photos (user_id, id, feat, thumb_path) values ('${A}', 'r2', '{}', '${B}/r2.jpg')`));
  await as(B);
  assert.equal((await rows('select * from public.reference_photos')).length, 0);
  assert.equal((await rows(`delete from public.reference_photos where user_id = '${A}' returning id`)).length, 0);
  await as(G, { anonymous: true });
  await denied(db.query(`insert into public.reference_photos (user_id, id, feat) values ('${G}', 'g1', '{}')`));
  await as(B);
  for (let i = 0; i < 150; i++) await db.query(`insert into public.reference_photos (user_id, id, feat) values ('${B}', 'b${i}', '{}')`);
  await assert.rejects(db.query(`insert into public.reference_photos (user_id, id, feat) values ('${B}', 'b150', '{}')`), /at most 150/);
});

test('sessions and usage are backend-only; feedback only for own sessions', async () => {
  await as(A);
  await denied(db.query(`insert into public.selection_sessions (user_id, status) values ('${A}', 'success')`));
  await denied(db.query(`insert into public.ai_usage (user_id, kind) values ('${A}', 'select')`));
  await denied(db.query(`select public.consume_ai_quota('${A}', 'select', 100)`));
  await as(null, { role: 'service_role' });
  const sa = (await rows(`insert into public.selection_sessions (user_id, status) values ('${A}', 'success') returning id`))[0].id;
  const sb = (await rows(`insert into public.selection_sessions (user_id, status) values ('${B}', 'success') returning id`))[0].id;
  await as(A);
  assert.deepEqual((await rows('select id from public.selection_sessions')).map((r) => r.id), [sa]);
  await db.query(`insert into public.selection_feedback (session_id, action, frame_key, shot) values ($1, 'reject', 'IMG_1.jpg', 'full_body')`, [sa]);
  await denied(db.query(`insert into public.selection_feedback (session_id, action, frame_key) values ($1, 'accept', 'IMG_2.jpg')`, [sb]));
  await denied(db.query(`insert into public.selection_feedback (user_id, action, frame_key) values ('${B}', 'accept', 'x')`));
  await denied(db.query(`update public.selection_feedback set action = 'accept'`));
  await as(G, { anonymous: true });
  await denied(db.query(`insert into public.selection_feedback (action, frame_key) values ('accept', 'x')`));
  await as(B);
  assert.equal((await rows('select * from public.selection_feedback')).length, 0);
});

test('quota function counts atomically and stops at the limit', async () => {
  await as(null, { role: 'service_role' });
  const take = async () => (await rows(`select public.consume_ai_quota('${G}', 'select', 2) n`))[0].n;
  assert.deepEqual([await take(), await take(), await take()], [1, 2, -1]);
  await db.query(`select public.add_ai_cost('${G}', 'select', 0.05)`);
  await as(G, { anonymous: true });
  const u = await rows('select count, cost_usd from public.ai_usage');
  assert.equal(u.length, 1);
  assert.equal(u[0].count, 2);
  await as(A);
  assert.equal((await rows('select * from public.ai_usage')).length, 0);
});

test('private thumbnails: each user only in their own folder', async () => {
  await as(null, { role: 'service_role' });
  assert.equal((await rows(`select public from storage.buckets where id = 'reference-thumbs'`))[0].public, false);
  await as(A);
  await db.query(`insert into storage.objects (bucket_id, name) values ('reference-thumbs', '${A}/r1.jpg')`);
  await denied(db.query(`insert into storage.objects (bucket_id, name) values ('reference-thumbs', '${B}/r1.jpg')`));
  await as(B);
  assert.equal((await rows(`select * from storage.objects where bucket_id = 'reference-thumbs'`)).length, 0);
  await as(G, { anonymous: true });
  await denied(db.query(`insert into storage.objects (bucket_id, name) values ('reference-thumbs', '${G}/r1.jpg')`));
});

test('logged-out requests get nothing; a guest who links Google gets a profile', async () => {
  await as(null, { role: 'anon' });
  await denied(db.query('select * from public.profiles'));
  await denied(db.query('select * from public.reference_photos'));
  await db.exec('reset role');
  await db.query(`update auth.users set is_anonymous = false where id = '${G}'`);
  await as(G);
  assert.equal((await rows('select id from public.profiles')).length, 1);
  assert.equal((await rows('select user_id from public.style_preferences')).length, 1);
});

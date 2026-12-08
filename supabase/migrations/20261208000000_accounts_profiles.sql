-- Loupe: accounts, saved style profiles, personalized curation.
-- Apply to a project only after reviewing (see docs/supabase-setup.md).
--
-- Who can do what:
--   signed-in users (Google): read and write their own profile, preferences, reference
--     photo measurements/thumbnails and feedback; read their own sessions and usage.
--   guests (Supabase anonymous sign-in): nothing is synced; they only get an identity the
--     backend can attach a small Claude quota to.
--   the Loupe backend (service role): writes selection sessions, quota usage and learned
--     preferences. No client can write those.
-- Original photos are never stored. Reference "thumbnails" are the 320px JPEG previews the
-- app already keeps locally, in a private bucket readable only by their owner.

-- helper: true for a real (non-anonymous) signed-in user
create or replace function public.is_registered_user()
returns boolean
language sql stable
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 120),
  avatar_url   text check (char_length(avatar_url) <= 1000),
  lang         text not null default 'en' check (lang in ('en', 'zh')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------- style preferences
-- explicit: what the user chose ("Your aesthetic"); never changed by learning.
-- inferred: summary the backend learns from selection feedback.
-- taste:    the app's on-device ranking weights (This or That, overrides).
create table public.style_preferences (
  user_id             uuid primary key references auth.users (id) on delete cascade,
  explicit            jsonb not null default '{}'::jsonb check (jsonb_typeof(explicit) = 'object' and pg_column_size(explicit) < 16384),
  inferred            jsonb not null default '{}'::jsonb check (jsonb_typeof(inferred) = 'object' and pg_column_size(inferred) < 16384),
  taste               jsonb not null default '{}'::jsonb check (jsonb_typeof(taste) = 'object' and pg_column_size(taste) < 16384),
  inferred_updated_at timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create trigger style_preferences_touch before update on public.style_preferences
  for each row execute function public.touch_updated_at();

-- users may edit explicit choices and taste weights, but not what the backend inferred
create or replace function public.style_preferences_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.role()) <> 'service_role' then
    if tg_op = 'INSERT' then
      new.inferred := '{}'::jsonb;
      new.inferred_updated_at := null;
    else
      new.inferred := old.inferred;
      new.inferred_updated_at := old.inferred_updated_at;
    end if;
  end if;
  return new;
end
$$;
create trigger style_preferences_guard before insert or update on public.style_preferences
  for each row execute function public.style_preferences_guard();

-- ------------------------------------------------------- reference photos
-- One row per past edit: measurements used for picking/editing, plus where its private
-- thumbnail lives. id is the app's own ref id ("r…").
create table public.reference_photos (
  user_id       uuid not null references auth.users (id) on delete cascade,
  id            text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name          text check (char_length(name) <= 255),
  added_at      timestamptz not null default now(),
  feat          jsonb not null check (jsonb_typeof(feat) = 'object' and pg_column_size(feat) < 32768),
  skin          jsonb check (skin is null or (jsonb_typeof(skin) = 'object' and pg_column_size(skin) < 4096)),
  shape         jsonb check (shape is null or (jsonb_typeof(shape) = 'object' and pg_column_size(shape) < 4096)),
  face_checked  boolean not null default false,
  shape_checked boolean not null default false,
  thumb_path    text check (thumb_path is null or thumb_path like (user_id::text || '/%')),
  primary key (user_id, id)
);

-- the app keeps at most 150 reference photos per profile (vault.js MAX_REFS)
create or replace function public.reference_photos_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.reference_photos where user_id = new.user_id) >= 150 then
    raise exception 'A profile holds at most 150 reference photos' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger reference_photos_cap before insert on public.reference_photos
  for each row execute function public.reference_photos_cap();

-- ------------------------------------------------------ selection sessions
-- One row per Claude selection run, written by the backend. Frame ids are the app's
-- per-load ids; no images or file contents.
create table public.selection_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  status        text not null check (status in ('success', 'failure')),
  error_code    text,
  request_id    text,
  brief         text check (char_length(brief) <= 500),
  lang          text,
  target        int,
  candidates    int,
  model         text,
  input_tokens  int,
  output_tokens int,
  cost_usd      numeric(10, 6),
  selected      jsonb,
  ranking       jsonb
);
create index selection_sessions_user_created on public.selection_sessions (user_id, created_at desc);

-- -------------------------------------------------------- selection feedback
-- What the user did with Claude's picks. Drives the learned (inferred) preferences.
create table public.selection_feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  session_id uuid references public.selection_sessions (id) on delete set null,
  created_at timestamptz not null default now(),
  action     text not null check (action in ('accept', 'reject', 'add', 'replace', 'export')),
  frame_key  text not null check (char_length(frame_key) <= 255),
  ai_rank    int check (ai_rank between 1 and 1000),
  shot       text check (shot in ('close_up', 'half_body', 'full_body', 'side_profile', 'group', 'scene')),
  tags       text[] check (cardinality(tags) <= 20)
);
create index selection_feedback_user_created on public.selection_feedback (user_id, created_at desc);

-- ------------------------------------------------------------- AI usage
-- Per-user daily counters for quotas. Only the backend writes (through the functions below).
create table public.ai_usage (
  user_id  uuid not null references auth.users (id) on delete cascade,
  day      date not null default (now() at time zone 'utc')::date,
  kind     text not null check (kind in ('select', 'trends')),
  count    int not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  primary key (user_id, day, kind)
);

-- Atomically take one unit of quota. Returns the new count, or -1 when the limit is reached.
create or replace function public.consume_ai_quota(p_user uuid, p_kind text, p_limit int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  insert into public.ai_usage as u (user_id, day, kind, count)
  values (p_user, (now() at time zone 'utc')::date, p_kind, 1)
  on conflict (user_id, day, kind) do update set count = u.count + 1
    where u.count < p_limit
  returning u.count into n;
  return coalesce(n, -1);
end
$$;

create or replace function public.add_ai_cost(p_user uuid, p_kind text, p_cost numeric)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.ai_usage set cost_usd = cost_usd + coalesce(p_cost, 0)
  where user_id = p_user and day = (now() at time zone 'utc')::date and kind = p_kind
$$;

revoke all on function public.consume_ai_quota(uuid, text, int) from public, anon, authenticated;
revoke all on function public.add_ai_cost(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.consume_ai_quota(uuid, text, int) to service_role;
grant execute on function public.add_ai_cost(uuid, text, numeric) to service_role;

-- ------------------------------------------------- new user -> profile rows
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.is_anonymous, false) then
    return new; -- guests get no profile rows
  end if;
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 120),
    left(new.raw_user_meta_data ->> 'avatar_url', 1000)
  )
  on conflict (id) do nothing;
  insert into public.style_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- a guest who later links Google becomes a regular user: give them profile rows then
create trigger on_auth_user_upgraded after update of is_anonymous on auth.users
  for each row when (old.is_anonymous and not new.is_anonymous)
  execute function public.handle_new_user();

-- ------------------------------------------------------- row level security
alter table public.profiles           enable row level security;
alter table public.style_preferences  enable row level security;
alter table public.reference_photos   enable row level security;
alter table public.selection_sessions enable row level security;
alter table public.selection_feedback enable row level security;
alter table public.ai_usage           enable row level security;

-- profiles: own row only; rows are created by the trigger
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select public.is_registered_user()))
  with check (id = (select auth.uid()));

-- style preferences: own row only
create policy "style_preferences: read own" on public.style_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy "style_preferences: insert own" on public.style_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_registered_user()));
create policy "style_preferences: update own" on public.style_preferences
  for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_registered_user()))
  with check (user_id = (select auth.uid()));

-- reference photos: own rows only, registered users only
create policy "reference_photos: read own" on public.reference_photos
  for select to authenticated using (user_id = (select auth.uid()));
create policy "reference_photos: insert own" on public.reference_photos
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_registered_user()));
create policy "reference_photos: update own" on public.reference_photos
  for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_registered_user()))
  with check (user_id = (select auth.uid()));
create policy "reference_photos: delete own" on public.reference_photos
  for delete to authenticated using (user_id = (select auth.uid()));

-- selection sessions: read own; written by the backend only
create policy "selection_sessions: read own" on public.selection_sessions
  for select to authenticated using (user_id = (select auth.uid()));

-- feedback: read and add own (registered users), only for their own sessions
create policy "selection_feedback: read own" on public.selection_feedback
  for select to authenticated using (user_id = (select auth.uid()));
create policy "selection_feedback: insert own" on public.selection_feedback
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_registered_user())
    and (session_id is null or exists (
      select 1 from public.selection_sessions s where s.id = session_id and s.user_id = (select auth.uid())
    ))
  );

-- usage: read own counters; written by the backend only
create policy "ai_usage: read own" on public.ai_usage
  for select to authenticated using (user_id = (select auth.uid()));

-- the anon (logged-out) role gets nothing at all
revoke all on public.profiles, public.style_preferences, public.reference_photos,
  public.selection_sessions, public.selection_feedback, public.ai_usage from anon;
-- authenticated users never write backend-owned tables directly
revoke insert, update, delete on public.selection_sessions, public.ai_usage from authenticated;
revoke update, delete on public.selection_feedback from authenticated;

-- --------------------------------------------------- private thumbnail bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reference-thumbs', 'reference-thumbs', false, 262144, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- objects live at <user id>/<ref id>.jpg and only their owner can touch them
create policy "reference-thumbs: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'reference-thumbs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "reference-thumbs: insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'reference-thumbs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_registered_user()));
create policy "reference-thumbs: update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'reference-thumbs' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_registered_user()))
  with check (bucket_id = 'reference-thumbs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "reference-thumbs: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'reference-thumbs' and (storage.foldername(name))[1] = (select auth.uid())::text);

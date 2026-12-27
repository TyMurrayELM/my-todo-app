-- People (relationship manager). Run once in the Supabase SQL editor.
-- Safe to run again: every statement is "if not exists" or drop-then-create.
--
-- Who can use it: only accounts listed in people_access. The app shows the
-- People button to those accounts, and the policies below refuse everyone
-- else at the database, whatever the app shows.

-- 1. Who has the People screen ------------------------------------------------
create table if not exists public.people_access (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.people_access enable row level security;
-- An account can see its own row and nothing else; nobody can add rows from the app.
drop policy if exists "people_access: read own row" on public.people_access;
create policy "people_access: read own row" on public.people_access
  for select using (user_id = auth.uid());

-- >>> Put the Google address you sign in to tabs.day with here, then run. <<<
insert into public.people_access (user_id)
select id from auth.users where email = 'YOUR_GOOGLE_EMAIL_HERE'
on conflict do nothing;

-- 2. People -------------------------------------------------------------------
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null default 'personal' check (kind in ('personal', 'work', 'both')),
  birthday_month smallint check (birthday_month between 1 and 12),
  birthday_day smallint check (birthday_day between 1 and 31),
  birthday_year smallint check (birthday_year between 1900 and 2100),
  spouse text check (char_length(spouse) <= 200),
  kids text check (char_length(kids) <= 500),
  employer text check (char_length(employer) <= 200),
  from_place text check (char_length(from_place) <= 200),
  sports_teams text check (char_length(sports_teams) <= 500),
  notes text check (char_length(notes) <= 5000),
  -- "Keep in touch every N months"; null = no reminder to reach out
  touch_months smallint check (touch_months between 1 and 24),
  created_at timestamptz not null default now()
);
create index if not exists people_user_idx on public.people (user_id);
alter table public.people enable row level security;
drop policy if exists "people: own rows, People access only" on public.people;
create policy "people: own rows, People access only" on public.people
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );

-- 3. Dated updates on a person ("Oct 3: started a new job") --------------------
create table if not exists public.person_updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  happened_on date not null default current_date,
  text text not null check (char_length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists person_updates_person_idx on public.person_updates (person_id);
alter table public.person_updates enable row level security;
drop policy if exists "person_updates: own rows, People access only" on public.person_updates;
create policy "person_updates: own rows, People access only" on public.person_updates
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );

-- 4. Tasks that belong to a person ---------------------------------------------
-- A reminder is an ordinary task with person_id set. Deleting a person keeps
-- their finished tasks and just unlinks them. person_tag = 'birthday' marks the
-- yearly birthday task the app keeps in step with the person's birthday.
alter table public.todos
  add column if not exists person_id uuid references public.people (id) on delete set null,
  add column if not exists person_tag text;
create index if not exists todos_person_idx on public.todos (person_id) where person_id is not null;

-- 5. Spouses are links between two profiles (added 2026-11-22) ------------------
-- The app keeps the link on both profiles. Deleting one clears it on the other.
-- The older free-text people.spouse column is no longer written to.
alter table public.people
  add column if not exists spouse_id uuid references public.people (id) on delete set null;

-- 6. Kids are links between two profiles (added 2026-11-22) ---------------------
-- One row per parent and child. Deleting either profile removes the link.
-- The older free-text people.kids column is no longer written to.
create table if not exists public.person_children (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id uuid not null references public.people (id) on delete cascade,
  child_id uuid not null references public.people (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (parent_id, child_id),
  check (parent_id <> child_id)
);
create index if not exists person_children_child_idx on public.person_children (child_id);
alter table public.person_children enable row level security;
drop policy if exists "person_children: own rows, People access only" on public.person_children;
create policy "person_children: own rows, People access only" on public.person_children
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );

-- 7. An update can also show on family profiles (added 2026-11-22) --------------
-- The update stays one row, written on person_id; also_person_ids lists the
-- spouse / kids / parents whose profiles show it too.
alter table public.person_updates
  add column if not exists also_person_ids uuid[] not null default '{}';

-- 8. Where they live now, for current weather (added 2026-11-22) ----------------
-- lives_in is what was typed; the rest is the place it was matched to.
alter table public.people
  add column if not exists lives_in text check (char_length(lives_in) <= 200),
  add column if not exists lives_lat double precision,
  add column if not exists lives_lon double precision,
  add column if not exists lives_label text;

-- 9. Pets (added 2026-11-22) -----------------------------------------------------
-- has_pets is the checkbox; pets is a list like [{"name": "Rex", "kind": "Dog"}].
alter table public.people
  add column if not exists has_pets boolean not null default false,
  add column if not exists pets jsonb not null default '[]'::jsonb;

-- 10. Kids under 18 live with their parents (added 2026-11-22) -------------------
-- Marked, a child's Currently lives is kept the same as their parents'.
alter table public.people
  add column if not exists is_minor boolean not null default false;

-- 11. Tags (added 2026-11-23) ---------------------------------------------------
-- A plain list like {"College", "Golf"}. The app trims them, keeps one spelling
-- per tag whatever the capitals, and allows up to 12 per person.
alter table public.people
  add column if not exists tags text[] not null default '{}';

-- 12. Street address (added 2026-11-29) ------------------------------------------
-- Optional. Shared with a spouse and kids under 18, like Currently lives.
alter table public.people
  add column if not exists address text check (char_length(address) <= 200);

-- 13. Files attached to a person (added 2026-11-29) ------------------------------
-- The file itself sits in the private storage bucket "person-files" at
-- {owner id}/{person id}/{file id}.{ext}; this table lists it under its real
-- name. The app deletes the stored file before the row (and before a person).
create table if not exists public.person_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  path text not null unique check (char_length(path) <= 300),
  size bigint not null check (size > 0 and size <= 20971520),
  mime text check (char_length(mime) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists person_files_person_idx on public.person_files (person_id);
alter table public.person_files enable row level security;
drop policy if exists "person_files: own rows, People access only" on public.person_files;
create policy "person_files: own rows, People access only" on public.person_files
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );

-- Private bucket, 20 MB a file. Only the owner's own folder, People access only.
insert into storage.buckets (id, name, public, file_size_limit)
values ('person-files', 'person-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists "person-files: read own" on storage.objects;
create policy "person-files: read own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'person-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );
drop policy if exists "person-files: add own" on storage.objects;
create policy "person-files: add own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'person-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );
drop policy if exists "person-files: delete own" on storage.objects;
create policy "person-files: delete own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'person-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.people_access a where a.user_id = auth.uid())
  );

-- 14. Sports teams as a list (added 2026-12-04) ----------------------------------
-- Keys like {"nfl:22", "x:Tucson Rattlers"}: a team on the app's built-in list
-- (src/lib/teamList.js, from ESPN) or, after "x:", one typed by hand. The app
-- allows up to 12 per person. The older free text stays in sports_teams until
-- each piece is moved onto the list from the person's profile.
alter table public.people
  add column if not exists teams text[] not null default '{}';

-- 15. The day an unfinished to-do was carried from (added 2026-12-25) ------------
-- Unfinished one-time to-dos move to today (src/lib/rollover.js). This keeps the
-- day they were first left open, shown as "from Dec 24" beside them. Without it
-- they still move, with no label.
alter table public.todos
  add column if not exists rolled_from date;

-- 16. Workouts (added 2026-12-26) ------------------------------------------------
-- One row per day. Only accounts listed in workout_access have the screen; the
-- policies refuse everyone else. `parts` holds keys from src/lib/workouts.js,
-- like {"BIS", "TRIS"}. A row with only a note ("Sick") is not a workout.
create table if not exists public.workout_access (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.workout_access enable row level security;
drop policy if exists "workout_access: read own row" on public.workout_access;
create policy "workout_access: read own row" on public.workout_access
  for select using (user_id = auth.uid());

-- >>> Put the Google address you sign in to tabs.day with here, then run. <<<
insert into public.workout_access (user_id)
select id from auth.users where email = 'YOUR_GOOGLE_EMAIL_HERE'
on conflict do nothing;

create table if not exists public.workout_days (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  parts text[] not null default '{}' check (cardinality(parts) <= 20),
  note text check (char_length(note) <= 500),
  cardio_min numeric(4, 1) check (cardio_min > 0),
  plunge_min numeric(4, 1) check (plunge_min > 0),
  sauna_min numeric(4, 1) check (sauna_min > 0),
  hang_min numeric(4, 1) check (hang_min > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.workout_days enable row level security;
drop policy if exists "workout_days: own rows, Workouts access only" on public.workout_days;
create policy "workout_days: own rows, Workouts access only" on public.workout_days
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.workout_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.workout_access a where a.user_id = auth.uid())
  );

-- 17. Workouts: marked done, and the type of cardio (added 2026-12-26) ------------
-- A workout is picked first and counts once done. Days logged before this were
-- all done, hence the default.
alter table public.workout_days
  add column if not exists done boolean not null default true,
  add column if not exists cardio_type text check (char_length(cardio_type) <= 40);

-- 18. Workouts: each person's own types (added 2026-12-26) ------------------------
-- workout_days.parts holds these keys. A key never changes, so a type can be
-- renamed or hidden and its past workouts stay. An account with no types yet
-- gets a setup screen.
create table if not exists public.workout_types (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 1 and 40),
  label text not null check (char_length(label) between 1 and 24),
  sort smallint not null default 0,
  in_rotation boolean not null default false,
  track_details boolean not null default false,
  choices text[] not null default '{}' check (cardinality(choices) <= 20),
  hidden boolean not null default false,
  primary key (user_id, key)
);
alter table public.workout_types enable row level security;
drop policy if exists "workout_types: own rows, Workouts access only" on public.workout_types;
create policy "workout_types: own rows, Workouts access only" on public.workout_types
  for all
  using (
    user_id = auth.uid()
    and exists (select 1 from public.workout_access a where a.user_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.workout_access a where a.user_id = auth.uid())
  );

-- The list the app had built in, for whoever was already logging with it
insert into public.workout_types
  (user_id, key, label, sort, in_rotation, track_details, choices)
select a.user_id, t.key, t.label, t.sort, t.in_rotation, t.track_details,
  case when t.key = 'CARDIO' then '{Bike,Run,Walk,Stairs,Row,Elliptical}' else '{}' end::text[]
from public.workout_access a
cross join (values
  ('BIS', 'Bis', 0, true, false),
  ('TRIS', 'Tris', 1, true, false),
  ('DELTS', 'Delts', 2, true, false),
  ('CHEST', 'Chest', 3, true, false),
  ('BACK', 'Back', 4, true, false),
  ('LEGS', 'Legs', 5, true, false),
  ('ABS', 'Abs', 6, false, false),
  ('CARDIO', 'Cardio', 7, false, true)
) as t (key, label, sort, in_rotation, track_details)
where exists (select 1 from public.workout_days d where d.user_id = a.user_id)
  and not exists (select 1 from public.workout_types w where w.user_id = a.user_id);

-- Minutes and kind for any type, like {"CARDIO": {"min": 15, "type": "Bike"}}.
-- Replaces cardio_min and cardio_type, which the app still reads on older days.
alter table public.workout_days
  add column if not exists details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and char_length(details::text) <= 4000);

-- Novus AI OA loop — v1 schema
-- Run this in Supabase's SQL editor (or via CLI) once the project exists.

create extension if not exists "pgcrypto"; -- for gen_random_uuid()

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  created_at timestamp default now()
);

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  difficulty text not null,
  title text not null,
  prompt text not null,
  test_cases jsonb not null,           -- [{input, expected_output}, ...]
  reference_solution text not null,
  created_at timestamp default now()
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id),
  type text not null default 'oa',
  started_at timestamp default now(),
  completed_at timestamp
);

create table if not exists session_questions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references sessions(id),
  question_id uuid references questions(id),
  tests_passed int default 0,
  tests_total int default 0,
  time_taken_sec int,
  created_at timestamp default now()
);

-- Helpful indexes for the dashboard aggregation queries (Step 3).
create index if not exists idx_sessions_user_id on sessions(user_id);
create index if not exists idx_session_questions_session_id on session_questions(session_id);
create index if not exists idx_session_questions_question_id on session_questions(question_id);
create index if not exists idx_questions_topic on questions(topic);

-- v1 note: no RLS (row-level security) policies yet since auth is a
-- hardcoded dummy user_id for now. Add RLS before real auth ships —
-- do not treat this schema as production-ready for multiple real users
-- until that's in place.
-- Interlock transactional persistence (row-backed, multi-instance safe).
-- The service runs this idempotently at boot; this file is for operators who
-- prefer an explicit migration step in staging/production.
create table if not exists interlock_schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists interlock_users (
  id text primary key,
  provider text not null,
  provider_id text not null,
  record jsonb not null,
  updated_at timestamptz not null default now(),
  unique (provider, provider_id)
);

create table if not exists interlock_workspaces (
  id text primary key,
  owner_user_id text not null,
  invite_code_hash char(64) not null unique,
  record jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists interlock_workspaces_owner_idx on interlock_workspaces (owner_user_id);

create table if not exists interlock_agent_pairings (
  user_id text not null,
  team_id text not null,
  token_hash char(64) not null unique,
  record jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, team_id)
);
create index if not exists interlock_agent_pairings_token_idx on interlock_agent_pairings (token_hash);

create table if not exists interlock_mobile_pairings (
  user_id text not null,
  team_id text not null,
  token_hash char(64),
  expires_at bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, team_id)
);
create unique index if not exists interlock_mobile_pairings_token_idx
  on interlock_mobile_pairings (token_hash) where token_hash is not null;

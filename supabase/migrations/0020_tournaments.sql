-- Tournament planner (/admin/tournaments): the league's tournaments from
-- MyFFBaD, each with its Badnet page, refreshed every hour by the relay
-- worker's cron (relay/wrangler.toml → /api/cron/tournaments).
--
-- `entries` (every registered player) is the heavy column, kept apart so the
-- dashboard's list query can leave it out and fetch one tournament's on demand.
create table public.tournaments (
  id                text primary key,          -- MyFFBaD competitionId
  poona             text not null,             -- Poona number; badnet.fr/tournoi/public?poona=…
  name              text not null,
  start_date        date not null,
  end_date          date,
  listing           jsonb not null,            -- the MyFFBaD search row (shared/tournaments Listing)
  badnet            jsonb,                     -- Badnet page minus entries (BadnetHead)
  entries           jsonb,                     -- registered players (Entry[])
  summary           jsonb,                     -- our registrations + points estimates (Summary)
  badnet_error      text,
  badnet_fetched_at timestamptz,
  opened_at         timestamptz,               -- first refresh that saw registrations open
  first_seen_at     timestamptz not null default now(),
  listed_at         timestamptz not null default now()
);

create index tournaments_start_date_idx on public.tournaments (start_date);

grant select, insert, update, delete on public.tournaments to authenticated, service_role;
-- The hourly cron runs as service_role and reads Tim's and Adrien's licences.
grant select on public.players to service_role;

alter table public.tournaments enable row level security;

create policy tournaments_admin on public.tournaments
  for all using (public.is_admin()) with check (public.is_admin());

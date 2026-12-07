-- Saved looks (picture correction) for the YouTube tool's Look tab: the admin's
-- own filters, shared by every match. `adjust` is a shared/reel Adjust.
create table public.look_presets (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 60),
  adjust     jsonb not null,
  created_at timestamptz not null default now()
);

grant select, insert, update, delete on public.look_presets to authenticated;

alter table public.look_presets enable row level security;

create policy look_presets_admin on public.look_presets
  for all using (public.is_admin()) with check (public.is_admin());

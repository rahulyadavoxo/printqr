-- PrintQR v53 migration (2026-12-10). Safe to run more than once.
-- 1. UPI IDs: the server checks the format too (shopname@okaxis), the same rule as src/lib/upi.ts.
--    A trigger, not a CHECK constraint, so an old bad value already saved never blocks other updates
--    to that shop row; only a new or changed UPI ID is checked.
-- 2. App versions: the Android and Windows apps report their version (one row per device), so the
--    Admin panel can list who still runs an old app before the printqr repo goes private.

-- ---------- 1. UPI ID format ----------
create or replace function public.pq_upi_ok(p text)
returns boolean language sql immutable set search_path = public as $$
  -- Postgres caps {m,n} at 255, so the 256-character limit on the name part is a length check.
  select p ~ '^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,63}$' and length(split_part(p, '@', 1)) <= 256
$$;

create or replace function public.shops_upi_guard()
returns trigger language plpgsql set search_path = public as $$
declare v text;
begin
  if new.upi_id is not null and btrim(new.upi_id) <> ''
     and (tg_op = 'INSERT' or new.upi_id is distinct from old.upi_id)
     and not public.pq_upi_ok(btrim(new.upi_id)) then
    raise exception 'Enter a valid UPI ID, like shopname@okaxis' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' or new.upi_ids is distinct from old.upi_ids then
    foreach v in array coalesce(new.upi_ids, '{}') loop
      if not public.pq_upi_ok(btrim(v)) then
        raise exception 'Enter a valid UPI ID, like shopname@okaxis' using errcode = 'P0001';
      end if;
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists shops_upi_guard on public.shops;
create trigger shops_upi_guard before insert or update of upi_id, upi_ids on public.shops
  for each row execute function public.shops_upi_guard();

-- ---------- 2. App versions ----------
create table if not exists public.app_installs (
  owner_id   uuid not null references auth.users(id) on delete cascade,
  device_id  text not null check (device_id ~ '^[A-Za-z0-9-]{8,64}$'),
  platform   text not null check (platform in ('android', 'windows')),
  version    text not null check (version ~ '^\d{1,3}\.\d{1,3}\.\d{1,4}$'),
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (owner_id, device_id)
);
create index if not exists app_installs_seen on public.app_installs (last_seen desc);
alter table public.app_installs enable row level security;   -- no policies: only the functions below touch it
revoke all on public.app_installs from public, anon, authenticated;

-- Called by the app (signed in) at most a few times a day. Keeps the newest 10 devices per login.
create or replace function public.report_app_version(p_device text, p_platform text, p_version text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return; end if;
  if p_platform not in ('android', 'windows') or p_device !~ '^[A-Za-z0-9-]{8,64}$'
     or p_version !~ '^\d{1,3}\.\d{1,3}\.\d{1,4}$' then return; end if;
  insert into public.app_installs (owner_id, device_id, platform, version)
    values (v_uid, p_device, p_platform, p_version)
  on conflict (owner_id, device_id) do update
    set platform = excluded.platform, version = excluded.version, last_seen = now();
  delete from public.app_installs a
   where a.owner_id = v_uid
     and a.device_id not in (select b.device_id from public.app_installs b where b.owner_id = v_uid
                              order by b.last_seen desc limit 10);
end $$;
revoke all on function public.report_app_version(text, text, text) from public, anon;
grant execute on function public.report_app_version(text, text, text) to authenticated;

-- Admin: every app device seen in the last p_days. Apps older than this change don't report, so
-- logins whose session shows the app's browser tag but no report are listed too (source 'session'):
-- Windows tells its version there (PrintQR/x.y.z), old Android apps only say 'Android app'.
create or replace function public.admin_app_versions(p_days int default 60)
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 60), 1), 365));
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.last_seen desc)
    from (select * from (
      select a.owner_id, s.id as shop_id, s.name as shop, u.email, u.phone, a.platform, a.version,
             a.last_seen, 'app'::text as source
        from public.app_installs a
        join auth.users u on u.id = a.owner_id
        left join public.shops s on s.owner_id = a.owner_id
       where a.last_seen >= v_since
      union all
      select x.user_id, s.id, s.name, u.email, u.phone, x.platform, x.version, x.last_seen, 'session'
        from (
          select se.user_id,
                 case when se.user_agent ~ 'PrintQRApp/Android' then 'android' else 'windows' end as platform,
                 substring(se.user_agent from 'PrintQR/(\d+\.\d+\.\d+)') as version,
                 max(coalesce(se.refreshed_at::timestamptz, se.updated_at, se.created_at)) as last_seen
            from auth.sessions se
           where (se.user_agent ~ 'PrintQRApp/Android' or se.user_agent ~ 'PrintQR/\d')
             and coalesce(se.refreshed_at::timestamptz, se.updated_at, se.created_at) >= v_since
           group by 1, 2, 3
        ) x
        join auth.users u on u.id = x.user_id
        left join public.shops s on s.owner_id = x.user_id
       where not exists (select 1 from public.app_installs a2
                          where a2.owner_id = x.user_id and a2.platform = x.platform)
    ) q order by q.last_seen desc limit 2000) r), '[]'::jsonb);
end $$;
revoke all on function public.admin_app_versions(int) from public, anon;
grant execute on function public.admin_app_versions(int) to authenticated;

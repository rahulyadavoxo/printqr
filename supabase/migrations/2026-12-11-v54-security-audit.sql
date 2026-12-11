-- PrintQR v54 migration (2026-12-11): security audit fixes. Safe to run more than once. Needs v53.
-- 1. The placeholder admin from v12 ("YOUR_EMAIL@gmail.com") is removed if a login with that email ever got in.
-- 2. Push tokens are tied to a device secret: register_push_token only moves a token to another login when
--    the request carries the same device secret, and forget_push_token lets that device remove a token a
--    failed logout left behind (no login needed: the secret proves it is the same device).
-- 3. Dynamic QR: after Pro / Plus ends, the code keeps working as printed, but it can no longer be pointed
--    at another queue or paused (un-pausing stays allowed). resolve_qr is rate limited per network.
-- 4. Realtime 'pq-releases' becomes a private channel: everyone may listen, only the service role
--    (CI with SUPABASE_SERVICE_ROLE_KEY) may send. The app subscribes with { private: true }.

-- ---------- 1. v12 placeholder admin ----------
delete from public.admins a
using auth.users u
where a.user_id = u.id and lower(u.email) = lower('YOUR_EMAIL@gmail.com');

-- ---------- 2. Push tokens bound to a device secret ----------
alter table public.push_tokens add column if not exists device_key text;  -- sha256 of the device's secret

drop function if exists public.register_push_token(text, text, text);
create or replace function public.register_push_token(p_token text, p_platform text default 'android', p_lang text default null,
  p_device text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_lang text := case when p_lang in ('en', 'hi') then p_lang else null end;
  v_dev text := case when p_device ~ '^[0-9a-f]{32,128}$' then encode(sha256(convert_to(p_device, 'UTF8')), 'hex') else null end;
  v_row public.push_tokens;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_token is null or length(p_token) < 20 or length(p_token) > 4096 then
    raise exception 'Bad push token' using errcode = '22023';
  end if;
  select * into v_row from public.push_tokens where token = p_token for update;
  -- Another login's token moves here only from the same device (a token saved before v54 has no device yet).
  if found and v_row.owner_id <> auth.uid() and v_row.device_key is not null and v_row.device_key is distinct from v_dev then
    raise exception 'This push token belongs to another device' using errcode = '42501';
  end if;
  insert into public.push_tokens (token, owner_id, platform, lang, device_key)
  values (p_token, auth.uid(), left(coalesce(nullif(p_platform, ''), 'android'), 20), v_lang, v_dev)
  on conflict (token) do update set owner_id = excluded.owner_id, platform = excluded.platform,
    lang = coalesce(excluded.lang, public.push_tokens.lang),
    device_key = coalesce(excluded.device_key, public.push_tokens.device_key), updated_at = now();
  -- Keep the 10 newest phones per owner.
  delete from public.push_tokens
  where owner_id = auth.uid()
    and token not in (select token from public.push_tokens where owner_id = auth.uid() order by updated_at desc limit 10);
end $$;
revoke all on function public.register_push_token(text, text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text, text) to authenticated;

-- A failed logout left the token on the old login: the same device removes it later, signed in or not.
create or replace function public.forget_push_token(p_token text, p_device text, p_owner uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.push_tokens
  where token = p_token and owner_id = p_owner
    and device_key is not null and p_device ~ '^[0-9a-f]{32,128}$'
    and device_key = encode(sha256(convert_to(p_device, 'UTF8')), 'hex');
$$;
revoke all on function public.forget_push_token(text, text, uuid) from public;
grant execute on function public.forget_push_token(text, text, uuid) to anon, authenticated;

-- ---------- 3. Dynamic QR after Pro ends, resolve_qr rate limit ----------
create or replace function public.qr_links_check_target()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop public.shops;
begin
  if new.target_counter_id is not null and not exists (
    select 1 from public.counters c where c.id = new.target_counter_id and c.shop_id = new.shop_id
  ) then
    raise exception 'Counter not found';
  end if;
  -- v54: the owner's own changes (logged-in request) need Pro / Plus. Un-pausing is always allowed, so a
  -- printed poster never stays dead after the plan ends.
  if tg_op = 'UPDATE' and auth.uid() is not null
     and (new.target_counter_id is distinct from old.target_counter_id or (new.paused and not old.paused)) then
    select * into v_shop from public.shops where id = new.shop_id;
    if not found or not public.is_pro(v_shop) then
      raise exception 'Dynamic QR needs the Pro plan' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create table if not exists public.qr_scan_rate (
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists qr_scan_rate_ip on public.qr_scan_rate (ip_hash, created_at);
alter table public.qr_scan_rate enable row level security;  -- no policies: only resolve_qr writes it
revoke all on public.qr_scan_rate from public, anon, authenticated;

create or replace function public.resolve_qr(p_code text)
returns table (slug text, counter_id uuid, paused boolean)
language plpgsql security definer set search_path = public as $$
declare v_ip text := public.request_ip_hash();
begin
  -- v54: at most 120 scans per network in 10 minutes (a busy shop's Wi-Fi stays well below that).
  if v_ip is not null then
    delete from public.qr_scan_rate r where r.created_at < now() - interval '1 hour';
    if (select count(*) from public.qr_scan_rate r where r.ip_hash = v_ip and r.created_at > now() - interval '10 minutes') >= 120 then
      raise exception 'Too many scans from this network. Please wait a few minutes and try again.';
    end if;
    insert into public.qr_scan_rate (ip_hash) values (v_ip);
  end if;
  update public.qr_links q set scans = q.scans + 1, last_scan_at = now()
    where q.code = lower(p_code) and not q.paused;
  return query
    select s.slug, q.target_counter_id, q.paused
    from public.qr_links q join public.shops s on s.id = q.shop_id
    where q.code = lower(p_code);
end $$;
revoke all on function public.resolve_qr(text) from public;
grant execute on function public.resolve_qr(text) to anon, authenticated;

-- ---------- 4. Realtime 'pq-releases': private channel, listen only ----------
-- Also needed: the CI broadcast uses the service role key and "private": true (deploy.yml, apps.yml).
do $$ begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "pq-releases listen" on realtime.messages';
    execute $p$create policy "pq-releases listen" on realtime.messages for select to anon, authenticated
      using (realtime.topic() = 'pq-releases' and extension = 'broadcast')$p$;
  end if;
end $$;

notify pgrst, 'reload schema';

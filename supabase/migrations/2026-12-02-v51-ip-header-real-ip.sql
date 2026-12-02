-- PrintQR v51 migration (2026-12-02): request_ip_hash() keeps x-real-ip as its second source.
-- v50 dropped it, which also dropped the address the API gateway sets when cf-connecting-ip is absent
-- (and broke the v25 / v34 smoke tests). Order now: cf-connecting-ip, x-real-ip, then the LAST
-- x-forwarded-for entry. The caller-written FIRST x-forwarded-for entry stays unused. Safe to run more than once.

create or replace function public.request_ip_hash()
returns text language plpgsql stable set search_path = public as $$
declare
  h json;
  ip text;
  parts text[];
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return null;
  end;
  if h is null then return null; end if;
  ip := nullif(trim(coalesce(h->>'cf-connecting-ip', h->>'x-real-ip', '')), '');
  if ip is null then
    parts := string_to_array(coalesce(h->>'x-forwarded-for', ''), ',');
    if coalesce(array_length(parts, 1), 0) > 0 then
      ip := nullif(trim(parts[array_length(parts, 1)]), '');
    end if;
  end if;
  if ip is null then return null; end if;
  return md5('printqr:' || ip);
end $$;
revoke all on function public.request_ip_hash() from public, anon, authenticated;

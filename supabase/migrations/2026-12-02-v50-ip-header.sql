-- PrintQR v50 migration (2026-12-02): per-IP rate limits can no longer be dodged with a fake header.
-- Security audit 2026-12-02: when cf-connecting-ip was missing, request_ip_hash() used the FIRST
-- x-forwarded-for entry (or x-real-ip), both of which the caller can write. Now: cf-connecting-ip
-- (set by Cloudflare in front of Supabase), else the LAST x-forwarded-for entry, which is the address
-- the last proxy saw and appended. Safe to run more than once.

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
  ip := nullif(trim(coalesce(h->>'cf-connecting-ip', '')), '');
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

-- PrintQR v49 migration (2026-12-01): "Rate us on Google" link for Pro / Plus shops.
-- The shop saves its Google review link in Settings; the customer upload page shows a
-- "Rate this shop on Google" button only while the shop is on Pro or Plus (checked here, on the server).
-- Safe to run more than once. Needs v23 (current get_shop_public shape).

alter table public.shops add column if not exists google_review_url text;
alter table public.shops drop constraint if exists shops_google_review_url_check;
alter table public.shops add constraint shops_google_review_url_check
  check (google_review_url is null or (google_review_url ~ '^https://' and length(google_review_url) <= 500));
grant update (google_review_url) on public.shops to authenticated;

drop function if exists public.get_shop_public(text);
create function public.get_shop_public(p_slug text)
returns table (id uuid, name text, address text, is_open boolean, rates jsonb, upi_id text, is_pro boolean,
  is_plus boolean, logo_url text, brand_color text, max_order_mb int, file_hours int, hours jsonb,
  google_review_url text)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.address, s.is_open,
    case when public.is_pro(s) then jsonb_build_object('passport_sheet', 40, 'idcard_sheet', 20) || s.rates
         else s.rates - 'passport_sheet' - 'idcard_sheet' end,
    s.upi_id, public.is_pro(s),
    public.is_plus(s),
    case when public.is_plus(s) then s.logo_url end,
    case when public.is_plus(s) then s.brand_color end,
    (public.plan_order_bytes(s) / 1048576)::int,
    public.shop_file_hours(s),
    case when coalesce((s.hours->>'enabled')::boolean, false) then s.hours end,
    case when public.is_pro(s) then s.google_review_url end
  from public.shops s where s.slug = p_slug and not s.blocked;
$$;
grant execute on function public.get_shop_public(text) to anon, authenticated;

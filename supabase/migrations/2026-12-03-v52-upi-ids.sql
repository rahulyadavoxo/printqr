-- PrintQR v52 migration (2026-12-03): up to 4 saved UPI IDs per shop (Pro / Plus).
-- shops.upi_id stays the ACTIVE ID (status page, customer Pay button); shops.upi_ids is the saved list
-- the owner switches between in Settings with one tap. The customer upload page shows the Pay button
-- only for Pro / Plus shops (get_shop_public.is_pro). Safe to run more than once.

alter table public.shops add column if not exists upi_ids text[] not null default '{}';
alter table public.shops drop constraint if exists shops_upi_ids_check;
alter table public.shops add constraint shops_upi_ids_check
  check (cardinality(upi_ids) <= 4
    and array_position(upi_ids, null) is null
    and coalesce(length(array_to_string(upi_ids, ',')), 0) <= 4 * 300);
grant update (upi_ids) on public.shops to authenticated;

-- Existing shops: the current UPI ID becomes the first saved one.
-- Audit 2026-12-11 (L5): once v53 exists its shops_upi_guard trigger refuses an invalid ID in upi_ids, so on a
-- re-run only IDs in the valid format are copied (an old invalid upi_id stays where it is).
do $$ begin
  if to_regprocedure('public.pq_upi_ok(text)') is null then
    update public.shops set upi_ids = array[upi_id]
      where upi_id is not null and btrim(upi_id) <> '' and cardinality(upi_ids) = 0;
  else
    update public.shops set upi_ids = array[upi_id]
      where upi_id is not null and btrim(upi_id) <> '' and cardinality(upi_ids) = 0
        and public.pq_upi_ok(btrim(upi_id));
  end if;
end $$;

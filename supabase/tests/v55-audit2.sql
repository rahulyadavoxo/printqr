-- Smoke test for v55 (security audit #2), on a throw-away local Supabase, never on the live database.
-- Everything happens in one transaction that is rolled back at the end.
\set ON_ERROR_STOP 1
begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000055a1', 'owner55@example.com'),
  ('00000000-0000-0000-0000-0000000055a2', 'other55@example.com');
insert into public.shops (id, owner_id, name, slug) values
  ('00000000-0000-0000-0000-0000000055b1', '00000000-0000-0000-0000-0000000055a1', 'Test Shop 55', 'test-shop-v55'),
  ('00000000-0000-0000-0000-0000000055b2', '00000000-0000-0000-0000-0000000055a2', 'Other Shop 55', 'test-shop-v55b');

-- 1. IPv6: one /64 is one network; IPv4 (also written as ::ffff:a.b.c.d) is unchanged
do $$ declare a text; b text; c text; begin
  perform set_config('request.headers', '{"x-real-ip": "2001:db8:1:2::1"}', true);
  a := public.request_ip_hash();
  perform set_config('request.headers', '{"x-real-ip": "2001:db8:1:2:ffff:ffff:ffff:fffe"}', true);
  b := public.request_ip_hash();
  perform set_config('request.headers', '{"x-real-ip": "2001:db8:1:3::1"}', true);
  c := public.request_ip_hash();
  if a <> b or a = c then raise exception 'TEST FAILED: IPv6 /64 hashing'; end if;
  perform set_config('request.headers', '{"x-real-ip": "::ffff:203.0.113.9"}', true);
  if public.request_ip_hash() <> md5('printqr:203.0.113.9') then raise exception 'TEST FAILED: IPv4-mapped address'; end if;
  perform set_config('request.headers', '{"x-real-ip": "203.0.113.9"}', true);
  if public.request_ip_hash() <> md5('printqr:203.0.113.9') then raise exception 'TEST FAILED: IPv4 hash changed'; end if;
  raise notice 'IPv6 /64 OK';
end $$;

-- 2. A busy shop asks for the bot check instead of refusing (20 unfinished uploads from other networks)
insert into public.orders (shop_id, token, status)
  select '00000000-0000-0000-0000-0000000055b1', g, 'uploading' from generate_series(1, 20) g;
select set_config('request.headers', '{"x-real-ip": "203.0.113.55"}', true);
set local role anon;
do $$ begin
  begin
    perform public.create_order('test-shop-v55', 'A', null,
      '[{"name":"a.pdf","mime":"application/pdf","size":1000,"pages_to_print":1,"total_pages":1}]'::jsonb);
    raise exception 'TEST FAILED: busy shop took an order without the bot check';
  exception when others then
    if sqlerrm <> 'captcha_required' then raise; end if;
  end;
  raise notice 'busy shop -> bot check OK';
end $$;
reset role;
delete from public.orders where shop_id = '00000000-0000-0000-0000-0000000055b1';

-- 3. One network: at most 5 unfinished uploads at one shop (bot check off for this part)
update public.app_settings set order_captcha = 'off' where id = 1;
set local role anon;
do $$ declare i int; begin
  for i in 1..5 loop
    perform public.create_order('test-shop-v55', 'A', null,
      '[{"name":"a.pdf","mime":"application/pdf","size":1000,"pages_to_print":1,"total_pages":1}]'::jsonb);
  end loop;
  begin
    perform public.create_order('test-shop-v55', 'A', null,
      '[{"name":"a.pdf","mime":"application/pdf","size":1000,"pages_to_print":1,"total_pages":1}]'::jsonb);
    raise exception 'TEST FAILED: 6th unfinished upload from one network was accepted';
  exception when others then
    if sqlerrm not like 'Too many unfinished uploads%' then raise; end if;
  end;
  raise notice 'per-network unfinished cap OK';
end $$;
reset role;
update public.app_settings set order_captcha = 'auto' where id = 1;

-- 4. Free shops pool: with the pool at 0 MB a Free shop's order is refused
update public.app_settings set free_storage_total_mb = 0 where id = 1;
select set_config('request.headers', '{"x-real-ip": "203.0.113.56"}', true);
set local role anon;
do $$ begin
  perform public.create_order('test-shop-v55b', 'A', null,
    '[{"name":"a.pdf","mime":"application/pdf","size":1000,"pages_to_print":1,"total_pages":1}]'::jsonb);
  raise exception 'TEST FAILED: Free shops pool not enforced';
exception when others then
  if sqlerrm not like 'Uploads are paused%' then raise; end if;
  raise notice 'Free shops pool OK';
end $$;
reset role;
update public.app_settings set free_storage_total_mb = 350 where id = 1;

-- 5. A Pro free-days code on a running Plus plan is refused
insert into public.coupons (code, kind, days, tier) values ('PRO55', 'days', 30, 'pro');
update public.shops set plan = 'plus', plan_expires_at = now() + interval '10 days' where id = '00000000-0000-0000-0000-0000000055b1';
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000055a1", "role": "authenticated"}', true);
set local role authenticated;
do $$ declare j jsonb; begin
  j := public.redeem_coupon('PRO55');
  if j->>'error' is distinct from 'tier_lower_than_paid' then raise exception 'TEST FAILED: Pro code on Plus %', j; end if;
  raise notice 'lower-tier code OK';
end $$;
reset role;

-- 6. coupon_paid past max_uses is not counted
insert into public.coupons (code, kind, days, tier, percent, mode, tiers, periods, max_uses, uses)
  values ('PCT55', 'percent', 1, 'pro', 50, 'auto', array['pro'], array['monthly'], 1, 1);
insert into public.coupon_checkouts (subscription_id, code, shop_id, tier, period, mode, percent)
  values ('sub_test55', 'PCT55', '00000000-0000-0000-0000-0000000055b2', 'pro', 'monthly', 'auto', 50);
do $$ declare j jsonb; begin
  j := public.coupon_paid('sub_test55');
  if not coalesce((j->>'over_limit')::boolean, false) then raise exception 'TEST FAILED: coupon_paid over max_uses %', j; end if;
  if (select uses from public.coupons where code = 'PCT55') <> 1 then raise exception 'TEST FAILED: uses counted'; end if;
  raise notice 'coupon max_uses at payment OK';
end $$;

-- 7. A pre-v54 push token taken by another login is not tied to that login's device
insert into public.push_tokens (token, owner_id, platform) values ('legacy-token-0123456789abcdef', '00000000-0000-0000-0000-0000000055a1', 'android');
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000055a2", "role": "authenticated"}', true);
set local role authenticated;
select public.register_push_token('legacy-token-0123456789abcdef', 'android', null, repeat('ab', 20));
reset role;
do $$ begin
  if (select device_key from public.push_tokens where token = 'legacy-token-0123456789abcdef') is not null then
    raise exception 'TEST FAILED: legacy token bound on a cross-login move';
  end if;
  raise notice 'legacy push token OK';
end $$;

rollback;
\echo 'v55 smoke test passed'

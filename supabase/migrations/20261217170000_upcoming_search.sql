-- 1. "Upcoming": the list page shows the same countdown for auctions whose
--    registration is open, not open yet, or already closed before bidding.
--    oksjonikeskus only counts the first as "Registreerimiseks avatud", so the
--    other two get their own status, worked out from the detail page's dates.
-- 2. Search covers the item's full description (from the detail page) and
--    address, like the site's own search does.

alter table public.ok_auctions add column description text;
alter table public.ok_items add column reg_start timestamptz;
alter table public.ok_items add column auction_start timestamptz;

create extension if not exists pg_trgm with schema extensions;

create or replace function public.ok_refresh_items(keys text[])
returns void
language plpgsql security definer set search_path = public as $$
begin
  with r as (
    select n.item_key, n.pub_date, n.price, n.okid, n.notice_no, n.case_no
    from ok_notices n
    where n.item_key = any(keys) and n.okid is not null
    union all
    select a.item_key, coalesce(a.reg_start, a.first_seen)::date, coalesce(a.price, a.list_price),
           a.okid, a.notice_no, null
    from ok_auctions a
    where a.item_key = any(keys)
      and not exists (select 1 from ok_notices n where n.okid = a.okid and n.item_key = a.item_key)
  ),
  agg as (
    select item_key,
      count(*)::int as rounds,
      (array_agg(price order by pub_date, okid))[1] as first_price,
      (array_agg(price order by pub_date desc, okid desc))[2] as prev_price,
      (array_agg(price order by pub_date desc, okid desc))[1] as last_price,
      min(pub_date) as first_pub,
      max(pub_date) as last_pub,
      (array_agg(okid order by pub_date desc, okid desc))[1] as latest_okid,
      max(case_no) as case_no,
      jsonb_agg(jsonb_build_object('date', pub_date, 'price', price, 'okid', okid, 'notice', notice_no)
                order by pub_date, okid) as history
    from r group by item_key
  ),
  full_rows as (
    select agg.*, a.title, a.category, coalesce(a.status, 'gone') as status, a.thumb, a.organizer,
           a.city, a.county, a.deposit, a.reg_start, a.reg_end, a.auction_start, a.auction_end,
           a.address, a.cadastral, a.description,
           case when a.thumb is not null then a.crops -> a.thumb end as thumb_crop,
           (select n.body from ok_notices n where n.okid = agg.latest_okid limit 1) as body
    from agg left join ok_auctions a on a.okid = agg.latest_okid
  )
  insert into ok_items as i (item_key, case_no, title, category, status, rounds, first_price, prev_price,
    last_price, drop_pct, first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end, history, search, updated_at)
  select item_key, case_no, coalesce(title, left(body, 120), 'okid ' || latest_okid), category, status, rounds,
    first_price, prev_price, last_price,
    case when first_price > 0 and last_price is not null
         then round(100 * (1 - last_price / first_price), 1) end,
    first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end,
    history,
    lower(concat_ws(' ', title, address, cadastral, city, county, organizer,
                    left(coalesce(description, body), 4000))),
    now()
  from full_rows
  on conflict (item_key) do update set
    case_no = excluded.case_no, title = excluded.title, category = excluded.category,
    status = excluded.status, rounds = excluded.rounds, first_price = excluded.first_price,
    prev_price = excluded.prev_price, last_price = excluded.last_price, drop_pct = excluded.drop_pct,
    first_pub = excluded.first_pub, last_pub = excluded.last_pub, latest_okid = excluded.latest_okid,
    thumb = excluded.thumb, thumb_crop = excluded.thumb_crop, organizer = excluded.organizer,
    city = excluded.city, county = excluded.county, deposit = excluded.deposit,
    reg_start = excluded.reg_start, reg_end = excluded.reg_end,
    auction_start = excluded.auction_start, auction_end = excluded.auction_end,
    history = excluded.history, search = excluded.search,
    updated_at = now();
end;
$$;
revoke execute on function public.ok_refresh_items(text[]) from public, anon, authenticated;

-- reg <-> upcoming from the registration window. Runs on every cron tick, and
-- for one auction right after its detail page is read. "Bidding now" stays
-- with the hourly list sweep, which sees it directly.
create or replace function public.ok_fix_status(only_okids bigint[] default null)
returns int
language plpgsql security definer set search_path = public as $$
declare
  keys text[];
begin
  with want as (
    select okid, item_key, status as old,
      case when reg_start > now() or reg_end <= now() then 'upcoming' else 'reg' end as new
    from ok_auctions
    where status in ('reg', 'upcoming') and reg_start is not null
      and (only_okids is null or okid = any(only_okids))
  ),
  changed as (
    update ok_auctions a set status = w.new, status_changed_at = now()
    from want w where a.okid = w.okid and w.old <> w.new
    returning a.okid, a.item_key, w.old, w.new
  ),
  -- Only "registration opened" is news. Becoming upcoming happens when a new
  -- listing's dates arrive or registration closes; neither needs an alert.
  ev as (
    insert into ok_events (item_key, okid, kind, old_value, new_value)
    select item_key, okid, 'status', old, new from changed where new = 'reg'
  )
  select array_agg(distinct item_key) into keys from changed;
  if keys is not null then
    perform ok_refresh_items(keys);
  end if;
  return coalesce(array_length(keys, 1), 0);
end;
$$;
revoke execute on function public.ok_fix_status(bigint[]) from public, anon, authenticated;

create or replace function public.ok_status()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'last_sweep_at', s.last_sweep_at,
    'initialized_at', s.initialized_at,
    'jobs_left', (select count(*) from ok_jobs),
    'open', (select count(*) from ok_auctions where status in ('reg', 'aktiiv')),
    'listed', (select count(*) from ok_auctions where status <> 'gone'),
    'errors', jsonb_array_length(coalesce(s.last_run -> 'errors', '[]'::jsonb))
  ) from ok_sweep_state s where s.id = 1;
$$;
revoke execute on function public.ok_status() from public, anon;
grant execute on function public.ok_status() to authenticated;

create index ok_items_search_trgm on public.ok_items using gin (search extensions.gin_trgm_ops);

-- Backfill: statuses from the dates we already have, then every item's new
-- columns and search text.
select public.ok_fix_status(null);
select public.ok_refresh_items(array_agg(item_key)) from public.ok_items;

-- Read every listing's detail page again for its description. Open ones first;
-- the "waiting for new price" ones after notices and clustering (priority 5).
insert into public.ok_jobs (kind, key, priority)
select 'detail', okid::text, case when status = 'U' then 5 else 2 end
from public.ok_auctions where status <> 'gone'
on conflict (kind, key) do nothing;

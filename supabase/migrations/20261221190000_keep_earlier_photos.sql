-- A relisted round can come without photos. Keep showing the newest earlier
-- round's photo on the card (and its crop) instead of an empty tile.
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
    select agg.*, a.title, a.category, coalesce(a.status, 'gone') as status,
           coalesce(a.thumb, p.thumb) as thumb, a.organizer,
           a.city, a.county, a.deposit, a.reg_start, a.reg_end, a.auction_start, a.auction_end,
           a.address, a.cadastral, a.description, coalesce(a.tags, '{}') as tags, a.lat, a.lon, a.geo,
           case when a.thumb is not null then a.crops -> a.thumb
                when p.thumb is not null then p.crops -> p.thumb end as thumb_crop,
           (select n.body from ok_notices n where n.okid = agg.latest_okid limit 1) as body
    from agg left join ok_auctions a on a.okid = agg.latest_okid
    left join lateral (
      select e.thumb, e.crops from ok_auctions e
      where e.item_key = agg.item_key and e.okid <> agg.latest_okid and e.thumb is not null
      order by e.okid desc limit 1
    ) p on a.thumb is null
  )
  insert into ok_items as i (item_key, case_no, title, category, status, rounds, first_price, prev_price,
    last_price, drop_pct, first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end, history, search, tags, lat, lon, geo, updated_at)
  select item_key, case_no, coalesce(title, left(body, 120), 'okid ' || latest_okid), category, status, rounds,
    first_price, prev_price, last_price,
    case when first_price > 0 and last_price is not null
         then round(100 * (1 - last_price / first_price), 1) end,
    first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end,
    history,
    lower(concat_ws(' ', title, address, cadastral, city, county, organizer,
                    left(coalesce(description, body), 4000))),
    tags, lat, lon, geo,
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
    history = excluded.history, search = excluded.search, tags = excluded.tags,
    lat = excluded.lat, lon = excluded.lon, geo = excluded.geo,
    updated_at = now();
end;
$$;
revoke execute on function public.ok_refresh_items(text[]) from public, anon, authenticated;

-- Fill the photo on items whose latest round has none.
select public.ok_refresh_items(array_agg(item_key)) from public.ok_items where thumb is null and rounds > 1;

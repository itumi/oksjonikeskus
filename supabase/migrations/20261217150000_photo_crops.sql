-- oksjonikeskus pads photos with white/black bars baked into the image file.
-- The sweep measures the real picture area of each photo; the app crops to it.
alter table public.ok_auctions add column crops jsonb not null default '{}'; -- url -> [x0,y0,x1,y1] | null
alter table public.ok_items add column thumb_crop jsonb;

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
           a.city, a.county, a.deposit, a.reg_end, a.auction_end,
           case when a.thumb is not null then a.crops -> a.thumb end as thumb_crop,
           (select left(n.body, 300) from ok_notices n where n.okid = agg.latest_okid limit 1) as body
    from agg left join ok_auctions a on a.okid = agg.latest_okid
  )
  insert into ok_items as i (item_key, case_no, title, category, status, rounds, first_price, prev_price,
    last_price, drop_pct, first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_end, auction_end, history, search, updated_at)
  select item_key, case_no, coalesce(title, left(body, 120), 'okid ' || latest_okid), category, status, rounds,
    first_price, prev_price, last_price,
    case when first_price > 0 and last_price is not null
         then round(100 * (1 - last_price / first_price), 1) end,
    first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit, reg_end, auction_end,
    history,
    lower(concat_ws(' ', title, body, city, county, organizer)),
    now()
  from full_rows
  on conflict (item_key) do update set
    case_no = excluded.case_no, title = excluded.title, category = excluded.category,
    status = excluded.status, rounds = excluded.rounds, first_price = excluded.first_price,
    prev_price = excluded.prev_price, last_price = excluded.last_price, drop_pct = excluded.drop_pct,
    first_pub = excluded.first_pub, last_pub = excluded.last_pub, latest_okid = excluded.latest_okid,
    thumb = excluded.thumb, thumb_crop = excluded.thumb_crop, organizer = excluded.organizer,
    city = excluded.city, county = excluded.county, deposit = excluded.deposit, reg_end = excluded.reg_end,
    auction_end = excluded.auction_end, history = excluded.history, search = excluded.search,
    updated_at = now();
end;
$$;
revoke execute on function public.ok_refresh_items(text[]) from public, anon, authenticated;

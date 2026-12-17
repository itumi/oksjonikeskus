-- Sub-categories. oksjonikeskus tags listings with keywords ("Korter", "Maa",
-- "Sõiduautod", "Osak"...) that its search filter uses but no page shows. The
-- sweep re-reads each keyword's result list a few at a time and stores the
-- keywords as short codes ("korter", "soiduautod") in tags.

alter table public.ok_auctions add column tags text[] not null default '{}';
alter table public.ok_items add column tags text[] not null default '{}';
create index ok_items_tags on public.ok_items using gin (tags);

-- One row per site keyword: when its list was last read and how many it had.
create table public.ok_tag_scan (
  slug       text primary key,
  varaliik   text not null,     -- KI MS VS VO VV
  name       text not null,     -- the site's keyword, sent as kategooria=
  listed_at  timestamptz not null default now(),
  scanned_at timestamptz,
  n          int
);
alter table public.ok_tag_scan enable row level security; -- service role only

-- Make exactly these auctions carry the tag (adds and removes), then refresh
-- the items that changed.
create or replace function public.ok_set_tag(tag text, okids bigint[])
returns int
language plpgsql security definer set search_path = public as $$
declare
  keys text[];
begin
  with removed as (
    update ok_auctions set tags = array_remove(tags, tag)
    where tag = any(tags) and okid <> all(okids)
    returning item_key
  ),
  added as (
    update ok_auctions set tags = tags || tag
    where okid = any(okids) and not (tag = any(tags))
    returning item_key
  )
  select array_agg(distinct item_key) into keys
  from (select item_key from removed union all select item_key from added) x;
  update ok_tag_scan set scanned_at = now(), n = coalesce(array_length(okids, 1), 0) where slug = tag;
  if keys is not null then
    perform ok_refresh_items(keys);
  end if;
  return coalesce(array_length(keys, 1), 0);
end;
$$;
revoke execute on function public.ok_set_tag(text, bigint[]) from public, anon, authenticated;

-- Counts for the sidebar: items per tag, and untagged items per category
-- (as "other:<category>"), for the statuses the user has ticked.
create or replace function public.ok_tag_counts(statuses text[])
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
    select t as k, count(*) as n
    from ok_items, unnest(tags) t
    where status = any(statuses)
    group by t
    union all
    select 'other:' || coalesce(category, '?'), count(*)
    from ok_items
    where status = any(statuses) and tags = '{}'
    group by category
  ) x;
$$;
revoke execute on function public.ok_tag_counts(text[]) from public, anon;
grant execute on function public.ok_tag_counts(text[]) to authenticated;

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
           a.address, a.cadastral, a.description, coalesce(a.tags, '{}') as tags,
           case when a.thumb is not null then a.crops -> a.thumb end as thumb_crop,
           (select n.body from ok_notices n where n.okid = agg.latest_okid limit 1) as body
    from agg left join ok_auctions a on a.okid = agg.latest_okid
  )
  insert into ok_items as i (item_key, case_no, title, category, status, rounds, first_price, prev_price,
    last_price, drop_pct, first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end, history, search, tags, updated_at)
  select item_key, case_no, coalesce(title, left(body, 120), 'okid ' || latest_okid), category, status, rounds,
    first_price, prev_price, last_price,
    case when first_price > 0 and last_price is not null
         then round(100 * (1 - last_price / first_price), 1) end,
    first_pub, last_pub, latest_okid, thumb, thumb_crop, organizer, city, county, deposit,
    reg_start, reg_end, auction_start, auction_end,
    history,
    lower(concat_ws(' ', title, address, cadastral, city, county, organizer,
                    left(coalesce(description, body), 4000))),
    tags,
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
    updated_at = now();
end;
$$;
revoke execute on function public.ok_refresh_items(text[]) from public, anon, authenticated;

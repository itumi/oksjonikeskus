-- Oksjonikeskus tracker: auctions, official notices, items (one thing sold
-- over several rounds), favorites and change events. The existing `prices`
-- table used by the Chrome extension is not touched.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- One row per auction round (okid). Filled by the sweep function.
create table public.ok_auctions (
  okid              bigint primary key,
  category          text,                     -- KI MS VS VO VV
  status            text not null,            -- reg | aktiiv | U | offsite | gone
  title             text not null,
  list_price        numeric,                  -- price shown in the list
  price             numeric,                  -- "alghind oksjonil" from the detail page
  thumb             text,
  cadastrals        text[] not null default '{}',
  deposit           numeric,
  reg_start         timestamptz,
  reg_end           timestamptz,
  auction_start     timestamptz,
  auction_end       timestamptz,
  organizer         text,
  city              text,
  address           text,
  county            text,
  cadastral         text,
  reg_part          text,
  images            text[] not null default '{}',
  notice_no         bigint,
  item_key          text not null,
  detail_fetched_at timestamptz,
  first_seen        timestamptz not null default now(),
  last_seen         timestamptz not null default now(),
  status_changed_at timestamptz not null default now()
);
create index ok_auctions_item on public.ok_auctions (item_key);
create index ok_auctions_status on public.ok_auctions (status);
create index ok_auctions_notice on public.ok_auctions (notice_no);

-- Official notices from ametlikudteadaanded.ee. Every round of a sale has one,
-- and notices of one legal case link each other, which is how rounds are chained.
create table public.ok_notices (
  notice_no  bigint primary key,
  case_no    text,
  kind       text,
  pub_date   date,
  price      numeric,
  okid       bigint,
  body       text,
  related    bigint[] not null default '{}',
  item_key   text,
  unreadable boolean not null default false,
  fetched_at timestamptz not null default now()
);
create index ok_notices_case on public.ok_notices (case_no);
create index ok_notices_okid on public.ok_notices (okid);
create index ok_notices_item on public.ok_notices (item_key);

-- One row per physical item, with its price history across rounds.
create table public.ok_items (
  item_key     text primary key,
  case_no      text,
  title        text,
  category     text,
  status       text,           -- status of the latest round
  rounds       int not null default 1,
  first_price  numeric,
  prev_price   numeric,
  last_price   numeric,
  drop_pct     numeric,        -- from first round to latest
  first_pub    date,
  last_pub     date,
  latest_okid  bigint,
  thumb        text,
  organizer    text,
  city         text,
  county       text,
  deposit      numeric,
  reg_end      timestamptz,
  auction_end  timestamptz,
  history      jsonb not null default '[]',
  search       text,
  updated_at   timestamptz not null default now()
);
create index ok_items_status on public.ok_items (status);
create index ok_items_last_pub on public.ok_items (last_pub desc);

create table public.ok_favorites (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_key   text not null references public.ok_items (item_key),
  note       text,
  created_at timestamptz not null default now(),
  primary key (user_id, item_key)
);

create table public.ok_profiles (
  user_id        uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  events_seen_at timestamptz not null default now()
);

-- Changes worth telling a user about: relisted, status changes, price changes.
create table public.ok_events (
  id         bigserial primary key,
  item_key   text not null,
  okid       bigint,
  kind       text not null,      -- relisted | status | price
  old_value  text,
  new_value  text,
  created_at timestamptz not null default now()
);
create index ok_events_item on public.ok_events (item_key, created_at desc);
create unique index ok_events_relisted_once on public.ok_events (okid) where kind = 'relisted';

-- Work queue and run state for the sweep function (service role only).
create table public.ok_jobs (
  kind       text not null,      -- detail | notice | cluster
  key        text not null,
  priority   int not null default 5,
  attempts   int not null default 0,
  not_before timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (kind, key)
);
create index ok_jobs_next on public.ok_jobs (priority, not_before);

create table public.ok_sweep_state (
  id             int primary key default 1 check (id = 1),
  lock_until     timestamptz,
  last_sweep_at  timestamptz,
  initialized_at timestamptz,
  last_run       jsonb
);
insert into public.ok_sweep_state (id) values (1);

-- Row level security: signed-in users read the shared data and manage their
-- own favorites; only the sweep function (service role) writes shared data.
alter table public.ok_auctions    enable row level security;
alter table public.ok_notices     enable row level security;
alter table public.ok_items       enable row level security;
alter table public.ok_events      enable row level security;
alter table public.ok_favorites   enable row level security;
alter table public.ok_profiles    enable row level security;
alter table public.ok_jobs        enable row level security;
alter table public.ok_sweep_state enable row level security;

create policy ok_auctions_read on public.ok_auctions for select to authenticated using (true);
create policy ok_notices_read  on public.ok_notices  for select to authenticated using (true);
create policy ok_items_read    on public.ok_items    for select to authenticated using (true);
create policy ok_events_read   on public.ok_events   for select to authenticated using (true);
create policy ok_favorites_own on public.ok_favorites for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy ok_profiles_own on public.ok_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Take the run lock; returns the state row when acquired, nothing otherwise.
create or replace function public.ok_try_lock(seconds int)
returns setof public.ok_sweep_state
language sql security definer set search_path = public as $$
  update ok_sweep_state set lock_until = now() + make_interval(secs => seconds)
  where id = 1 and (lock_until is null or lock_until < now())
  returning *;
$$;

-- Move favorites and events from old item keys to the key an item now has
-- (rounds discovered to belong together), then drop the old items.
create or replace function public.ok_reassign(old_keys text[], new_key text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from ok_items where item_key = new_key) then
    insert into ok_items (item_key) values (new_key);
  end if;
  insert into ok_favorites (user_id, item_key, note, created_at)
    select user_id, new_key, note, min(created_at) from ok_favorites
    where item_key = any(old_keys) and item_key <> new_key
    group by user_id, note
  on conflict (user_id, item_key) do nothing;
  delete from ok_favorites where item_key = any(old_keys) and item_key <> new_key;
  update ok_events set item_key = new_key where item_key = any(old_keys) and item_key <> new_key;
  delete from ok_items where item_key = any(old_keys) and item_key <> new_key;
end;
$$;

-- Recompute ok_items rows from rounds: clustered notices, plus auctions that
-- have no clustered notice yet.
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
           (select left(n.body, 300) from ok_notices n where n.okid = agg.latest_okid limit 1) as body
    from agg left join ok_auctions a on a.okid = agg.latest_okid
  )
  insert into ok_items as i (item_key, case_no, title, category, status, rounds, first_price, prev_price,
    last_price, drop_pct, first_pub, last_pub, latest_okid, thumb, organizer, city, county, deposit,
    reg_end, auction_end, history, search, updated_at)
  select item_key, case_no, coalesce(title, left(body, 120), 'okid ' || latest_okid), category, status, rounds,
    first_price, prev_price, last_price,
    case when first_price > 0 and last_price is not null
         then round(100 * (1 - last_price / first_price), 1) end,
    first_pub, last_pub, latest_okid, thumb, organizer, city, county, deposit, reg_end, auction_end,
    history,
    lower(concat_ws(' ', title, body, city, county, organizer)),
    now()
  from full_rows
  on conflict (item_key) do update set
    case_no = excluded.case_no, title = excluded.title, category = excluded.category,
    status = excluded.status, rounds = excluded.rounds, first_price = excluded.first_price,
    prev_price = excluded.prev_price, last_price = excluded.last_price, drop_pct = excluded.drop_pct,
    first_pub = excluded.first_pub, last_pub = excluded.last_pub, latest_okid = excluded.latest_okid,
    thumb = excluded.thumb, organizer = excluded.organizer, city = excluded.city,
    county = excluded.county, deposit = excluded.deposit, reg_end = excluded.reg_end,
    auction_end = excluded.auction_end, history = excluded.history, search = excluded.search,
    updated_at = now();
end;
$$;

-- Sweep health for the app's status bar.
create or replace function public.ok_status()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'last_sweep_at', s.last_sweep_at,
    'initialized_at', s.initialized_at,
    'jobs_left', (select count(*) from ok_jobs),
    'open', (select count(*) from ok_auctions where status in ('reg', 'aktiiv')),
    'errors', jsonb_array_length(coalesce(s.last_run -> 'errors', '[]'::jsonb))
  ) from ok_sweep_state s where s.id = 1;
$$;
revoke execute on function public.ok_status() from public, anon;
grant execute on function public.ok_status() to authenticated;

revoke execute on function public.ok_try_lock(int) from public, anon, authenticated;
revoke execute on function public.ok_reassign(text[], text) from public, anon, authenticated;
revoke execute on function public.ok_refresh_items(text[]) from public, anon, authenticated;

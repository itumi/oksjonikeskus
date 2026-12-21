-- Keep our own copies of the photos of listings someone follows: oksjonikeskus
-- deletes a listing's photos once it leaves the site.

-- Public like the photos on oksjonikeskus itself; only the sweep function writes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- site address -> address of our copy (null: the site no longer had the photo)
alter table public.ok_auctions add column copies jsonb not null default '{}';

-- Queue every followed listing that has a photo without a copy: newly followed
-- ones, new rounds of followed items, and photos that moved to new addresses.
create or replace function public.ok_queue_copies()
returns int
language sql security definer set search_path = public as $$
  with ins as (
    insert into ok_jobs (kind, key, priority)
    select 'copy', a.okid::text, 4
    from ok_auctions a
    where a.status <> 'gone'
      and exists (select 1 from ok_favorites f where f.item_key = a.item_key)
      and exists (
        select 1 from unnest(a.images || array_remove(array[a.thumb], null)) as u
        where not a.copies ? u and u not like '%/object/public/photos/%'
      )
    on conflict (kind, key) do nothing
    returning 1
  )
  select count(*)::int from ins;
$$;
revoke execute on function public.ok_queue_copies() from public, anon, authenticated;

-- Listings that left the site: show our copies where we have them.
create or replace function public.ok_use_copies(okids bigint[])
returns void
language sql security definer set search_path = public as $$
  update ok_auctions a set
    images = array(
      select coalesce(a.copies ->> t.u, t.u) from unnest(a.images) with ordinality as t(u, n) order by t.n
    ),
    thumb = coalesce(a.copies ->> a.thumb, a.thumb),
    crops = coalesce(
      (select jsonb_object_agg(coalesce(a.copies ->> c.key, c.key), c.value) from jsonb_each(a.crops) c), '{}')
  where a.okid = any(okids) and a.copies <> '{}';
$$;
revoke execute on function public.ok_use_copies(bigint[]) from public, anon, authenticated;

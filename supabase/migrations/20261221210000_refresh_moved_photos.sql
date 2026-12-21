-- oksjonikeskus re-saves a listing's photos under new addresses when its round
-- ends. Re-read the photos of listings whose card photo is no longer in the
-- saved gallery. Starts in 10 minutes, so the sweep function that knows
-- "photos" jobs can be deployed first (an older one drops them).
insert into public.ok_jobs (kind, key, priority, not_before)
select 'photos', okid::text, 3, now() + interval '10 minutes'
from public.ok_auctions
where status <> 'gone' and thumb is not null and cardinality(images) > 0 and not thumb = any(images)
on conflict (kind, key) do nothing;

# Oksjonikeskus

Our own front end for oksjonikeskus.ee force auctions: browse and filter every
listing, see each item's price history across relists, star favorites and get
told when they come back cheaper.

## The relist problem, solved

oksjonikeskus gives every round of a sale a new auction ID (`okid`). Every round
also publishes an official notice on ametlikudteadaanded.ee, and notices of one
legal case link each other ("Seotud teadaanded", "Menetluse nr"). Each auction
notice states its okid, publish date and starting price. So from any listing we
can walk the whole history, including rounds from before we started tracking.

A bankruptcy case can hold hundreds of lots, so inside a case the rounds are
grouped by the item description (legal boilerplate stripped) and hard
identifiers (cadastral code, registry part, plate, VIN) that must not conflict.
See `supabase/functions/sweep/cluster.ts`.

## How it runs

```
pg_cron (every 5 min) ──> Edge Function "sweep"
    ├─ hourly: read all list pages (5 categories × all statuses, ~45 pages)
    │    → ok_auctions (status: reg | upcoming | aktiiv | U | offsite | gone), ok_events
    ├─ every run: ok_fix_status() moves reg <-> upcoming by the registration dates
    ├─ every run (~20 s): re-read a few sub-category keyword lists → tags
    ├─ every run (~12 s): map positions for new real estate (Maa-amet In-ADS)
    └─ rest of the run: work queue (ok_jobs)
         detail page (dates, photos, description) → official notice
         → related notices → cluster case
         → ok_notices, ok_items (one row per item, with price history)
web/ (static page on your PC) ──> Supabase (sign-in, row level security)
```

Supabase project: `ytylhevlsxbpcdmviuvm`. The Chrome extension's `prices` table
is untouched.

## Statuses and search

The list pages show the same "time until auction start" countdown whether
registration is open, not open yet, or closed before bidding starts. Only the
first counts as "Registration open" on oksjonikeskus, so the other two are
**Upcoming** here, decided from the detail page's registration dates.

Search matches the title, address, cadastral code, organizer and the full
description (the official notice text on the detail page), like the site's own
search.

## Sub-categories

oksjonikeskus files listings under keywords (Korter, Maa, Sõiduautod, Osak,
Nõudeõigus... 63 in all, from `/marksonad/getpeasonad?varaliik=X`) that only its
search filter uses; no page shows them. The sweep reads each keyword's result
list (`kategooria=<keyword>`), oldest first, and stores them in `tags` as short
codes (`korter`, `soiduautod`). `ok_tag_scan` remembers when each was read; a
full round takes a couple of hours. The keyword list itself is refreshed daily.

About 90% of real estate, vehicles and shares carry a keyword, under half of
goods. Items without one show as "Other" in their group. Boats (VS) are filed
under Vehicles in the app.

## Map

Real estate is placed with Maa-amet's free In-ADS gazetteer
(`inaadress.maaamet.ee/inaadress/gazetteer`): by cadastral code first (the
parcel itself, `geo = parcel`), then by address with its village or town
(`address`), then by the village or town alone (`area`, drawn as a dashed
circle). `geo_at` records each try so misses are not retried. Map tiles (map
and aerial photo) come from `tiles.maaamet.ee`; Leaflet loads only when the
map is opened. Other categories have no location on oksjonikeskus.

## Photos

oksjonikeskus pads every photo to 4:3 with white or black bars baked into the
file. Each sweep measures where the real picture sits in up to a few dozen card
photos (`ok_auctions.crops`, CPU-budgeted, open auctions first); the `crops`
function measures a gallery's photos the first time someone opens that item.
The app then crops to the measured area and shows the picture on the theme's
backdrop instead of the bars. Some `.jpg` files are really PNGs: decoding sniffs
the bytes.

oksjonikeskus re-saves a listing's photos under new addresses when its round
ends (the sweep re-reads them, `photos` jobs) and deletes them once the listing
leaves the site. Listings that anyone follows therefore get their photos copied
to the public Storage bucket `photos` (`copy` jobs, about 0.5 MB per photo);
when the listing leaves the site it switches to the copies. Copies stay when
the item is unfollowed.

## Use it

Online: **https://itumi.github.io/oksjonikeskus/** (GitHub Pages,
published from `web/` by `.github/workflows/pages.yml` on every push to `main`).

Locally: double-click `start.bat` (needs Python). It serves `web/` on
http://localhost:8642 and opens your browser. Anyone can browse without an account; sign in (or create an account) to follow items, see their changes and get alerts.

Sign-up confirmation emails link back to the address the app was opened from;
that address must be listed in Supabase under Authentication > URL
Configuration (Site URL / Redirect URLs).

- **Browse**: every listing the site has (ended ones are hidden by default);
  cards, a sortable list or a map of real estate (map or aerial photo);
  click a category to hide it; tick kinds within a
  category (apartments, land, cars, claims...); filters for status, county,
  price, drop and times listed. `/` jumps to search.
- **Item**: photos, facts, price chart, every round linked to its auction and notice.
- **★ Favorites**: follow an item across relists.
- **Changes**: relists, status changes and price changes of your favorites.
  With the page open, desktop alerts fire for those and for registration
  closing within 24 hours.

## Develop

```
npm install                       # Supabase CLI
npx supabase login
node test/parse-live.ts <dir>     # parsers against saved pages
node test/cluster-live.ts <notice_no> ...   # clustering against live cases
npx supabase functions deploy sweep --use-api --remote=ytylhevlsxbpcdmviuvm
npx supabase db push --remote=ytylhevlsxbpcdmviuvm
```

The function reads `CRON_SECRET` (function secret) and the cron job reads the
same value from Vault (`ok_cron_secret`). Run state and errors are in
`ok_sweep_state.last_run`.

## Limits

- Winning bids are hidden unless you are registered for that auction, so the
  app shows starting prices per round, not sale prices. "Ended" means the item
  left all lists (sold, withdrawn or finished).
- Desktop alerts only fire while the page is open.
- Free Supabase projects pause after a week without user activity. Opening the
  app now and then keeps it running.
- Listings contain personal data (debtors' names). Think about GDPR before
  hosting this for other people.

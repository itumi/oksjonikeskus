-- Guests (not signed in) can browse: listings, their pages and notices, the
-- status line and kind counts. Favorites, profiles and change events stay
-- signed-in only.
create policy ok_items_guest_read on ok_items for select to anon using (true);
create policy ok_auctions_guest_read on ok_auctions for select to anon using (true);
create policy ok_notices_guest_read on ok_notices for select to anon using (true);
grant execute on function ok_status() to anon;
grant execute on function ok_tag_counts(text[]) to anon;

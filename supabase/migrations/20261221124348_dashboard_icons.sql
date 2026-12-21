-- T64: keep the existing nullable text fields and expand all three checks together.
do $$
declare
  icons constant text[] := array[
    'monitor', 'books', 'planet', 'ticket', 'book', 'pad',
    'spark', 'scroll', 'floppy', 'butterfly', 'bookc',
    'hamster', 'paw', 'heart', 'moon', 'flower', 'sprout',
    'coffee', 'cake', 'home', 'gift', 'camera', 'image', 'music',
    'film', 'palette', 'pen', 'code', 'cube', 'robot',
    'plane', 'pin', 'compass', 'mountain', 'trophy', 'flag'
  ];
begin
  execute format('alter table public.dashboard_sections
    drop constraint dashboard_section_icon,
    drop constraint dashboard_section_default,
    add constraint dashboard_section_icon check (icon = any (%1$L::text[])),
    add constraint dashboard_section_default check (default_collectible = any (%1$L::text[]))', icons);
  execute format('alter table public.dashboard_items
    drop constraint dashboard_item_icon,
    add constraint dashboard_item_icon check (collectible = any (%L::text[]))', icons);
end $$;

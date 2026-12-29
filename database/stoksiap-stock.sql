begin;

create table public.stoksiap_stock (
  user_id uuid not null references auth.users(id) on delete cascade,
  ingredient_id text not null check (ingredient_id in (
    'rice', 'chicken', 'beef', 'beans', 'coconut', 'tempe', 'oil', 'soy', 'egg',
    'chili', 'carrot', 'broccoli', 'potato', 'wrap', 'crumbs', 'tea', 'lemon', 'syrup'
  )),
  quantity integer check (quantity between 0 and case when ingredient_id in ('egg', 'wrap') then 5000 else 5000000 end),
  primary key (user_id, ingredient_id)
);

alter table public.stoksiap_stock enable row level security;
revoke all on table public.stoksiap_stock from anon, authenticated;
grant select, insert, update on table public.stoksiap_stock to authenticated;

create policy "Read own stock" on public.stoksiap_stock for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Insert own stock" on public.stoksiap_stock for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Update own stock" on public.stoksiap_stock for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;

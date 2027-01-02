-- ノウハウ更新案の有効期限と、似た案のまとめ（2027-01-02）
-- valid_until：この日を過ぎたら AI の指示に入れない（期限切れ）。null＝期限なし
-- merged_from：統合案が束ねた元の案の ID。merged_into：統合済みの元の案に、統合案の ID を入れる（AI の指示から外れる。統合案を承認から外すと null に戻す）
alter table public.knowhow_items add column if not exists valid_until date;
alter table public.knowhow_items add column if not exists merged_from uuid[] not null default '{}';
alter table public.knowhow_items add column if not exists merged_into uuid references public.knowhow_items(id) on delete set null;
create index if not exists knowhow_items_merged_into_idx on public.knowhow_items (merged_into) where merged_into is not null;

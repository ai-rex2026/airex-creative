-- ノウハウ更新案の重要度（2026-12-31）。判定の AI が付け、管理者が画面で直せる。AIへの指示の枠には高い順・同じなら新しい順に入る。未設定は「中」扱い
alter table public.knowhow_items add column if not exists importance text;
alter table public.knowhow_items drop constraint if exists knowhow_items_importance_check;
alter table public.knowhow_items add constraint knowhow_items_importance_check check (importance is null or importance in ('high', 'medium', 'low'));

-- AI モデルの廃止・切り替えの知らせ（2026-12-15）。管理者の「更新案の確認」に出す。service role だけが読み書きする
create table if not exists public.system_alerts (
  key text primary key,
  kind text not null,
  title text not null,
  detail text not null default '',
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.system_alerts enable row level security;
create index if not exists system_alerts_open_idx on public.system_alerts (last_seen desc) where resolved_at is null;

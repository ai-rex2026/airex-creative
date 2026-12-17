-- アフィリエイト案件の共有リンク（ログインなしで読み取り専用で見せる）。2026-12-17
-- 持ち主だけが作成・一覧・取り消しできる（RLS）。リンクを開いた人の閲覧は、サーバーが service role で token を確かめて読む
create table if not exists public.aff_share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  campaign_id uuid not null references public.aff_campaigns(id) on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  view_count integer not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists aff_share_links_by_campaign on public.aff_share_links (campaign_id, created_at desc);
alter table public.aff_share_links enable row level security;
drop policy if exists aff_share_links_own on public.aff_share_links;
create policy aff_share_links_own on public.aff_share_links for all using (user_id = auth.uid()) with check (user_id = auth.uid());

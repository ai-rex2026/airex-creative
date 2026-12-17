import type { Metadata } from "next";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildBoardData, loadCampaignBrief } from "@/lib/affiliate/board";
import { loadCampaignCost } from "@/lib/affiliate/cost";
import { loadInfoData, fmtJst } from "@/lib/affiliate/info";
import { resolveShare } from "@/lib/affiliate/share";
import { BoardView } from "@/components/affiliate/BoardView";
import { InfoView } from "@/components/affiliate/InfoView";
import { KwTables } from "@/components/affiliate/KwTables";
import { CollectStatus } from "@/components/affiliate/CollectStatus";
import { CostPanel } from "@/components/affiliate/CostPanel";

/**
 * 共有リンクの閲覧画面（ログインなし・読み取り専用）。2026-12-17
 * token が有効（期限内・取り消していない）なときだけ、その案件だけを service role で読む。
 * 記事のリンク先へ token 入りの URL が渡らないよう、Referrer を送らない
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "共有：アフィリエイト案件｜AI-REX Studio", robots: { index: false, follow: false }, referrer: "no-referrer" };

const TABS = [
  ["board", "陣取りボード"],
  ["info", "案件情報・KW"],
  ["collect", "収集状況"],
  ["cost", "AIコスト"],
] as const;

export default async function SharedCampaign({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { token } = await params;
  const { tab: t } = await searchParams;
  const tab = TABS.some(([k]) => k === t) ? (t as string) : "board";

  const admin = createAdminClient();
  const share = await resolveShare(token, admin, { count: true });
  const brief = share ? await loadCampaignBrief(admin as unknown as SupabaseClient, share.campaign_id) : null;
  if (!share || !brief) {
    return (
      <main style={{ maxWidth: 560, margin: "80px auto", padding: "0 20px" }}>
        <h1 style={{ fontSize: 20 }}>このリンクは開けません</h1>
        <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 12, lineHeight: 1.9 }}>期限が切れているか、取り消されています。リンクを送った方に、新しいリンクを依頼してください。</p>
      </main>
    );
  }

  const sb = admin as unknown as SupabaseClient;
  const id = share.campaign_id;
  const base = `/api/affiliate/share/${token}/export`;
  let body: React.ReactNode = null;
  if (tab === "board") {
    const board = await buildBoardData(sb, id);
    body = <BoardView campaignId={id} grouped={board.grouped} keywords={board.keywords} shared exportHref={(fmt) => `${base}?kind=board&format=${fmt}`} />;
  } else if (tab === "info") {
    const info = await loadInfoData(sb, id);
    body = (
      <>
        <InfoView brief={brief} exportHref={(fmt) => `${base}?kind=info&format=${fmt}`} />
        <KwTables keywords={info.keywords} suggestions={info.suggestions} />
      </>
    );
  } else if (tab === "collect") {
    const info = await loadInfoData(sb, id);
    body = <CollectStatus keywords={info.keywords} />;
  } else {
    body = <CostPanel cost={await loadCampaignCost(sb, id)} />;
  }

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 20px 60px", width: "100%" }}>
      <p style={{ fontSize: 12, color: "var(--muted)" }}>AI-REX Studio ／ 共有された案件（読み取り専用・{fmtJst(share.expires_at)} まで）</p>
      <h1 style={{ fontSize: 20, marginTop: 6 }}>{brief.name}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{[brief.clientName, brief.productName, brief.summaryText].filter(Boolean).join(" ／ ")}</p>
      <div style={{ display: "flex", gap: 6, margin: "16px 0", flexWrap: "wrap" }}>
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/share/affiliate/${token}?tab=${k}`} className={`btn sm${tab === k ? "" : " ghost"}`}>{label}</Link>
        ))}
      </div>
      {body}
    </main>
  );
}

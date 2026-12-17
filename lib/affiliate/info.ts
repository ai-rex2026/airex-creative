import type { SupabaseClient } from "@supabase/supabase-js";
import type { CampaignBrief } from "./board";
import { SOURCE_LABEL } from "./board";

/**
 * 案件情報・KW（2026-12-17）。画面の「案件情報・KW」タブ、共有リンクの閲覧画面、Excel・CSV で共通。
 * 共有リンクでは RLS を通さないクライアントで読むので、どのクエリも案件（とその KW）で必ず絞る。
 */

/** 案件情報の項目（画面の入力欄と同じ順・同じ名前） */
export const INFO_FIELDS: { key: keyof CampaignBrief; label: string }[] = [
  { key: "name", label: "案件名" },
  { key: "clientName", label: "クライアント名" },
  { key: "productName", label: "商材名" },
  { key: "genre", label: "ジャンル" },
  { key: "lpUrl", label: "商品LPのURL" },
  { key: "referenceUrl", label: "参考記事のURL" },
  { key: "draftUrl", label: "原稿のURL" },
  { key: "unitPrice", label: "単価" },
  { key: "conversionPoint", label: "成果地点" },
  { key: "approvalTerms", label: "承認条件" },
  { key: "sellingPoints", label: "訴求ポイント" },
  { key: "brief", label: "メモ" },
];

/** 収集の状況（最新のジョブ） */
export const COLLECT_STATUS: Record<string, string> = { none: "未収集", pending: "未実行", running: "実行中/中断", done: "完了", error: "失敗" };
export const SUGGEST_STATUS: Record<string, string> = { suggested: "候補", adopted: "採用済み", dismissed: "伏せた" };
export const SUGGEST_SOURCE: Record<string, string> = { ai: "AIの提案", dataforseo: "検索APIの関連KW" };

export type InfoKeyword = {
  id: string;
  keyword: string;
  priority: number;
  volume: number | null;
  cpc: number | null;
  competition: string;
  volumeUpdatedAt: string | null;
  status: string;
  found: number;
  ranking: number;
  paid: number;
  error: string;
  snapshotId: string | null;
  collectedAt: string | null;
  source: string;
};

export type InfoSuggestion = { id: string; keyword: string; volume: number | null; cpc: number | null; competition: string; source: string; reason: string; status: string };

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

/** 日本時間の「2026/12/17 18:59」 */
export function fmtJst(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

export async function loadInfoData(sb: SupabaseClient, campaignId: string): Promise<{ keywords: InfoKeyword[]; suggestions: InfoSuggestion[] }> {
  const [{ data: kws }, { data: jobs }, { data: sugg }] = await Promise.all([
    sb.from("aff_keywords").select("id, keyword, priority, search_volume, cpc, competition, volume_updated_at").eq("campaign_id", campaignId).order("created_at"),
    sb.from("aff_jobs").select("keyword_id, status, found_count, ranking_count, paid_count, error_detail, snapshot_id, created_at").eq("campaign_id", campaignId).order("created_at", { ascending: false }),
    sb.from("aff_kw_suggestions").select("id, keyword, search_volume, cpc, competition, source, reason, status").eq("campaign_id", campaignId).order("search_volume", { ascending: false, nullsFirst: false }),
  ]);
  const kwIds = (kws ?? []).map((k) => k.id as string);
  // スナップショットは KW で絞る（案件の列を持たないため。RLS を通さないときに他の案件を読まないように）
  const { data: snaps } = kwIds.length
    ? await sb.from("aff_snapshots").select("keyword_id, collected_at, source").in("keyword_id", kwIds).order("collected_at", { ascending: false })
    : { data: [] as { keyword_id: string; collected_at: string; source: string }[] };

  const latestJob = new Map<string, { status: string; found_count: number; ranking_count: number; paid_count: number; error_detail: string; snapshot_id: string | null }>();
  for (const j of jobs ?? []) if (!latestJob.has(j.keyword_id as string)) latestJob.set(j.keyword_id as string, j as never);
  const latestSnap = new Map<string, { collected_at: string; source: string }>();
  for (const s of snaps ?? []) if (!latestSnap.has(s.keyword_id as string)) latestSnap.set(s.keyword_id as string, s as never);

  const keywords: InfoKeyword[] = (kws ?? []).map((k) => {
    const j = latestJob.get(k.id as string);
    const s = latestSnap.get(k.id as string);
    return {
      id: k.id as string,
      keyword: k.keyword as string,
      priority: Number(k.priority ?? 3),
      volume: num(k.search_volume),
      cpc: num(k.cpc),
      competition: String(k.competition ?? ""),
      volumeUpdatedAt: (k.volume_updated_at as string | null) ?? null,
      status: j?.status ?? "none",
      found: j?.found_count ?? 0,
      ranking: j?.ranking_count ?? 0,
      paid: j?.paid_count ?? 0,
      error: j?.error_detail ?? "",
      snapshotId: j?.snapshot_id ?? null,
      collectedAt: s?.collected_at ?? null,
      source: s?.source ?? "",
    };
  });
  const suggestions: InfoSuggestion[] = (sugg ?? []).map((r) => ({
    id: r.id as string,
    keyword: r.keyword as string,
    volume: num(r.search_volume),
    cpc: num(r.cpc),
    competition: String(r.competition ?? ""),
    source: String(r.source ?? ""),
    reason: String(r.reason ?? ""),
    status: String(r.status ?? "suggested"),
  }));
  return { keywords, suggestions };
}

export const KEYWORD_COLUMNS: { label: string; width: number }[] = [
  { label: "No.", width: 6 },
  { label: "キーワード", width: 28 },
  { label: "優先度", width: 8 },
  { label: "月間検索数", width: 12 },
  { label: "CPC", width: 8 },
  { label: "競合性", width: 10 },
  { label: "検索数の更新日", width: 18 },
  { label: "収集状況", width: 12 },
  { label: "収集件数", width: 10 },
  { label: "ランキング記事", width: 14 },
  { label: "広告", width: 8 },
  { label: "最終収集日時", width: 18 },
  { label: "取得元", width: 12 },
];

export const keywordCells = (k: InfoKeyword, i?: number): (string | number | null)[] => [
  i === undefined ? null : i + 1,
  k.keyword,
  k.priority,
  k.volume,
  k.cpc,
  k.competition,
  fmtJst(k.volumeUpdatedAt),
  COLLECT_STATUS[k.status] ?? k.status,
  k.status === "done" ? k.found : null,
  k.status === "done" ? k.ranking : null,
  k.status === "done" ? k.paid : null,
  fmtJst(k.collectedAt),
  k.source ? (SOURCE_LABEL[k.source] ?? k.source) : "",
];

export const SUGGESTION_COLUMNS: { label: string; width: number }[] = [
  { label: "キーワード", width: 28 },
  { label: "月間検索数", width: 12 },
  { label: "CPC", width: 8 },
  { label: "競合性", width: 10 },
  { label: "出所", width: 16 },
  { label: "状態", width: 10 },
  { label: "理由", width: 60 },
];

export const suggestionCells = (s: InfoSuggestion): (string | number | null)[] => [
  s.keyword,
  s.volume,
  s.cpc,
  s.competition,
  SUGGEST_SOURCE[s.source] ?? s.source,
  SUGGEST_STATUS[s.status] ?? s.status,
  s.reason,
];

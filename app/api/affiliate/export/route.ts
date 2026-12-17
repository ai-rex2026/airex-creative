import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { exportCampaign } from "@/lib/affiliate/export";
import { isGuest } from "@/lib/tier-core";
import { opsBlocked } from "@/lib/tier";

export const dynamic = "force-dynamic";

/**
 * 案件のダウンロード（ログインした持ち主）。
 * GET /api/affiliate/export?campaignId={id}&format=xlsx|csv&kind=board|info
 *  - kind=board（既定）：陣取りボード
 *  - kind=info：案件情報・キーワード一覧・KW候補
 * 共有リンクからのダウンロードは /api/affiliate/share/[token]/export
 */
export async function GET(req: NextRequest) {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (isGuest(user)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (await opsBlocked()) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const campaignId = req.nextUrl.searchParams.get("campaignId") ?? "";
  if (!campaignId) return NextResponse.json({ error: "campaign is required" }, { status: 400 });
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const kind = req.nextUrl.searchParams.get("kind") === "info" ? "info" : "board";

  // RLS 越しに読むので、他のユーザーの案件を指定しても取得できない
  const { data: camp } = await sb.from("aff_campaigns").select("id, name").eq("id", campaignId).maybeSingle();
  if (!camp) return NextResponse.json({ error: "campaign not found" }, { status: 404 });

  return exportCampaign(sb as unknown as SupabaseClient, campaignId, String(camp.name), kind, format);
}

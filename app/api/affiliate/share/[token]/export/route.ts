import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { exportCampaign } from "@/lib/affiliate/export";
import { resolveShare } from "@/lib/affiliate/share";

export const dynamic = "force-dynamic";

/**
 * 共有リンクからのダウンロード（ログインなし）。
 * GET /api/affiliate/share/{token}/export?format=xlsx|csv&kind=board|info
 * 有効な token のときだけ、その案件だけを読む（RLS を通さないので、読む範囲は exportCampaign の案件の絞り込みに依る）
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const admin = createAdminClient();
  const share = await resolveShare(token, admin);
  if (!share) return NextResponse.json({ error: "このリンクは期限が切れているか、取り消されています" }, { status: 404 });

  const { data: camp } = await admin.from("aff_campaigns").select("id, name").eq("id", share.campaign_id).maybeSingle();
  if (!camp) return NextResponse.json({ error: "campaign not found" }, { status: 404 });

  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const kind = req.nextUrl.searchParams.get("kind") === "info" ? "info" : "board";
  const res = await exportCampaign(admin as unknown as SupabaseClient, share.campaign_id, String(camp.name), kind, format);
  res.headers.set("x-robots-tag", "noindex");
  res.headers.set("referrer-policy", "no-referrer");
  return res;
}

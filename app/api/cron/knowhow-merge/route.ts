import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { askJson } from "@/lib/anthropic";
import { runMerge } from "@/lib/knowhow-merge";

export const maxDuration = 300;

/**
 * 似た承認済みのノウハウ案のまとめ（月1回。2027-01-02）。用途ごとに AI が束ね、統合案を判断待ちに出す（承認は管理者）。
 * CRON_SECRET が無いと誰でも叩けてしまうので、未設定のときは動かさない
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET が未設定です" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const res = await runMerge({ admin: createAdminClient(), ask: (system, user) => askJson(system, user, { maxTokens: 4000, timeoutMs: 120_000 }) });
  return NextResponse.json(res);
}

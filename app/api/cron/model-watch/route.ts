import { NextResponse } from "next/server";
import { checkModels, realWatchDeps } from "@/lib/model-watch";
import { reportModelIssue } from "@/lib/model-alerts";

export const maxDuration = 60;

/**
 * 使っている AI モデルの廃止予定・提供終了を週1回確かめ、見つけたら管理者の「更新案の確認」に知らせる（2026-12-15）。
 * 各社のモデル一覧 API と廃止予定のページを読むだけで、AI の利用料はかからない。
 * 確かめられなかったとき（ページの形が変わった等）も、それを知らせる（黙って監視が止まらないように）
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { issues, errors } = await checkModels(realWatchDeps());
  for (const i of issues) await reportModelIssue(i);
  if (errors.length) {
    await reportModelIssue({ key: "model-watch:error", kind: "missing", title: "AI モデルの廃止予定を確かめられませんでした", detail: errors.join("\n") });
  }
  return NextResponse.json({ issues: issues.map((i) => i.title), errors });
}

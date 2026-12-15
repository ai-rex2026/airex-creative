/**
 * AI モデルの廃止・切り替えの知らせ（2026-12-15）。管理者の「更新案の確認」に出す。
 * 2026-11-30 に Claude Sonnet 4.5 が廃止され、12-15 まで気づかずに 404 のままだったことの再発防止。
 * 表 system_alerts は本人のセッションから読めない（RLS で全拒否・service role だけ）。
 */
export type ModelAlert = {
  key: string;
  kind: "missing" | "deprecated" | "fallback";
  title: string;
  detail: string;
  count: number;
  first_seen: string;
  last_seen: string;
  resolved_at: string | null;
};

async function admin() {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  return createAdminClient();
}

/**
 * 知らせを1件残す（同じ key は1件にまとめて回数と最終日時を更新）。
 * 対応済みにした知らせは、内容（detail）が変わったときだけ開き直す（毎週同じ内容で開き直さない）。
 * 失敗しても呼び出し元の処理は止めない
 */
export async function reportModelIssue(a: { key: string; kind: ModelAlert["kind"]; title: string; detail: string }): Promise<void> {
  try {
    const sb = await admin();
    const now = new Date().toISOString();
    const { data: cur } = await sb.from("system_alerts").select("key, detail, count, resolved_at").eq("key", a.key).maybeSingle();
    if (!cur) {
      await sb.from("system_alerts").insert({ key: a.key, kind: a.kind, title: a.title.slice(0, 200), detail: a.detail.slice(0, 2000), count: 1, first_seen: now, last_seen: now });
      return;
    }
    const changed = String(cur.detail ?? "") !== a.detail.slice(0, 2000);
    await sb
      .from("system_alerts")
      .update({
        kind: a.kind,
        title: a.title.slice(0, 200),
        detail: a.detail.slice(0, 2000),
        count: Number(cur.count ?? 0) + 1,
        last_seen: now,
        ...(cur.resolved_at && changed ? { resolved_at: null } : {}),
      })
      .eq("key", a.key);
  } catch (e) {
    console.error("[model-alerts] report failed", e);
  }
}

export async function openModelAlerts(): Promise<ModelAlert[]> {
  try {
    const sb = await admin();
    const { data } = await sb.from("system_alerts").select("*").is("resolved_at", null).order("last_seen", { ascending: false }).limit(50);
    return (data ?? []) as ModelAlert[];
  } catch {
    return [];
  }
}

export async function resolveModelAlert(key: string): Promise<void> {
  const sb = await admin();
  await sb.from("system_alerts").update({ resolved_at: new Date().toISOString() }).eq("key", key);
}

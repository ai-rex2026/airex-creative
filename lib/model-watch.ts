import { WATCHED_CLAUDE, WATCHED_GEMINI } from "./ai-models";

/**
 * 使っている AI モデルの廃止予定・提供終了を確かめる（2026-12-15・週1回 /api/cron/model-watch）。
 * 1. 各社の「使えるモデル一覧」API（無料。AI の利用料はかからない）に、使っているモデルがあるか
 * 2. 各社の廃止予定のページに、使っているモデルの廃止日（提供終了日）が載っていないか
 * この関数は取得を deps で受け取り、DB には触れない（検証は deps を差し替えて行う）
 */
export type WatchIssue = { key: string; kind: "missing" | "deprecated"; title: string; detail: string };
export type WatchDeps = {
  claudeModelIds: () => Promise<string[]>;
  geminiModelIds: () => Promise<string[]>;
  claudeDeprecationsHtml: () => Promise<string>;
  geminiDeprecationsHtml: () => Promise<string>;
};

export const CLAUDE_DEPRECATIONS_URL = "https://platform.claude.com/docs/en/about-claude/model-deprecations";
export const GEMINI_DEPRECATIONS_URL = "https://ai.google.dev/gemini-api/docs/deprecations?hl=en";

/** 表を「セル | セル」の行に直す */
export function htmlRows(html: string): string[][] {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<\/(tr|p|li|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
  return text
    .split("\n")
    .map((l) => l.split("|").map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean))
    .filter((cells) => cells.length >= 2);
}

/** 行の最初のセルがそのモデルか（別名＝日付なしの名前は、日付つきの正式名にも当てはめる） */
const rowIsModel = (cell: string, model: string) => cell === model || cell === `${model}-preview` || cell.startsWith(`${model}-20`) || /^\S+$/.test(cell) && cell.startsWith(`${model}-0`);

/** Anthropic：状態の表「モデル | 状態 | 非推奨の日 | 廃止日」で、状態が Deprecated / Retired の行 */
export function claudeDeprecations(html: string, models: string[]): WatchIssue[] {
  const out: WatchIssue[] = [];
  for (const m of models) {
    const row = htmlRows(html).find((c) => rowIsModel(c[0], m) && /^(Deprecated|Retired)$/i.test(c[1] ?? ""));
    if (!row) continue;
    out.push({
      key: `claude-deprecated:${m}`,
      kind: "deprecated",
      title: `Claude のモデル ${m} は${/retired/i.test(row[1]) ? "廃止済み" : `廃止予定（${row[3] ?? "日付不明"}）`}です`,
      detail: `Anthropic の廃止予定のページ：${row.join(" | ")}\n代わりのモデルに変えてください（lib/ai-models.ts か Vercel の環境変数）。${CLAUDE_DEPRECATIONS_URL}`,
    });
  }
  return out;
}

/** Google：表「モデル | 公開日 | 提供終了日 | 推奨の代わり」で、提供終了日に日付が入っている行 */
export function geminiDeprecations(html: string, models: string[]): WatchIssue[] {
  const out: WatchIssue[] = [];
  for (const m of models) {
    const row = htmlRows(html).find((c) => c[0] === m && c.length >= 3 && /\d{4}/.test(c[2]) && !/no shutdown|not announced|未発表/i.test(c[2]));
    if (!row) continue;
    out.push({
      key: `gemini-deprecated:${m}`,
      kind: "deprecated",
      title: `Gemini のモデル ${m} は ${row[2]} に提供終了の予定です${row[3] ? `（推奨の代わり：${row[3]}）` : ""}`,
      detail: `Google の廃止予定のページ：${row.join(" | ")}\n代わりのモデルに変えてください（lib/ai-models.ts か Vercel の環境変数）。${GEMINI_DEPRECATIONS_URL}`,
    });
  }
  return out;
}

const present = (ids: string[], m: string) => ids.some((id) => id === m || id === `${m}-preview` || id.startsWith(`${m}-`));

export async function checkModels(deps: WatchDeps, claude = WATCHED_CLAUDE, gemini = WATCHED_GEMINI): Promise<{ issues: WatchIssue[]; errors: string[] }> {
  const issues: WatchIssue[] = [];
  const errors: string[] = [];
  const [cIds, gIds, cHtml, gHtml] = await Promise.allSettled([deps.claudeModelIds(), deps.geminiModelIds(), deps.claudeDeprecationsHtml(), deps.geminiDeprecationsHtml()]);

  if (cIds.status === "fulfilled" && cIds.value.length) {
    for (const m of claude) if (!present(cIds.value, m)) issues.push({ key: `claude-missing:${m}`, kind: "missing", title: `Claude のモデル ${m} が使えるモデルの一覧にありません`, detail: "Anthropic の Models API の一覧に見当たりません。廃止されたか、名前が違う可能性があります。lib/ai-models.ts か Vercel の環境変数を確認してください。" });
  } else errors.push(`Claude のモデル一覧を取れませんでした：${cIds.status === "rejected" ? String(cIds.reason).slice(0, 200) : "空"}`);

  if (gIds.status === "fulfilled" && gIds.value.length) {
    for (const m of gemini) if (!present(gIds.value, m)) issues.push({ key: `gemini-missing:${m}`, kind: "missing", title: `Gemini のモデル ${m} が使えるモデルの一覧にありません`, detail: "Gemini API のモデル一覧に見当たりません。提供終了したか、名前が違う可能性があります。lib/ai-models.ts か Vercel の環境変数を確認してください。" });
  } else errors.push(`Gemini のモデル一覧を取れませんでした：${gIds.status === "rejected" ? String(gIds.reason).slice(0, 200) : "空"}`);

  if (cHtml.status === "fulfilled" && /claude-/.test(cHtml.value)) issues.push(...claudeDeprecations(cHtml.value, claude));
  else errors.push("Anthropic の廃止予定のページを読めませんでした");

  if (gHtml.status === "fulfilled" && /gemini-/.test(gHtml.value)) issues.push(...geminiDeprecations(gHtml.value, gemini));
  else errors.push("Google の廃止予定のページを読めませんでした");

  return { issues, errors };
}

/** 本番の取得（API の一覧は鍵が要る。廃止予定のページは公開） */
export function realWatchDeps(fetcher: typeof fetch = fetch): WatchDeps {
  const text = async (url: string) => {
    const r = await fetcher(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; AI-REX model-watch)" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.text();
  };
  return {
    claudeModelIds: async () => {
      const key = process.env.ANTHROPIC_API_KEY;
      if (!key) return [];
      const ids: string[] = [];
      let after = "";
      for (let page = 0; page < 10; page++) {
        const r = await fetcher(`https://api.anthropic.com/v1/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ""}`, {
          headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
          signal: AbortSignal.timeout(20_000),
        });
        if (!r.ok) throw new Error(`Anthropic models ${r.status}`);
        const j = (await r.json()) as { data?: { id?: string }[]; has_more?: boolean; last_id?: string };
        ids.push(...(j.data ?? []).map((d) => String(d.id ?? "")).filter(Boolean));
        if (!j.has_more || !j.last_id) break;
        after = j.last_id;
      }
      return ids;
    },
    geminiModelIds: async () => {
      const key = process.env.GEMINI_API_KEY;
      if (!key) return [];
      const ids: string[] = [];
      let token = "";
      for (let page = 0; page < 10; page++) {
        const r = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`, {
          headers: { "x-goog-api-key": key },
          signal: AbortSignal.timeout(20_000),
        });
        if (!r.ok) throw new Error(`Gemini models ${r.status}`);
        const j = (await r.json()) as { models?: { name?: string }[]; nextPageToken?: string };
        ids.push(...(j.models ?? []).map((d) => String(d.name ?? "").replace(/^models\//, "")).filter(Boolean));
        if (!j.nextPageToken) break;
        token = j.nextPageToken;
      }
      return ids;
    },
    claudeDeprecationsHtml: () => text(CLAUDE_DEPRECATIONS_URL),
    geminiDeprecationsHtml: () => text(GEMINI_DEPRECATIONS_URL),
  };
}

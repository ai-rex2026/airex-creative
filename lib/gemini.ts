import { fallbackToAnthropic, recordAiCall } from "./ai-context";
import { GEMINI_BACKUP_MODEL, GEMINI_TEXT_MODEL } from "./ai-models";
import { reportModelIssue } from "./model-alerts";

/**
 * Gemini API（REST）の最小クライアント。
 * SDK を足さずに fetch で呼ぶ（依存を増やさない・Vercel のバンドルを太らせない）。
 *
 * 連携がひとつも無いレポートは精度より費用を優先し、全工程をこのモデルで作る。
 */

export const GEMINI_MODEL = GEMINI_TEXT_MODEL;

export function hasGemini() {
  return !!process.env.GEMINI_API_KEY;
}

/** 残高切れ・利用上限・キー不正など、待っても直らない（または当面直らない）失敗 */
export class GeminiUnavailableError extends Error {}

type Part = { text?: string; thought?: boolean; inline_data?: { mime_type: string; data: string } };

export type GeminiGrounding = {
  /** Gemini が実際に投げた検索語（課金はこの数） */
  queries: string[];
  /** 回答の根拠にした Web ページ。uri は Google の中継URLで、title に元サイトのドメインが入る */
  sources: { uri: string; title: string }[];
};

export type GeminiResult = {
  text: string;
  truncated: boolean;
  model?: string;
  usage?: { input: number; output: number; thinking: number };
  grounding?: GeminiGrounding;
};

// モデル名の揺れ（安定版とプレビュー版）と、思考レベル指定の可否を、実際に呼んで確かめてから固定する
let resolvedModel: string | null = null;
let thinkingSupported = true;

// 2026-12-15：指定のモデルが廃止されていたら（2つとも 404）、代わりのモデル（GEMINI_BACKUP_MODEL）で続け、管理者に知らせる
function candidates(model: string) {
  return resolvedModel ? [resolvedModel] : [...new Set([model, `${model}-preview`, GEMINI_BACKUP_MODEL])];
}

export async function geminiGenerate(opts: {
  system: string;
  parts: Part[];
  maxTokens: number;
  json?: boolean;
  search?: boolean;
  timeoutMs?: number;
}): Promise<GeminiResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiUnavailableError("GEMINI_API_KEY が未設定です");

  const body = (withThinking: boolean) => ({
    system_instruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: opts.parts }],
    ...(opts.search ? { tools: [{ google_search: {} }] } : {}),
    generationConfig: {
      maxOutputTokens: opts.maxTokens,
      temperature: 0.7,
      // 検索連携と JSON 指定は同時に使えないモデルがあるため、検索時は文章中の JSON を拾う
      ...(opts.json && !opts.search ? { responseMimeType: "application/json" } : {}),
      // 思考は出力と同じ単価で課金される。精度より費用を優先する用途なので最小にする
      ...(withThinking ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}),
    },
  });

  let lastErr = "";
  for (const model of candidates(GEMINI_MODEL)) {
    for (const withThinking of thinkingSupported ? [true, false] : [false]) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 150_000);
      let res: Response;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body(withThinking)),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 404) {
        lastErr = `model ${model} not found`;
        break; // 次のモデル名を試す
      }
      if (res.status === 400 && withThinking) {
        const t = await res.text();
        if (/thinking/i.test(t)) {
          thinkingSupported = false;
          continue; // 思考レベルの指定を外して再試行
        }
        throw new Error(`Gemini 400: ${t.slice(0, 300)}`);
      }
      if (!res.ok) {
        const t = (await res.text()).slice(0, 2000);
        if ([401, 402, 403, 429, 500, 503].includes(res.status)) throw new GeminiUnavailableError(`Gemini ${res.status}: ${t}`);
        throw new Error(`Gemini ${res.status}: ${t}`);
      }

      if (model === GEMINI_BACKUP_MODEL && GEMINI_BACKUP_MODEL !== GEMINI_MODEL && resolvedModel !== model) {
        void reportModelIssue({
          key: `gemini-missing:${GEMINI_MODEL}`,
          kind: "fallback",
          title: `Gemini のモデル ${GEMINI_MODEL} が使えません（${GEMINI_BACKUP_MODEL} に切り替えて続行）`,
          detail: "API が 404（モデルが見つからない）を返しました。廃止された可能性があります。lib/ai-models.ts の既定値か Vercel の環境変数 GEMINI_MODEL を、使えるモデルに変えてください。",
        });
      }
      resolvedModel = model;
      const j = (await res.json()) as {
        candidates?: {
          content?: { parts?: Part[] };
          finishReason?: string;
          groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: { web?: { uri?: string; title?: string } }[] };
        }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; toolUsePromptTokenCount?: number };
      };
      const u = j.usageMetadata ?? {};
      const c = j.candidates?.[0];
      const gm = c?.groundingMetadata;
      const queries = (gm?.webSearchQueries ?? []).filter((q): q is string => typeof q === "string" && !!q);
      const inputTokens = (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0);
      recordAiCall({
        model,
        input_tokens: inputTokens,
        output_tokens: u.candidatesTokenCount ?? 0,
        thinking_tokens: u.thoughtsTokenCount ?? 0,
        // 検索は投げた検索語の数だけ課金される。取れなければ1回として数える
        searches: opts.search ? Math.max(1, queries.length) : 0,
      });
      const text = (c?.content?.parts ?? [])
        .filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("");
      return {
        text,
        truncated: c?.finishReason === "MAX_TOKENS",
        model,
        usage: { input: inputTokens, output: u.candidatesTokenCount ?? 0, thinking: u.thoughtsTokenCount ?? 0 },
        grounding: {
          queries,
          sources: (gm?.groundingChunks ?? [])
            .map((g) => ({ uri: String(g.web?.uri ?? ""), title: String(g.web?.title ?? "") }))
            .filter((g) => g.uri),
        },
      };
    }
  }
  if (/not found/.test(lastErr)) {
    void reportModelIssue({
      key: `gemini-missing:${GEMINI_MODEL}`,
      kind: "missing",
      title: `Gemini のモデル ${GEMINI_MODEL} と代わりの ${GEMINI_BACKUP_MODEL} が使えません（Claude で代わりに作っています）`,
      detail: "API が 404（モデルが見つからない）を返しました。lib/ai-models.ts の既定値か Vercel の環境変数 GEMINI_MODEL・GEMINI_MODEL_BACKUP を、使えるモデルに変えてください。",
    });
  }
  throw new GeminiUnavailableError(`Gemini: 利用できるモデルが見つかりません（${lastErr}）`);
}

/**
 * Gemini で生成し、使えなければ null を返して呼び出し元に Claude で作らせる。
 * 一度使えなかったら、その工程の残りは Claude に切り替える（毎回失敗を待たない）。
 */
export async function geminiOrFallback(opts: Parameters<typeof geminiGenerate>[0]): Promise<GeminiResult | null> {
  try {
    return await geminiGenerate(opts);
  } catch (e) {
    if (e instanceof GeminiUnavailableError) {
      console.error("[gemini] fallback to anthropic:", e.message);
      fallbackToAnthropic();
      return null;
    }
    throw e;
  }
}

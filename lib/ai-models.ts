import Anthropic from "@anthropic-ai/sdk";
import { reportModelIssue } from "./model-alerts";

/**
 * 使う AI モデルの名前はここだけに置く（2026-12-15）。
 * 以前はファイルごとに既定のモデル名を書いていて、Claude Sonnet 4.5 の廃止（2026-11-30）で9か所が同時に 404 になった。
 * - 変えるときは、ここの既定値か Vercel の環境変数（ANTHROPIC_MODEL など）を変える
 * - 呼んだモデルが廃止されていたら（404 not_found）、代わりのモデルで1回だけやり直し、管理者に知らせる（anthropicClient）
 * - 廃止予定は /api/cron/model-watch が週1回確かめる（lib/model-watch.ts）
 * 廃止予定の確認先：https://platform.claude.com/docs/en/about-claude/model-deprecations ・ https://ai.google.dev/gemini-api/docs/deprecations
 */

/** 判断・生成が要る処理（品質側） */
export const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
/** 機械的な抽出・分類（低コスト側） */
export const CLAUDE_FAST_MODEL = process.env.ANTHROPIC_MODEL_FAST || "claude-haiku-4-5";
/** 上の2つが使えなくなったときの代わり（カンマ区切りで上書きできる） */
export const CLAUDE_BACKUP_MODELS = (process.env.ANTHROPIC_MODEL_BACKUP || "claude-opus-5-5,claude-haiku-5-5")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** Gemini（文章・検索つき回答） */
export const GEMINI_TEXT_MODEL = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
/** Gemini の文章モデルが使えなくなったときの代わり */
export const GEMINI_BACKUP_MODEL = process.env.GEMINI_MODEL_BACKUP || "gemini-3.5-flash-lite";

/** Gemini（記事の画像）。lib/aio/images.ts */
export const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
/** Gemini（動画のナレーション）。lib/sns-ops/tts.ts。使えないときは旧モデルで作る */
export const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
export const GEMINI_TTS_LEGACY_MODEL = process.env.GEMINI_TTS_LEGACY_MODEL || "gemini-2.5-flash-preview-tts";

/** 監視の対象（実際に呼んでいるモデルと、その代わり） */
export const WATCHED_CLAUDE = [...new Set([CLAUDE_MODEL, CLAUDE_FAST_MODEL, ...CLAUDE_BACKUP_MODELS])];
export const WATCHED_GEMINI = [...new Set([GEMINI_TEXT_MODEL, GEMINI_BACKUP_MODEL, GEMINI_IMAGE_MODEL, GEMINI_TTS_MODEL, GEMINI_TTS_LEGACY_MODEL])];

/** 実行中のサーバーで 404 になったモデル（同じインスタンスでは最初から代わりを使い、404 を待たない） */
const dead = new Set<string>();

/** 代わりのモデル。軽いモデル（haiku）が落ちたら軽い順に、それ以外は品質側の順に選ぶ */
export function claudeFallbackFor(model: string, isDead: (m: string) => boolean = (m) => dead.has(m)): string | null {
  const light = /haiku/.test(model);
  const order = light ? [CLAUDE_FAST_MODEL, ...CLAUDE_BACKUP_MODELS.filter((m) => /haiku/.test(m)), CLAUDE_MODEL] : [CLAUDE_MODEL, ...CLAUDE_BACKUP_MODELS.filter((m) => !/haiku/.test(m)), CLAUDE_FAST_MODEL];
  return order.find((m) => m !== model && !isDead(m)) ?? null;
}

/** 「モデルが見つからない（廃止・名前の誤り）」の 404 か */
export function isModelNotFound(e: unknown): boolean {
  const err = e as { status?: number; message?: string; error?: { error?: { type?: string; message?: string } } };
  if (err?.status !== 404) return false;
  const msg = `${err.message ?? ""} ${err.error?.error?.message ?? ""}`;
  return /model/i.test(msg);
}

type CreateFn = (body: { model: string } & Record<string, unknown>, opts?: unknown) => Promise<unknown>;

/**
 * 廃止されたモデルを自動で代わりに切り替える Anthropic クライアント。
 * new Anthropic(...) の代わりに使う。messages.create だけを包む（ほかはそのまま）
 */
export function wrapModelFallback(create: CreateFn, report: typeof reportModelIssue = reportModelIssue): CreateFn {
  return async (body, opts) => {
    const first = dead.has(body.model) ? (claudeFallbackFor(body.model) ?? body.model) : body.model;
    try {
      return await create({ ...body, model: first }, opts);
    } catch (e) {
      if (!isModelNotFound(e)) throw e;
      dead.add(first);
      const fb = claudeFallbackFor(first);
      void report({
        key: `claude-missing:${first}`,
        kind: "fallback",
        title: `Claude のモデル ${first} が使えません（${fb ? `${fb} に切り替えて続行` : "代わりのモデルなし"}）`,
        detail: `API が 404（モデルが見つからない）を返しました。廃止された可能性があります。lib/ai-models.ts の既定値か Vercel の環境変数を、使えるモデルに変えてください。\n${String((e as Error)?.message ?? e).replace(/req_[A-Za-z0-9]+/g, "req_…").slice(0, 500)}`,
      });
      if (!fb) throw e;
      return create({ ...body, model: fb }, opts);
    }
  };
}

export function anthropicClient(): Anthropic {
  const c = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const m = c.messages as unknown as { create: CreateFn };
  m.create = wrapModelFallback(m.create.bind(c.messages));
  return c;
}

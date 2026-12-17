import { randomBytes } from "node:crypto";

/**
 * 案件の共有リンク（2026-12-17）。リンクを知っている人は誰でも、ログインなしで読み取り専用で見られる。
 * token は推測できない乱数（32バイト＝base64url で43文字）。期限（7・30・90日）を過ぎたもの、取り消したものは開けない。
 */
export const SHARE_DAYS = [7, 30, 90] as const;
export type ShareDays = (typeof SHARE_DAYS)[number];

export const newShareToken = () => randomBytes(32).toString("base64url");

/** URL から来た token の形を先に確かめる（DB に変な値を投げない） */
export const isTokenShape = (t: string) => /^[A-Za-z0-9_-]{40,64}$/.test(t);

export type ShareRow = { id: string; campaign_id: string; token: string; expires_at: string; revoked_at: string | null; view_count?: number; last_viewed_at?: string | null; created_at?: string };

export type ShareState = "active" | "expired" | "revoked";
export function shareState(r: Pick<ShareRow, "expires_at" | "revoked_at">, now = Date.now()): ShareState {
  if (r.revoked_at) return "revoked";
  return new Date(r.expires_at).getTime() > now ? "active" : "expired";
}

export const expiresAtFor = (days: number, now = Date.now()) => new Date(now + days * 86_400_000).toISOString();

export const sharePath = (token: string) => `/share/affiliate/${token}`;

type Admin = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * token から、開いてよい共有リンクを引く。期限切れ・取り消し・形の違う token は null。
 * deps.admin は RLS を通さないクライアント（サーバー側だけ）。閲覧の記録は失敗しても止めない
 */
export async function resolveShare(token: string, admin: Admin, opts: { count?: boolean } = {}): Promise<ShareRow | null> {
  if (!isTokenShape(token)) return null;
  const { data } = await admin.from("aff_share_links").select("id, campaign_id, token, expires_at, revoked_at, view_count").eq("token", token).maybeSingle();
  const row = data as ShareRow | null;
  if (!row || row.token !== token || shareState(row) !== "active") return null;
  if (opts.count) {
    try {
      await admin.from("aff_share_links").update({ view_count: (row.view_count ?? 0) + 1, last_viewed_at: new Date().toISOString() }).eq("id", row.id);
    } catch {
      /* 記録できなくても閲覧は止めない */
    }
  }
  return row;
}

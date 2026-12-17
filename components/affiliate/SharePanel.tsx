"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createShareLinkAction, revokeShareLinkAction } from "@/app/affiliate-actions";

export type ShareLinkRow = { id: string; token: string; expires_at: string; view_count: number; last_viewed_at: string | null; created_at: string };

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "";

/** 案件ページ上部の「共有リンク」。期限（7・30・90日）を選んで作る。有効なリンクの一覧・コピー・取り消し（2026-12-17） */
export function SharePanel({ campaignId, links, closedCount }: { campaignId: string; links: ShareLinkRow[]; closedCount: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState("");
  const url = (token: string) => `${typeof window === "undefined" ? "" : window.location.origin}/share/affiliate/${token}`;

  const copy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(url(token));
      setCopied(token);
    } catch {
      setMsg("コピーできませんでした。リンクを選んでコピーしてください");
    }
  };

  const create = async () => {
    setBusy(true);
    setMsg("");
    const r = await createShareLinkAction(campaignId, days);
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    setMsg(`${days}日間有効なリンクを作りました`);
    await copy(r.token);
    router.refresh();
  };

  return (
    <div style={{ marginTop: 10 }}>
      <button className={`btn sm${open ? "" : " ghost"}`} onClick={() => setOpen(!open)}>
        共有リンク{links.length ? `（有効 ${links.length}）` : ""}
      </button>
      {open && (
        <div className="panel" style={{ marginTop: 10 }}>
          <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.8 }}>
            リンクを開いた人は、ログインなしで「陣取りボード・案件情報とKW・収集状況・AIコスト」を見られます（読み取り専用。陣取りボードと案件情報の Excel・CSV もダウンロードできます）。
            <b style={{ color: "var(--ng, #b42318)" }}>リンクを知っている人は誰でも開けるので、渡す相手にご注意ください。</b>期限が切れたリンク・取り消したリンクは開けません。
          </p>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13 }}>期限</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ padding: "6px 8px", border: "1px solid var(--line, #ddd)" }}>
              <option value={7}>7日</option>
              <option value={30}>30日</option>
              <option value={90}>90日</option>
            </select>
            <button className="btn sm" disabled={busy} onClick={create}>{busy ? "作成中…" : "リンクを作る"}</button>
            {msg && <span style={{ fontSize: 13 }}>{msg}</span>}
          </div>
          <div className="rows" style={{ marginTop: 14 }}>
            <div className="rh">有効なリンク（{links.length}）{closedCount ? `　ほかに期限切れ・取り消し済み ${closedCount}件` : ""}</div>
            {links.map((l) => (
              <div className="r" key={l.id} style={{ alignItems: "center", gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <input readOnly value={url(l.token)} onFocus={(e) => e.currentTarget.select()} style={{ width: "100%", fontSize: 12, padding: "4px 6px", border: "1px solid var(--line, #ddd)" }} />
                  <small>
                    {fmt(l.expires_at)} まで ／ 作成 {fmt(l.created_at)} ／ 閲覧 {l.view_count}回{l.last_viewed_at ? `（最後 ${fmt(l.last_viewed_at)}）` : ""}
                  </small>
                </div>
                <button className="btn ghost sm" onClick={() => copy(l.token)}>{copied === l.token ? "コピーしました" : "コピー"}</button>
                <button
                  className="btn ghost sm"
                  disabled={busy}
                  onClick={async () => {
                    if (!confirm("このリンクを取り消します。取り消すと、リンクを渡した人も開けなくなります。よろしいですか？")) return;
                    setBusy(true);
                    const r = await revokeShareLinkAction(campaignId, l.id);
                    setBusy(false);
                    setMsg(r.ok ? "取り消しました" : r.error);
                    router.refresh();
                  }}
                >
                  取り消す
                </button>
              </div>
            ))}
            {links.length === 0 && <div className="r"><small>有効なリンクはありません</small></div>}
          </div>
        </div>
      )}
    </div>
  );
}

import { COLLECT_STATUS, fmtJst, type InfoKeyword } from "@/lib/affiliate/info";

/** 収集状況（読み取り専用。共有リンク用）。2026-12-17 */
export function CollectStatus({ keywords }: { keywords: InfoKeyword[] }) {
  const done = keywords.filter((k) => k.status === "done").length;
  return (
    <div className="panel">
      <h2>収集状況</h2>
      <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "6px 0 12px" }}>
        キーワード {keywords.length}件のうち、収集完了 {done}件
      </p>
      <div className="rows">
        <div className="rh">キーワード（{keywords.length}件）</div>
        {keywords.map((k) => (
          <div className="r" key={k.id}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{k.keyword}</b>
              <small>
                {k.volume != null ? `月 ${k.volume.toLocaleString()} ／ ` : ""}
                {COLLECT_STATUS[k.status] ?? k.status}
                {k.status === "done" ? ` ／ ${k.found}件（ランキング${k.ranking}・広告${k.paid}）` : ""}
                {k.collectedAt ? ` ／ ${fmtJst(k.collectedAt)}` : ""}
              </small>
            </div>
          </div>
        ))}
        {keywords.length === 0 && <div className="r"><small>まだありません</small></div>}
      </div>
    </div>
  );
}

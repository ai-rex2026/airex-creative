import { SOURCE_LABEL } from "@/lib/affiliate/board";
import { COLLECT_STATUS, SUGGEST_SOURCE, SUGGEST_STATUS, fmtJst, type InfoKeyword, type InfoSuggestion } from "@/lib/affiliate/info";

const th: React.CSSProperties = { textAlign: "left", padding: "6px 8px", borderBottom: "1px solid #ddd", whiteSpace: "nowrap", color: "var(--muted)", fontWeight: 500 };
const td: React.CSSProperties = { padding: "6px 8px", borderBottom: "1px solid #eee", verticalAlign: "top" };
const n = (v: number | null) => (v == null ? "—" : v.toLocaleString());

/** キーワード一覧と KW候補（読み取り専用）。案件情報・KW タブと共有リンクで共通（2026-12-17） */
export function KwTables({ keywords, suggestions }: { keywords: InfoKeyword[]; suggestions: InfoSuggestion[] }) {
  return (
    <>
      <div className="panel" style={{ marginTop: 16, overflowX: "auto" }}>
        <h2>キーワード一覧（{keywords.length}）</h2>
        {keywords.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 8 }}>まだありません</p>
        ) : (
          <table style={{ borderCollapse: "collapse", fontSize: 12.5, minWidth: 760, marginTop: 8 }}>
            <thead>
              <tr>{["キーワード", "優先度", "月間検索数", "CPC", "競合性", "収集状況", "最終収集", "取得元"].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {keywords.map((k) => (
                <tr key={k.id}>
                  <td style={td}>{k.keyword}</td>
                  <td style={td}>{k.priority}</td>
                  <td style={td}>{n(k.volume)}</td>
                  <td style={td}>{k.cpc == null ? "—" : k.cpc}</td>
                  <td style={td}>{k.competition || "—"}</td>
                  <td style={td}>
                    {COLLECT_STATUS[k.status] ?? k.status}
                    {k.status === "done" ? `（${k.found}件・ランキング${k.ranking}・広告${k.paid}）` : ""}
                  </td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{fmtJst(k.collectedAt) || "—"}</td>
                  <td style={td}>{k.source ? (SOURCE_LABEL[k.source] ?? k.source) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="panel" style={{ marginTop: 16, overflowX: "auto" }}>
        <h2>KW候補（{suggestions.length}）</h2>
        {suggestions.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 8 }}>まだありません</p>
        ) : (
          <table style={{ borderCollapse: "collapse", fontSize: 12.5, minWidth: 760, marginTop: 8 }}>
            <thead>
              <tr>{["キーワード", "月間検索数", "出所", "状態", "理由"].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {suggestions.map((s) => (
                <tr key={s.id}>
                  <td style={td}>{s.keyword}</td>
                  <td style={td}>{n(s.volume)}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{SUGGEST_SOURCE[s.source] ?? s.source}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{SUGGEST_STATUS[s.status] ?? s.status}</td>
                  <td style={{ ...td, color: "var(--muted)" }}>{s.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/** Excel・CSV のダウンロードボタン（カードの右上に置く） */
export function ExportLinks({ href }: { href: (format: "xlsx" | "csv") => string }) {
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      <a className="btn sm" href={href("xlsx")}>Excel</a>
      <a className="btn ghost sm" href={href("csv")}>CSV</a>
    </span>
  );
}

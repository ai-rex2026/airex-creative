import type { CampaignCost } from "@/lib/affiliate/cost";
import { fmtYen, USD_JPY } from "@/lib/affiliate/usage";

/** 案件の AI・検索API の利用料。案件ページと共有リンクで共通 */
export function CostPanel({ cost }: { cost: CampaignCost }) {
  return (
    <div className="panel">
      <h2>AI・検索APIの利用料（この案件）</h2>
      <p style={{ fontSize: 22, margin: "10px 0" }}>{fmtYen(cost.totalUsd)}<span style={{ fontSize: 12.5, color: "var(--muted)" }}>　（${cost.totalUsd.toFixed(2)}／{cost.calls}回／1ドル={USD_JPY}円で換算）</span></p>
      <div className="rows">
        <div className="rh">内訳</div>
        {cost.byKind.map((k) => (
          <div className="r" key={k.kind}>
            <div style={{ flex: 1 }}><b>{k.label}</b><small>{k.calls}回 ／ 入力 {k.inputTokens.toLocaleString()} tok ／ 出力 {k.outputTokens.toLocaleString()} tok{k.webSearches ? ` ／ Web検索 ${k.webSearches}回` : ""}</small></div>
            <span>{fmtYen(k.costUsd)}</span>
          </div>
        ))}
        {cost.byKind.length === 0 && <div className="r"><small>まだ利用がありません</small></div>}
      </div>
      {cost.byKeyword.length > 0 && (
        <div className="rows" style={{ marginTop: 16 }}>
          <div className="rh">キーワード別（上位10）</div>
          {cost.byKeyword.map((k) => (
            <div className="r" key={k.keyword}><div style={{ flex: 1 }}><b>{k.keyword}</b><small>{k.calls}回</small></div><span>{fmtYen(k.costUsd)}</span></div>
          ))}
        </div>
      )}
      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 12 }}>DataForSEO（検索順位・検索ボリューム）の料金はこの表に含まれません。DataForSEO の管理画面でご確認ください。</p>
    </div>
  );
}

import type { CampaignBrief } from "@/lib/affiliate/board";
import { INFO_FIELDS } from "@/lib/affiliate/info";
import { ExportLinks } from "./KwTables";

/** 案件情報（読み取り専用。共有リンク用）。2026-12-17 */
export function InfoView({ brief, exportHref }: { brief: CampaignBrief; exportHref: (format: "xlsx" | "csv") => string }) {
  return (
    <div className="panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h2>案件情報</h2>
        <ExportLinks href={exportHref} />
      </div>
      <dl style={{ marginTop: 8 }}>
        {INFO_FIELDS.map((f) => (
          <div key={f.key} style={{ display: "flex", gap: 12, padding: "7px 0", borderBottom: "1px solid #eee", fontSize: 13.5 }}>
            <dt style={{ width: 120, flexShrink: 0, color: "var(--muted)" }}>{f.label}</dt>
            <dd style={{ flex: 1, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
              {/^https?:\/\//.test(brief[f.key]) ? <a href={brief[f.key]} target="_blank" rel="noreferrer noopener">{brief[f.key]}</a> : brief[f.key] || "—"}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

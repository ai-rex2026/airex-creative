import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildBoardData,
  loadCampaignBrief,
  rowToCells,
  EXCEL_COLUMNS,
  SLOT_COL_START,
  type BoardRow,
  type CampaignBrief,
} from "@/lib/affiliate/board";
import { buildXlsx, buildCsv, colName, XS, type XlsxCell, type XlsxSheet } from "@/lib/affiliate/xlsx";
import { loadInfoData, INFO_FIELDS, KEYWORD_COLUMNS, SUGGESTION_COLUMNS, keywordCells, suggestionCells } from "@/lib/affiliate/info";

/**
 * 案件のダウンロード（Excel・CSV）。ログインした持ち主のルートと、共有リンクのルートで共通。
 * 呼び出し側で「その案件を読んでよいか」を確かめてから、読める Supabase クライアントを渡す。
 *  - kind=board：陣取りボード（運用エクセル準拠）
 *  - kind=info：案件情報・キーワード一覧・KW候補（2026-12-17）
 */
export type ExportKind = "board" | "info";
export type ExportFormat = "xlsx" | "csv";

const COL = {
  no: 0,
  rank: 3,
  url: 5,
  listed: 6,
} as const;

/** 案件カルテの1項目を、表の何列ぶんに割り当てるか（列幅が表と共通なので結合で調整する） */
const BRIEF_FIELDS: { label: string; span: number; get: (b: CampaignBrief) => string }[] = [
  { label: "案件名", span: 3, get: (b) => [b.name, b.clientName && `（${b.clientName}）`].filter(Boolean).join("") },
  { label: "ジャンル", span: 2, get: (b) => b.genre || b.productName },
  { label: "報酬条件", span: 1, get: (b) => b.unitPrice },
  { label: "成果地点", span: 2, get: (b) => b.conversionPoint },
  { label: "承認条件", span: 2, get: (b) => b.approvalTerms },
  { label: "LP", span: 2, get: (b) => b.lpUrl },
  { label: "入稿URL", span: 1, get: (b) => b.draftUrl },
  { label: "参考URL", span: 2, get: (b) => b.referenceUrl },
  { label: "交渉サマリ", span: 4, get: (b) => b.summaryText },
  { label: "訴求ポイント", span: 4, get: (b) => b.sellingPoints },
];

/**
 * 1枚目の表の上に置く案件カルテ。元の運用エクセルと同じく「見出し行 → 値行」の形にし、
 * 列幅が表と共通なため各項目を結合セルで必要な幅に広げる。
 * 返す rows は表本体の前に差し込む（headerRow はその行数ぶんずれる）。
 */
function briefBlock(
  b: CampaignBrief,
  nCols: number
): { rows: XlsxCell[][]; merges: string[]; rowHeights: Record<number, number> } {
  const blank = (): XlsxCell[] => Array.from({ length: nCols }, () => ({ v: null }));
  const last = colName(nCols - 1);

  // 1行目：タイトル
  const title = blank();
  title[0] = { v: `案件カルテ｜${b.name}`, s: XS.briefTitle };

  // 2行目：項目名／3行目：値。span ぶん結合する
  const labels = blank();
  const values = blank();
  const merges = [`A1:${last}1`];
  let c = 0;
  for (const f of BRIEF_FIELDS) {
    if (c >= nCols) break;
    const span = Math.min(f.span, nCols - c);
    labels[c] = { v: f.label, s: XS.briefLabel };
    values[c] = { v: f.get(b) || "—", s: XS.briefValue };
    for (let k = 1; k < span; k++) {
      labels[c + k] = { v: null, s: XS.briefLabel };
      values[c + k] = { v: null, s: XS.briefValue };
    }
    if (span > 1) {
      merges.push(`${colName(c)}2:${colName(c + span - 1)}2`);
      merges.push(`${colName(c)}3:${colName(c + span - 1)}3`);
    }
    c += span;
  }

  // 4行目：案件カルテ本文（全幅ぶち抜き）。行数に応じて高さを取る
  const body = blank();
  body[0] = { v: b.brief || "（案件カルテ未入力）", s: XS.brief };
  merges.push(`A4:${last}4`);
  const lines = (b.brief || "").split("\n").length;
  const bodyHeight = Math.min(600, Math.max(60, lines * 14));

  return {
    rows: [title, labels, values, body, blank()], // 末尾は表との間の空行
    merges,
    rowHeights: { 0: 24, 2: 60, 3: bodyHeight },
  };
}

/** 1行ぶんのセルに書式を当てる。順位なしの行はグレー地＋斜体にして順位ありと見分けられるようにする */
function styleRow(r: BoardRow): XlsxCell[] {
  const dimmed = r.slotKind === "順位なし" || r.slotKind === "枠なし";
  const text = dimmed ? XS.dim : XS.text;
  const num = dimmed ? XS.dimNum : XS.num;

  return rowToCells(r).map((v, i) => {
    // 1位〜10位は自社の枠だけブランド色で強調（順位なし行ではそもそも空）
    if (i >= SLOT_COL_START) {
      return { v, s: r.top[i - SLOT_COL_START]?.is_own ? XS.own : text };
    }
    if (i === COL.no || i === COL.rank) return { v, s: num };
    if (i === COL.url) return { v, s: v ? XS.link : text };
    if (i === COL.listed) return { v, s: r.listed ? XS.own : dimmed ? XS.dim : XS.muted };
    return { v, s: text };
  });
}


function fileHeaders(campaignId: string, name: string, kind: ExportKind, format: ExportFormat) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const prefix = kind === "info" ? "affiliate_info" : "affiliate";
  const niceName = `${prefix}_${String(name).replace(/[\\/:*?"<>|\s]+/g, "_")}_${date}.${format}`;
  const asciiName = `${prefix}_${campaignId.slice(0, 8)}_${date}.${format}`;
  return {
    "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(niceName)}`,
    "cache-control": "no-store",
  };
}

export async function exportCampaign(sb: SupabaseClient, campaignId: string, name: string, kind: ExportKind, format: ExportFormat): Promise<NextResponse> {
  return kind === "info" ? exportInfo(sb, campaignId, name, format) : exportBoard(sb, campaignId, name, format);
}

/** 案件情報・KW：Excel は「案件情報」「キーワード一覧」「KW候補」の3シート。CSV は同じ順に続けて出す */
async function exportInfo(sb: SupabaseClient, campaignId: string, name: string, format: ExportFormat): Promise<NextResponse> {
  const [brief, info] = await Promise.all([loadCampaignBrief(sb, campaignId), loadInfoData(sb, campaignId)]);
  if (!brief) return NextResponse.json({ error: "campaign not found" }, { status: 404 });
  const headers = fileHeaders(campaignId, name, "info", format);

  if (format === "csv") {
    const rows: (string | number | null)[][] = [];
    rows.push(["【案件情報】"]);
    for (const f of INFO_FIELDS) rows.push([f.label, brief[f.key]]);
    rows.push([]);
    rows.push([`【キーワード一覧】${info.keywords.length}件`]);
    rows.push(KEYWORD_COLUMNS.map((c) => c.label));
    info.keywords.forEach((k, i) => rows.push(keywordCells(k, i)));
    rows.push([]);
    rows.push([`【KW候補】${info.suggestions.length}件`]);
    rows.push(SUGGESTION_COLUMNS.map((c) => c.label));
    for (const s of info.suggestions) rows.push(suggestionCells(s));
    return new NextResponse(buildCsv(rows) as BodyInit, { headers });
  }

  const head = (labels: string[]): XlsxCell[] => labels.map((v) => ({ v, s: XS.header }));
  const cell = (v: string | number | null): XlsxCell => ({ v, s: typeof v === "number" ? XS.num : XS.text });
  const sheets: XlsxSheet[] = [
    {
      name: "案件情報",
      cols: [16, 90],
      rows: [head(["項目", "内容"]), ...INFO_FIELDS.map((f) => [{ v: f.label, s: XS.briefLabel }, { v: brief[f.key] || "", s: XS.text }])],
    },
    {
      name: "キーワード一覧",
      cols: KEYWORD_COLUMNS.map((c) => c.width),
      rows: [head(KEYWORD_COLUMNS.map((c) => c.label)), ...info.keywords.map((k, i) => keywordCells(k, i).map(cell))],
    },
    {
      name: "KW候補",
      cols: SUGGESTION_COLUMNS.map((c) => c.width),
      rows: [head(SUGGESTION_COLUMNS.map((c) => c.label)), ...info.suggestions.map((s) => suggestionCells(s).map(cell))],
    },
  ];
  return new NextResponse(buildXlsx(sheets) as BodyInit, { headers });
}

/**
 * 陣取り表。列は運用エクセル準拠（1行＝1記事、順位の付いた掲載枠を 1位〜10位に横展開）。
 * xlsx はグループごとのシートに分ける。CSV はシートを持てないので、同じ列で全グループを続けて出力する。
 */
async function exportBoard(sb: SupabaseClient, campaignId: string, name: string, format: ExportFormat): Promise<NextResponse> {
  const [{ grouped }, brief] = await Promise.all([
    buildBoardData(sb, campaignId),
    loadCampaignBrief(sb, campaignId),
  ]);

  const headers = fileHeaders(campaignId, name, "board", format);

  const labels = EXCEL_COLUMNS.map((c) => c.label);

  if (format === "csv") {
    const rows: (string | number | null)[][] = [];
    if (brief) {
      rows.push([`案件カルテ｜${brief.name}`]);
      for (const f of BRIEF_FIELDS) rows.push([f.label, f.get(brief)]);
      rows.push(["案件カルテ", brief.brief]);
      rows.push([]);
    }
    rows.push(labels);
    for (const g of grouped) {
      if (!g.rows.length) continue;
      rows.push([]); // 空行でグループを分ける
      rows.push([`【${g.sheet}】${g.desc}`]);
      for (const r of g.rows) rows.push(rowToCells(r));
    }
    return new NextResponse(buildCsv(rows) as BodyInit, { headers });
  }

  const header: XlsxCell[] = labels.map((v) => ({ v, s: XS.header }));
  const sheets: XlsxSheet[] = grouped.map((g, i) => {
    // 案件カルテは1枚目だけ。2枚目以降に同じ内容を重複させない
    const block = i === 0 && brief ? briefBlock(brief, EXCEL_COLUMNS.length) : null;
    const lead = block?.rows ?? [];
    return {
      name: g.sheet,
      cols: EXCEL_COLUMNS.map((c) => c.width),
      rows: [...lead, header, ...g.rows.map(styleRow)],
      headerRow: lead.length,
      merges: block?.merges,
      rowHeights: block?.rowHeights,
    };
  });

  return new NextResponse(buildXlsx(sheets) as BodyInit, { headers });
}

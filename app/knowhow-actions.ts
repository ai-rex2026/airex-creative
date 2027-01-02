"use server";

import { discoverSkills } from "@/lib/knowhow-skills-run";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkGuardDict } from "@/lib/guardrail";
import { MAX_APPLIED_TEXT, TASKS, toRule, type KnowhowTask } from "@/lib/knowhow";
import { checkAllPendingConflicts } from "@/lib/knowhow-conflicts-run";
import { sweepDuplicates } from "@/lib/knowhow-dedupe-run";
import { assertPublicUrl } from "@/lib/aio/net";
import { conflictPass, runKnowhowFullIngest, runKnowhowSources } from "@/lib/knowhow-run";
import { runWebScan } from "@/lib/knowhow-web-run";
import { WEB_AREAS, type WebArea } from "@/lib/knowhow-web";
import { getTier } from "@/lib/tier";
import { resolveModelAlert } from "@/lib/model-alerts";
import { runMerge } from "@/lib/knowhow-merge";
import { askJson } from "@/lib/anthropic";

/**
 * ノウハウ更新案の判断（2026-11-18）。管理者だけ。画面を隠すだけでは Action を直接呼ばれるので、ここでも毎回ランクを確認する。
 * 承認すると、承認済みのものが実際のルールに反映される（lib/knowhow.ts）。「判断待ちに戻す」「却下」で外れる。
 */
const DECISIONS = { approve: "approved", reject: "rejected", hold: "held", reset: "pending" } as const;
type Decision = keyof typeof DECISIONS;

export async function decideKnowhowAction(fd: FormData): Promise<void> {
  const { userId, tier } = await getTier();
  if (tier !== "admin" || !userId) throw new Error("権限がありません");

  const id = String(fd.get("id") ?? "");
  const decision = String(fd.get("decision") ?? "") as Decision;
  const note = String(fd.get("note") ?? "").slice(0, 500);
  // 絞り込み（状態・カテゴリ・日付）は、操作のあとも保つ。許可したキーだけ受け取る
  const keep = new URLSearchParams();
  const src = new URLSearchParams(String(fd.get("back") ?? ""));
  for (const k of ["s", "a", "by", "from", "to"]) {
    const v = src.get(k);
    if (v && /^[A-Za-z0-9_-]{1,12}$/.test(v)) keep.set(k, v);
  }
  const fail = (m: string) => redirect(`/admin/knowhow?${keep.toString()}${keep.size ? "&" : ""}err=${encodeURIComponent(m)}`);
  if (!id || !(decision in DECISIONS)) return fail("操作が不正です");

  const sb = createAdminClient();
  const { data: item } = await sb.from("knowhow_items").select("id, area, risk, evidence, status, form, kind, rule, impl_status, conflicts, conflict_ok, merged_from").eq("id", id).maybeSingle();
  if (!item) return fail("案が見つかりません");

  if (decision === "approve") {
    // 法令に関わる案は、公式の出典があり、内容を確認したと明示したものだけ承認できる
    if (item.risk === "legal") {
      if (item.evidence !== "official") return fail("法令に関わる案は、公式の出典があるものだけ承認できます");
      if (fd.get("confirmed") !== "on") return fail("原文を確認したチェックを入れてください");
    }
  }

  // 矛盾の疑いがある案は、内容を見て確認した上でなければ承認できない（再確認）
  const conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
  const conflictOk = fd.get("conflict_ok") === "on";
  if (decision === "approve" && conflicts.length > 0 && !conflictOk) return fail("いまのルールと矛盾する可能性があります。内容を確認して、チェックを入れてから承認してください");

  // 適用する用途（note の案だけ）。領域に属する用途だけ受け取る。空＝その領域のすべての用途
  const tasks =
    item.form === "note" && fd.get("tasks_present") === "1"
      ? (fd.getAll("tasks").map(String).filter((t): t is KnowhowTask => t in TASKS && (TASKS[t as KnowhowTask].area === item.area || (item.area === "aio" && TASKS[t as KnowhowTask].area === "seo")))) as string[]
      : null;

  // 有効期限（note の案だけ。空＝期限なし）。2027-01-02
  const vuRaw = String(fd.get("valid_until") ?? "").trim();
  const validUntil = item.form === "note" && fd.get("valid_until_present") === "1" ? (/^\d{4}-\d{2}-\d{2}$/.test(vuRaw) ? vuRaw : null) : undefined;
  const impRaw = String(fd.get("importance") ?? "");
  const importance = item.form === "note" && ["high", "medium", "low"].includes(impRaw) ? impRaw : null;

  // 承認すると実際のルールに反映される。反映される文（管理者が直せる）と法令ルールは、ここで中身を確かめる
  let appliedText: string | null = null;
  if (decision === "approve") {
    if (item.form === "legal_rule") {
      if (!toRule(item.rule)) return fail("法令ルールの形式が正しくありません（承認できません）");
    } else if (item.form === "code") {
      // コードで実装する案：承認は「実装する」という判断の記録。AI への指示・辞書には何も足さない
    } else if (item.kind !== "nochange") {
      appliedText = String(fd.get("applied_text") ?? "").trim();
      if (!appliedText) return fail("反映する文が空です");
      if (appliedText.length > MAX_APPLIED_TEXT) return fail(`反映する文は${MAX_APPLIED_TEXT}文字までです`);
      if (checkGuardDict([appliedText], "general").length > 0) return fail("断定・最上級などの表現が含まれています。言い換えてください");
    }
  }

  const status = DECISIONS[decision];
  const now = new Date().toISOString();
  const { error } = await sb
    .from("knowhow_items")
    .update({
      status,
      decided_by: status === "pending" ? null : userId,
      decided_at: status === "pending" ? null : now,
      decision_note: note,
      updated_at: now,
      ...(appliedText !== null ? { applied_text: appliedText } : {}),
      ...(tasks !== null ? { tasks } : {}),
      ...(importance !== null ? { importance } : {}),
      ...(validUntil !== undefined ? { valid_until: validUntil } : {}),
      ...(decision === "approve" && conflicts.length > 0 ? { conflict_ok: true } : {}),
      ...(status === "pending" ? { conflict_ok: false } : {}),
      // コードの案：承認＝実装待ち。実装済みのまま承認し直しても戻さない。それ以外の判断では対象外に戻す
      ...(item.form === "code"
        ? { impl_note: String(fd.get("impl_note") ?? "").slice(0, 1000), ...(status === "approved" ? (item.impl_status === "done" ? {} : { impl_status: "todo" }) : { impl_status: "none" }) }
        : {}),
    })
    .eq("id", id);
  if (error) return fail("保存に失敗しました");
  // 統合案（2027-01-02）：承認したら元の案を「統合済み」にして AI の指示から外す。承認から外したら元に戻す
  const mergedFrom = Array.isArray(item.merged_from) ? (item.merged_from as string[]) : [];
  if (mergedFrom.length) {
    if (status === "approved") await sb.from("knowhow_items").update({ merged_into: id, updated_at: now }).in("id", mergedFrom).eq("status", "approved");
    else await sb.from("knowhow_items").update({ merged_into: null, updated_at: now }).eq("merged_into", id);
  }
  await sb.from("knowhow_log").insert({ item_id: id, action: decision, by_user: userId, note });
  revalidatePath("/admin/knowhow");
  // 同じ URL への redirect は画面が更新されないことがあるので、結果つきの別の URL へ送る（結果は画面の上に出す）
  redirect(`/admin/knowhow?${keep.toString()}${keep.size ? "&" : ""}done=${decision}&t=${Date.now()}`);
}

/** 実装待ちの案を「実装済み」にする（または実装待ちに戻す）。実装したら、AGENTS.md への追記と合わせて押す */
export async function markKnowhowImplAction(fd: FormData): Promise<void> {
  const { userId, tier } = await getTier();
  if (tier !== "admin" || !userId) throw new Error("権限がありません");
  const id = String(fd.get("id") ?? "");
  const to = fd.get("to") === "done" ? "done" : "todo";
  const sb = createAdminClient();
  const { data: it } = await sb.from("knowhow_items").select("id, form, status").eq("id", id).maybeSingle();
  if (!it || it.form !== "code" || it.status !== "approved") redirect("/admin/knowhow?s=impl&err=" + encodeURIComponent("実装待ちの案ではありません"));
  await sb.from("knowhow_items").update({ impl_status: to, updated_at: new Date().toISOString() }).eq("id", id);
  await sb.from("knowhow_log").insert({ item_id: id, action: to === "done" ? "impl_done" : "impl_todo", by_user: userId, note: "" });
  revalidatePath("/admin/knowhow");
  redirect(`/admin/knowhow?s=impl&done=${to === "done" ? "impl_done" : "impl_todo"}&t=${Date.now()}`);
}

// ---- 確認する公式ページの管理（管理者だけ） ----
const AREAS = ["meo", "seo", "aio", "lpo", "image", "legal", "ads"];
async function adminOnly() {
  const { tier } = await getTier();
  if (tier !== "admin") throw new Error("権限がありません");
  return createAdminClient();
}
const back = (q: string) => redirect(`/admin/knowhow/sources?${q}&t=${Date.now()}`);

export async function addKnowhowSourceAction(fd: FormData): Promise<void> {
  const sb = await adminOnly();
  const title = String(fd.get("title") ?? "").trim().slice(0, 80);
  const area = String(fd.get("area") ?? "");
  const official = fd.get("official") === "on";
  let url = "";
  try {
    url = assertPublicUrl(String(fd.get("url") ?? "").trim(), { httpsOnly: true }).toString();
  } catch {
    return back("err=" + encodeURIComponent("URL が正しくありません（https の公開ページだけ）"));
  }
  if (!title || !AREAS.includes(area)) return back("err=" + encodeURIComponent("名前とカテゴリを入れてください"));
  const key = `u-${Date.now().toString(36)}`;
  const { error } = await sb.from("knowhow_sources").insert({ key, area, title, url, official });
  if (error) return back("err=" + encodeURIComponent("保存に失敗しました"));
  revalidatePath("/admin/knowhow/sources");
  back("done=added");
}

export async function toggleKnowhowSourceAction(fd: FormData): Promise<void> {
  const sb = await adminOnly();
  const key = String(fd.get("key") ?? "");
  const enabled = fd.get("enabled") === "1";
  await sb.from("knowhow_sources").update({ enabled, fail_count: 0 }).eq("key", key);
  revalidatePath("/admin/knowhow/sources");
  back("done=toggled");
}

/** 今すぐ確認（直近に確認したページも対象。AI を呼ぶのは変わったページだけで、1回6件まで） */
export async function runKnowhowSourcesAction(): Promise<void> {
  await adminOnly();
  const r = await runKnowhowSources({ force: true, deadlineMs: 100_000 });
  revalidatePath("/admin/knowhow/sources");
  revalidatePath("/admin/knowhow");
  back(`ran=${r.checked}&changed=${r.changed}&base=${r.baseline}&err_n=${r.errors}&created=${r.created}`);
}

/** 過去分を含めた全取り込み（保存済みの全文を小分けにして案にする。1回14回まで AI を呼ぶので、残りがあれば続けて押す） */
export async function runKnowhowIngestAllAction(): Promise<void> {
  await adminOnly();
  const r = await runKnowhowFullIngest({ deadlineMs: 100_000 });
  revalidatePath("/admin/knowhow/sources");
  revalidatePath("/admin/knowhow");
  back(`ing=${r.chunks}&ing_done=${r.done}&ing_left=${r.remaining}&ing_err=${r.errors}&ing_new=${r.created}&ing_notes=${encodeURIComponent(r.notes.slice(0, 5).map((n) => n.slice(0, 160)).join("\n"))}`);
}

/** 矛盾チェックがまだの判断待ちの案を、10件ずつ続けて全件判定する（時間切れなら残りは続けて押す）（管理者のボタン） */
export async function checkKnowhowConflictsAction(): Promise<void> {
  const { userId, tier } = await getTier();
  if (tier !== "admin" || !userId) throw new Error("権限がありません");
  let r: { checked: number; withConflict: number; failed: boolean; remaining: number };
  try {
    await sweepDuplicates().catch(() => 0); // 似ている判断待ちの案を先に除く
    r = await checkAllPendingConflicts(120_000);
  } catch {
    r = { checked: 0, withConflict: 0, failed: true, remaining: 0 };
  }
  revalidatePath("/admin/knowhow");
  if (r.failed) redirect("/admin/knowhow?err=" + encodeURIComponent("矛盾チェックに失敗しました。もう一度お試しください"));
  redirect(`/admin/knowhow?done=conflict&n=${r.checked}&c=${r.withConflict}&r=${r.remaining}`);
}

/** 重複として除いた案を、一覧に戻す（管理者だけ） */
export async function restoreDuplicateAction(fd: FormData): Promise<void> {
  const sb = await adminOnly();
  const id = String(fd.get("id") ?? "");
  if (!id) return;
  await sb.from("knowhow_items").update({ dup_of: null }).eq("id", id);
  revalidatePath("/admin/knowhow");
  redirect("/admin/knowhow");
}

/** 似ている判断待ちの案を、一覧から除く（AI は使わない。管理者だけ） */
export async function sweepDuplicatesAction(): Promise<void> {
  await adminOnly();
  let n = 0;
  try {
    n = await sweepDuplicates();
  } catch {
    redirect("/admin/knowhow?err=" + encodeURIComponent("重複の判定に失敗しました。もう一度お試しください"));
  }
  revalidatePath("/admin/knowhow");
  redirect(`/admin/knowhow?done=dedupe&n=${n}`);
}

/** 第三者の情報（公式サイト以外のウェブ・X）から、1つの領域のノウハウ案を集める（管理者のボタン。有料の検索・AI・Apify を使うので、押した領域だけ）。
 *  同じ週に済んだ単位は飛ばす。終わったら、新しい案の矛盾チェックまで流す */
export async function runWebScanAction(fd: FormData): Promise<void> {
  const { tier } = await getTier();
  if (tier !== "admin") throw new Error("権限がありません");
  const area = String(fd.get("area") ?? "") as WebArea;
  if (!WEB_AREAS.includes(area)) redirect("/admin/knowhow/web?err=" + encodeURIComponent("領域が不正です"));
  let q = "";
  try {
    const r = await runWebScan(area, { again: fd.get("again") === "1" });
    const notes: string[] = [];
    await conflictPass(notes);
    q = `area=${area}&new=${r.created}&u=${encodeURIComponent(r.units.map((u) => `${u.label}：${u.status === "done" ? `読んだ${u.read}件→案${u.created}件` : u.status === "skipped" ? u.note : "失敗"}${u.dropped ? `（見送り${u.dropped}件）` : ""}${u.status === "failed" && u.note ? `［${u.note.slice(0, 80)}］` : ""}`).join("\n"))}`;
  } catch (e) {
    q = "err=" + encodeURIComponent(`集められませんでした：${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
  }
  revalidatePath("/admin/knowhow");
  revalidatePath("/admin/knowhow/web");
  redirect(`/admin/knowhow/web?${q}`);
}

/** X で話題の Agent Skills を見つけて、ノウハウの取り込み対象に登録し、案（判断待ち）にする（管理者のボタン。X の検索と AI を使うので、押したときだけ） */
export async function discoverSkillsAction(fd: FormData): Promise<void> {
  const { tier } = await getTier();
  if (tier !== "admin") throw new Error("権限がありません");
  let q = "";
  try {
    const r = await discoverSkills({ again: fd.get("again") === "1" });
    const notes: string[] = [];
    await conflictPass(notes);
    q = `skills=1&st=${r.status}&n=${encodeURIComponent(r.note)}&reg=${encodeURIComponent(r.registered.map((x) => x.title).join("\n"))}&new=${r.ingest?.created ?? 0}&left=${r.ingest?.remaining ?? 0}`;
  } catch (e) {
    q = "err=" + encodeURIComponent(`探せませんでした：${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);
  }
  revalidatePath("/admin/knowhow");
  revalidatePath("/admin/knowhow/web");
  revalidatePath("/admin/knowhow/sources");
  redirect(`/admin/knowhow/web?${q}`);
}

/** AI モデルの廃止・切り替えの知らせを「対応済み」にする（2026-12-15）。内容が変わってまた見つかれば、また出る */
export async function resolveModelAlertAction(fd: FormData): Promise<void> {
  const { tier } = await getTier();
  if (tier !== "admin") throw new Error("権限がありません");
  const key = String(fd.get("key") ?? "");
  if (key) await resolveModelAlert(key);
  revalidatePath("/admin/knowhow");
  redirect(`/admin/knowhow?done=alert&t=${Date.now()}`);
}

/** 似た承認済みの案のまとめ（統合案づくり）を今すぐ動かす（管理者のボタン。AI を1用途1回使う）。2027-01-02 */
export async function runMergeAction(): Promise<void> {
  const sb = await adminOnly();
  let n = 0;
  try {
    const res = await runMerge({ admin: sb, ask: (system, user) => askJson(system, user, { maxTokens: 4000, timeoutMs: 120_000 }) });
    n = res.tasks.reduce((a, t) => a + t.proposed, 0);
  } catch {
    redirect("/admin/knowhow?err=" + encodeURIComponent("まとめ案づくりに失敗しました。もう一度お試しください"));
  }
  revalidatePath("/admin/knowhow");
  redirect(`/admin/knowhow?done=merge&n=${n}&t=${Date.now()}`);
}

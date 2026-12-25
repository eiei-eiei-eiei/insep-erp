/**
 * การ์ดตรวจบิล — โค้ดฝั่งเบราว์เซอร์ที่รันใน Claude (MCP App · D141)
 *
 * ★ build เป็นสคริปต์ก้อนเดียวฝังใน HTML ด้วย `npm run gen:bill-card` → billCard.generated.ts
 *   (ไม่โหลดอะไรจากเว็บภายนอกตอนใช้งาน) · แก้ไฟล์นี้แล้วต้องรันคำสั่งนั้น — เทสฟ้องถ้าลืม
 * 🚨 การ์ดไม่คิดเงินเอง: ทุกครั้งที่เปลี่ยนค่า เรียก recalc_bill ให้ server คิดด้วย entryCalc ตัวเดิม
 * 🚨 ปุ่ม/ข้อความทั้งหมดตัดสินใน lib/connector/cardView.ts (มีเทส) — ที่นี่แค่วาด
 * 🪤 ช่องกรอกในหน้าแก้รายการต้องไม่ถูกวาดใหม่ระหว่างพิมพ์ (โฟกัสหลุด · D71) — วาดใหม่เฉพาะส่วนยอด/ปุ่ม
 */
// ★ ใช้ตัวที่ SDK build ย่อมาแล้ว — import ตัวปกติลาก zod เต็มก้อนมา (การ์ดโต 528KB → ~350KB)
import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps/app-with-deps";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import {
  primaryAction, suspectSet, totalStatus, billDiscountLine, priceBasisLabel, savedContextText, savedContactText, NEW_CONTACT_SHARED_NOTE, type SavedContact, INLINE_ITEMS, EDIT_TOTAL_WARN, type CardData,
  contactPrimary, contactDoneText, isContactCard, type ContactCardData,
} from "../cardView";
import type { NewContactInput } from "../contact";
import type { DraftItem } from "../bill";
import { jobSummary, similarJob, newNameText, itemCategoryUsed, JOB_CHIPS } from "../jobs";
import { isPosCard, posPrimary, type PosCardData } from "../pos";
import { isBarCard } from "../bar";
import { createBarCard } from "./barCard";
import {
  cardAsk, cardMemoryKey, readMemory, readStatus, statusLine, CHECKING_LINE, UNKNOWN_LINE, LEGACY_LINE, type CardAsk, type CardLine, type CardStatus,
} from "../cardStatus";

const app = new App({ name: "Insep ERP bill card", version: "1.0.0" }, { availableDisplayModes: ["inline", "fullscreen"] });

let data: CardData | null = null;
let full = false;
let busy = false;
let saved: string | null = null;
let failText = "";
/** คู่ค้าของบิลที่บันทึกแล้ว (เพิ่มใหม่ / ใช้ตัวเดิม) */
let savedContact: SavedContact | null = null;
let editTotal = false;
/** ปุ่ม "อื่น ๆ" ของหมวด = กางหมวดทั้งหมดในการ์ด */
let showAllCats = false;
/** กล่องพิมพ์งานใหม่ · แถวที่จะใส่ (null = ทุกแถว) */
let newJobOpen = false;
let newJobRow: number | null = null;
/** งานที่พิมพ์ใหม่ในการ์ดนี้ — ขึ้นเป็นตัวเลือกของแถวอื่นทันที */
let extraJobs: string[] = [];
/** กล่องพิมพ์ใหม่เป็นของช่องไหน — งาน หรือ หมวดสินค้า (รอบ 5 · ใช้กลไกเดียวกัน) */
let newField: "job" | "cat" = "job";
/** หมวดสินค้าที่พิมพ์ใหม่ในการ์ดนี้ */
let extraCats: string[] = [];
/** คู่ค้าใหม่ที่กำลังแก้ในหน้าเต็มจอ (รอบ 4 · null = ไม่มีคู่ค้าใหม่) */
let ncLocal: NewContactInput | null = null;
/** การ์ดคู่ค้า (add_contact · รอบ 4) — มีค่า = การ์ดนี้เป็นการ์ดคู่ค้า ไม่ใช่การ์ดบิล */
let cdata: ContactCardData | null = null;
let cdone: string | null = null;
/** การ์ดขายหน้าร้าน (pos_preview · D172) — มีค่า = การ์ดนี้เป็นการ์ดขาย */
let pdata: PosCardData | null = null;
/** ขายแล้ว: ข้อความผลการขาย (+ คำเตือนเหลืองถ้าตัดสต็อกไม่สำเร็จ) */
let pdone: { message: string; warning: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** การ์ดที่ Claude ส่งมา รอเช็กสถานะก่อนวาด (D239) · ask = คำถามที่ถาม server */
let pending: unknown = null;
let ask0: CardAsk | null = null;
/** กันคำตอบเก่ามาทับ (Claude ส่งการ์ดใหม่ระหว่างรอ / กดลองใหม่) */
let checkSeq = 0;

const root = document.getElementById("root")!;
const baht = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmtDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${Number(m[3])}/${Number(m[2])}/${Number(m[1]) + 543}` : iso;
};

/** งานทั้งหมดที่เลือกได้: เคยใช้ + พิมพ์ใหม่ในการ์ด + ที่อยู่ในบิลแล้ว */
function allJobs(d: CardData): string[] {
  const out: string[] = [];
  for (const j of [...d.jobs, ...extraJobs, ...d.draft.items.map((it) => String(it.job ?? ""))]) {
    const t = j.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** หมวดสินค้าทั้งหมดที่เลือกได้: เคยใช้ + พิมพ์ใหม่ในการ์ด + ที่อยู่ในบิลแล้ว */
function allCats(d: CardData): string[] {
  const out: string[] = [];
  for (const c of [...d.item_categories, ...extraCats, ...d.draft.items.map((it) => String(it.category ?? ""))]) {
    const t = c.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** ใส่หมวดสินค้าให้แถวเดียวหรือทุกแถว · null = ไม่ระบุ (ค่าว่าง) */
function applyCat(cat: string | null, row: number | null) {
  if (!data) return;
  const items = data.draft.items.map((it, i) => (row === null || i === row ? { ...it, category: cat ?? "" } : it));
  data = { ...data, draft: { ...data.draft, items } };
  render();
  void recalc({ items });
}

/** ใส่ค่าที่เลือก/พิมพ์ใหม่ ให้ช่องที่กล่องพิมพ์ใหม่เป็นเจ้าของ */
function applyNew(v: string, row: number | null) {
  if (newField === "cat") {
    if (!extraCats.includes(v)) extraCats = [...extraCats, v];
    return applyCat(v, row);
  }
  if (!extraJobs.includes(v)) extraJobs = [...extraJobs, v];
  return applyJob(v, row);
}

/** ใส่งานให้ทุกแถว หรือแถวเดียว · null = ไม่ระบุงาน (บันทึกเป็นค่าว่าง) */
function applyJob(job: string | null, row: number | null) {
  if (!data) return;
  const items = data.draft.items.map((it, i) =>
    row === null || i === row ? { ...it, job: job ?? "", job_none: job === null } : it);
  // 🪤 วาดค่าใหม่ทันที — หน้าแก้รายการวาดใหม่หลัง recalc เฉพาะส่วนยอด (paintLive) ช่องเลือกงานเลยค้างค่าเดิม
  //    (เลือกงานไม่ใช่การพิมพ์ วาดใหม่ทั้งหน้าได้โดยโฟกัสไม่หลุด)
  data = { ...data, draft: { ...data.draft, items } };
  render();
  void recalc({ items });
}

// ── คุยกับ server ──────────────────────────────────────────────────────────────
/** ส่งเฉพาะช่องของบิล (ธงยืนยันซ้ำเป็นของ save_bill เท่านั้น) */
function billArgs(): Record<string, unknown> {
  const { confirm_not_duplicate: _ignored, ...d } = data!.draft;
  void _ignored;
  return d as unknown as Record<string, unknown>;
}

// ── สถานะการ์ดตอนเปิด/เปิดซ้ำ (D239) ────────────────────────────────────────────
// 🚨 จนกว่าจะรู้ว่า "ยังไม่บันทึก" ฟอร์มและปุ่มบันทึกไม่ถูกวาดเลย · เช็กไม่ได้ = บรรทัดเดียว + ลองใหม่
/** ที่จำในเครื่อง — Claude อาจไม่ให้ใช้/ล้างทิ้ง ⇒ พลาดได้เงียบ ๆ แล้วถาม server ตามปกติ */
function recall(a: CardAsk): CardStatus | null {
  try { return readMemory(localStorage.getItem(cardMemoryKey(a))); } catch { return null; }
}
function remember(ref: string | null, state: CardStatus["state"] = "saved") {
  if (!ask0) return;
  try { localStorage.setItem(cardMemoryKey(ask0), JSON.stringify({ state, ref })); } catch { /* จำไม่ได้ = ถาม server รอบหน้า */ }
}

function drawLine(l: CardLine) {
  root.innerHTML = `<div class="card ln ${l.tone}"><span>${esc(l.text)}</span>${l.button ? `<button class="link" data-act="recheck">${esc(l.button)}</button>` : ""}</div>`;
}

/** รู้แล้วว่ายังไม่บันทึก ⇒ วาดการ์ดเต็มตามเดิม */
function openCard(sc: unknown) {
  if (isBarCard(sc)) return bar.show(sc);
  if (isPosCard(sc)) { pdata = sc; return renderPos(); }
  if (isContactCard(sc)) { cdata = sc; return renderContact(); }
  data = sc as CardData;
  render();
}

function receive(sc: unknown) {
  const a = cardAsk(sc);
  if (!a) return;
  data = null; pdata = null; cdata = null; bar.hide();
  saved = null; savedContact = null; cdone = null; pdone = null; busy = false; failText = "";
  if (timer) clearTimeout(timer);
  checkSeq++;
  if (a === "legacy") { ask0 = null; return drawLine(LEGACY_LINE); }
  pending = sc;
  ask0 = a;
  const m = recall(a);
  if (m && m.state !== "none") return drawLine(statusLine(a.kind, { state: m.state, ref: m.ref }, true));
  void check();
}

async function check() {
  const a = ask0;
  if (!a) return;
  const my = ++checkSeq;
  drawLine(CHECKING_LINE);
  let s: CardStatus | null = null;
  let card: unknown = null;
  try {
    const r = await app.callServerTool({ name: "card_open", arguments: a as unknown as Record<string, unknown> }, { timeout: 20_000 });
    if (!r.isError) {
      s = readStatus(r.structuredContent);
      card = (r.structuredContent as { card?: unknown } | undefined)?.card ?? null;
    }
  } catch { /* เน็ตหลุด/หมดเวลา = เช็กไม่ได้ */ }
  if (my !== checkSeq) return;
  // การ์ดบิลที่ยังไม่บันทึกต้องได้ลิสต์ตัวเลือกมาด้วย — ไม่ได้มา = ยังเปิดไม่ได้
  if (!s || (s.state === "none" && a.kind === "bill" && !card)) return drawLine(UNKNOWN_LINE);
  if (s.state !== "none") {
    remember(s.ref, s.state);
    return drawLine(statusLine(a.kind, { state: s.state, ref: s.ref }, false));
  }
  openCard(a.kind === "bill" ? { ...(card as CardData), key: a.key } : pending);
}

async function recalc(patch: Partial<CardData["draft"]>, wait = 0) {
  if (!data || saved) return;
  data = { ...data, draft: { ...data.draft, ...patch } };
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    busy = true;
    paintActions();
    try {
      const r = await app.callServerTool({ name: "recalc_bill", arguments: billArgs() });
      const sc = r.structuredContent as CardData | undefined;
      // ★ เก็บธงยืนยันซ้ำของผู้ใช้ไว้ (server ไม่รู้จัก)
      if (sc) data = { ...sc, key: data?.key, draft: { ...sc.draft, confirm_not_duplicate: data?.draft.confirm_not_duplicate } };
      failText = r.isError ? textOf(r) : "";
    } catch {
      failText = "เชื่อมต่อระบบไม่สำเร็จ — ลองกดอีกครั้ง";
    }
    busy = false;
    if (full) paintLive(); else render();
  }, wait);
}

function textOf(r: { content?: { type: string; text?: string }[] }): string {
  return (r.content ?? []).map((c) => (c.type === "text" ? c.text ?? "" : "")).join(" ").slice(0, 300);
}

async function save() {
  if (!data || busy || saved) return;
  busy = true;
  paintActions();
  try {
    const r = await app.callServerTool({
      name: "save_bill",
      arguments: { tenant_slug: data.tenant_slug, key: data.key ?? "", confirm_not_duplicate: Boolean(data.draft.confirm_not_duplicate), ...billArgs() },
    });
    const sc = r.structuredContent as { ok?: boolean; tx_id?: string; errors?: string[]; contact?: SavedContact | null } | undefined;
    if (sc?.ok && sc.tx_id) {
      saved = sc.tx_id;
      remember(sc.tx_id);
      savedContact = sc.contact ?? null;
      failText = "";
      // บอก Claude ว่าบันทึกแล้ว (ไม่ขึ้นเป็นข้อความในแชท) — กัน Claude เรียก save_bill ซ้ำ
      app.updateModelContext({ content: [{ type: "text", text: savedContextText(sc.tx_id, savedContact) }] }).catch(() => undefined);
    } else {
      failText = sc?.errors?.[0] ?? (textOf(r) || "บันทึกไม่สำเร็จ");
    }
  } catch {
    failText = "บันทึกไม่สำเร็จ — เชื่อมต่อระบบไม่ได้ ลองอีกครั้ง";
  }
  busy = false;
  if (full && saved) await setFull(false);
  else if (full) paintLive(); else render();
}

function ask(text: string) {
  app.sendMessage({ role: "user", content: [{ type: "text", text }] }).catch(() => undefined);
}

async function setFull(on: boolean) {
  full = on;
  editTotal = false;
  if (on && data) {
    const nc = data.draft.new_contact;
    const c = data.contact;
    ncLocal = nc ? { ...nc } : c.kind === "new" ? { name: c.name, tax_id: c.tax_id ?? "", branch: c.branch ?? "", address: c.address ?? "" } : null;
  }
  try {
    const ctx = app.getHostContext();
    if (ctx?.availableDisplayModes?.includes(on ? "fullscreen" : "inline")) {
      await app.requestDisplayMode({ mode: on ? "fullscreen" : "inline" });
    }
  } catch { /* โฮสต์ไม่รองรับ = ขยายในที่เดิม */ }
  render();
}

// ── วาด ─────────────────────────────────────────────────────────────────────────
function chip(label: string, on: boolean, act: string, val = "") {
  return `<button class="chip${on ? " on" : ""}" data-act="${act}" data-val="${esc(val)}"${saved ? " disabled" : ""}>${esc(label)}</button>`;
}

function choicesHtml(d: CardData): string {
  const x = d.draft;
  const ent = d.entities.length > 1
    ? `<div class="row"><div class="lab">ลงกิจการ</div><div class="chips">${d.entities
        .map((e) => chip(`${e.entity_id} ${e.name}`, e.entity_id === x.entity_id, "entity", e.entity_id)).join("")}</div></div>`
    : "";
  const catList = showAllCats ? d.categories_all : d.category_chips;
  const cats = `<div class="row"><div class="lab">หมวด</div><div class="chips">${catList
    .map((c) => chip(c, c === x.category, "category", c)).join("")}${
    d.categories_all.length > d.category_chips.length ? chip(showAllCats ? "ย่อ" : "อื่น ๆ", false, "other-cat") : ""}</div></div>`;
  const accs = `<div class="row"><div class="lab">${x.type === "รายรับ" ? "รับเข้า" : "จ่ายจาก"}</div><div class="chips">${d.accounts
    .map((a) => chip(a, !x.unpaid && a === x.account_name, "account", a)).join("")}${chip(
    x.type === "รายรับ" ? "ตั้งค้างรับ" : "ตั้งค้างจ่าย", Boolean(x.unpaid), "unpaid")}</div></div>`;
  return contactHtml(d) + ent + cats + accs + jobsHtml(d);
}

function contactHtml(d: CardData): string {
  const c = d.contact;
  if (c.kind === "new") {
    return `<div class="newc"><b>คู่ค้าใหม่ — จะเพิ่มเข้าทะเบียนตอนบันทึก</b><br>${esc(c.name)}${
      c.tax_id ? ` · เลขผู้เสียภาษี ${esc(c.tax_id)}` : " · ไม่มีเลขผู้เสียภาษี"}${c.branch ? ` · ${esc(c.branch)}` : ""}${
      c.address ? `<br><span class="mu">${esc(c.address)}</span>` : ""}
      <br><span class="mu">${esc(NEW_CONTACT_SHARED_NOTE)}</span>
      <br><button class="link" data-act="edit"${saved ? " disabled" : ""}>แก้ข้อมูลคู่ค้า</button></div>`;
  }
  if (c.kind === "existing") return `<div class="mu row">คู่ค้าในทะเบียน ${esc(c.contact_id)}${c.tax_id ? ` · ${esc(c.tax_id)}` : ""}</div>`;
  return "";
}

function newJobHtml(): string {
  if (!newJobOpen) return "";
  const target = newJobRow === null ? "ทุกรายการ" : `รายการที่ ${newJobRow + 1}`;
  const what = newField === "cat" ? "หมวดสินค้า" : "งาน";
  return `<div class="newjob"><label class="lab">${what}ใหม่ (ใส่ให้${target})<input id="newjob" autocomplete="off"></label>
    <div id="simjob"></div><div class="acts"><button class="pri" data-act="use-new-job">ใช้${what}นี้</button><button class="sec" data-act="cancel-new-job">ยกเลิก</button></div></div>`;
}

function jobsHtml(d: CardData): string {
  const jobs = allJobs(d);
  if (!d.jobs_required && !jobs.length) return "";
  const sum = jobSummary(d.draft.items);
  const chips = jobs.slice(0, JOB_CHIPS).map((j) => chip(j, sum.kind === "single" && sum.job === j, "job", j)).join("");
  const note =
    sum.kind === "multi" ? `<div class="mu">หลายงาน (${sum.count} งาน) — แก้รายแถวที่ ดู/แก้รายการ · กดงานด้านบน = ใส่ให้ทุกรายการ</div>`
    : sum.kind === "partial" ? `<div class="bad">ยังไม่เลือกงาน: รายการที่ ${sum.missing.join(", ")}</div>`
    : "";
  return `<div class="row"><div class="lab">งาน${d.jobs_required ? "" : " (ไม่บังคับ)"}</div><div class="chips">${chips}${
    chip("+ งานใหม่", false, "new-job")}${chip("ไม่ระบุงาน", sum.kind === "no_job", "job-none")}</div>${note}${newJobHtml()}</div>`;
}

function catSelect(d: CardData, it: DraftItem, i: number): string {
  const cur = String(it.category ?? "").trim();
  const opts = [
    `<option value=""${cur === "" ? " selected" : ""}>— หมวดสินค้า (ไม่ระบุ) —</option>`,
    ...allCats(d).map((c) => `<option value="${esc(c)}"${cur === c ? " selected" : ""}>${esc(c)}</option>`),
    `<option value="__new">+ หมวดสินค้าใหม่…</option>`,
  ].join("");
  return `<select class="cat" data-row-cat="${i}" aria-label="หมวดสินค้าของรายการ ${i + 1}">${opts}</select>`;
}

function jobSelect(d: CardData, it: DraftItem, i: number): string {
  const cur = it.job_none ? "__none" : String(it.job ?? "").trim();
  const opts = [
    `<option value=""${cur === "" ? " selected" : ""}>— เลือกงาน —</option>`,
    ...allJobs(d).map((j) => `<option value="${esc(j)}"${cur === j ? " selected" : ""}>${esc(j)}</option>`),
    `<option value="__none"${cur === "__none" ? " selected" : ""}>ไม่ระบุงาน</option>`,
    `<option value="__new">+ งานใหม่…</option>`,
  ].join("");
  return `<select class="job" data-row-job="${i}" aria-label="งานของรายการ ${i + 1}">${opts}</select>`;
}

/** D174 — แถวนี้ใช้ชื่อหมวด/งานที่ยังไม่เคยใช้ไหม (server ตัดสินด้วย jobs.newNames) */
function isNewName(d: CardData, field: "category" | "job", i: number): boolean {
  return (d.new_names ?? []).some((n) => n.field === field && n.rows.includes(i));
}
const NEW_BADGE = ` <b class="newb">ใหม่</b>`;

/** "หมวด X · งาน Y" ใต้ชื่อรายการ (ไม่มีทั้งคู่ = ไม่แสดง) · ชื่อที่ยังไม่เคยใช้ติดป้าย ใหม่ (D174) */
function tagLine(d: CardData, it: DraftItem, i: number): string {
  const parts = [
    it.category ? `หมวด ${esc(it.category)}${isNewName(d, "category", i) ? NEW_BADGE : ""}` : "",
    it.job && !it.job_none ? `งาน ${esc(it.job)}${isNewName(d, "job", i) ? NEW_BADGE : ""}` : "",
  ].filter(Boolean);
  return parts.length ? `<br><span class="mu">${parts.join(" · ")}</span>` : "";
}

function itemsInlineHtml(d: CardData): string {
  const sus = suspectSet(d);
  const items = d.draft.items;
  const rows = items.slice(0, INLINE_ITEMS).map((it, i) =>
    `<div class="li${sus.has(i) ? " sus" : ""}"><span>${esc(it.name)}${tagLine(d, it, i)}</span><span class="num">${it.quantity} × ${baht(it.unit_price)}</span></div>`).join("");
  const more = items.length > INLINE_ITEMS ? `<div class="mu">+ อีก ${items.length - INLINE_ITEMS} รายการ</div>` : "";
  const hidden = [...sus].some((i) => i >= INLINE_ITEMS) ? `<div class="bad">แถวที่น่าจะผิดอยู่ในรายการที่ซ่อนไว้</div>` : "";
  return `<div class="row"><div class="lab">รายการ ${items.length} รายการ · ${esc(priceBasisLabel(d))}</div>${rows}${more}${hidden}
    <button class="sec wide" data-act="edit"${saved ? " disabled" : ""}>ดู/แก้รายการ</button></div>`;
}

/** หน้าเต็มจอ: ช่องแก้คู่ค้าใหม่ (ชื่อ · เลขภาษี · สาขา · ที่อยู่) */
function contactEditHtml(): string {
  if (!ncLocal) return "";
  const f = (k: keyof NewContactInput, label: string, mode = "text") =>
    `<label class="lab">${label}<input data-nc="${k}" inputmode="${mode}" value="${esc(ncLocal?.[k] ?? "")}"></label>`;
  return `<div class="newc row"><b>คู่ค้าใหม่ — ตรวจกับหัวบิลก่อนบันทึก</b></div>
    ${f("name", "ชื่อ")}${f("tax_id", "เลขผู้เสียภาษี", "numeric")}${f("branch", 'สาขา ("สำนักงานใหญ่" หรือเลขสาขา)')}${f("address", "ที่อยู่")}`;
}

/** สถานะคู่ค้าในหน้าเต็มจอ (วาดใหม่ทุกครั้งที่คิดใหม่ ไม่แตะช่องที่พิมพ์) */
function contactStatusHtml(d: CardData): string {
  if (!ncLocal) return "";
  if (d.contact.kind === "existing") return `<div class="ok">มีในทะเบียนแล้ว ${esc(d.contact.contact_id)} ${esc(d.contact.name)} — ใช้ตัวเดิม ไม่เพิ่มซ้ำ</div>`;
  if (d.contact.kind === "new") return `<div class="mu">จะเพิ่มเป็นคู่ค้าใหม่ตอนบันทึก${d.contact.branch ? ` · ${esc(d.contact.branch)}` : ""}</div>`;
  return "";
}

function itemsEditHtml(d: CardData): string {
  const rows = d.draft.items.map((it, i) => `<div class="er" data-row="${i}">
      <input class="nm" data-f="name" value="${esc(it.name)}" aria-label="ชื่อรายการ ${i + 1}">
      <input class="q" data-f="quantity" inputmode="decimal" value="${esc(it.quantity)}" aria-label="จำนวน ${i + 1}">
      <input class="p" data-f="unit_price" inputmode="decimal" value="${esc(it.unit_price)}" aria-label="ราคาต่อหน่วย ${i + 1}">
      <button class="x" data-act="del" data-val="${i}" aria-label="ลบรายการ ${i + 1}">✕</button>
      ${itemCategoryUsed(d.draft.type) ? catSelect(d, it, i) : ""}
      ${d.jobs_required || allJobs(d).length ? jobSelect(d, it, i) : ""}</div>`).join("");
  // D178 — รายรับไม่ลงหมวดสินค้า: ไม่มีช่อง/ปุ่มหมวดในหน้าแก้รายการ
  const jobBar = `<div class="chips row">${itemCategoryUsed(d.draft.type) ? chip("+ หมวดสินค้าใหม่", false, "new-cat") : ""}${
    d.jobs_required || allJobs(d).length ? chip("+ งานใหม่", false, "new-job") : ""}</div>${newJobHtml()}`;
  return `${contactEditHtml()}<div class="row"><div class="er hd"><span>รายการ</span><span>จำนวน</span><span>ราคา/หน่วย</span><span></span></div>${rows}</div>${jobBar}`;
}

/** D179 — หักไม่ครบทั้งบิล ต้องเห็นบนการ์ด (ยอดนี้ขึ้นใบ 50ทวิ) · server เก่าที่ไม่ส่ง wht_base = ไม่แสดง */
function whtPart(c: { wht_base?: number; amount_after_discount: number }): string {
  if (c.wht_base == null || Math.abs(c.wht_base - c.amount_after_discount) <= 0.005) return "";
  return ` จากยอด ${baht(c.wht_base)}`;
}

function totalsHtml(d: CardData): string {
  const c = d.computed;
  const line = (k: string, v: string, cls = "") => `<div class="tl ${cls}"><span>${k}</span><span class="num">${v}</span></div>`;
  const st = totalStatus(d);
  const status = st ? `<div class="${st.ok ? "ok" : "bad"}">${esc(st.text)}</div>` : "";
  const disc = billDiscountLine(d);
  return `<div class="tot">${disc && c ? line(esc(disc.label), "−" + baht(disc.amount)) : ""}${c ? line("ก่อน VAT", baht(c.amount_after_discount)) + line("VAT", baht(c.vat_amount)) + line("รวม", baht(c.gross_total), "big") : ""}
    ${c && c.wht_amount > 0 ? line(`หัก ณ ที่จ่าย ${c.wht_rate}%${whtPart(c)}`, baht(c.wht_amount)) + line("สุทธิ", baht(c.net_amount)) : ""}
    ${status}</div>`;
}

/**
 * หน้าเต็มจอ: ช่องแก้ส่วนลดท้ายบิล + ยอดบนบิล (รอบ 8)
 * 🪤 ต้องอยู่นอก #live — paintLive เขียน #live ใหม่ทุกครั้งที่คิดยอด ถ้าช่องอยู่ข้างใน = โฟกัสหลุด แป้นพิมพ์ปิดระหว่างพิมพ์
 */
function amountEditHtml(d: CardData): string {
  const basis = d.vat_effective ? (d.draft.price_mode === "in" ? " · รวม VAT" : " · ก่อน VAT") : "";
  const disc = `<label class="lab">ส่วนลดท้ายบิล (บาท${basis}) <input id="bdisc" inputmode="decimal" value="${esc(d.draft.bill_discount ?? "")}"></label>`;
  const total = editTotal
    ? `<div class="warnbox">${esc(EDIT_TOTAL_WARN)}</div><label class="lab">ยอดรวมบนบิล <input id="tob" inputmode="decimal" value="${esc(d.draft.total_on_bill)}"></label>`
    : `<button class="link" data-act="edit-total">แก้ยอดบนบิล</button>`;
  return `<div class="row">${disc}${total}</div>`;
}

function warningsHtml(d: CardData): string {
  return d.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("") + newNamesHtml(d);
}

/**
 * D174 — หมวด/งานที่ยังไม่เคยใช้ · ใกล้ของเดิม = ปุ่มเปลี่ยนเป็นชื่อเดิมทุกแถวที่ใช้ชื่อนั้นทีเดียว
 * ★ เตือนอย่างเดียว — ชื่อใหม่จริงบันทึกได้ (เป็นตัวเลือกของบิลถัดไปเอง)
 */
function newNamesHtml(d: CardData): string {
  if (saved) return "";
  return (d.new_names ?? []).map((n) => `<div class="${n.similar ? "warn" : "mu"}">${esc(newNameText(n))}${
    n.similar ? ` <button class="link" data-act="use-old" data-field="${n.field}" data-rows="${n.rows.join(",")}" data-val="${esc(n.similar)}">ใช้ "${esc(n.similar)}"</button>` : ""}</div>`).join("");
}

/** เปลี่ยนชื่อหมวด/งานของหลายแถวทีเดียว (ปุ่ม ใช้ชื่อเดิม) — คิดใหม่ครั้งเดียว */
function applyOld(field: string, rows: number[], val: string) {
  if (!data) return;
  const items = data.draft.items.map((it, i) =>
    !rows.includes(i) ? it : field === "category" ? { ...it, category: val } : { ...it, job: val, job_none: false });
  data = { ...data, draft: { ...data.draft, items } };
  render();
  void recalc({ items });
}

function actionsHtml(d: CardData): string {
  if (saved) {
    return `<div class="done">บันทึกแล้ว ${esc(saved)} — แก้หรือลบได้ที่แอป บัญชี → ค้นบิล</div>${
      savedContact ? `<div class="mu">${esc(savedContactText(savedContact))}</div>` : ""}`;
  }
  const a = primaryAction(d);
  const off = busy || a.kind === "fix";
  const main = `<button class="pri" data-act="primary"${off ? " disabled" : ""}>${busy ? "กำลังทำงาน…" : esc(a.label)}</button>`;
  const second = full
    ? `<button class="sec" data-act="done-edit">เสร็จ</button>`
    : `<button class="sec" data-act="chat">แก้ในแชท ↗</button>`;
  return `<div class="acts">${main}${second}</div>${a.hint ? `<div class="hint">${esc(a.hint)}</div>` : ""}${
    failText ? `<div class="bad">${esc(failText)}</div>` : ""}`;
}

function render() {
  if (!data) {
    root.innerHTML = `<div class="card"><div class="mu">กำลังตรวจบิล…</div></div>`;
    return;
  }
  const d = data;
  const x = d.draft;
  // D193 (Q14) — หลายกิจการ: บอกตัวใหญ่ว่าบิลนี้ลงกิจการไหน (เปลี่ยนได้ที่แถว "ลงกิจการ" ข้างล่าง)
  const ent = d.entities.length > 1 ? d.entities.find((e) => e.entity_id === x.entity_id) : undefined;
  const head = `<div class="hd1"><b>${esc(x.contact_name || "(ไม่ระบุคู่ค้า)")}</b><span class="mu">${esc(d.tenant_name)}</span></div>
    ${ent ? `<div class="ent">ลงกิจการ ${esc(ent.entity_id)} · ${esc(ent.name)}</div>` : ""}
    <div class="mu">${esc(x.type)} · ${esc(fmtDate(x.transaction_date))}${x.tax_invoice_no ? ` · ใบกำกับ ${esc(x.tax_invoice_no)}` : ""}</div>`;
  root.innerHTML = `<div class="card${full ? " full" : ""}">${head}
    ${full ? itemsEditHtml(d) + amountEditHtml(d) : choicesHtml(d) + itemsInlineHtml(d)}
    <div id="live">${full ? contactStatusHtml(d) : ""}${totalsHtml(d)}${warningsHtml(d)}<div id="acts">${actionsHtml(d)}</div></div></div>`;
  paintSuspects();
}

/** หน้าแก้รายการ: วาดใหม่เฉพาะยอด/คำเตือน/ปุ่ม — ไม่แตะช่องกรอกที่กำลังพิมพ์ */
function paintLive() {
  const live = document.getElementById("live");
  if (!live || !data) return render();
  live.innerHTML = `${contactStatusHtml(data)}${totalsHtml(data)}${warningsHtml(data)}<div id="acts">${actionsHtml(data)}</div>`;
  paintSuspects();
}

function paintActions() {
  const el = document.getElementById("acts");
  if (el && data) el.innerHTML = actionsHtml(data);
}

function paintSuspects() {
  if (!data || !full) return;
  const sus = suspectSet(data);
  document.querySelectorAll<HTMLElement>(".er[data-row]").forEach((r) => r.classList.toggle("sus", sus.has(Number(r.dataset.row))));
}

/** การ์ดบาร์ (D236) — แยกไฟล์ ใช้ root เดียวกัน */
const bar = createBarCard({ app, root, esc, baht, fmtDate, textOf, saved: (ref) => remember(ref) });

// ── กด/พิมพ์ ───────────────────────────────────────────────────────────────────
root.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (b?.dataset.act === "recheck") return void check();
  if (b && bar.active()) return bar.click(b);
  if (b && pdata) return void posClick(b);
  if (b && cdata) return contactClick(b);
  if (!b || !data || saved) return;
  const val = b.dataset.val ?? "";
  switch (b.dataset.act) {
    // เปลี่ยนกิจการ = VAT อาจเปลี่ยน ⇒ "ใช้ยอดตามบิล" ที่เคยกดต้องตัดสินใหม่ (ไม่งั้นขึ้น error ทั้งที่ไม่ได้กดอะไร)
    case "entity": return void recalc({ entity_id: val, use_bill_amounts: false });
    case "category": return void recalc({ category: val });
    case "account": return void recalc({ account_name: val, unpaid: false });
    case "unpaid": return void recalc({ unpaid: !data.draft.unpaid });
    case "other-cat": showAllCats = !showAllCats; return render();
    case "job": return applyJob(val, null);
    case "job-none": return applyJob(null, null);
    case "new-job": newField = "job"; newJobOpen = true; newJobRow = null; render(); return void document.getElementById("newjob")?.focus();
    case "new-cat": newField = "cat"; newJobOpen = true; newJobRow = null; render(); return void document.getElementById("newjob")?.focus();
    case "cancel-new-job": newJobOpen = false; return render();
    case "use-similar": newJobOpen = false; { const row = newJobRow; render(); return applyNew(val, row); }
    case "use-new-job": {
      const v = (document.getElementById("newjob") as HTMLInputElement | null)?.value.trim() ?? "";
      if (!v) return;
      newJobOpen = false;
      const row = newJobRow;
      render();
      return applyNew(v, row);
    }
    case "use-old": return applyOld(b.dataset.field ?? "", (b.dataset.rows ?? "").split(",").map(Number), val);
    case "chat": return ask("ขอแก้บิลนี้: ");
    case "edit": return void setFull(true);
    case "done-edit": return void setFull(false);
    case "edit-total": editTotal = true; render(); return void document.getElementById("tob")?.focus();
    case "del": {
      const items = data.draft.items.filter((_, i) => i !== Number(val));
      data = { ...data, draft: { ...data.draft, items } };
      render();
      return void recalc({ items });
    }
    case "primary": {
      const a = primaryAction(data);
      if (a.kind === "save") return void save();
      if (a.kind === "confirm_dup") { data.draft.confirm_not_duplicate = true; return void save(); }
      if (a.kind === "switch_mode") return void recalc({ price_mode: data.mismatch?.altPriceMode ?? data.draft.price_mode });
      if (a.kind === "use_bill_amounts") return void recalc({ use_bill_amounts: true });
      if (a.kind === "ask_claude") return ask(a.message ?? "ช่วยอ่านบิลนี้ใหม่อีกครั้ง");
    }
  }
});

root.addEventListener("input", (e) => {
  const el = e.target as HTMLInputElement;
  if (bar.active()) return bar.input(el);
  // 🪤 ต้องมาก่อน if (!data) — การ์ดคู่ค้าไม่มีข้อมูลบิล ถ้าสลับลำดับ = แก้ช่องแล้วไม่ตรวจซ้ำ และกดเพิ่มด้วยค่าเดิม
  if (cdata) return contactInput(el);
  if (!data) return;
  if (el.id === "tob") return void recalc({ total_on_bill: Number(el.value) || 0, use_bill_amounts: false }, 500);
  // ส่วนลดท้ายบิลเปลี่ยน = ยอดเปลี่ยน ⇒ เลิกใช้ยอดตามบิลที่เคยกด
  if (el.id === "bdisc") return void recalc({ bill_discount: Number(el.value) || 0, use_bill_amounts: false }, 500);
  if (el.dataset.nc && ncLocal) {
    ncLocal = { ...ncLocal, [el.dataset.nc]: el.value };
    // แก้คู่ค้า = ตรวจใหม่ทั้งหมด (อาจไปตรงกับคู่ค้าเดิมในทะเบียน) · ทิ้ง contact_id ที่ server เคยผูกให้
    return void recalc({ new_contact: { ...ncLocal }, contact_id: undefined }, 600);
  }
  if (el.id === "newjob") {
    const sim = similarJob(el.value, newField === "cat" ? allCats(data) : allJobs(data));
    const box = document.getElementById("simjob");
    if (box) box.innerHTML = sim
      ? `<div class="warn">มี${newField === "cat" ? "หมวดสินค้า" : "งาน"} "${esc(sim)}" อยู่แล้ว ใช่อันนี้ไหม <button class="link" data-act="use-similar" data-val="${esc(sim)}">ใช้ "${esc(sim)}"</button></div>`
      : "";
    return;
  }
  const row = el.closest<HTMLElement>(".er[data-row]");
  const f = el.dataset.f as keyof DraftItem | undefined;
  if (!row || !f) return;
  const i = Number(row.dataset.row);
  const items = data.draft.items.map((it, j) =>
    j === i ? { ...it, [f]: f === "name" ? el.value : Number(el.value) || 0 } : it);
  // แก้รายการ = เลิกใช้ยอดตามบิลที่เคยกด (ต้องตัดสินใหม่จากยอดใหม่)
  void recalc({ items, use_bill_amounts: false }, 500);
});

root.addEventListener("change", (e) => {
  const el = e.target as HTMLSelectElement;
  if (data && el.dataset.rowCat !== undefined) {
    const i = Number(el.dataset.rowCat);
    if (el.value === "__new") {
      newField = "cat";
      newJobOpen = true;
      newJobRow = i;
      render();
      return void document.getElementById("newjob")?.focus();
    }
    return applyCat(el.value || null, i);
  }
  if (!data || el.dataset.rowJob === undefined) return;
  const i = Number(el.dataset.rowJob);
  if (el.value === "__new") {
    newField = "job";
    newJobOpen = true;
    newJobRow = i;
    render();
    return void document.getElementById("newjob")?.focus();
  }
  applyJob(el.value === "__none" ? null : el.value, i);
});

// ── การ์ดคู่ค้า (add_contact) ──────────────────────────────────────────────────
function renderContact() {
  const d = cdata!;
  const f = (k: "name" | "tax_id" | "branch" | "address", label: string, mode = "text") =>
    `<label class="lab">${label}<input data-cf="${k}" inputmode="${mode}" value="${esc(d.input[k] ?? "")}"${cdone ? " disabled" : ""}></label>`;
  root.innerHTML = `<div class="card"><div class="hd1"><b>เพิ่มคู่ค้า${d.input.type === "รายรับ" ? " (ลูกค้า)" : " (ผู้ขาย)"}</b><span class="mu">${esc(d.tenant_name)}</span></div>
    <div class="mu">ตรวจกับหัวบิลก่อนกดเพิ่ม</div>
    ${f("name", "ชื่อ")}${f("tax_id", "เลขผู้เสียภาษี", "numeric")}${f("branch", 'สาขา ("สำนักงานใหญ่" หรือเลขสาขา)')}${f("address", "ที่อยู่")}
    <div id="clive">${contactLiveHtml()}</div></div>`;
}

function contactLiveHtml(): string {
  const d = cdata!;
  if (cdone) return `<div class="done">${esc(cdone)}</div>`;
  const a = contactPrimary(d);
  const st = d.existing ? ""
    : d.row ? `<div class="ok">พร้อมเพิ่ม: ${esc(d.row.name)}${d.row.tax_id ? ` · ${esc(d.row.tax_id)}` : ""}${d.row.branch ? ` · ${esc(d.row.branch)}` : ""}</div>` : "";
  const link = d.link ? `<div class="mu row">ผูกกับบิล ${esc(d.link.tx_id)}${d.link.summary ? ` · ${esc(d.link.summary)}` : ""}</div>` : "";
  return `${st}${link}<div class="acts"><button class="pri" data-act="c-primary"${busy || a.kind === "fix" ? " disabled" : ""}>${busy ? "กำลังทำงาน…" : esc(a.label)}</button></div>${
    a.hint ? `<div class="hint">${esc(a.hint)}</div>` : ""}${failText ? `<div class="bad">${esc(failText)}</div>` : ""}`;
}

function paintContactLive() {
  const el = document.getElementById("clive");
  if (el) el.innerHTML = contactLiveHtml();
}

function contactArgs(): Record<string, unknown> {
  const d = cdata!;
  return { ...d.input, ...(d.link ? { link_tx_id: d.link.tx_id } : {}) };
}

function contactInput(el: HTMLInputElement) {
  const k = el.dataset.cf as "name" | "tax_id" | "branch" | "address" | undefined;
  if (!k || !cdata || cdone) return;
  cdata = { ...cdata, input: { ...cdata.input, [k]: el.value } };
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const r = await app.callServerTool({ name: "recalc_contact", arguments: contactArgs() });
      const sc = r.structuredContent;
      // ★ เก็บค่าที่กำลังพิมพ์ไว้ (ผลรอบก่อนอาจกลับมาช้ากว่าที่พิมพ์ต่อ)
      if (isContactCard(sc)) cdata = { ...sc, input: cdata!.input };
      failText = r.isError ? textOf(r) : "";
    } catch {
      failText = "เชื่อมต่อระบบไม่สำเร็จ — ลองอีกครั้ง";
    }
    paintContactLive();
  }, 600);
}

async function contactClick(b: HTMLElement) {
  if (b.dataset.act !== "c-primary" || !cdata || busy || cdone) return;
  if (contactPrimary(cdata).kind === "fix") return;
  busy = true;
  paintContactLive();
  try {
    const r = await app.callServerTool({ name: "create_contact", arguments: { tenant_slug: cdata.tenant_slug, ...contactArgs() } });
    const sc = r.structuredContent as { ok?: boolean; contact_id?: string; created?: boolean; linked?: string | null; errors?: string[] } | undefined;
    if (sc?.ok && sc.contact_id) {
      cdone = `${sc.created ? "เพิ่มคู่ค้าแล้ว" : "ใช้คู่ค้าเดิม"} ${sc.contact_id}${sc.linked ? ` · ผูกกับบิล ${sc.linked} แล้ว` : ""}`;
      failText = "";
      remember(sc.contact_id);
      app.updateModelContext({ content: [{ type: "text", text: contactDoneText(sc.contact_id, Boolean(sc.created), sc.linked ?? null) }] }).catch(() => undefined);
    } else {
      failText = sc?.errors?.[0] ?? (textOf(r) || "เพิ่มคู่ค้าไม่สำเร็จ");
    }
  } catch {
    failText = "เพิ่มคู่ค้าไม่สำเร็จ — เชื่อมต่อระบบไม่ได้ ลองอีกครั้ง";
  }
  busy = false;
  renderContact();
}

// ── การ์ดขายหน้าร้าน (pos_preview · D172) ──────────────────────────────────────
// 🚨 การ์ดไม่คิดเงินเอง — ยอดมาจาก server (posTotals ตัวเดียวกับแอป) · กดขาย = server คิดใหม่จาก DB ทั้งหมด
// ★ แก้รายการ/จำนวน/ส่วนลด ทำในแชท (Claude เปิดการ์ดใหม่) · ในการ์ดเลือกได้แค่วิธีรับเงิน
function renderPos() {
  const d = pdata!;
  const line = (k: string, v: string, cls = "") => `<div class="tl ${cls}"><span>${k}</span><span class="num">${v}</span></div>`;
  const rows = d.lines.map((l) => `<div class="tl"><span>${esc(l.name)} × ${l.qty}${l.stock_left !== null ? ` <span class="mu">(เหลือ ${l.stock_left})</span>` : ""}</span><span class="num">${baht(l.total)}</span></div>`).join("");
  const t = d.totals;
  const tot = `<div class="tot">${d.discount > 0 ? line("รวมสินค้า", baht(t.grand_incl)) + line("ส่วนลด", "−" + baht(d.discount)) : ""}${d.is_vat ? line("ก่อน VAT", baht(t.before_vat)) + line("VAT", baht(t.vat)) : ""}${line("รวม", baht(t.grand_total), "big")}</div>`;
  const methods = pdone ? "" : `<div class="mu">รับเงินเป็น</div><div class="chips">${d.methods.map((m) => `<button class="chip${m === d.method ? " on" : ""}" data-act="p-method" data-val="${esc(m)}"${busy ? " disabled" : ""}>${esc(m)}</button>`).join("")}</div>`;
  const a = posPrimary(d);
  const acts = pdone
    ? `<div class="done">${esc(pdone.message)}</div>${pdone.warning ? `<div class="warn">${esc(pdone.warning)}</div>` : ""}`
    : `<div class="acts"><button class="pri" data-act="p-sell"${busy || !a.enabled ? " disabled" : ""}>${busy ? "กำลังขาย…" : esc(a.label)}</button><button class="sec" data-act="p-chat">แก้ในแชท ↗</button></div>`;
  // D193 (Q14) — การ์ดขายผูกกิจการที่เปิด (ขายเข้ากิจการนี้แม้สลับแถบบนในแอปทีหลัง) ⇒ บอกตัวใหญ่ทุกครั้ง
  root.innerHTML = `<div class="card"><div class="hd1"><b>ขายหน้าร้าน · ${esc(d.customer.name)}</b><span class="mu">${esc(d.tenant_slug)}</span></div>
    <div class="ent">ขายในนามกิจการ ${esc(d.entity_id)} · ${esc(d.entity_name)}</div>
    <div class="mu">${esc(d.doc_title)} · ${esc(fmtDate(d.sale_date))} · ตัดสต็อกทันที</div>
    ${rows}${tot}${d.errors.map((x) => `<div class="bad">${esc(x)}</div>`).join("")}${d.warnings.map((x) => `<div class="warn">${esc(x)}</div>`).join("")}
    ${methods}${acts}${failText ? `<div class="bad">${esc(failText)}</div>` : ""}</div>`;
}

async function posClick(b: HTMLElement) {
  if (!pdata || busy || pdone) return;
  const act = b.dataset.act;
  if (act === "p-method") { pdata = { ...pdata, method: b.dataset.val ?? pdata.method }; return renderPos(); }
  if (act === "p-chat") return ask("ขอแก้รายการขายหน้าร้านนี้: ");
  if (act !== "p-sell" || !posPrimary(pdata).enabled) return;
  busy = true;
  failText = "";
  renderPos();
  try {
    const r = await app.callServerTool({
      name: "pos_sell",
      arguments: {
        tenant_slug: pdata.tenant_slug,
        previewed_at: pdata.previewed_at,
        expected_total: pdata.totals.grand_total,
        customer_id: pdata.customer.id,
        items: pdata.items,
        discount: pdata.discount,
        method: pdata.method,
        // D190 — กันขายผิดกิจการเมื่อผู้ใช้สลับกิจการในแอปหลังเปิดการ์ด
        entity_id: pdata.entity_id,
      },
    });
    const sc = r.structuredContent as { sold?: boolean; order_no?: string; message?: string; warning?: string } | undefined;
    if (!r.isError && sc?.sold) {
      pdone = { message: sc.message ?? "ขายแล้ว", warning: sc.warning ?? "" };
      remember(sc.order_no ?? null);
      app.updateModelContext({ content: [{ type: "text", text: `ผู้ใช้กดขายในการ์ดแล้ว: ${sc.message ?? ""}${sc.warning ? ` · ⚠ ${sc.warning}` : ""}` }] }).catch(() => undefined);
    } else {
      failText = textOf(r) || "ขายไม่สำเร็จ";
    }
  } catch {
    failText = "ขายไม่สำเร็จ — เชื่อมต่อระบบไม่ได้ · ตรวจในแอปแท็บจัดการออเดอร์ก่อนกดอีกครั้ง";
  }
  busy = false;
  renderPos();
}

// ── เชื่อมกับ Claude ────────────────────────────────────────────────────────────
function applyCtx(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  const s = ctx.safeAreaInsets;
  if (s) document.body.style.padding = `${s.top}px ${s.right}px ${s.bottom}px ${s.left}px`;
  if (ctx.displayMode && ctx.displayMode !== "fullscreen" && full) { full = false; render(); }
}

app.ontoolresult = (r) => receive(r.structuredContent);
app.onhostcontextchanged = (ctx) => applyCtx(ctx as McpUiHostContext);

render();
await app.connect();
applyCtx(app.getHostContext());

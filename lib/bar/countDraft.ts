/**
 * lib/bar/countDraft — สมุดนับสต็อกบนมือถือ (golden B35 · D248)
 *
 * ── หลัก ──────────────────────────────────────────────────────────────────
 * · 1 ตัวที่นับ = 1 บรรทัดในสมุด จด **เวลาที่นับ** ไว้ด้วย ⇒ ขายไปด้วยนับไปด้วยได้ — ยอดหลังบันทึก =
 *   ที่นับได้ + ของที่เข้า/ออกหลังเวลานั้น (คิดที่ฐานข้อมูล fn_bar_count · ที่นี่แค่เตรียมข้อมูล)
 * · ตัวที่ข้าม = ไม่มีในสมุด ⇒ **ไม่ถูกส่ง ไม่กลายเป็นศูนย์**
 * · สมุดอยู่ในเครื่อง (localStorage) จนกว่าจะบันทึก — ปิดแอป/เน็ตหลุดไม่หาย
 * · ส่งเวลาเป็น "กี่วินาทีที่แล้ว" ไม่ใช่เวลาบนนาฬิกา (มือถือตั้งเวลาผิดแล้วยอดต้องไม่เพี้ยน)
 * 🚨 ทิ้งไว้เกิน 7 วัน = ต้องนับใหม่ (ฝาแฝดด่านใน SQL) — ของขยับไปหลายรอบแล้ว
 */
import type { BarItem } from "./types";
import { defaultUnit, toBase, unitLabel, type QtyUnit } from "./stockBatch";
import { numText } from "./units";

export const COUNT_KEEP_MS = 7 * 86_400_000;

export type CountEntry = {
  /** ที่นับได้ (หน่วยที่สูตรใช้) */
  v: number;
  /** ยอดในระบบที่จอแสดงตอนนับ */
  sys: number;
  /** Date.now() ตอนนับ */
  at: number;
  /** เวลาที่ server อ่านยอด `sys` มา — ใช้เฉพาะ "ตรงกับระบบ" */
  base?: string;
  /** แตะ "ตรงกับระบบ" (ไม่ได้พิมพ์ตัวเลข) */
  same?: boolean;
  /** กรอกแบบไหนไว้ — กลับมาแก้ต่อได้ */
  form?: CountForm;
};
export type CountBook = Record<string, CountEntry>;

/** ช่องกรอกของ 1 ตัว: พิมพ์เลข (หน่วยซื้อ/หน่วยฐาน) หรือ ขวดเต็ม + ระดับขวดที่เปิดแล้ว (0-10 ส่วนสิบ) */
export type CountForm =
  | { mode: "num"; unit: QtyUnit; text: string }
  /** `dot` = เพิ่งกดจุด รอเลขส่วนสิบของขวดที่เปิดแล้ว */
  | { mode: "bottle"; text: string; level: number; dot?: boolean };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const LIQUID = new Set(["ml", "มล.", "มล", "cc", "ซีซี", "l", "ลิตร"]);

/** นับแบบ "ขวดเต็ม + ลากระดับ" ได้ไหม → 1 ขวดเท่ากับกี่หน่วยที่สูตรใช้ · null = พิมพ์เลขอย่างเดียว */
export function bottleSize(item: Pick<BarItem, "unit" | "packSize">): number | null {
  const u = item.unit.trim().toLowerCase();
  if (u === "ขวด") return 1;
  return LIQUID.has(u) && (item.packSize ?? 0) > 0 ? item.packSize! : null;
}

export function blankForm(item: Pick<BarItem, "unit" | "packSize">): CountForm {
  return bottleSize(item) ? { mode: "bottle", text: "", level: 0 } : { mode: "num", unit: defaultUnit(item.packSize), text: "" };
}

/** ค่าที่กรอก (หน่วยที่สูตรใช้) · ยังไม่ได้กรอก = null — 🚨 ว่าง ≠ 0 · "0." = ยังพิมพ์ไม่จบ (0.5) ไม่ใช่นับได้ศูนย์ */
export function formValue(form: CountForm, item: Pick<BarItem, "unit" | "packSize">): number | null {
  const n = form.text === "" ? null : Number(form.text);
  if (n === 0 && (form.mode === "num" ? form.text === "0." : form.dot)) return null;
  if (form.mode === "num") return n === null || !Number.isFinite(n) ? null : toBase(n, form.unit, item.packSize);
  const size = bottleSize(item);
  if (size === null || (n === null && form.level === 0)) return null;
  return r4(((n ?? 0) + form.level / 10) * size);
}

/** แป้นตัวเลขของหน้านับ — ไม่เปิดคีย์บอร์ดมือถือ (บังครึ่งจอทุกครั้ง) · `whole` = ขวดเต็มเป็นจำนวนเต็ม */
export function pressKey(text: string, key: string, whole = false): string {
  if (key === "⌫") return text.slice(0, -1);
  if (key === ".") return whole || text.includes(".") ? text : (text || "0") + ".";
  if (!/^\d$/.test(key)) return text;
  const next = text === "0" ? key : text + key;
  const [a, b = ""] = next.split(".");
  return a.length > 6 || b.length > 3 ? text : next;
}

/**
 * กดแป้น 1 ครั้ง · แบบขวด: ตัวเลข = ขวดเต็ม · จุดแล้วตามด้วยเลข = ระดับขวดที่เปิดแล้ว (2 . 5 = 2 ขวดกับอีกครึ่ง)
 */
export function pressForm(form: CountForm, key: string): CountForm {
  if (form.mode === "num") return { ...form, text: pressKey(form.text, key) };
  if (key === ".") return { ...form, text: form.text || "0", dot: true };
  if (key === "⌫") {
    if (form.dot) return { ...form, dot: false };
    return form.level > 0 ? { ...form, level: 0 } : { ...form, text: form.text.slice(0, -1) };
  }
  if (form.dot) return /^\d$/.test(key) ? { ...form, level: Number(key), dot: false } : form;
  return { ...form, text: pressKey(form.text, key, true) };
}

/** ลากระดับในรูปขวด · ยังไม่ได้พิมพ์ขวดเต็ม = เอาจำนวนขวดเต็มจากยอดในระบบ (ส่วนใหญ่ต่างกันแค่ขวดที่เปิดอยู่) */
export function dragLevel(form: CountForm, item: Pick<BarItem, "unit" | "packSize" | "qty">, level: number): CountForm {
  const size = bottleSize(item);
  if (form.mode !== "bottle" || size === null) return form;
  const text = form.text || String(Math.max(0, Math.floor(item.qty / size + 1e-9)));
  return { mode: "bottle", text, level: Math.max(0, Math.min(10, Math.round(level))) };
}

/** ตัวเลขใหญ่บนจอ ในหน่วยที่กำลังกรอก · ยังไม่กรอก = ยอดในระบบ (จอทำเป็นสีจาง) */
export function bigText(form: CountForm, item: Pick<BarItem, "unit" | "packSize" | "qty">): string {
  if (form.mode === "num") {
    if (form.text) return form.text;
    return numText(form.unit === "pack" ? item.qty / (item.packSize || 1) : item.qty);
  }
  const size = bottleSize(item) ?? 1;
  if (form.text === "" && form.level === 0) return numText(item.qty / size, 1);
  if (form.dot) return `${Number(form.text || 0)}.`;
  return numText(Number(form.text || 0) + form.level / 10, 1);
}

export function entryOf(item: Pick<BarItem, "unit" | "packSize" | "qty">, form: CountForm, now: number): CountEntry | null {
  const v = formValue(form, item);
  return v === null ? null : { v, sys: item.qty, at: now, form };
}
export const sameEntry = (item: Pick<BarItem, "qty">, readAt: string, now: number): CountEntry =>
  ({ v: item.qty, sys: item.qty, at: now, base: readAt, same: true });

/** นับได้ต่างจากระบบเท่าไร (หน่วยที่สูตรใช้) — 0 = ตรง (ต่างกันน้อยกว่า 2 ตำแหน่งที่จอแสดง = ตรง · ฝาแฝด SQL) */
export function entryDiff(e: Pick<CountEntry, "v" | "sys">): number {
  const d = r4(e.v - e.sys);
  return Math.abs(d) < 0.005 ? 0 : d;
}

/** จำนวนเป็นหน่วยที่คนนับ: "2.5 ขวด" · ไม่มีหน่วยซื้อ = หน่วยฐาน */
export function qtyText(item: Pick<BarItem, "unit" | "packSize" | "packLabel">, base: number): string {
  const size = item.packSize ?? 0;
  if (!(size > 0)) return `${numText(base)} ${item.unit}`;
  return `${numText(base / size, 2)} ${unitLabel(item, "pack")}`;
}

/** ประโยคใต้ตัวเลข ขณะกรอก */
export function diffText(item: Pick<BarItem, "unit" | "packSize" | "packLabel">, e: Pick<CountEntry, "v" | "sys"> | null): string {
  if (!e) return "ข้ามได้ — ระบบใช้ยอดเดิม";
  const d = entryDiff(e);
  if (d === 0) return "ตรงกับระบบ";
  return `${d < 0 ? "ขาด" : "เกิน"} ${qtyText(item, Math.abs(d))}`;
}

/**
 * อ่านสมุดที่เก็บไว้ในเครื่อง — ข้อมูลเสีย/รูปแบบเก่า = ข้ามบรรทัดนั้น ไม่ล้มทั้งเล่ม
 * · `expired` = นับไว้เกิน 7 วัน (ต้องนับใหม่ · บอกผู้ใช้ ไม่ทิ้งเงียบ ๆ)
 */
export function parseBook(json: string | null, now: number): { book: CountBook; expired: number } {
  let raw: unknown;
  try { raw = JSON.parse(json ?? "{}"); } catch { raw = {}; }
  const book: CountBook = {};
  let expired = 0;
  for (const [id, x] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})) {
    const e = x as Partial<CountEntry> | null;
    if (!e || ![e.v, e.sys, e.at].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    if (now - e.at! > COUNT_KEEP_MS) { expired++; continue; }
    book[id] = e as CountEntry;
  }
  return { book, expired };
}

export type CountRpcRow = { item: string; qty: number; ago: number; same?: true; base?: string };
/** สมุด → แถวที่ส่งให้ fn_bar_count */
export function countRpcRows(book: CountBook, now: number): CountRpcRow[] {
  return Object.entries(book).map(([item, e]) => ({
    item, qty: e.v, ago: Math.max(0, Math.round((now - e.at) / 100) / 10),
    ...(e.same && e.base ? { same: true as const, base: e.base } : {}),
  }));
}

/** ผลต่อตัวจาก fn_bar_count */
export type CountResultRow = { item: string; status: "same" | "adjusted" | "newer" | "gone"; before?: number; after?: number; moved?: number };

export type CountReview = {
  /** ยอดจะเปลี่ยน (เดิม → ใหม่) · `moved` = ของที่เข้า/ออกหลังนับ ที่ระบบหักให้แล้ว */
  diffs: { item: BarItem; before: number; after: number; moved: number }[];
  same: number;
  /** มีคนอื่นนับหลังจากเรา — ระบบใช้ของคนที่นับทีหลัง */
  newer: BarItem[];
  gone: number;
};
/**
 * สรุปก่อนบันทึก · `checked` = ผลลองคิดจากฐานข้อมูล (null = ถามไม่ได้ ใช้ยอดที่จอจำไว้แทน และจอต้องบอกว่าเป็นค่าประมาณ)
 */
export function reviewCount(book: CountBook, items: readonly BarItem[], checked: readonly CountResultRow[] | null): CountReview {
  const by = new Map(items.map((i) => [i.itemId, i]));
  const out: CountReview = { diffs: [], same: 0, newer: [], gone: 0 };
  const rows: readonly CountResultRow[] = checked ?? Object.entries(book).map(([item, e]) => ({
    item, status: entryDiff(e) === 0 ? ("same" as const) : ("adjusted" as const), before: e.sys, after: e.v, moved: 0,
  }));
  for (const r of rows) {
    const item = by.get(r.item);
    if (!item || r.status === "gone") out.gone++;
    else if (r.status === "same") out.same++;
    else if (r.status === "newer") out.newer.push(item);
    else out.diffs.push({ item, before: r.before ?? 0, after: r.after ?? 0, moved: r.moved ?? 0 });
  }
  // ต่างมากสุดก่อน (เทียบกับยอดเดิม — 1 ขวดหายจาก 2 สำคัญกว่า 1 ลูกหายจาก 200)
  const weight = (d: { before: number; after: number }) => Math.abs(d.after - d.before) / Math.max(1e-9, Math.abs(d.before));
  out.diffs.sort((a, b) => weight(b) - weight(a) || a.item.name.localeCompare(b.item.name, "th"));
  return out;
}

/** ข้อความหลังบันทึก — สำเร็จบางส่วนต้องไม่อ่านเหมือนครบ (D79) */
export function savedText(r: CountReview): { text: string; partial: boolean } {
  const parts = [`บันทึกการนับ ${r.diffs.length + r.same} ตัว`];
  if (r.diffs.length) parts.push(`ปรับยอด ${r.diffs.length}`);
  if (r.same) parts.push(`ตรง ${r.same}`);
  if (r.newer.length) parts.push(`มีคนนับทีหลังแล้ว ${r.newer.length} ตัว (ใช้ยอดของเขา)`);
  if (r.gone) parts.push(`ไม่พบวัตถุดิบ ${r.gone} ตัว`);
  return { text: parts.join(" · "), partial: r.newer.length + r.gone > 0 };
}

/** ตัวที่ยังไม่ได้นับ เริ่มหาหลัง `from` แล้ววนกลับมาต้น · ครบแล้ว = -1 */
export function nextOpen(ids: readonly string[], done: ReadonlySet<string>, from: number): number {
  for (let k = 1; k <= ids.length; k++) {
    const i = (from + k) % ids.length;
    if (!done.has(ids[i])) return i;
  }
  return -1;
}
/** ตัวถัดไป **หลังตัวนี้** ที่ยังไม่ได้นับ (ไม่วนกลับ — ตัวที่ข้ามไปแล้วรออยู่ที่หน้าตรวจ) · ไม่มีแล้ว = -1 */
export function nextAfter(ids: readonly string[], done: ReadonlySet<string>, from: number): number {
  return ids.findIndex((id, i) => i > from && !done.has(id));
}

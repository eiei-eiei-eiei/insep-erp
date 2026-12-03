/**
 * lib/shared/periodRange — ตัวเลือกช่วงเวลา "แบบเดียวทั้งแอป" (D201)
 *
 * ผู้ใช้สั่ง (2026-12-04): ทุกหน้าที่ดูข้อมูลตามช่วงเวลาเลือกแบบเดียวกัน
 *   ค่าเริ่มต้น = **เดือนนี้** · ตัวเลือก = เดือนนี้ · ปีนี้ · ทั้งหมด · เลือกช่วงเวลาเอง · **ไม่เอา 3 เดือน**
 *   + ลูกศร ‹ › เลื่อนเดือน/ปี (ข้อ 1ก) · บาร์มีปุ่ม "วันนี้" เพิ่ม (ข้อ 3ข) · แต่ละแท็บมีตัวเลือกของตัวเอง (ข้อ 2ข)
 *
 * ไฟล์นี้บริสุทธิ์ (ไม่มี React) — แปลง "ปุ่มที่เลือก" → ช่วงวันที่ ISO `yyyy-MM-dd` (รวมทั้งสองข้าง)
 * ตัวจอ = `PeriodPicker` (lib/shared/periodPicker.tsx)
 *
 * ★ "วันนี้" ต้องส่งเข้ามาเสมอ (ไม่อ่านนาฬิกาเอง) — หน้าบัญชีใช้วันที่ไทย (`bangkokDateISO`)
 *   บาร์ใช้ **วันขาย** (ตีหนึ่งยังเป็นคืนเดิม) · และทำให้เทสได้
 * ★ `null` = ไม่มีขอบด้านนั้น ("ทั้งหมด" = {null, null})
 */

/** day = วันเดียว (บาร์ "วันนี้") · month/year = มีลูกศรเลื่อน · custom = จาก–ถึงที่กรอกเอง */
export type PeriodKind = "day" | "month" | "year" | "all" | "custom";

export type PeriodValue = {
  kind: PeriodKind;
  /** day: yyyy-MM-dd · month: yyyy-MM · year: yyyy · all/custom: "" */
  anchor: string;
  /** เฉพาะ custom — "" = ไม่จำกัดด้านนั้น */
  from: string;
  to: string;
};

export type DateRange = { from: string | null; to: string | null };

const p2 = (n: number) => String(n).padStart(2, "0");

/** วันสุดท้ายของเดือน yyyy-MM */
export function lastDayOfMonth(ym: string): string {
  const y = +ym.slice(0, 4);
  const m = +ym.slice(5, 7);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); // วันที่ 0 ของเดือนถัดไป
  return `${ym}-${p2(last)}`;
}

export function shiftMonthYM(ym: string, delta: number): string {
  const y = +ym.slice(0, 4);
  const m = +ym.slice(5, 7) - 1 + delta;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  return `${ny}-${p2(nm + 1)}`;
}

export function shiftDay(iso: string, delta: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** ค่าตั้งต้นของทุกหน้า = เดือนนี้ */
export function initialPeriod(today: string, kind: PeriodKind = "month"): PeriodValue {
  return pickPeriod(kind, today);
}

/** กดปุ่ม → ค่าใหม่ (เดือนนี้/ปีนี้/วันนี้ = กลับมาที่ปัจจุบันเสมอ) · custom ตั้งต้นจากช่วงที่ดูอยู่ */
export function pickPeriod(kind: PeriodKind, today: string, current?: PeriodValue): PeriodValue {
  switch (kind) {
    case "day":
      return { kind, anchor: today, from: "", to: "" };
    case "month":
      return { kind, anchor: today.slice(0, 7), from: "", to: "" };
    case "year":
      return { kind, anchor: today.slice(0, 4), from: "", to: "" };
    case "all":
      return { kind, anchor: "", from: "", to: "" };
    case "custom": {
      // ★ เปิด "เลือกเอง" แล้วช่องไม่ว่าง — เริ่มจากช่วงที่ดูอยู่ (ทั้งหมด → เดือนนี้)
      const r = current ? periodRange(current) : { from: null, to: null };
      const base = r.from || r.to ? r : periodRange(pickPeriod("month", today));
      return { kind, anchor: "", from: base.from ?? "", to: base.to ?? "" };
    }
  }
}

/** ‹ › — เลื่อนวัน/เดือน/ปี · แบบอื่นไม่ขยับ */
export function stepPeriod(v: PeriodValue, delta: number): PeriodValue {
  switch (v.kind) {
    case "day":
      return { ...v, anchor: shiftDay(v.anchor, delta) };
    case "month":
      return { ...v, anchor: shiftMonthYM(v.anchor, delta) };
    case "year":
      return { ...v, anchor: String(+v.anchor + delta) };
    default:
      return v;
  }
}

export function canStep(v: PeriodValue): boolean {
  return v.kind === "day" || v.kind === "month" || v.kind === "year";
}

/** อยู่ที่ "ปัจจุบัน" ไหม (ป้าย "เดือนนี้/ปีนี้/วันนี้" พูดจริงเฉพาะตอนนี้) */
export function isCurrent(v: PeriodValue, today: string): boolean {
  switch (v.kind) {
    case "day":
      return v.anchor === today;
    case "month":
      return v.anchor === today.slice(0, 7);
    case "year":
      return v.anchor === today.slice(0, 4);
    default:
      return false;
  }
}

/**
 * ช่วงวันที่ของค่าที่เลือก
 * · `clampTo` (ไม่บังคับ) = ตัดปลายไม่ให้เกินวันนี้ — ใช้กับบาร์ (เทียบ ▲▼ ความยาวเท่ากัน · D115)
 *   หน้าบัญชี **ไม่ตัด** เพราะมีบิลลงวันล่วงหน้าได้ (ตั้งค้างจ่าย ฯลฯ)
 */
export function periodRange(v: PeriodValue, clampTo?: string): DateRange {
  let r: DateRange;
  switch (v.kind) {
    case "day":
      r = { from: v.anchor, to: v.anchor };
      break;
    case "month":
      r = { from: `${v.anchor}-01`, to: lastDayOfMonth(v.anchor) };
      break;
    case "year":
      r = { from: `${v.anchor}-01-01`, to: `${v.anchor}-12-31` };
      break;
    case "all":
      r = { from: null, to: null };
      break;
    case "custom":
      r = { from: v.from || null, to: v.to || null };
      break;
  }
  if (clampTo && v.kind !== "custom" && v.kind !== "all" && r.to && r.to > clampTo && (!r.from || r.from <= clampTo)) {
    r = { ...r, to: clampTo };
  }
  return r;
}

/** ข้อความผิดพลาดของช่วงที่กรอกเอง · ว่าง = ใช้ได้ */
export function periodError(v: PeriodValue): string {
  if (v.kind === "custom" && v.from && v.to && v.from > v.to) return "วันเริ่มต้องไม่หลังวันสุดท้าย";
  return "";
}

/** ช่วงเดือน `yyyy-MM` ของช่วงวันที่ (ไว้ส่งให้ตัวคำนวณที่ยังคิดเป็นเดือน) */
export function monthsOf(r: DateRange): { from: string | null; to: string | null } {
  return { from: r.from ? r.from.slice(0, 7) : null, to: r.to ? r.to.slice(0, 7) : null };
}

/** ปี ตามรูปแบบวันที่ของลูกค้า — ค.ศ. เฉพาะรูปแบบที่เป็น ค.ศ. (D161) */
export function yearLabel(year: string, fmt: string): string {
  const y = +year;
  return fmt === "dd_mm_yyyy_ce" || fmt === "iso" ? `ปี ${y}` : `ปี ${y + 543}`;
}

export type PeriodFmt = {
  fmt: string;
  date: (v: string | null | undefined) => string;
  month: (p: string | null | undefined) => string;
};

/** ป้ายของค่าที่ลูกศรชี้อยู่ (ข้างลูกศร ‹ ›) */
export function anchorLabel(v: PeriodValue, f: PeriodFmt): string {
  switch (v.kind) {
    case "day":
      return f.date(v.anchor);
    case "month":
      return f.month(v.anchor);
    case "year":
      return yearLabel(v.anchor, f.fmt);
    default:
      return "";
  }
}

/** ประโยคบอกช่วงที่ดูอยู่ (หัวการ์ด/ใต้ตัวเลือก) */
export function rangeText(r: DateRange, f: PeriodFmt): string {
  if (!r.from && !r.to) return "ทั้งหมด";
  if (r.from && r.to) return r.from === r.to ? f.date(r.from) : `${f.date(r.from)} ถึง ${f.date(r.to)}`;
  if (r.from) return `ตั้งแต่ ${f.date(r.from)}`;
  return `จนถึง ${f.date(r.to!)}`;
}

/** ช่วงนี้ตรงกับ "ทั้งเดือนเดียว" ไหม (เดือน yyyy-MM หรือ null) — ใช้ตัดสินแถวสรุปท้ายเดือน ฯลฯ */
export function singleMonthOf(r: DateRange): string | null {
  if (!r.from || !r.to) return null;
  const ym = r.from.slice(0, 7);
  return r.from === `${ym}-01` && r.to === lastDayOfMonth(ym) ? ym : null;
}

/** วันที่ ISO อยู่ในช่วงไหม (null = ไม่จำกัดด้านนั้น) */
export function inDateRange(iso: string | null | undefined, r: DateRange): boolean {
  const d = String(iso ?? "").slice(0, 10);
  if (!d) return false;
  if (r.from && d < r.from) return false;
  if (r.to && d > r.to) return false;
  return true;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ตรวจช่วงวันที่ที่ส่งมาจากเบราว์เซอร์ฝั่ง server · ว่าง = ใช้ได้ · null/"" = ไม่จำกัดด้านนั้น
 * ★ ที่เดียวทั้งแอป (บัญชี + บาร์) — D201 เคยเขียน regex ซ้ำในบาร์แล้ว `\d` หายตอนวางผ่านสคริปต์
 *   ⇒ ทุกช่วงที่มีวันที่ถูกปฏิเสธว่า "รูปแบบวันที่ไม่ถูกต้อง" (เทสเบราว์เซอร์จับได้) · มีเทสคุมแล้ว
 */
export function isoRangeError(from?: string | null, to?: string | null): string {
  if ((from && !ISO_DATE.test(from)) || (to && !ISO_DATE.test(to))) return "รูปแบบวันที่ไม่ถูกต้อง";
  if (from && to && from > to) return "วันเริ่มต้องไม่หลังวันสุดท้าย";
  return "";
}

/**
 * เลื่อนวันที่ไป n เดือน (ติดลบ = ถอย) · วันเกินท้ายเดือนปลายทาง = ตัดเป็นวันสุดท้าย (31 มี.ค. − 1 = 28/29 ก.พ.)
 * ★ วันสุดท้ายของเดือน → วันสุดท้ายของเดือนปลายทางเสมอ (30 พ.ย. − 1 = 31 ต.ค. · ทั้งเดือนเทียบทั้งเดือน)
 */
export function shiftDateMonths(iso: string, n: number): string {
  const ym = shiftMonthYM(iso.slice(0, 7), n);
  const last = lastDayOfMonth(ym);
  if (iso === lastDayOfMonth(iso.slice(0, 7))) return last;
  const day = `${ym}-${iso.slice(8, 10)}`;
  return day > last ? last : day;
}

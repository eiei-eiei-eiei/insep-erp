/**
 * lib/accounting/rowActions — ปุ่มต่อ 1 บิลของหน้าบัญชี (D244)
 *
 * ★ ที่เดียวที่ตัดสินว่า "คนนี้ กดอะไรกับบิลใบนี้ได้" — ตารางจอคอม · ปุ่มหลังการปัด · ปุ่ม ⋮ วาดจากลิสต์นี้เหมือนกันหมด
 *   · ไม่มีสิทธิ์บันทึกบัญชี (`acct.write`) = ลิสต์ว่าง → เหลือแค่แตะดู
 *   · มีสิทธิ์แต่บิลใบนี้ถูกล็อก (มาจากขาย/บาร์/เงินเดือน/ภาษี) = ปุ่มเทา + เหตุผล (`txLock.ts`)
 * 🚨 ด่านจริงคือ RLS + trigger ฝั่ง DB — ที่นี่คือจอ
 */
import type { RowAction } from "@/lib/shared/rowAction";
import { ADVANCE_REFUND_TYPE, ADVANCE_TYPE } from "./advance";
import { transferBlockedText } from "./bankAccounts";
import { num } from "./calc";
import { isPriceCheck } from "./priceCheck";
import { LOCKED_META_BUTTON, apArVoidLock, systemTxLock } from "./txLock";

export type BillActionRow = {
  type: string;
  status?: string | null;
  source?: string | null;
  po_group_id?: string | null;
  transfer_id?: string | null;
  advance_status?: string | null;
  advance_clear_id?: string | null;
};
const VOID = "ยกเลิก";

/**
 * แก้ไขได้ไหม (ชนิด/สถานะของบิล)
 * · D119 — สำรองจ่ายแก้ได้ระหว่างรอเบิกคืน (เคลียแล้วต้องถอนก่อน — DB บล็อกด้วย trigger advance_guard)
 * · D218 — ใบเช็คราคาแก้ได้ (กติกา "ทุกอย่างที่บันทึกต้องแก้ได้")
 */
export function canEditBill(r: BillActionRow): boolean {
  return (
    r.status !== VOID && !r.po_group_id && !r.transfer_id &&
    (r.type === "รายรับ" || r.type === "รายจ่าย" || isPriceCheck(r.type) || (r.type === ADVANCE_TYPE && r.advance_status === "รอเบิกคืน"))
  );
}
/** ยกเลิกทีละใบไม่ได้: สำรองจ่ายที่เคลียแล้ว · รายการรับคืน · บิลที่เกิดจากการเคลีย (ใช้ถอนการเคลียแทน) */
export function canVoidBill(r: BillActionRow): boolean {
  return r.status !== VOID && !r.advance_clear_id && r.type !== ADVANCE_REFUND_TYPE;
}

export type BillActionKey = "edit" | "meta" | "void";
/** ค้นบิล: แก้ไข · แก้หมวด/บัญชี (เฉพาะบิลที่ล็อก) · ยกเลิก */
export function billRowActions(r: BillActionRow, canWrite: boolean): RowAction<BillActionKey>[] {
  if (!canWrite || r.status === VOID) return [];
  const lock = systemTxLock(r);
  const out: RowAction<BillActionKey>[] = [];
  if (canEditBill(r)) out.push({ key: "edit", label: "แก้ไข", reason: lock });
  if (lock) out.push({ key: "meta", label: LOCKED_META_BUTTON });
  if (canVoidBill(r)) out.push({ key: "void", label: VOID, tone: "danger", reason: lock });
  return out;
}

export type ApArActionKey = "settle" | "void";
/** ลูกหนี้-เจ้าหนี้: ชำระ (บิลที่ล็อกก็ชำระได้ — ช่องเคลียอยู่ใน whitelist ของ trigger) · ยกเลิก */
export function apArRowActions(r: { source?: string | null; type?: string | null }, canWrite: boolean): RowAction<ApArActionKey>[] {
  if (!canWrite) return [];
  return [
    { key: "settle", label: "ชำระ" },
    { key: "void", label: VOID, tone: "danger", reason: apArVoidLock(r) },
  ];
}

/**
 * คำถามก่อนยกเลิก — ต้องบอกว่าโดนกี่รายการ
 * 🚨 `fn_void_transaction` ยกเลิก **ทั้งกลุ่ม** เมื่อเป็นบิลแบ่งงวด (ทุกงวด รวมที่จ่ายแล้ว) หรือเงินโอน (ขาออก + ขาเข้า)
 */
export function voidConfirm(r: { group?: string | null; transfer?: string | null }) {
  const base = { cancelText: "กลับ", danger: true as const };
  if (r.group) return { ...base, title: "ยกเลิกทุกงวดของบิลนี้?", detail: "บิลนี้แบ่งงวด — ทุกงวดในกลุ่มจะเป็น 'ยกเลิก' รวมงวดที่จ่ายไปแล้ว", confirmText: "ยกเลิกทุกงวด" };
  if (r.transfer) return { ...base, title: "ยกเลิกรายการโอนนี้?", detail: "ยกเลิกทั้งขาออกและขาเข้า — ยอดของทั้ง 2 บัญชีกลับเป็นก่อนโอน", confirmText: "ยกเลิกรายการโอน" };
  return { ...base, title: "ยกเลิกบิลนี้?", detail: "บิลจะเป็นสถานะ 'ยกเลิก' ยังค้นดูได้ แต่ไม่นับในยอดเงินและรายงาน", confirmText: "ยกเลิกบิล" };
}

export type AccountActionKey = "transfer";
/** บัญชีเงิน: โอนเงินจากบัญชีนี้ · ดู "ทุกกิจการ" อยู่ = เทา + เหตุผลเดียวกับการ์ดโอนเงิน */
export function accountRowActions(p: { canWrite: boolean; entityId: string; usable: boolean }): RowAction<AccountActionKey>[] {
  if (!p.canWrite) return [];
  const reason = transferBlockedText(p.entityId) || (p.usable ? null : "บัญชีนี้ใช้โอนในกิจการที่เลือกอยู่ไม่ได้");
  return [{ key: "transfer", label: "โอนเงิน", tone: "primary", reason }];
}

/**
 * ยอดบนการ์ดบิล: + เงินเข้า (เขียว) · − เงินออก (แดง) · ชนิดอื่น (โอน · เช็คราคา · สำรองจ่าย · ลดหนี้) ไม่ใส่เครื่องหมาย
 * ★ แสดงผลอย่างเดียว ไม่คำนวณใหม่ — ยอดติดลบที่บันทึกไว้กลับเครื่องหมายให้ ไม่ขึ้น "−-5"
 */
export function billAmount(
  r: { type: string; status?: string | null; net_amount?: number | string | null },
  money: (n: number) => string,
): { text: string; dir: "in" | "out" | null } {
  const n = num(r.net_amount as number | string);
  const sign = r.type === "รายรับ" ? 1 : r.type === "รายจ่าย" ? -1 : 0;
  if (r.status === VOID || sign === 0 || n === 0) return { text: money(n), dir: null };
  const up = sign * n > 0;
  return { text: `${up ? "+" : "−"}${money(Math.abs(n))}`, dir: up ? "in" : "out" };
}
/** สถานะบนการ์ดบิล — "ปกติ" ไม่บอกอะไร จึงไม่แสดง · บิลค้างบอกเป็นคำ ไม่ใช่ (AP)/(AR) */
export function billCardStatus(r: { status?: string | null; ap_ar_status?: string | null }): string {
  if (r.status && r.status !== "ปกติ") return r.status;
  return r.ap_ar_status === "AP" ? "ค้างจ่าย" : r.ap_ar_status === "AR" ? "ค้างรับ" : "";
}
/** สีของทิศเงิน (token เท่านั้น) */
export const AMOUNT_DIR_CLASS: Record<"in" | "out" | "none", string> = { in: "text-ok", out: "text-crit", none: "" };

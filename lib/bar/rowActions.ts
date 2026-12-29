/**
 * lib/bar/rowActions — ปุ่มต่อ 1 รายการของหน้าบาร์ (D244 รอบ 2)
 *
 * ★ ที่เดียวที่ตัดสินว่า "คนนี้ กดอะไรกับรายการนี้ได้" — ตารางจอคอม · ปุ่มหลังการปัด · ปุ่ม ⋮ วาดจากลิสต์นี้เหมือนกัน
 *   · ดูอย่างเดียว (ไม่มี `bar.write`) = ไม่มีปุ่มทำรายการเลย เหลือดู/พิมพ์
 *   · พนักงานบาร์ (`bar.write` ไม่มี `bar.config`) = ปุ่มของหัวหน้าเป็นสีเทา + เหตุผลบนจอ (D83/D86/D163)
 * 🚨 ด่านจริงคือ RPC ฝั่ง DB — ที่นี่คือจอ
 */
import { swipeKeys, type RowAction } from "@/lib/shared/rowAction";
import { roundBlock, type LabStatus } from "./lab";
import type { MenuRemoveState } from "./menuRemove";

export type TrayActionKey = "discount" | "comp" | "drop";
/** รายการในถาด (ยังไม่ส่งเข้าบิล — ไม่แตะ DB): ส่วนลด · แถม · เอาออก */
export function trayRowActions(l: { isComp?: boolean }, canWrite: boolean): RowAction<TrayActionKey>[] {
  if (!canWrite) return [];
  return [
    { key: "discount", label: "ส่วนลด" },
    { key: "comp", label: l.isComp ? "เลิกแถม" : "แถม" },
    { key: "drop", label: "เอาออก", tone: "danger" },
  ];
}

/**
 * key ของแถวในถาด — ผูกกับเมนู ไม่ใช่ลำดับ (เอาแถวบนออกแล้วแผงส่วนลดที่กางอยู่ต้องไม่ไปโผล่ที่แถวถัดไป)
 * · 🪤 ห้ามใส่ส่วนลด/จำนวนใน key — พิมพ์ส่วนลดทุกตัวอักษร key เปลี่ยน = ช่องหลุดโฟกัส (D71)
 * · เมนูเดียวกัน 2 แถว (ส่วนลดต่างกัน) แยกด้วยลำดับที่เจอ
 */
export function lineKeys(lines: readonly { menuId: string | null; menuName: string }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const id = l.menuId ?? l.menuName;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${id}#${n}`;
  });
}

export type BilledLineActionKey = "discount" | "comp" | "void";
/** รายการที่ส่งเข้าบิลแล้ว (ตัดสต็อกแล้ว): แก้ส่วนลด · แถม · ยกเลิกรายการ (คืนสต็อก) */
export function billedLineActions(l: { isComp?: boolean }, canWrite: boolean): RowAction<BilledLineActionKey>[] {
  if (!canWrite) return [];
  return [
    { key: "discount", label: "ส่วนลด" },
    { key: "comp", label: l.isComp ? "เลิกแถม" : "แถม" },
    { key: "void", label: "ยกเลิก", tone: "danger" },
  ];
}

/** คำถามก่อนยกเลิกรายการในบิล — บิลที่ยังเปิด กับบิลที่ปิดแล้ว ผลไม่เท่ากัน (D136) */
export function voidLineConfirm(p: { qty: number; name: string; saleLabel: string; isComp: boolean; amountText: string; closed: boolean }) {
  const effect = p.isComp ? "รายการแถม — ยอดบิลไม่เปลี่ยน" : `ยอดบิลลดลง ${p.amountText} บาท`;
  return {
    title: `ยกเลิก ${p.qty}× ${p.name} ในบิล ${p.saleLabel}?`,
    detail: `${effect} · สต็อกที่ตัดไปจะถูกคืน${p.closed ? " · กู้กลับไม่ได้ (ต้องขายใหม่)" : ""}`,
    confirmText: "ยกเลิกรายการ",
    cancelText: "กลับ",
    danger: true as const,
  };
}

export type SaleActionKey = "reprint" | "taxInvoice" | "receipt" | "edit" | "void";
export const BAR_MANAGER_ONLY = "แก้ไขบิล / ยกเลิกทั้งบิล ได้เฉพาะหัวหน้าบาร์ขึ้นไป";
/** บิลในประวัติ: พิมพ์ซ้ำ · ออกใบกำกับเต็มรูป · ใบเสร็จ · แก้ไขบิล · ยกเลิกทั้งบิล */
export function saleRowActions(
  s: { status: string; rcptNo: string | null },
  c: {
    canWrite: boolean;
    canConfig: boolean;
    /** มีใบกำกับเต็มรูปที่ยังใช้อยู่ไหม */
    hasLiveInvoice: boolean;
    /** เหตุผลที่ออกใบเต็มรูปไม่ได้ (`issueBlockReason`) */
    issueWhy: string | null;
    /** ประโยคของบิลที่ถูกล็อกเพราะมีใบเต็มรูป (`saleLockText`) */
    lockWhy: string | null;
  },
): RowAction<SaleActionKey>[] {
  const out: RowAction<SaleActionKey>[] = [{ key: "reprint", label: "พิมพ์ซ้ำ" }];
  if (!c.canWrite) return out;
  if (s.status !== "เปิดอยู่" && !c.hasLiveInvoice) out.push({ key: "taxInvoice", label: "ออกใบกำกับภาษีเต็มรูป", reason: c.issueWhy });
  if (s.status === "ปกติ") out.push({ key: "receipt", label: s.rcptNo ? "พิมพ์ใบเสร็จซ้ำ" : "ออกใบเสร็จรับเงิน" });
  const mgr = c.canConfig ? null : BAR_MANAGER_ONLY;
  if (s.status === "ปกติ") out.push({ key: "edit", label: "แก้ไขบิล", reason: mgr });
  if (s.status !== "ยกเลิก") out.push({ key: "void", label: "ยกเลิกทั้งบิล", tone: "danger", reason: mgr ?? (c.hasLiveInvoice ? c.lockWhy || "บิลนี้มีใบกำกับภาษีเต็มรูปอยู่" : null) });
  return out;
}
/** ปัดซ้าย — ★ D248: พิมพ์ซ้ำย้ายไปอยู่ที่การปัดขวา (`SALE_LEAD`) แล้ว ไม่ต้องกินที่ฝั่งนี้ */
export const saleSwipeKeys = (a: readonly RowAction<SaleActionKey>[]) =>
  swipeKeys(a, ["edit", "receipt", "taxInvoice"], "void");
/** ปัดขวา = เปิดหน้าต่างพิมพ์ซ้ำ (ไม่บันทึกอะไร) */
export const SALE_LEAD: SaleActionKey = "reprint";

export type StockItemActionKey = "receive" | "waste" | "history" | "place";
/**
 * วัตถุดิบในหน้าสต็อก (D248): รับของเข้า · ของเสีย/ชิม · ประวัติ · จุดเก็บ
 * · เลิกใช้แล้วรับของเข้าไม่ได้ (ตรงกับหน้ารับของหลายรายการที่ไม่ให้เลือก) แต่ตัดของเสียได้ — ยอดค้างต้องเอาออกได้
 */
export function stockItemActions(i: { active?: boolean; qty: number }, canWrite: boolean): RowAction<StockItemActionKey>[] {
  if (!canWrite) return [{ key: "history", label: "ประวัติ" }];
  return [
    { key: "receive", label: "รับของเข้า", reason: i.active === false ? "เลิกใช้แล้ว — เปิดใช้ที่ปุ่ม แก้ไข ก่อนรับของเข้า" : null },
    { key: "waste", label: "ของเสีย / ชิม", reason: i.qty > 0 ? null : "ไม่มียอดคงเหลือให้ตัด — นับสต็อกก่อน" },
    { key: "history", label: "ประวัติ" },
    { key: "place", label: "จุดเก็บ" },
  ];
}
export const STOCK_SWIPE: readonly StockItemActionKey[] = ["waste", "history"];
/** ปัดขวา = เปิดฟอร์มรับของเข้า (ยังไม่บันทึก) */
export const STOCK_LEAD: StockItemActionKey = "receive";

export type BarMenuActionKey = "edit" | "toggle" | "delete";
/** เมนู & สูตร: แก้ · ปิด/เปิดใช้ · ลบ (ตัดสินลบได้ไหมที่ `menuRemove.ts`) */
export function barMenuRowActions(st: MenuRemoveState, canWrite: boolean): RowAction<BarMenuActionKey>[] {
  const out: RowAction<BarMenuActionKey>[] = [];
  if (canWrite) out.push({ key: "edit", label: "แก้" });
  if (st.showToggle) out.push({ key: "toggle", label: st.toggleLabel });
  if (st.showDelete) out.push({ key: "delete", label: "ลบ", tone: "danger", reason: st.deleteBlocked });
  return out;
}

/** ปัดขวา = เปิดฟอร์มแก้เมนู (ยังไม่บันทึก) · ปัดซ้าย = ปิดใช้ · ลบ (D249) */
export const MENU_LEAD: BarMenuActionKey = "edit";
export const MENU_SWIPE: readonly BarMenuActionKey[] = ["toggle", "delete"];

export type BarCustomerActionKey = "edit";
export function barCustomerRowActions(canWrite: boolean): RowAction<BarCustomerActionKey>[] {
  return canWrite ? [{ key: "edit", label: "แก้" }] : [];
}
/** ปัดขวา = เปิดฟอร์มแก้ลูกค้า (ยังไม่บันทึก · D249) */
export const CUSTOMER_LEAD: BarCustomerActionKey = "edit";

export type PrepActionKey = "make" | "edit" | "history" | "delete";
/** ของทำเอง: ทำล็อต · แก้สูตร · ประวัติล็อต · ลบ (เฉพาะที่ยังไม่เคยทำล็อต) */
export function prepRowActions(p: { canWrite: boolean; batches: number; historyOpen: boolean }): RowAction<PrepActionKey>[] {
  const out: RowAction<PrepActionKey>[] = [];
  if (p.canWrite) out.push({ key: "make", label: "ทำล็อต", tone: "primary" }, { key: "edit", label: "แก้สูตร" });
  out.push({ key: "history", label: p.historyOpen ? "ซ่อนประวัติล็อต" : `ประวัติล็อต (${p.batches})` });
  if (p.canWrite && p.batches === 0) out.push({ key: "delete", label: "ลบ", tone: "danger" });
  return out;
}

export type SoakingActionKey = "finish" | "cancel";
/** ล็อตที่กำลังแช่: เสร็จแล้ว · ยกเลิกล็อต */
export function soakingRowActions(canWrite: boolean): RowAction<SoakingActionKey>[] {
  if (!canWrite) return [];
  return [{ key: "finish", label: "เสร็จแล้ว", tone: "primary" }, { key: "cancel", label: "ยกเลิก", tone: "danger" }];
}

export type LabRecipeActionKey = "retry" | "promote" | "drop" | "resume" | "rename";
/**
 * สูตรในห้องทดลอง (D249 · จอคอม + มือถือ): ลองรอบใหม่ · ส่งขึ้นเมนูขาย · เลิกลอง/กลับมาลองต่อ · เปลี่ยนชื่อ
 * · สูตรที่เลิกลองแล้ว ลองต่อไม่ได้จนกว่าจะกดกลับมาลอง (`roundBlock` = ฝาแฝด fn_bar_lab_round)
 */
export function labRecipeActions(r: { status: LabStatus; rounds: number }, canWrite: boolean): RowAction<LabRecipeActionKey>[] {
  if (!canWrite) return [];
  const out: RowAction<LabRecipeActionKey>[] = [
    { key: "retry", label: "ลองรอบใหม่", tone: "primary", reason: roundBlock(r.status) ?? (r.rounds > 0 ? null : "ยังไม่มีรอบให้ใช้เป็นสูตรตั้งต้น") },
  ];
  if (r.rounds > 0 && r.status !== "เลิกลอง") out.push({ key: "promote", label: r.status === "ขึ้นเมนูแล้ว" ? "ส่งขึ้นเมนูอีกตัว" : "ส่งขึ้นเมนูขาย (รอบล่าสุด)" });
  if (r.status === "เลิกลอง") out.push({ key: "resume", label: "กลับมาลองต่อ" });
  if (r.status === "กำลังลอง") out.push({ key: "drop", label: "เลิกลองสูตรนี้" });
  out.push({ key: "rename", label: "เปลี่ยนชื่อ" });
  return out;
}
/** ปัดขวา = เปิดฟอร์มลองรอบใหม่ (ตัดสต็อกตอนกดบันทึกในฟอร์มเท่านั้น) */
export const LAB_LEAD: LabRecipeActionKey = "retry";
export const LAB_SWIPE: readonly LabRecipeActionKey[] = ["promote", "drop", "resume"];

export type BarDayActionKey = "post" | "unpost";
export const NO_REVENUE_ACCOUNT = "ยังไม่ได้ตั้งบัญชีที่รายได้บาร์เข้า";
/**
 * วันขายบนแดชบอร์ด: ลงบัญชี / ถอน · 🚨 ไม่มีงานปัดขวา — ทั้งสองปุ่มเขียนบัญชีจริง ไม่ใช่แค่เปิดฟอร์ม
 * `unpostBlock` = เหตุผลที่ถอนไม่ได้ (ยื่น ภพ.30 แล้ว · มีใบลดหนี้ — ตัดสินใน lib/bar/creditNote)
 */
export function barDayActions(d: { state: "posted" | "unposted" | "selling" }, c: { canPost: boolean; unpostBlock: string | null }): RowAction<BarDayActionKey>[] {
  return d.state === "posted"
    ? [{ key: "unpost", label: "ถอน", tone: "danger", reason: c.unpostBlock }]
    : [{ key: "post", label: "ลงบัญชี", tone: d.state === "selling" ? undefined : "primary", reason: c.canPost ? null : NO_REVENUE_ACCOUNT }];
}

export type LabUseActionKey = "delete";
/** รายการใช้ของห้องทดลอง: ลบ — เหตุผลที่ลบไม่ได้มาจาก `deleteBlock()` (lib/bar/lab) */
export function labUseRowActions(block: string | null): RowAction<LabUseActionKey>[] {
  return [{ key: "delete", label: "ลบ", tone: "danger", reason: block && `ลบไม่ได้ — ${block}` }];
}

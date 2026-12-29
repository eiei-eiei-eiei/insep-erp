/**
 * lib/bar/rowActions — ปุ่มต่อ 1 รายการของหน้าบาร์ (D244 รอบ 2)
 *
 * ★ ที่เดียวที่ตัดสินว่า "คนนี้ กดอะไรกับรายการนี้ได้" — ตารางจอคอม · ปุ่มหลังการปัด · ปุ่ม ⋮ วาดจากลิสต์นี้เหมือนกัน
 *   · ดูอย่างเดียว (ไม่มี `bar.write`) = ไม่มีปุ่มทำรายการเลย เหลือดู/พิมพ์
 *   · พนักงานบาร์ (`bar.write` ไม่มี `bar.config`) = ปุ่มของหัวหน้าเป็นสีเทา + เหตุผลบนจอ (D83/D86/D163)
 * 🚨 ด่านจริงคือ RPC ฝั่ง DB — ที่นี่คือจอ
 */
import { swipeKeys, type RowAction } from "@/lib/shared/rowAction";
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
export const saleSwipeKeys = (a: readonly RowAction<SaleActionKey>[]) =>
  swipeKeys(a, ["reprint", "edit", "receipt", "taxInvoice"], "void");

export type BarMenuActionKey = "edit" | "toggle" | "delete";
/** เมนู & สูตร: แก้ · ปิด/เปิดใช้ · ลบ (ตัดสินลบได้ไหมที่ `menuRemove.ts`) */
export function barMenuRowActions(st: MenuRemoveState, canWrite: boolean): RowAction<BarMenuActionKey>[] {
  const out: RowAction<BarMenuActionKey>[] = [];
  if (canWrite) out.push({ key: "edit", label: "แก้" });
  if (st.showToggle) out.push({ key: "toggle", label: st.toggleLabel });
  if (st.showDelete) out.push({ key: "delete", label: "ลบ", tone: "danger", reason: st.deleteBlocked });
  return out;
}

export type BarCustomerActionKey = "edit";
export function barCustomerRowActions(canWrite: boolean): RowAction<BarCustomerActionKey>[] {
  return canWrite ? [{ key: "edit", label: "แก้" }] : [];
}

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

export type LabUseActionKey = "delete";
/** รายการใช้ของห้องทดลอง: ลบ — เหตุผลที่ลบไม่ได้มาจาก `deleteBlock()` (lib/bar/lab) */
export function labUseRowActions(block: string | null): RowAction<LabUseActionKey>[] {
  return [{ key: "delete", label: "ลบ", tone: "danger", reason: block && `ลบไม่ได้ — ${block}` }];
}

/**
 * lib/sales/rowActions — ปุ่มต่อ 1 รายการของหน้าขาย (D244 รอบ 2)
 *
 * ★ ที่เดียวที่ตัดสินว่า "คนนี้ กดอะไรกับออเดอร์ใบนี้ได้" — ตารางจอคอม · หน้าการ์ด · ปุ่มหลังการปัด · ปุ่ม ⋮ วาดจากลิสต์นี้
 *   · ไม่มีสิทธิ์ทำรายการขาย (`sales.write`) = เหลือแค่ปุ่มพิมพ์
 *   · ปุ่มระดับหัวหน้า (`sales.config`): พนักงานขายเห็นเป็นปุ่มเทา + ประโยค (`managerButtons.ts` · D235)
 * 🚨 ด่านจริงคือ RPC ฝั่ง DB (เช็ค cap + สถานะซ้ำ) — ที่นี่คือจอ
 */
import { swipeKeys, type RowAction } from "@/lib/shared/rowAction";
import { managerButtonState, managerOnlyText, type ManagerButton } from "./managerButtons";
import { hasReceivedPayment } from "./payments";
import { REVIVE_BUTTON } from "./reviveOrder";

export type OrderActionRow = {
  status: string;
  outstandingBalance: number;
  netPayable: number;
  grandTotal: number;
  hasVoidedPayment?: boolean;
  /** แผนงวด — มีสักงวด = ออเดอร์แบ่งชำระ */
  installments?: readonly unknown[];
};
export type OrderActionKey =
  | "invoiceFull" | "sendCredit" | "edit"
  | "depositSend" | "fullSend" | "voidDeposit"
  | "printFirst" | "payBalance" | "payLater" | "printClosed" | "printCancelled"
  | "creditNotes" | "revive" | "creditNote" | "payments" | "cancel" | "printQuotation";

export type OrderRowAction = RowAction<OrderActionKey> & {
  /** งานขั้นถัดไปของออเดอร์ — บนมือถือต้องอยู่บนหน้าการ์ด ห้ามซ่อนหลังการปัด */
  step?: boolean;
  /** ปุ่มระดับหัวหน้าฝ่ายขาย (ใช้รวมประโยคเหตุผลบรรทัดเดียวบนจอคอม) */
  manager?: ManagerButton;
};

const VOID = "ยกเลิก";
export const hasPlan = (o: Pick<OrderActionRow, "installments">) => Boolean(o.installments?.length);

/**
 * ปุ่ม "แก้/ยกเลิกการรับเงิน" (D144/D230) — มีการรับเงินอยู่ หรือมีครั้งที่ยกเลิกไปแล้ว (เปิดกล่องเพื่อพิมพ์ใบที่ยกเลิกพร้อมตรา)
 * ★ ออเดอร์ที่ยกเลิกทั้งใบไม่โชว์ — บิลทุกใบถูกยกเลิก แก้วิธีชำระไม่ได้ (fn_sales_edit_payment) · ใบของออเดอร์ใช้ "พิมพ์ใบที่ยกเลิก"
 */
export function canOpenPayments(o: OrderActionRow): boolean {
  return hasReceivedPayment(o) || (Boolean(o.hasVoidedPayment) && o.status !== VOID);
}

export type OrderActionCtx = {
  canWrite: boolean;
  /** sales.config — หัวหน้าฝ่ายขายขึ้นไป */
  canConfig: boolean;
  /** กิจการจด VAT ไหม (ไม่จด = ไม่มีใบกำกับให้ลดหนี้) */
  isVat: boolean;
  /** ใบลดหนี้ทุกใบของออเดอร์ รวมใบที่ยกเลิก (D159/D160/D232) */
  creditNotes?: readonly { voided: boolean }[];
};

/**
 * ปุ่มของออเดอร์ 1 ใบ — เรียงตามที่ขึ้นบนแถวจอคอม
 * ★ D147 — ออเดอร์แบ่งงวด (`hasPlan`): ปุ่มรับเงิน/ส่งคลัง/ใบแจ้งหนี้แบบเดิมใช้ไม่ได้ (server ปฏิเสธ planActionError)
 *   ปุ่มเหล่านั้นอยู่ในตารางงวด (PlanPanel) · ที่นี่เหลือแก้ไข · ใบลดหนี้ · การรับเงิน · ยกเลิก
 */
export function orderRowActions(o: OrderActionRow, c: OrderActionCtx): OrderRowAction[] {
  const out: OrderRowAction[] = [];
  const plan = hasPlan(o);
  const is = (s: string) => o.status === s;
  /** ขั้นรับเงิน/ส่งของแบบไม่แบ่งงวด */
  const w = c.canWrite && !plan;
  const mgr = (key: OrderActionKey, manager: ManagerButton, label: string, relevant: boolean, tone?: "danger") => {
    const st = managerButtonState({ canConfig: c.canConfig, canWrite: c.canWrite, relevant });
    if (st !== "hidden") out.push({ key, label, tone, manager, reason: st === "grey" ? managerOnlyText([manager]) : null });
  };

  if (w && is("รอคอนเฟิร์ม")) {
    out.push({ key: "invoiceFull", label: "ใบแจ้งหนี้ (เต็ม)", tone: "primary", step: true });
    out.push({ key: "sendCredit", label: "ส่งคลัง (เครดิต)", step: true });
  }
  if (c.canWrite && is("รอคอนเฟิร์ม")) out.push({ key: "edit", label: "แก้ไข" });
  if (w && is("รอชำระมัดจำ")) {
    out.push({ key: "depositSend", label: "รับมัดจำ & ส่งคลัง", tone: "primary", step: true });
    out.push({ key: "fullSend", label: "รับเต็ม & ส่งคลัง", step: true });
  }
  mgr("voidDeposit", "voidDeposit", "ยกเลิกใบแจ้งหนี้มัดจำ", w && is("รอชำระมัดจำ"), "danger");
  if (!plan && !is("รอคอนเฟิร์ม") && !is(VOID)) out.push({ key: "printFirst", label: "พิมพ์ชุดแรก" });
  if (w && is("รอชำระเงิน (จ่ายเต็ม)")) out.push({ key: "fullSend", label: "รับเต็ม & ส่งคลัง", tone: "primary", step: true });
  if (w && is("ส่งของแล้วรอชำระยอดค้าง")) out.push({ key: "payBalance", label: "รับยอดค้าง", tone: "primary", step: true });
  if (w && o.status.includes("ส่งของแล้วรอชำระเงิน")) out.push({ key: "payLater", label: "รับเต็มจำนวน", tone: "primary", step: true });
  if (!plan && is("ปิดการขาย")) out.push({ key: "printClosed", label: "พิมพ์ใบกำกับฯ" });
  // D159 — ยกเลิกแบบออกใบลดหนี้: ใบกำกับเดิมยังใช้ได้ (ไม่ใช่ใบที่ยกเลิก) → พิมพ์ใบลดหนี้แทน
  if (is(VOID) && !c.creditNotes?.some((n) => !n.voided)) out.push({ key: "printCancelled", label: "พิมพ์ใบที่ยกเลิก" });
  const cn = c.creditNotes?.length ?? 0;
  if (cn) out.push({ key: "creditNotes", label: `ใบลดหนี้${cn > 1 ? ` (${cn})` : ""}` });
  mgr("revive", "revive", REVIVE_BUTTON, is(VOID));
  mgr("creditNote", "creditNote", "ออกใบลดหนี้", c.isVat && is("ปิดการขาย"));
  mgr("payments", "payments", "แก้/ยกเลิกการรับเงิน", canOpenPayments(o));
  mgr("cancel", "cancel", VOID, !is(VOID), "danger");
  out.push({ key: "printQuotation", label: "พิมพ์ใบเสนอราคา" });
  return out;
}

/** ประโยคเดียวท้ายแถวจอคอม รวมทุกปุ่มที่เทาเพราะไม่ใช่หัวหน้า · ไม่มี = null (D235) */
export function orderManagerNote(actions: readonly OrderRowAction[]): string | null {
  return managerOnlyText(actions.flatMap((a) => (a.reason && a.manager ? [a.manager] : [])));
}

/** ปุ่มหลังการปัดของการ์ดออเดอร์ — งานขั้นถัดไปอยู่บนหน้าการ์ดแล้ว จึงไม่กินที่ตรงนี้ · ที่เหลืออยู่ใน ⋮ */
export const orderSwipeKeys = (actions: readonly OrderRowAction[]) =>
  swipeKeys<OrderActionKey>(
    actions,
    ["edit", "printFirst", "printClosed", "printCancelled", "creditNotes", "revive", "creditNote", "payments", "printQuotation"],
    "cancel",
  );

/** ปัดขวาบนมือถือ = แผ่นเอกสารทุกใบของออเดอร์ (D251) — แค่เปิดแผ่น ไม่เขียนข้อมูล */
export const ORDER_LEAD = "docs";

export type SaleMenuActionKey = "edit" | "delete";
/** เมนูขาย: แก้ · ลบ — ทั้งแท็บเป็นของ `sales.config` (`lib/shared/tabs` + ด่านใน action) */
export function saleMenuRowActions(canConfig: boolean): RowAction<SaleMenuActionKey>[] {
  if (!canConfig) return [];
  return [{ key: "edit", label: "แก้ไข" }, { key: "delete", label: "ลบ", tone: "danger" }];
}

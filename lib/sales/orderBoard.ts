/**
 * lib/sales/orderBoard — หน้าออเดอร์บนมือถือ (D251): กลุ่มงาน · ปุ่มขั้นถัดไป · เส้นเวลา · เกินกำหนด
 *
 * ★ ไม่มีสถานะใหม่ ไม่คิดยอดใหม่ — จัดกลุ่มจาก `status` ที่ DB เก็บ และโชว์ยอดที่บันทึกไว้แล้ว
 * ★ สิทธิ์ยังตัดสินที่ `rowActions.ts` ที่เดียว: ปุ่มขั้นถัดไปต้องเป็นปุ่มที่อยู่ในลิสต์นั้น (หรือปุ่มเดียวกับแผนงวด)
 */
import { STATUS_AWAIT_DEPOSIT } from "./orders";
import { nextUnpaid, type Installment } from "./installments";
import { hasPlan, type OrderActionKey, type OrderRowAction } from "./rowActions";

export type BoardOrder = {
  quNo: string; orderNo: string; customerName: string; createdOn: string; status: string;
  netPayable: number; grandTotal: number; outstandingBalance: number; deposit: number;
  dueDate: string; depDueDate: string; depInvNo: string; depInvDate: string; invNo: string; docDate1: string;
  installments?: Installment[];
};

export type OrderGroup = "wait" | "money" | "ship" | "owe" | "done" | "void";
export const GROUP_LABEL: Record<OrderGroup, string> = {
  wait: "รอลูกค้าตกลง",
  money: "รอรับเงิน",
  ship: "รอส่งของ",
  owe: "ส่งแล้ว รอรับเงิน",
  done: "ปิดการขาย",
  void: "ยกเลิก",
};
/** งานที่ยังค้าง เรียงตามทางเดินของออเดอร์ */
export const OPEN_GROUPS: readonly OrderGroup[] = ["wait", "money", "ship", "owe"];
const END_GROUPS: readonly OrderGroup[] = ["done", "void"];

/** ชิป "ปิด / ยกเลิก" ใช้คำเดียวกับแท็บบนจอคอม — ประโยคในกล่องยกเลิกชี้มาที่คำนี้ (`CANCEL_ORDER_DETAIL`) */
export type OrderChip = "todo" | "wait" | "money" | "ship" | "owe" | "end";
export const CHIP_LABEL: Record<OrderChip, string> = {
  todo: "ต้องทำ",
  wait: "รอตกลง",
  money: "รอเงิน",
  ship: "รอส่ง",
  owe: "ส่งแล้วยังไม่จ่าย",
  end: "ปิด / ยกเลิก",
};

export function orderGroup(o: Pick<BoardOrder, "status" | "installments">): OrderGroup {
  if (o.status === "ยกเลิก") return "void";
  if (o.status === "ปิดการขาย") return "done";
  if (o.status === "รอคลังจัดส่ง") return "ship";
  if (o.status.startsWith("ส่งของแล้ว")) return "owe";
  // ออกใบแจ้งหนี้งวดแล้ว = ลูกค้าตกลงแล้ว รอเงินอยู่ (สถานะใน DB ยังเป็น "รอคอนเฟิร์ม" จนกว่าจะรับงวดแรก)
  if (o.status === "รอคอนเฟิร์ม" && !o.installments?.some((i) => i.invNo || i.paid)) return "wait";
  return "money";
}
export const isOpenOrder = (o: Pick<BoardOrder, "status">) => o.status !== "ปิดการขาย" && o.status !== "ยกเลิก";

/** ช่องค้นออเดอร์ (จอคอม + มือถือ) */
export function matchOrder(o: Pick<BoardOrder, "quNo" | "orderNo" | "customerName">, q: string): boolean {
  return !q || (o.quNo + o.orderNo + o.customerName).toLowerCase().includes(q.toLowerCase());
}

/** จัดกลุ่มตามทางเดิน (กลุ่มว่างไม่ขึ้น) · `owe` = ยอดค้างที่บันทึกไว้รวมกัน (กลุ่มที่จบแล้วไม่มี) */
export function groupOrders<T extends BoardOrder>(orders: readonly T[]): { group: OrderGroup; label: string; owe: number; orders: T[] }[] {
  return [...OPEN_GROUPS, ...END_GROUPS].flatMap((group) => {
    const list = orders.filter((o) => orderGroup(o) === group);
    if (!list.length) return [];
    const owe = isOpenOrder(list[0]) ? list.reduce((s, o) => s + Math.round(o.outstandingBalance * 100), 0) / 100 : 0;
    return [{ group, label: GROUP_LABEL[group], owe, orders: list }];
  });
}

export function orderChips(open: readonly BoardOrder[], ended: number): { value: OrderChip; label: string; n: number }[] {
  const n = (g: OrderGroup) => open.filter((o) => orderGroup(o) === g).length;
  const chip = (value: OrderChip, count: number) => ({ value, label: CHIP_LABEL[value], n: count });
  return [chip("todo", open.length), chip("wait", n("wait")), chip("money", n("money")), chip("ship", n("ship")), chip("owe", n("owe")), chip("end", ended)];
}

// ── เกินกำหนด ─────────────────────────────────────────────

/**
 * วันครบกำหนดของเงินก้อนถัดไป ("" = ไม่มีวันครบกำหนด ⇒ ไม่มีทางเกินกำหนด)
 * แบ่งงวด = ของงวดถัดไป (มีวันที่ก็ต่อเมื่อออกใบแจ้งหนี้งวดแล้ว) · มัดจำเดิม = ของใบแจ้งหนี้มัดจำ · นอกนั้น = ของออเดอร์
 */
export function orderDueISO(o: Pick<BoardOrder, "status" | "outstandingBalance" | "dueDate" | "depDueDate" | "installments">): string {
  if (!isOpenOrder(o) || !(o.outstandingBalance > 0)) return "";
  if (o.installments?.length) return nextUnpaid(o.installments)?.dueDate ?? "";
  return (o.status === STATUS_AWAIT_DEPOSIT ? o.depDueDate : o.dueDate) || "";
}

const DAY = 86_400_000;
/** เกินกำหนดมากี่วัน (ครบกำหนดวันนี้ = 0 = ยังไม่เกิน) */
export function overdueDays(o: Parameters<typeof orderDueISO>[0], today: string): number {
  const due = orderDueISO(o).slice(0, 10);
  if (!due) return 0;
  const n = Math.round((Date.parse(today) - Date.parse(due)) / DAY);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// ── ปุ่มขั้นถัดไป ─────────────────────────────────────────────

export type OrderStep = {
  /** งานที่กดแล้วทำ — ปุ่มใน `rowActions` · รับงวดถัดไป (แผนงวด) · ไปแท็บคลัง */
  key: OrderActionKey | "receive" | "warehouse";
  label: string;
  /** ยอดที่จะรับ (ค่าที่บันทึกไว้ — ตัวเดียวกับที่กล่องรับเงินตั้งให้) */
  amount?: number;
};

const STEP_TEXT: Partial<Record<OrderActionKey, string>> = {
  invoiceFull: "ลูกค้าตกลง → ออกใบแจ้งหนี้",
  sendCredit: "ลูกค้าตกลง → ส่งคลัง (เครดิต)",
};

/**
 * งานขั้นถัดไปของออเดอร์ (การ์ดโชว์ตัวแรกตัวเดียว · แผ่นออเดอร์โชว์ครบ) — ว่าง = ไม่มีอะไรต้องทำ/ไม่มีสิทธิ์
 * · `credit` = ลูกค้ามีเครดิตเทอม: ทางที่ใช้จริงคือส่งก่อนเก็บทีหลัง จึงขึ้นก่อน (อีกทางยังกดได้ในแผ่นและ ⋮)
 */
export function orderSteps(o: BoardOrder, acts: readonly OrderRowAction[], c: { canWrite: boolean; credit: boolean }): OrderStep[] {
  if (!c.canWrite || !isOpenOrder(o)) return [];
  const out: OrderStep[] = [];
  if (o.status === "รอคลังจัดส่ง") out.push({ key: "warehouse", label: "ไปจัดของที่คลัง" });
  if (hasPlan(o)) {
    const next = nextUnpaid(o.installments ?? []);
    if (next) out.push({ key: "receive", label: `รับงวดที่ ${next.seq}/${o.installments!.length}`, amount: next.amount });
    return out;
  }
  const net = o.netPayable || o.grandTotal;
  const amount: Partial<Record<OrderActionKey, number>> = { fullSend: net, payBalance: o.outstandingBalance, payLater: o.outstandingBalance };
  const steps = acts.filter((a) => a.step && !a.reason);
  if (c.credit) steps.sort((a, b) => Number(b.key === "sendCredit") - Number(a.key === "sendCredit"));
  return [...out, ...steps.map((a) => ({ key: a.key, label: STEP_TEXT[a.key] ?? a.label, amount: amount[a.key] }))];
}

// ── เส้นเวลา ─────────────────────────────────────────────

export type TimelineStep = { label: string; note?: string; state: "done" | "now" | "todo" | "void" };

/** ออเดอร์เดินมาถึงไหนแล้ว — อ่านจากสถานะ + เลขเอกสารที่มีจริง (กติกาทางเดินเดียวกับปุ่มพิมพ์: `orderDocs.ts`) */
export function orderTimeline(o: BoardOrder, c: { money: (n: number) => string; date: (iso: string) => string }): TimelineStep[] {
  const g = orderGroup(o);
  const steps: { label: string; note?: string; done: boolean }[] = [{ label: "เสนอราคา", note: c.date(o.createdOn), done: true }];
  if (g === "void") return [{ label: "เสนอราคา", note: c.date(o.createdOn), state: "done" }, { label: "ยกเลิก", state: "void" }];
  const shipped = g === "owe" || g === "done";
  const ship = { label: "ส่งของ", note: g === "ship" ? "รอคลังจัดของ" : undefined, done: shipped };
  const net = o.netPayable || o.grandTotal;
  steps.push({ label: "ลูกค้าตกลง", note: o.invNo ? `ใบแจ้งหนี้ ${o.invNo}` : undefined, done: g !== "wait" });

  if (o.installments?.length) {
    const plan = [...o.installments].sort((a, b) => a.seq - b.seq);
    // ส่งของหลังงวดที่เป็นจุดส่งของ · ไม่มีจุดส่งของ = หลังรับครบ
    const shipAt = plan.find((i) => i.shipPoint)?.seq ?? plan[plan.length - 1].seq;
    for (const i of plan) {
      steps.push({ label: `รับงวดที่ ${i.seq}${i.label ? ` ${i.label}` : ""}`, note: c.money(i.amount), done: i.paid });
      if (i.seq === shipAt) steps.push(ship);
    }
  } else if (g === "wait") {
    steps.push({ label: "ส่งของและรับเงิน", note: c.money(net), done: false });
  } else if (o.status === STATUS_AWAIT_DEPOSIT || o.deposit > 0) {
    steps.push({ label: "รับมัดจำ", note: o.deposit > 0 ? c.money(o.deposit) : undefined, done: o.deposit > 0 }, ship);
    steps.push({ label: "รับยอดที่เหลือ", note: o.outstandingBalance > 0 && o.deposit > 0 ? c.money(o.outstandingBalance) : undefined, done: g === "done" });
  } else if (!o.dueDate) {
    steps.push({ label: "รับเงิน", note: c.money(net), done: o.status !== "รอชำระเงิน (จ่ายเต็ม)" }, ship);
  } else {
    steps.push(ship, { label: "รับเงิน", note: c.money(net), done: g === "done" });
  }
  steps.push({ label: "ปิดการขาย", done: g === "done" });
  const now = steps.findIndex((s) => !s.done);
  return steps.map((s, i) => ({ label: s.label, note: s.note, state: s.done ? "done" : i === now ? "now" : "todo" }));
}

/** แถบงวดบนการ์ด (รับแล้ว · งวดถัดไป · ยังไม่ถึง) */
export const planProgress = (plan: readonly Installment[]) => {
  const list = [...plan].sort((a, b) => a.seq - b.seq);
  const next = nextUnpaid(list);
  return { paid: list.filter((i) => i.paid).length, total: list.length, marks: list.map((i) => (i.paid ? "paid" : i.seq === next?.seq ? "next" : "later") as "paid" | "next" | "later") };
};

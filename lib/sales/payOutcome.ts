/**
 * lib/sales/payOutcome — "กดบันทึกแล้วจะเกิดอะไรต่อ" ใต้กล่องรับเงิน/ออกเอกสารบนมือถือ (D251)
 *
 * ★ เทสไล่เทียบกับ `processOrder` จริงทุกงาน (payOutcome.test) — ประโยคห้ามสัญญาสิ่งที่ระบบไม่ทำ
 */
import type { OrderAction } from "./orders";
import { statusAfterInstallment } from "./installments";

export function payOutcome(
  action: OrderAction,
  o: { status: string; outstandingBalance: number; invNo?: string },
  c: { isVat: boolean; amount: number; shipPoint?: boolean },
): string {
  const receipt = c.isVat ? "ใบกำกับภาษี/ใบเสร็จ" : "ใบเสร็จ";
  switch (action) {
    case "ISSUE_INVOICE_FULL": return "ออกใบแจ้งหนี้ให้ลูกค้าก่อน · รับเงินแล้วค่อยส่งเข้าคลัง";
    case "ISSUE_INVOICE_DEPOSIT": return "ออกใบแจ้งหนี้ค่ามัดจำ · ยังไม่ลงรับเงิน";
    case "SEND_TO_WH": return "ออกใบแจ้งหนี้/ใบส่งสินค้า และส่งเข้าคลังให้จัดของ · เก็บเงินทีหลัง";
    case "SHIP_PLAN": return "ออกใบแจ้งหนี้/ใบส่งสินค้า และส่งเข้าคลังให้จัดของ";
    case "DEPOSIT_AND_SEND": case "FULL_PAYMENT_AND_SEND": return `ออก${receipt} และส่งเข้าคลังให้จัดของต่อทันที`;
    case "PAY_BALANCE": case "FULL_PAYMENT_LATER": return `ออก${receipt} และปิดการขายให้`;
    case "RECEIVE_INSTALLMENT": {
      const next = statusAfterInstallment(o.status, Boolean(c.shipPoint), Math.round((o.outstandingBalance - c.amount) * 100) / 100);
      return `ออก${receipt}ของงวดนี้${next.ship ? " และส่งเข้าคลังให้จัดของ" : next.status === "ปิดการขาย" ? " และปิดการขายให้" : ""}`;
    }
  }
}

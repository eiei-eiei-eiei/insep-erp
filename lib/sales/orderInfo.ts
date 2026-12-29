/**
 * lib/sales/orderInfo — หัวข้อในแผ่นรายละเอียดออเดอร์บนมือถือ (D244 รอบ 2)
 *
 * ★ แสดงค่าที่บันทึกไว้อย่างเดียว ไม่คิดยอดใหม่ · ช่องที่ไม่มีค่า = ไม่แสดง (ไม่ขึ้น "-" เต็มจอ)
 * ★ ราคาในออเดอร์เก็บแบบรวม VAT (`item.price`) — บอกบนจอทุกครั้งเมื่อออเดอร์มี VAT (ตาราง ≠ ยอดก่อน VAT ด้านล่าง)
 */
export type OrderInfoRow = { k: string; v: string; /** ข้อความยาว — กินเต็มแถว */ wide?: boolean };

export type OrderInfoOrder = {
  orderNo: string; createdOn: string; customerName: string; saleName: string; category: string; remarks: string;
  subTotal: number; subDiscount: number; vatAmount: number; grandTotal: number;
  whtPercent: number; whtAmount: number; netPayable: number; outstandingBalance: number;
  invNo: string; taxNo1: string; taxNo2: string; rcptNo1: string; rcptNo2: string; depInvNo: string; dueDate: string;
};
type Ctx = { money: (n: number) => string; date: (iso: string | null | undefined) => string };

/** เลขเอกสารที่ออกแล้ว + วันสำคัญ */
export function orderInfoRows(o: OrderInfoOrder, c: Ctx): OrderInfoRow[] {
  const all: OrderInfoRow[] = [
    { k: "วันที่", v: c.date(o.createdOn) },
    { k: "เลขออเดอร์", v: o.orderNo },
    { k: "ครบกำหนด", v: o.dueDate ? c.date(o.dueDate) : "" },
    { k: "ใบแจ้งหนี้มัดจำ", v: o.depInvNo },
    { k: "ใบแจ้งหนี้", v: o.invNo },
    { k: "ใบกำกับภาษี", v: [o.taxNo1, o.taxNo2].filter(Boolean).join(" · ") },
    { k: "ใบเสร็จ", v: [o.rcptNo1, o.rcptNo2].filter(Boolean).join(" · ") },
    { k: "ผู้ขาย", v: o.saleName },
    { k: "ประเภทรายได้", v: o.category },
    { k: "หมายเหตุ", v: o.remarks, wide: true },
  ];
  return all.map((r) => ({ ...r, v: String(r.v ?? "").trim() })).filter((r) => r.v && r.v !== "-");
}

/** สรุปยอดของออเดอร์ ต่อกันลงมาถึงยอดสุทธิ + ค้างชำระ · `strong` = บรรทัดที่ต้องเห็นก่อน */
export function orderMoneyRows(o: OrderInfoOrder, money: Ctx["money"]): { k: string; v: string; strong?: boolean; due?: boolean }[] {
  const vat = o.vatAmount > 0;
  const discount = Math.round((o.subTotal - o.subDiscount) * 100) / 100;
  const out: { k: string; v: string; strong?: boolean; due?: boolean }[] = [];
  if (vat || discount > 0) out.push({ k: vat ? "ยอดก่อน VAT" : "ยอดสินค้า", v: money(o.subTotal) });
  if (discount > 0) out.push({ k: vat ? "ส่วนลด (ก่อน VAT)" : "ส่วนลด", v: `−${money(discount)}` });
  if (vat) out.push({ k: "VAT", v: money(o.vatAmount) });
  if (o.whtAmount > 0) out.push({ k: "ยอดรวม", v: money(o.grandTotal) }, { k: `หัก ณ ที่จ่าย ${o.whtPercent}%`, v: `−${money(o.whtAmount)}` });
  out.push({ k: "ยอดสุทธิ", v: money(o.netPayable || o.grandTotal), strong: true });
  if (o.outstandingBalance > 0) out.push({ k: "ค้างชำระ", v: money(o.outstandingBalance), strong: true, due: true });
  return out;
}

/**
 * lib/sales/docPromptPay — QR พร้อมเพย์บนใบเสนอราคา / ใบแจ้งหนี้ (D222)
 *
 * ── ตัดสินที่นี่ที่เดียว ─────────────────────────────────────────────────────
 * · เอกสารไหนมี QR · ยอดที่ฝังใน QR · ประโยคใต้ QR — print.ts แค่วาดตามที่ได้ (กติกา D84/D91)
 *
 * ── ยอดที่ฝัง (ผู้ใช้ตัดสิน 2026-12-20) ─────────────────────────────────────
 * · ใบเสนอราคา ไม่แบ่งงวด = ยอดชำระสุทธิ (หลังหัก ณ ที่จ่าย = ยอดที่ลูกค้าโอนจริง)
 * · ใบเสนอราคา แบ่งงวด    = ยอดงวดที่ 1 (ยอดงวดในแผนเป็นยอดโอนจริงหลังหัก ณ ที่จ่ายอยู่แล้ว · D147)
 * · ใบแจ้งหนี้ทุกแบบ       = ยอดค้างชำระของใบนั้น (`outstandingBalance` — ตัวเดียวกับที่ทำให้กล่องเลขบัญชีขึ้น)
 *
 * 🚨 จุดอันตราย (เหมือนบาร์ D96): เลขปลายทางผิด = เงินเข้าบัญชีคนแปลกหน้า ไม่มีอะไรฟ้อง
 *    ⇒ ไม่ตั้ง/เลขใช้ไม่ได้ = **ไม่มี QR** (ห้ามเดาเลข ห้าม fallback ไปเลขของบาร์/กิจการอื่น)
 *    ⇒ หน้าตั้งค่ามี QR ตัวอย่าง 1 บาท ให้สแกนดูชื่อบัญชีปลายทางด้วยตาหนึ่งครั้ง
 * 🚫 ไม่มี QR บน: ใบที่ยกเลิก (ห้ามชวนจ่ายใบที่ยกเลิก) · ใบกำกับภาษี/ใบเสร็จ (รับเงินแล้ว) · ใบลดหนี้
 *    · ใบเสนอราคาที่พิมพ์ซ้ำหลังรับเงินไปแล้ว (QR ยอดเต็ม/งวด 1 บนใบเก่า = ชวนลูกค้าโอนซ้ำ — จ่ายต่อจากนี้ใช้ใบแจ้งหนี้)
 */
import { promptPayPayload, toPromptPayType, type PromptPayTarget } from "@/lib/shared/promptpay";

export type DocQr = {
  /** payload EMVCo ที่ผ่าน CRC แล้ว */
  payload: string;
  /** ยอดที่ฝังใน QR (บาท) */
  amount: number;
  /** บรรทัดใต้ QR บอกว่ายอดนี้คืออะไร */
  caption: string;
};

/** แถว entities → ปลายทางพร้อมเพย์ · ไม่ครบ/ชนิดแปลก = `null` (ไม่มี QR) */
export function promptPayFromEntity(e: { promptpay_type?: string | null; promptpay_id?: string | null } | null | undefined): PromptPayTarget | null {
  const type = toPromptPayType(e?.promptpay_type);
  const id = (e?.promptpay_id ?? "").trim();
  if (!type || !id) return null;
  return { type, id };
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function make(target: PromptPayTarget | null | undefined, amount: number, caption: string): DocQr | null {
  const amt = r2(amount);
  const payload = promptPayPayload({ target, amount: amt });
  return payload ? { payload, amount: amt, caption } : null;
}

/**
 * QR ของใบเสนอราคา
 * @param d.firstInstallment ยอดงวดที่ 1 ของแผน (มีแผน = ส่ง · ไม่มีแผน = ไม่ส่ง/null)
 * @param d.received ยอดที่ออเดอร์รับเงินไปแล้ว (พิมพ์ซ้ำ) — > 0 = ไม่มี QR
 */
export function quotationQr(
  target: PromptPayTarget | null | undefined,
  d: { netPayable: number; grandTotal: number; firstInstallment?: number | null; cancelled?: boolean; received?: number },
): DocQr | null {
  if (d.cancelled) return null;
  if ((Number(d.received) || 0) > 0) return null;
  if (d.firstInstallment != null) return make(target, d.firstInstallment, "สแกนจ่ายงวดที่ 1");
  // ★ แบบเดียวกับ setupDoc: netPayable ว่าง/0 = ไม่มีหัก ณ ที่จ่าย ⇒ ยอดรวมทั้งสิ้น
  const net = Number(d.netPayable) || Number(d.grandTotal);
  return make(target, net, "สแกนจ่ายยอดชำระสุทธิ");
}

/**
 * QR ของเอกสารขายจากออเดอร์ — มีเฉพาะ "ใบแจ้งหนี้" (ไม่ใช่ใบกำกับภาษี) ที่ยังมียอดค้าง
 * ★ เงื่อนไขชนิดเอกสาร = กล่องเลขบัญชีธนาคารของใบแจ้งหนี้ (print.ts bankOrPaymentBox) + ออเดอร์ตอนนี้ยังค้างจริง
 * @param docType ชนิดหลักหลังแยกงวดแล้ว (`invoice-installment` ไม่มี `:k`)
 */
export function invoiceQr(
  target: PromptPayTarget | null | undefined,
  d: {
    docType: string;
    outstandingBalance: number;
    cancelled?: boolean;
    instTag?: string;
    /** ยอดค้างของออเดอร์ **ตอนนี้** (`sales_orders.outstanding_balance`) */
    orderOutstanding: number;
    /** ยอดของใบนี้ถูกรับไปแล้ว (งวดที่ติ๊กรับแล้ว · ใบแจ้งหนี้มัดจำที่รับมัดจำแล้ว) */
    settled?: boolean;
  },
): DocQr | null {
  if (d.cancelled || d.settled) return null;
  if (!isUnpaidInvoice(d.docType, d.outstandingBalance)) return null;
  // 🐛 เจอตอนเทสเบราว์เซอร์ (2026-12-20): ใบแจ้งหนี้ตอนส่งเครดิต พิมพ์ซ้ำหลังลูกค้าจ่ายครบแล้ว
  //    ตัวเลขบนใบ = ยอดวันที่ออก (ถูก · D156) แต่ QR ยอดนั้นชวนโอนซ้ำ
  //    ⇒ QR ขึ้นเฉพาะเมื่อออเดอร์ตอนนี้ยังค้าง **อย่างน้อยเท่ายอดของใบ** (รับไปบางส่วนแล้ว = ไม่มี QR — ยอดบนใบไม่ใช่ยอดที่ต้องโอนแล้ว)
  if (!(Number(d.orderOutstanding) > 0) || r2(d.outstandingBalance) > r2(d.orderOutstanding) + 0.005) return null;
  return make(target, d.outstandingBalance, d.instTag ? `สแกนจ่าย${d.instTag}` : "สแกนจ่ายยอดค้างชำระ");
}

/**
 * ยอดที่ออเดอร์รับเงินไปแล้ว — ใช้ตัดสินว่าใบเสนอราคาที่พิมพ์ซ้ำยังควรมี QR ไหม
 * 🐛 เจอตอนเทสเบราว์เซอร์ (2026-12-20): ออเดอร์**จ่ายเต็ม**ไม่เขียนช่อง `deposit` (คงเป็น 0)
 *    นับแค่ deposit ⇒ ใบเสนอราคาของออเดอร์ที่จ่ายครบแล้วยังมี QR ยอดเต็ม = ชวนลูกค้าโอนซ้ำ
 * ★ ใช้ค่ามากของ (มัดจำ/งวดที่รับแล้ว, ยอดสุทธิ − ยอดค้าง) — ไม่แน่ใจ = นับว่ารับแล้ว = ไม่มี QR (ทางที่ปลอดภัย)
 */
export function receivedOf(o: { deposit: number; netPayable: number; grandTotal: number; outstandingBalance: number }): number {
  const net = Number(o.netPayable) || Number(o.grandTotal);
  return r2(Math.max(Number(o.deposit) || 0, net - (Number(o.outstandingBalance) || 0)));
}

/** ใบแจ้งหนี้ (ไม่ใช่ใบกำกับภาษี) ที่ยังมียอดค้าง — ใบที่ควรมีช่องทางจ่ายเงิน */
export function isUnpaidInvoice(docType: string, outstandingBalance: number): boolean {
  return docType.includes("invoice") && !docType.includes("tax-") && Number(outstandingBalance) > 0;
}

/** เลขพร้อมเพย์ที่พิมพ์ใต้ QR — ให้ลูกค้าเทียบกับชื่อบัญชีในแอปธนาคาร (โชว์ตามที่กรอก ตัดช่องว่างหัวท้าย) */
export function promptPayIdLabel(target: PromptPayTarget): string {
  return `พร้อมเพย์ ${target.id.trim()}`;
}

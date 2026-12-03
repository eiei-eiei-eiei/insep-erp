/**
 * บรรทัดหัวของบิลในคิว "รอออก 50ทวิ" (D198)
 *
 * 🪤 เดิมต่อสตริงตรง ๆ `วันที่ · <ชื่อคู่ค้า> · หมวด · …` → บิลที่ไม่มีคู่ค้า/ไม่มีหมวดขึ้น `· ·` ติดกัน
 * ★ บิลไม่มีคู่ค้า **ต้องเตือนบนจอ** ไม่ใช่ซ่อนช่องว่างเฉย ๆ — ใบ 50ทวิ ที่ออกจากบิลนี้จะไม่มีชื่อผู้ถูกหักภาษี
 *   (เอกสารยื่นสรรพากร) · แก้ที่หน้าแก้บิลก่อนออก
 */
export const WHT_QUEUE_NO_CONTACT = "ไม่ได้ระบุคู่ค้า";
export const WHT_QUEUE_NO_CONTACT_HINT =
  "ใบ 50ทวิ จะไม่มีชื่อ/เลขผู้เสียภาษีของผู้ถูกหัก — ใส่คู่ค้าที่หน้าแก้บิลก่อนออก";

export type WhtQueueHead = {
  /** ชื่อคู่ค้า (ตัดช่องว่างแล้ว) · "" = ไม่มี */
  contact: string;
  /** ข้อความต่อท้ายชื่อ คั่นด้วย " · " เฉพาะส่วนที่มีค่า (หมวด · ยอดที่จ่าย · ภาษี) */
  rest: string;
  /** ไม่มีคู่ค้า → จอต้องขึ้นคำเตือน */
  noContact: boolean;
};

export function whtQueueHead(
  p: { contactName?: string | null; category?: string | null },
  amountText: string,
  whtText: string,
): WhtQueueHead {
  const contact = (p.contactName ?? "").trim();
  const rest = [(p.category ?? "").trim(), `ยอดที่จ่าย ${amountText}`, `ภาษี ${whtText}`]
    .filter((s) => s !== "")
    .join(" · ");
  return { contact, rest, noContact: contact === "" };
}

/**
 * lib/bar/promptpay — ของบาร์ที่ต่อจากตัวสร้าง QR พร้อมเพย์กลาง (lib/shared/promptpay · D96 → D222)
 *
 * ★ ตัวสร้าง payload / CRC / ตรวจเลข อยู่ที่ lib/shared/promptpay ที่เดียว (เอกสารขายใช้ตัวเดียวกัน)
 *   ไฟล์นี้เหลือแค่ประโยคชี้ทาง "ไปตั้งที่บาร์" ซึ่งเป็นเรื่องของบาร์เท่านั้น
 */
import { promptPayError as sharedPromptPayError, type PromptPayTarget } from "@/lib/shared/promptpay";

export * from "@/lib/shared/promptpay";

/**
 * คำชี้ทางว่าไปตั้งเลขพร้อมเพย์ของบาร์ได้ที่ไหน
 *
 * 🚨 **ต่อท้ายเฉพาะหน้าจอที่ไม่ใช่หน้าตั้งค่า** — ขึ้นคำว่า *"ไปตั้งที่ ตั้งค่าบาร์"*
 *    บนหน้าตั้งค่าบาร์เอง คือการบอกให้ผู้ใช้เดินไปยังที่ที่เขายืนอยู่แล้ว
 *    (ตระกูล D91/0059: ตรรกะถูก แต่ประโยคที่ผู้ใช้อ่านแล้วสรุปผิด)
 * ★ ประโยคยังอยู่ใน lib ที่เดียว — หน้าจอไม่แต่งประโยคเอง
 */
export const PROMPTPAY_WHERE = "ไปตั้งที่ แท็บตั้งค่า ของบาร์";

/**
 * เหตุผลที่สร้าง QR ของบาร์ไม่ได้ — `null` = ใช้ได้
 * @param opts.showWhere ต่อท้ายคำชี้ทางไปหน้าตั้งค่าบาร์ — **ปริยายไม่ต่อ**
 *        หน้าตั้งค่าบาร์ไม่ต้องส่ง · หน้าขาย/หน้าอื่นส่ง `true`
 */
export function promptPayError(
  target: PromptPayTarget | null | undefined,
  opts: { showWhere?: boolean } = {},
): string | null {
  return sharedPromptPayError(target, { where: opts.showWhere ? PROMPTPAY_WHERE : undefined });
}

/**
 * lib/shared/qrSvg — payload → SVG ของ QR แบบ **ไม่ต้อง await** (D222)
 *
 * ★ ใช้ในเอกสารขาย A4 ที่ประกอบ HTML แบบ sync (quotationHtml / salesDocsHtml — เทสอ่าน HTML ตรง ๆ)
 *   บาร์ยังใช้ `qrSvg()` แบบ dynamic import ใน lib/bar/print80 (หน้าขายบาร์โหลดเร็วกว่า)
 * 🪤 import แบบ static ⇒ ไฟล์นี้ต้องถูกดึงเฉพาะจากโค้ดพิมพ์เอกสารขาย ห้ามดึงเข้า layout/หน้าที่ทุกคนเปิด (D61/D82)
 * ค่าเดียวกับบาร์: ระดับกู้คืน 'M' · ขอบ 4 โมดูล (quiet zone ตามสเปก — ขาดแล้วสแกนไม่ติด)
 */
import qrcode from "qrcode-generator";

export function qrSvgSync(payload: string): string {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}

/**
 * โลโก้บนหัวเอกสารขาย (D208) — ตำแหน่ง + ขนาด ต่อกิจการ (entities.doc_logo_position / doc_logo_size · 0128)
 *
 * หลัก "กรอบกำหนดขอบเขต": แต่ละตำแหน่ง × ขนาด มีความสูงสุด/กว้างสุด (มม.) · รูปย่อตามสัดส่วนจนชนขอบด้านใดก่อน
 *   ไม่ตัด ไม่ยืด (object-fit: contain) ⇒ แนวนอนชนขอบกว้าง · จัตุรัส/วงกลมชนขอบสูง · แนวตั้งผอม (เตือนตอนอัป)
 * ★ ชุดปิด ไม่ใช่ตัวเลขอิสระ — ทุกขนาดต้องไม่ชนหัวขวา (ชื่อเอกสาร + ต้นฉบับ/สำเนา) และไม่ดันเอกสารล้น A4
 * 🚨 ไม่มีโลโก้ หรือ "ไม่แสดง" = หัวเอกสารต้องเหมือนเดิม **ทุกตัวอักษร** (golden S20 · salesDocHtml.test)
 */

export const DOC_LOGO_POSITIONS = ["left", "above", "none"] as const;
export type DocLogoPosition = (typeof DOC_LOGO_POSITIONS)[number];
export const DOC_LOGO_SIZES = ["s", "m", "l"] as const;
export type DocLogoSize = (typeof DOC_LOGO_SIZES)[number];

export const DOC_LOGO_POSITION_LABEL: Record<DocLogoPosition, string> = {
  left: "ซ้ายของชื่อบริษัท",
  above: "เหนือชื่อบริษัท",
  none: "ไม่แสดงบนเอกสาร",
};
export const DOC_LOGO_SIZE_LABEL: Record<DocLogoSize, string> = { s: "เล็ก", m: "กลาง", l: "ใหญ่" };

/** กรอบ (มม.) — h = สูงสุด · w = กว้างสุด · ค่าเริ่มต้น = left / m */
export const DOC_LOGO_BOX: Record<Exclude<DocLogoPosition, "none">, Record<DocLogoSize, { h: number; w: number }>> = {
  // ซ้ายของชื่อ: ช่องซ้ายของหัวกระดาษกว้าง ~95 มม. ⇒ เพดานกว้างต้องเหลือที่ให้ชื่อบริษัทพอ
  left: { s: { h: 12, w: 30 }, m: { h: 18, w: 45 }, l: { h: 24, w: 55 } },
  above: { s: { h: 14, w: 50 }, m: { h: 20, w: 70 }, l: { h: 28, w: 90 } },
};

export const DEFAULT_DOC_LOGO_POSITION: DocLogoPosition = "left";
export const DEFAULT_DOC_LOGO_SIZE: DocLogoSize = "m";

/** ค่าจาก DB/ฟอร์ม → ชุดปิด · ไม่รู้จัก = ค่าเริ่มต้น (CHECK ใน 0128 กันค่าเสียลง DB อีกชั้น) */
export function toDocLogoPosition(v: unknown): DocLogoPosition {
  return (DOC_LOGO_POSITIONS as readonly unknown[]).includes(v) ? (v as DocLogoPosition) : DEFAULT_DOC_LOGO_POSITION;
}
export function toDocLogoSize(v: unknown): DocLogoSize {
  return (DOC_LOGO_SIZES as readonly unknown[]).includes(v) ? (v as DocLogoSize) : DEFAULT_DOC_LOGO_SIZE;
}

const escAttr = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * `<img>` ของโลโก้ในกรอบตามตำแหน่ง/ขนาด · "" = ไม่วาด (ไม่มีลิงก์ · ไม่แสดง · ลิงก์ไม่ใช่ http(s))
 * ★ ลิงก์ escape เป็น attribute เสมอ — ห้ามให้ค่าที่ผู้ใช้วางหลุดเป็น HTML
 */
export function docLogoImg(url: string | null | undefined, position: DocLogoPosition, size: DocLogoSize): string {
  const u = (url ?? "").trim();
  if (!u || position === "none" || !/^https?:\/\//i.test(u)) return "";
  const box = DOC_LOGO_BOX[position][size];
  return `<img src="${escAttr(u)}" alt="" style="display:block;max-height:${box.h}mm;max-width:${box.w}mm;width:auto;height:auto;object-fit:contain;">`;
}

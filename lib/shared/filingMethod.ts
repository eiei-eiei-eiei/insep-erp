/**
 * lib/shared/filingMethod — วิธียื่นแบบภาษีของกิจการ (`entities.filing_method` · D95) ใช้ร่วม บัญชี + เงินเดือน (D251)
 */
export const FILING_METHODS = ["paper", "efiling"] as const;
export type FilingMethod = (typeof FILING_METHODS)[number];

/**
 * แปลงค่าที่อ่านจาก DB → วิธียื่น · **คืน null เมื่อยังไม่ได้ตั้ง**
 * 🚨 ห้ามให้ชั้นข้อมูลเติมค่าปริยายเงียบ ๆ — หน้าจอกับข้อความเตือนต้องรู้ว่า
 *    "ยังไม่ได้ตั้ง" เพื่อบอกผู้ใช้ (ค่าปริยายที่มองไม่เห็น = กับดัก D80)
 */
export function toFilingMethod(v: unknown): FilingMethod | null {
  const s = String(v ?? "").trim();
  return (FILING_METHODS as readonly string[]).includes(s) ? (s as FilingMethod) : null;
}

/**
 * 🚨 สิทธิยื่นออนไลน์เพิ่ม 8 วันของกรมสรรพากร **ไม่ใช่กฎหมายถาวร** — มาจากประกาศกระทรวงการคลัง (ฉบับที่ 7 ·
 *    12 ม.ค. 2567) ที่ครอบเฉพาะแบบซึ่ง "วันครบกำหนดตามกฎหมาย" ไม่เกินวันนี้ (ไม่ใช่วันที่กดยื่น)
 *    ตรวจล่าสุด 2027-01-01: ยังไม่พบประกาศต่ออายุ · มีประกาศใหม่เมื่อไหร่ แก้วันที่บรรทัดนี้ที่เดียว
 */
export const RD_ONLINE_UNTIL = "2027-01-31";
/** แบบที่ครบกำหนดตามกฎหมายวันที่ `legalDue` (yyyy-MM-dd) ยังได้สิทธิยื่นออนไลน์เพิ่มไหม */
export const rdOnlineExtended = (legalDue: string) => legalDue <= RD_ONLINE_UNTIL;
/** บอกว่าทำไมไม่ขึ้นวันของออนไลน์แล้ว (บัญชี · LINE · เงินเดือน ใช้ประโยคเดียวกัน) — `until` = วันที่ที่จัดรูปแล้ว */
export const rdOnlineEndedText = (lastDay: number, until: string) =>
  `สิทธิยื่นออนไลน์ถึงวันที่ ${lastDay} ใช้ได้กับแบบที่ครบกำหนดไม่เกิน ${until} — เช็กประกาศต่ออายุก่อน`;

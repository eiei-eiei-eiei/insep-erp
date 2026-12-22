/**
 * pdfDoc — ประโยค/ป้ายของ "หน้าต่างไฟล์ PDF" (50ทวิ · ภส. · D219 เฟส 3)
 *
 * ตัวแสดงจริง (แตะ DOM + pdf.js) อยู่ที่ `lib/shared/pdfViewer.ts`
 * ไฟล์นี้เก็บเฉพาะประโยคที่ผู้ใช้อ่านแล้วตัดสินใจ — ตัดสินที่นี่ที่เดียวให้มีเทสคุม (D84/D91)
 *
 * 🚨 ฟอร์มราชการ: ปุ่ม ดาวน์โหลด · แชร์ · พิมพ์ ใช้ **ไบต์ PDF ตัวจริงจาก pdf-lib** เสมอ
 *    ภาพพรีวิว (pdf.js วาดลง canvas) มีไว้ดูอย่างเดียว ห้ามเอาไปทำไฟล์ (กติกาเหล็ก #3 — เพี้ยน 1 มม. ไม่ได้)
 */

/** ไฟล์ PDF 1 ไฟล์ในหน้าต่าง — `fileName` = ชื่อเดิมที่ผู้ใช้เคยได้ (ห้ามเปลี่ยนเงียบ ๆ) */
export type PdfFile = { label: string; fileName: string; bytes: Uint8Array };

export function pdfDownloadAllLabel(n: number): string {
  return n <= 1 ? "ดาวน์โหลด PDF" : `ดาวน์โหลดทั้งหมด (${n} ไฟล์)`;
}

export function pdfShareAllLabel(n: number): string {
  return n <= 1 ? "แชร์ไฟล์" : `แชร์ทั้งหมด (${n} ไฟล์)`;
}

export function pdfPrintAllLabel(n: number): string {
  return n <= 1 ? "พิมพ์" : `พิมพ์ทั้งหมด (${n} ไฟล์)`;
}

export type PdfShareSupport = "ok" | "no-api" | "no-files";

/** ปุ่มแชร์เทาต้องบอกเหตุผลบนจอ (D83) · "" = กดได้ */
export function pdfShareDisabledReason(support: PdfShareSupport): string {
  if (support === "no-api") return "เบราว์เซอร์นี้แชร์ไม่ได้ — ใช้ปุ่มดาวน์โหลดแทน";
  if (support === "no-files") return "เบราว์เซอร์นี้แชร์ไฟล์ PDF ไม่ได้ — ใช้ปุ่มดาวน์โหลดแทน";
  return "";
}

/** พรีวิวพัง ≠ ไฟล์พัง — ไฟล์สร้างเสร็จแล้วก่อนเปิดหน้าต่าง ต้องบอกว่ายังใช้ได้ */
export const PDF_PREVIEW_FAILED_TEXT =
  "แสดงตัวอย่างไม่ได้ — ไฟล์สร้างเสร็จแล้ว ยังกด ดาวน์โหลด · พิมพ์ · แชร์ ได้ตามปกติ";

/** ภาพบนจอไม่ใช่ตัวที่ยื่น — กันคนแคปหน้าจอไปพิมพ์แทนไฟล์จริง */
export const PDF_PREVIEW_NOTE = "ภาพด้านล่างเป็นตัวอย่างไว้ตรวจก่อน — ไฟล์ที่ดาวน์โหลด/พิมพ์/แชร์ คือไฟล์ PDF ตัวจริง";

/** กด Ctrl+P ในหน้าต่างนี้ = จะได้ภาพพรีวิว ไม่ใช่ฟอร์มตัวจริง → ซ่อนทั้งหน้าแล้วบอกทางที่ถูก */
export const PDF_PRINT_HINT = "กดปุ่ม \"พิมพ์\" ที่แถบด้านบนของหน้าต่างเอกสารแทน — ฟอร์มราชการต้องพิมพ์จากไฟล์ PDF ตัวจริง";

/**
 * ผลการสร้างชุดฟอร์ม (ภส. หลายฟอร์มในคลิกเดียว)
 * - ครบทุกฟอร์ม = เขียว · ได้บางฟอร์ม = **เหลือง** (D79 — สำเร็จบางส่วนห้ามเขียว และห้ามแดงทั้งที่ได้ไฟล์ไปแล้ว)
 * - ไม่ได้สักฟอร์ม = แดง
 * - `opened` = เปิดหน้าต่างเอกสารได้ไหม · ถูกบล็อก = ดาวน์โหลดไฟล์ให้ตรง ๆ แทน (ทางเดิม) แล้วบอกว่าไปอยู่ไหน
 * - `skipped` = ฟอร์มที่ข้ามเพราะไม่มีรายการในทะเบียน (D226 B5 · planExciseJobs) — มี = เหลือง + บอกชื่อ
 */
export function pdfBatchResult(
  okFiles: string[],
  failed: { name: string; error: string }[],
  opened: boolean,
  skipped: string[] = [],
): { tone: "ok" | "warn" | "err"; text: string } {
  const total = okFiles.length + failed.length;
  const failText = failed.map((f) => `${f.name}: ${f.error}`).join(" · ");
  if (okFiles.length === 0) {
    return { tone: "err", text: failed.length ? `สร้างฟอร์มไม่สำเร็จ — ${failText}` : "ยังไม่ได้เลือกฟอร์ม" };
  }
  const where = opened
    ? "ดูตัวอย่าง · ดาวน์โหลด · พิมพ์ · แชร์ ได้ในแท็บใหม่"
    : "เบราว์เซอร์บล็อกหน้าต่างใหม่ จึงดาวน์โหลดไฟล์ให้ตรง ๆ (ดูในโฟลเดอร์ดาวน์โหลด)";
  const skipText = skipped.length ? ` · ข้าม ${skipped.length} ฟอร์มเพราะไม่มีรายการ: ${skipped.join(", ")}` : "";
  if (failed.length === 0) {
    return { tone: opened && !skipped.length ? "ok" : "warn", text: `สร้างฟอร์มแล้ว ${okFiles.length} ไฟล์ — ${where}${skipText}` };
  }
  return {
    tone: "warn",
    text: `สร้างได้ ${okFiles.length} จาก ${total} ฟอร์ม — ${where} · ไม่สำเร็จ: ${failText} (ฟอร์มที่ได้แล้วติ๊กเช็กลิสต์ให้แล้ว · กดสร้างใหม่เฉพาะฟอร์มที่เหลือได้)${skipText}`,
  };
}

/** ชื่อ/ขนาดแผ่นบนจอจากขนาดหน้า PDF (point) — แนวนอนกว้างกว่าแนวตั้ง ไม่บีบเป็น A4 ตั้ง */
export function pdfSheetWidthMm(pageWidthPt: number): number {
  return Math.round((pageWidthPt / 72) * 25.4 * 10) / 10;
}

/** 50ทวิ 1 ใบ = 1 ไฟล์ · ชื่อไฟล์มีเลขที่ (ผู้รับใน LINE รู้ว่าใบไหน) · "/" ในเลขที่เป็นชื่อไฟล์ไม่ได้ */
export function wht50File(docNo: string, bytes: Uint8Array): PdfFile {
  const no = (docNo || "").trim();
  const safe = no.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_");
  return { label: no ? `50ทวิ เลขที่ ${no}` : "50ทวิ", fileName: safe ? `50ทวิ_${safe}.pdf` : "50ทวิ.pdf", bytes };
}

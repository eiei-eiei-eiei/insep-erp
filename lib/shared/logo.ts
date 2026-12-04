/**
 * โลโก้ต่อกิจการ + ปุ่มอัปโหลด (D205) — ส่วนที่เป็นกติกาล้วน (ไม่แตะ DB/Storage · เทสได้)
 *
 * ทางเดินของรูป:
 *   เลือกไฟล์ → `uploadLogoAction` (server · service role) → bucket `branding` (public)
 *   → ได้ลิงก์ถาวร → ช่องลิงก์ในฟอร์ม → ผู้ใช้กดบันทึก → ไฟล์เก่าของช่องนั้นถูกลบ (`logoFilesToRemove`)
 *
 * 🚨 ไม่มี policy บน storage.objects (migration 0127 อธิบาย) ⇒ เขียนได้ทางเดียวคือ server ด้วย service role
 *    path ต้องมาจาก session เท่านั้น (`logoPath`) — ห้ามรับ path/ชื่อไฟล์จาก client
 */

export const LOGO_BUCKET = "branding";
/** ต้องตรงกับ file_size_limit ของ bucket ใน 0127 */
export const LOGO_MAX_BYTES = 1024 * 1024;

/** ช่องโลโก้ที่อัปโหลดได้ — key = คำนำหน้าชื่อไฟล์ในโฟลเดอร์ของกิจการ */
export const LOGO_PURPOSES = ["entity", "bar"] as const;
export type LogoPurpose = (typeof LOGO_PURPOSES)[number];

/** สิทธิ์ที่ต้องมีต่อช่อง — เท่ากับสิทธิ์ของปุ่มบันทึกของช่องนั้น (D85: cap ไม่ใช่ชื่อ role) */
export const LOGO_PURPOSE_CAP: Record<LogoPurpose, string> = {
  entity: "admin",
  bar: "bar.config",
};

/** ชนิดที่รับ — ต้องตรงกับ allowed_mime_types ของ bucket · ไม่รับ SVG (ฝังสคริปต์ได้) */
export const LOGO_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;
export type LogoMime = keyof typeof LOGO_TYPES;

/** ข้อความใต้ปุ่มอัปโหลด — บอกข้อจำกัดก่อนผู้ใช้เลือกไฟล์ */
export const LOGO_RULE_TEXT = "PNG · JPG · WebP ไม่เกิน 1 MB (แนะนำ PNG พื้นโปร่ง)";

/**
 * ดูชนิดไฟล์จาก **ไบต์จริง** ไม่เชื่อนามสกุล/ชนิดที่เบราว์เซอร์บอก
 * (เปลี่ยนชื่อไฟล์ .html เป็น .png แล้วอัปขึ้น bucket public = เอาไฟล์อะไรก็ได้ไปฝากบนโดเมนเรา)
 */
export function sniffLogoType(bytes: Uint8Array): LogoMime | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** ตรวจไฟล์ก่อนอัปโหลด — คืนข้อความภาษาคน หรือ null = ผ่าน */
export function logoFileError(size: number, sniffed: LogoMime | null): string | null {
  if (size <= 0) return "ไฟล์ว่างเปล่า — เลือกไฟล์รูปใหม่";
  if (size > LOGO_MAX_BYTES) {
    return `ไฟล์ใหญ่ ${(size / 1024 / 1024).toFixed(2)} MB — เกิน 1 MB ย่อรูปก่อน (โลโก้กว้าง 400-600 px ก็พอ)`;
  }
  if (!sniffed) return "รับเฉพาะรูป PNG · JPG · WebP (ไฟล์นี้ไม่ใช่รูปชนิดนี้ · SVG ใช้วิธีวางลิงก์แทน)";
  return null;
}

/** ชื่อไฟล์ = `<purpose>-<id>.<ext>` · id สุ่มทุกครั้ง ⇒ ลิงก์ใหม่ทุกครั้ง (แคชเบราว์เซอร์ไม่ค้างรูปเก่า) */
export function logoFileName(purpose: LogoPurpose, id: string, mime: LogoMime): string {
  return `${purpose}-${id}.${LOGO_TYPES[mime]}`;
}

/** โฟลเดอร์ของกิจการใน bucket — tenant/entity มาจาก session ฝั่ง server เท่านั้น */
export function logoFolder(tenantId: string, entityId: string): string {
  return `${tenantId}/${entityId}`;
}

/**
 * ชื่อไฟล์ในโฟลเดอร์ที่ควรลบหลังบันทึกช่อง `purpose` เป็น `keepUrl`
 * — ไฟล์ของช่องเดียวกันทุกไฟล์ ยกเว้นไฟล์ที่ลิงก์ที่บันทึกชี้อยู่
 * ★ ลิงก์ที่บันทึกเป็นของนอก (วางลิงก์เอง) หรือว่าง ⇒ ไฟล์ของช่องนั้นไม่มีใครใช้แล้ว ลบหมด
 * ★ ไม่แตะไฟล์ของช่องอื่น (โลโก้กิจการกับโลโก้บิลบาร์อยู่โฟลเดอร์เดียวกัน)
 */
export function logoFilesToRemove(names: readonly string[], purpose: LogoPurpose, keepUrl: string | null | undefined): string[] {
  const keep = (keepUrl ?? "").trim();
  return names.filter((n) => n.startsWith(`${purpose}-`) && !(keep && keep.split("?")[0].endsWith(`/${n}`)));
}

/** ลิงก์โลโก้ที่บันทึกได้ — ว่าง หรือ http(s) ยาวไม่เกิน 2000 (ตรงกับ CHECK ของ entities.logo_url) */
export function logoUrlError(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) return "ลิงก์โลโก้ต้องขึ้นต้นด้วย https:// (หรือกดอัปโหลดรูปแทน)";
  if (u.length > 2000) return "ลิงก์โลโก้ยาวเกินไป — กดอัปโหลดรูปแทน";
  return null;
}

/**
 * ลิงก์แชร์ของ Google Drive เปิดแล้วเป็น **หน้าเว็บ** ไม่ใช่ไฟล์รูป ⇒ ขึ้นเป็นรูปแตก
 * (ผู้ใช้ถามเองว่าใช้ Drive ได้ไหม — ที่มาของ D205) · เตือนบนจอ ไม่บล็อก (ลิงก์แบบอื่นของ Drive อาจใช้ได้)
 */
export function logoUrlHint(url: string): string | null {
  const u = url.trim().toLowerCase();
  if (/^https?:\/\/(drive|docs)\.google\.com\//.test(u)) {
    return "ลิงก์ Google Drive มักเปิดเป็นหน้าเว็บ ไม่ใช่ไฟล์รูป — รูปอาจไม่ขึ้น แนะนำกด อัปโหลดรูป แทน";
  }
  return null;
}

/**
 * โลโก้ที่แถบเมนูใช้ = โลโก้ของ **กิจการที่เลือกอยู่** (D205 · เข้ากับสีประจำกิจการ D203)
 * · ไม่รู้กิจการที่เลือก (อ่าน my_current_entity ไม่ได้) → กิจการแรกในรายการ (เรียงตามรหัส)
 * · กิจการที่เลือกไม่มีโลโก้ → null (ตัวอักษรแรกของชื่อ) — **ห้ามยืมโลโก้กิจการอื่น**
 *   (บาร์ EID02 ไม่มีโลโก้แล้วขึ้นโลโก้โรงกลั่น EID01 = บอกผิดว่ากำลังทำงานในกิจการไหน)
 */
export function entityLogoOf(
  entities: readonly { entity_id: string; logo_url?: string | null }[],
  currentId: string | null | undefined,
): string | null {
  const e = entities.find((x) => x.entity_id === currentId) ?? entities[0];
  return e?.logo_url?.trim() || null;
}

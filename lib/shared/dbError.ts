import { isOldTabError, OLD_TAB_TEXT } from "./oldTab";

/**
 * แปล error จาก Postgres/Supabase เป็นข้อความไทยที่ผู้ใช้ (เขียนโค้ดไม่ได้) เข้าใจ
 * ใช้แทน `fail(error.message)` ที่คืน SQLSTATE ดิบเป็นภาษาอังกฤษ
 * code = SQLSTATE ของ Postgres · ถ้าไม่รู้จัก คืน message เดิม (RPC ที่ raise มักเป็นไทยอยู่แล้ว)
 */
export function mapDbError(err: { code?: string | null; message?: string | null } | null | undefined): string {
  const code = err?.code ?? "";
  const msg = err?.message || "เกิดข้อผิดพลาด";
  switch (code) {
    // ── ฝั่งเขียน ──────────────────────────────────────────────────────────
    case "23505": return "มีข้อมูลนี้อยู่แล้ว (ชื่อ/เลขที่ซ้ำ) — ตรวจแล้วลองใหม่";
    // 23503 เกิดได้ 2 ทาง (D195 · เจอตอนเพิ่มเมนูขายด้วยรหัสสินค้าที่ไม่มี แล้วขึ้น "ลบไม่ได้" ทั้งที่กำลังเพิ่ม):
    //   เพิ่ม/แก้แถวลูกที่ชี้ของที่ไม่มี → Postgres เขียน 'insert or update on table … violates foreign key'
    //   ลบ/แก้แถวแม่ที่ยังถูกอ้าง     → 'update or delete on table … is still referenced'
    case "23503":
      return /insert or update on table/i.test(msg)
        ? "บันทึกไม่ได้ — ข้อมูลที่เลือก/พิมพ์ไว้ (เช่น รหัสสินค้า บัญชี พนักงาน) ไม่มีอยู่ในระบบของกิจการนี้ — เลือกจากรายการแล้วลองใหม่"
        : "ลบไม่ได้ — มีรายการอื่นอ้างอิงข้อมูลนี้อยู่";
    case "23502": return "ข้อมูลไม่ครบ — มีช่องบังคับที่ยังว่าง";
    case "23514": return "ค่าที่กรอกไม่ถูกต้องตามที่ระบบกำหนด";
    case "42501": return "สิทธิ์ไม่พอ — บทบาทของคุณทำรายการนี้ไม่ได้ (เจ้าของกิจการปรับบทบาทให้ได้ที่ ตั้งค่า → ผู้ใช้)";
    // ── ฝั่งอ่าน (D89) — โค้ดชุดนี้ไม่เคยถูก map เพราะไม่มีใครอ่าน error ตอน query ──
    //    ปล่อยไว้จะได้ข้อความอังกฤษดิบขึ้นจอให้ผู้ใช้ที่เขียนโค้ดไม่ได้
    case "42P01": return "ระบบยังไม่พร้อม — ยังไม่ได้ติดตั้งตารางข้อมูลนี้ (แจ้งผู้ดูแลระบบ)";
    case "42703": return "ระบบยังไม่พร้อม — โครงข้อมูลไม่ตรงกับเวอร์ชันของแอป (แจ้งผู้ดูแลระบบ)";
    case "22008": return "ช่วงวันที่ไม่ถูกต้อง — ตรวจเดือน/ปีที่เลือกแล้วลองใหม่";
    case "57014": return "ใช้เวลานานเกินไป ระบบยกเลิกให้ — ลองแคบช่วงเดือนลงแล้วลองใหม่";
    case "PGRST103": return "ช่วงข้อมูลที่ขอไม่ถูกต้อง — ลองใหม่อีกครั้ง";
    case "P0001": return msg; // RAISE จาก RPC — เป็นข้อความไทยอยู่แล้ว
    default: return msg;
  }
}

/**
 * ข้อความของสิ่งที่ throw มาถึงหน้าจอ (ใช้ใน `catch` ของ component)
 *
 * 🪤 D245 — ข้อความไทยที่ `mustRead` โยนใน server action **ไปไม่ถึงจอตอน production**: Next.js แทนด้วยประโยคอังกฤษ
 *    ยาว ๆ ("An error occurred in the Server Components render…") ส่วนเน็ตหลุดได้ "Failed to fetch"
 *    ⇒ สองแบบนี้ใช้ข้อความของเราแทน · error อื่น (สร้าง PDF · ข้อความไทยของเราเอง) ใช้ของเดิม
 * 🪤 D250 — แท็บเปิดค้างข้ามเวอร์ชัน: คำสั่งเก่าไม่มีแล้ว ("Server Action … was not found") หรือชิ้นส่วนของหน้าหาย
 *    ("Loading chunk … failed") ⇒ ลองใหม่กี่ครั้งก็ไม่หาย ต้องบอกให้โหลดหน้าใหม่ ไม่ใช่ข้อความของผู้เรียก
 */
export function thrownText(e: unknown, fallback = "โหลดข้อมูลไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่"): string {
  if (isOldTabError(e)) return OLD_TAB_TEXT;
  const m = e instanceof Error ? e.message : "";
  if (/Loading (CSS )?chunk|dynamically imported module/i.test(m)) return CHUNK_TEXT;
  return !m || /Server Components render|Failed to fetch|Load failed|NetworkError/i.test(m) ? fallback : m;
}

/** ชิ้นส่วนของหน้าโหลดไม่ขึ้น — แยกไม่ออกว่าเน็ตหลุดหรือมีเวอร์ชันใหม่ จึงบอกทั้งสองทาง */
export const CHUNK_TEXT = "เปิดส่วนนี้ไม่ได้ — ตรวจอินเทอร์เน็ตแล้วโหลดหน้าใหม่ (แอปอาจมีเวอร์ชันใหม่)";

/** ส่งคำสั่งบันทึกไปแล้วไม่ได้คำตอบ — 🚨 ไม่ใช่ "ไม่สำเร็จ" (อาจเข้าไปแล้ว) ⇒ ต้องให้ดูก่อนกดซ้ำ (D247) */
export const NO_REPLY_TEXT = "ไม่ได้คำตอบจากระบบ — รีเฟรชดูก่อนว่าบันทึกเข้าแล้วหรือยัง";

/** ผลลัพธ์ของ query จาก supabase-js เท่าที่ `mustRead` ต้องใช้ */
export type ReadResult<T> = { data: T | null; error: { code?: string | null; message?: string | null } | null };

/**
 * ค่าที่อ่านมาได้ — **`error` แปลว่าโยนทิ้ง ห้ามคืนลิสต์ว่าง** (D89)
 *
 * ทำไมต้องมี: ทั้งชั้นอ่านเขียน `const { data } = await q` แล้วทิ้ง `error` ไป
 * → query พังเมื่อไหร่ผู้ใช้เห็น "— ไม่มีรายการ —" ซึ่งอ่านได้ว่า *ไม่มีข้อมูล* ไม่ใช่ *โหลดไม่สำเร็จ*
 * และรายงานยื่นราชการก็ขาดแถวเงียบ ๆ แล้วยื่นออกไปโดยไม่มีใครรู้
 *
 * ★ ยึดแพตเทิร์นเดียวกับ `fetchAllRows` (lib/shared/paginate.ts) ที่ throw อยู่แล้วพร้อมเหตุผลว่า
 *   *"ถ้าได้ไม่ครบให้ throw ดีกว่าปล่อยเลขผิดไปขึ้นรายงานภาษี"* — งานนี้คือทำให้ทั่วถึง ไม่ใช่คิดใหม่
 *
 * 🪤 **`data: null` ที่ไม่มี error ต้องไม่ throw** — `.maybeSingle()` คืน `null` ตอนไม่เจอแถวเป็นเรื่องปกติ
 *    (ถ้า throw ด้วย จะกลายเป็น "ไม่เจอ = พัง" ซึ่งผิดคนละเรื่อง)
 *
 * 🚨 ผู้เรียกฝั่ง UI ต้องมีที่รับ throw เสมอ (hook `useRead` หรือ server component ที่มี error.tsx)
 *    ไม่งั้นจะกลายเป็น unhandled rejection = ค้างที่ "กำลังโหลด…" ซึ่งแย่กว่าลิสต์ว่าง
 */
export function mustRead<T>(res: ReadResult<T>, label: string): T {
  if (res.error) throw new Error(`โหลด${label}ไม่สำเร็จ — ${mapDbError(res.error)}`);
  return res.data as T;
}

/**
 * lib/shared/paginate — ดึงข้อมูลทั้งชุดจาก PostgREST แบบแบ่งหน้า (กันโดนตัดเงียบ ๆ)
 *
 * ทำไมต้องมี: PostgREST มี max_rows (default 1,000) ถ้า query รายงานเงิน/ภาษี
 * ไม่แบ่งหน้า จะได้แค่ 1,000 แถวแรก **โดยไม่มี error** → ยอดบัญชี/ภพ.30 ขาดแถวเก่า
 * (APP_REVIEW ข้อ D-P0) · ฟังก์ชันนี้วนอ่านทีละก้อนจนหมด แล้ว "ตรวจยอดกับ count"
 * ถ้าได้ไม่ครบให้ throw ดีกว่าปล่อยเลขผิดไปขึ้นรายงานภาษี
 *
 * บริสุทธิ์ ไม่ผูกกับ supabase client — รับ callback ดึงทีละหน้ามา (เทสได้)
 */

export type PageResult<T> = {
  data: T[] | null;
  error?: { message: string } | null;
  count?: number | null; // จำนวนแถวทั้งหมดที่ตรงเงื่อนไข (ถ้า caller ขอ count: "exact")
};

export type FetchPage<T> = (from: number, to: number) => Promise<PageResult<T>>;

export async function fetchAllRows<T>(
  fetchPage: FetchPage<T>,
  opts: { chunk?: number; maxPages?: number; label?: string } = {},
): Promise<T[]> {
  const chunk = opts.chunk ?? 1000;
  const maxPages = opts.maxPages ?? 1000; // safety cap = 1,000,000 แถว
  const label = opts.label ?? "ข้อมูล";

  const all: T[] = [];
  let total: number | null = null;

  for (let page = 0; page < maxPages; page++) {
    const from = page * chunk;
    const res = await fetchPage(from, from + chunk - 1);
    if (res.error) throw new Error(res.error.message);
    if (res.count != null && total == null) total = res.count;

    const rows = res.data ?? [];
    all.push(...rows);
    if (rows.length < chunk) break; // หน้าสุดท้าย (สั้นกว่าก้อน = หมดแล้ว)

    if (page === maxPages - 1) {
      throw new Error(`โหลด${label}ไม่ครบ (เกิน ${maxPages * chunk} แถว) — แจ้งผู้ดูแลระบบ`);
    }
  }

  // ยามสุดท้าย: ถ้า DB บอกจำนวนจริงมาแล้วได้ไม่ครบ = โดนตัด อย่าปล่อยเลขผิดออกรายงาน
  if (total != null && all.length < total) {
    throw new Error(`โหลด${label}ได้ไม่ครบ (${all.length}/${total} แถว) — ยอดในรายงานจะผิด กรุณาลองใหม่`);
  }
  return all;
}

/**
 * D202 — ดึง "ไม่เกิน n แถวแรก" ตามลำดับที่ query กำหนด (สำหรับรายการที่มีปุ่ม "โหลดเพิ่ม")
 * · n เกิน 1,000 ได้ (วนทีละก้อน · PostgREST ตัดต่อคำขอที่ max_rows)
 * · ขอเกิน 1 แถว (n+1) เพื่อรู้ว่า "ยังมีต่อไหม" โดยไม่ต้องนับทั้งตาราง
 * 🚨 อ่านพลาด = throw (D89) — ไม่ใช่คืนรายการสั้น ๆ ที่อ่านว่า "หมดแล้ว"
 */
export async function fetchUpTo<T>(
  fetchPage: FetchPage<T>,
  n: number,
  opts: { chunk?: number } = {},
): Promise<{ rows: T[]; hasMore: boolean }> {
  const chunk = opts.chunk ?? 1000;
  const want = Math.max(0, Math.floor(n)) + 1;
  const all: T[] = [];
  while (all.length < want) {
    const from = all.length;
    const to = Math.min(from + chunk, want) - 1;
    const res = await fetchPage(from, to);
    if (res.error) throw new Error(res.error.message);
    const rows = res.data ?? [];
    all.push(...rows);
    if (rows.length < to - from + 1) break; // สั้นกว่าที่ขอ = หมดแล้ว
  }
  const hasMore = all.length > n;
  return { rows: hasMore ? all.slice(0, n) : all, hasMore };
}

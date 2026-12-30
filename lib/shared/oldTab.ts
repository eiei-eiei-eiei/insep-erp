/**
 * lib/shared/oldTab — แท็บที่เปิดค้างข้ามการขึ้นเวอร์ชันใหม่ (D250)
 *
 * ที่มา: เจ้าของเปิดหน้าบาร์ค้างไว้ในมือถือ แล้วเราขึ้นเวอร์ชันใหม่ — กลับเข้าแท็บเดิมได้แถบเหลือง
 *   `Server Action "40c0…" was not found on the server` ทับปุ่ม และปุ่ม "ลองใหม่" กดกี่ครั้งก็ไม่หาย
 *   (โค้ดในแท็บเรียกคำสั่งของเวอร์ชันเก่าที่เซิร์ฟเวอร์ไม่มีแล้ว ⇒ ทางออกเดียวคือโหลดหน้าใหม่)
 *
 * ★ ดักที่จุดเดียว = คำตอบของเซิร์ฟเวอร์ (`watchOldTab`) ไม่ใช่ที่ `catch` ทีละจอ — หลายจอกลืน error ไว้เอง
 * 🚨 ไม่โหลดหน้าใหม่ให้เอง — ของที่พิมพ์ค้างอยู่จะหายโดยไม่ทันจด
 * 🚨 ประโยคต้องไม่ฟันธงว่า "ยังไม่ได้บันทึก" — คำสั่งรอบนี้ไม่ถูกทำแน่ แต่รอบก่อนหน้าที่เน็ตหลุดอาจเข้าไปแล้ว
 */

/** หัวคำตอบที่ Next.js ใส่เมื่อไม่รู้จักคำสั่งที่ถูกเรียก (`NEXT_ACTION_NOT_FOUND_HEADER` · มีเทสเทียบกับตัวจริง) */
export const ACTION_GONE_HEADER = "x-nextjs-action-not-found";

export const OLD_TAB_TAG = "old-tab";
export const OLD_TAB_TEXT = "แอปมีเวอร์ชันใหม่แล้ว — โหลดหน้าใหม่ก่อนใช้ต่อ · ถ้าเพิ่งกดบันทึก ดูก่อนว่ารายการเข้าแล้วหรือยัง";
export const RELOAD_LABEL = "โหลดหน้าใหม่";

/** error ที่แปลว่า "คำสั่งนี้ไม่มีในเวอร์ชันที่เซิร์ฟเวอร์ใช้อยู่" */
export function isOldTabError(e: unknown): boolean {
  return e instanceof Error && (e.name === "UnrecognizedActionError" || /was not found on the server|failed-to-find-server-action/i.test(e.message));
}

type HasFetch = { fetch: typeof fetch };

/**
 * เฝ้าคำตอบของทุกคำขอในหน้า — เจอว่าคำสั่งไม่มีแล้วเรียก `notify` · คืนตัวเลิกเฝ้า
 * ★ คืน promise ตัวเดิมให้ผู้เรียกเสมอ (แค่แอบดูหัวคำตอบ ไม่แตะเนื้อหา/จังหวะ)
 */
export function watchOldTab(notify: () => void, w: HasFetch): () => void {
  const orig = w.fetch;
  const mine: typeof fetch = (...args) => {
    const p = orig.apply(w, args);
    p.then((r) => { if (r.headers.get(ACTION_GONE_HEADER) === "1") notify(); }, () => {});
    return p;
  };
  w.fetch = mine;
  return () => { if (w.fetch === mine) w.fetch = orig; };
}

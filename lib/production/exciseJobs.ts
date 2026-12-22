/**
 * ฟอร์ม ภส. ที่จะสร้างในคลิกเดียว (D226 B5)
 *
 * 🪤 เดิม: กิจการที่ไม่มีวัตถุดิบ/สินค้าในทะเบียน (เช่น EID02 กิจการใหม่) — ช่องติ๊ก 07-01 / 07-02/2 ติ๊กไว้ปริยาย
 *    แต่ไม่มีรายการให้เลือก ⇒ กดสร้าง = แดง "ยังไม่ได้เลือกรายการ" และ**ไม่สร้างฟอร์มไหนเลย** (งบเดือนก็ไม่ได้)
 *    ผู้ใช้ไม่มีอะไรให้เลือก ต้องรู้เองว่าต้องเอาติ๊กออก
 * ★ ตอนนี้: ฟอร์มที่ไม่มีรายการ**ในทะเบียน**ให้เลือกเลย = ข้าม แล้วบอกในผลลัพธ์ (เหลือง — สำเร็จบางส่วน D79)
 * ★ มีรายการแต่ผู้ใช้เอาติ๊กออกหมด = ยังแดงแบบเดิม (ผู้ใช้ต้องเลือก — ไม่เดาแทน)
 * ★ ไม่ซ่อน/ไม่เลิกติ๊กเองตามข้อมูล (การซ่อนคือการเดา D78/D93) · ไม่แตะตัวเลข/พิกัดฟอร์ม
 * ★ งบเดือน (0704) ไม่มีรายการให้เลือก — สร้างเสมอ
 */
export type ExciseJobCandidate<K extends string = string> = {
  kind: K;
  /** รายการที่ติ๊กไว้ */
  ids: string[];
  /** จำนวนรายการในทะเบียนที่เลือกได้ (null = ฟอร์มไม่มีรายการให้เลือก เช่นงบเดือน) */
  available: number | null;
  file: string;
  label: string;
};

export function planExciseJobs<K extends string>(candidates: ExciseJobCandidate<K>[]): {
  jobs: ExciseJobCandidate<K>[];
  skipped: string[];
  error: string | null;
} {
  const skipped = candidates.filter((c) => c.available === 0).map((c) => c.label);
  const jobs = candidates.filter((c) => c.available !== 0);
  const unpicked = jobs.find((c) => c.available != null && c.ids.length === 0);
  if (unpicked) return { jobs: [], skipped, error: `ฟอร์ม ${unpicked.file} ยังไม่ได้เลือกรายการ` };
  if (jobs.length === 0) {
    return {
      jobs: [],
      skipped,
      error: skipped.length
        ? `ไม่มีฟอร์มที่สร้างได้ — ${skipped.join(" · ")} ยังไม่มีรายการในทะเบียนของกิจการนี้ (เพิ่มที่แท็บ จัดการข้อมูล)`
        : "ยังไม่ได้เลือกฟอร์ม",
    };
  }
  return { jobs, skipped, error: null };
}

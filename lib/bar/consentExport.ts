/**
 * ตารางรายชื่อลูกค้าบาร์ที่ยินยอมให้ติดต่อ → Excel (D219 เฟส 4)
 *
 * เดิมเป็น CSV ทำมือในคอมโพเนนต์ — เปิดด้วย Excel แล้ว **เบอร์โทรหายเลข 0 ข้างหน้า** (0812… → 812…)
 * เพราะ Excel เดาว่าเป็นตัวเลข · ไฟล์ .xlsx เก็บเบอร์เป็นข้อความ ⇒ ตรงตามที่กรอก
 * ★ เบอร์/ชื่อ/โน้ต = ข้อความเสมอ · จำนวนครั้ง = ตัวเลข (รวม/เรียงใน Excel ได้)
 */
export type ConsentRow = {
  name?: unknown;
  nickname?: unknown;
  phone?: unknown;
  note?: unknown;
  consent_at?: unknown;
  last_seen?: unknown;
  visits?: unknown;
};

export const CONSENT_HEAD = ["ชื่อ", "ชื่อเล่น", "เบอร์โทร", "โน้ต", "ยินยอมเมื่อ", "มาล่าสุด", "จำนวนครั้ง"];

const txt = (v: unknown) => (v == null ? "" : String(v));

export function consentTable(rows: ConsentRow[]): (string | number)[][] {
  return [
    CONSENT_HEAD,
    ...rows.map((x) => [
      txt(x.name),
      txt(x.nickname),
      txt(x.phone),
      txt(x.note),
      txt(x.consent_at),
      txt(x.last_seen),
      Number(x.visits) || 0,
    ]),
  ];
}

/** ชื่อไฟล์ใช้วันที่ ISO ของไทยเสมอ (D161 — ไม่ตามรูปแบบวันที่ที่ตั้ง · ไม่ใช่ UTC) */
export function consentFileName(todayISO: string): string {
  return `ลูกค้าที่ยินยอม-${todayISO}.xlsx`;
}

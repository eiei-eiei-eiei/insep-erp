import { describe, it, expect } from "vitest";
import { planExciseJobs, type ExciseJobCandidate } from "./exciseJobs";
import { pdfBatchResult } from "@/lib/shared/pdfDoc";

/** D226 B5 — ฟอร์มที่ไม่มีรายการในทะเบียน = ข้าม (เหลือง) ไม่บล็อกทั้งชุด · ไม่เลือก ≠ ไม่มี */
const c = (kind: string, available: number | null, ids: string[] = available ? ["x"] : []): ExciseJobCandidate => ({
  kind, ids, available, file: `F-${kind}`, label: `L-${kind}`,
});

describe("D226 B5 planExciseJobs", () => {
  it("กิจการใหม่ไม่มีวัตถุดิบ/สินค้า (EID02) → ข้าม 07-01 + 07-02/2 · งบเดือนยังสร้าง", () => {
    const r = planExciseJobs([c("0701", 0), c("0702_2", 0), c("0704", null, [""])]);
    expect(r.error).toBeNull();
    expect(r.jobs.map((j) => j.kind)).toEqual(["0704"]);
    expect(r.skipped).toEqual(["L-0701", "L-0702_2"]);
  });
  it("ทิศกลับ: มีรายการแต่เอาติ๊กออกหมด → ยังแดงแบบเดิม (ไม่เดาแทนผู้ใช้)", () => {
    const r = planExciseJobs([c("0701", 3, []), c("0704", null, [""])]);
    expect(r.jobs).toEqual([]);
    expect(r.error).toBe("ฟอร์ม F-0701 ยังไม่ได้เลือกรายการ");
  });
  it("ไม่เหลือฟอร์มให้สร้างเลย → แดง บอกว่าขาดอะไร", () => {
    expect(planExciseJobs([c("0701", 0)]).error).toContain("ไม่มีฟอร์มที่สร้างได้ — L-0701");
    expect(planExciseJobs([]).error).toBe("ยังไม่ได้เลือกฟอร์ม");
  });
  it("มีรายการครบ → ไม่ข้ามอะไร (ทางเดิม)", () => {
    const r = planExciseJobs([c("0701", 2), c("0702_2", 1), c("0704", null, [""])]);
    expect(r.skipped).toEqual([]);
    expect(r.jobs.length).toBe(3);
  });
});

describe("D226 B5 pdfBatchResult บอกฟอร์มที่ข้าม", () => {
  it("ได้ไฟล์ครบแต่มีข้าม → เหลือง + ชื่อฟอร์มที่ข้าม (สำเร็จบางส่วน D79)", () => {
    const r = pdfBatchResult(["งบ.pdf"], [], true, ["ภส.07-01 วัตถุดิบ"]);
    expect(r.tone).toBe("warn");
    expect(r.text).toContain("สร้างฟอร์มแล้ว 1 ไฟล์");
    expect(r.text).toContain("ข้าม 1 ฟอร์มเพราะไม่มีรายการ: ภส.07-01 วัตถุดิบ");
  });
  it("ไม่มีข้าม → เขียวเหมือนเดิม", () => {
    expect(pdfBatchResult(["a.pdf"], [], true).tone).toBe("ok");
    expect(pdfBatchResult(["a.pdf"], [], true, []).text).not.toContain("ข้าม");
  });
});

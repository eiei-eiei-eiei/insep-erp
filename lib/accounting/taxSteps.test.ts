import { describe, expect, it } from "vitest";
import { fileStepBadge, mustFile, whtPendingNote, whtStepBadge } from "./taxSteps";

const row = (kind: "vat" | "pnd3" | "pnd53", o: Partial<{ submitted: boolean; amount: number; liveAmount: number }> = {}) => ({ kind, period: "2026-12", submitted: false, amount: 0, liveAmount: 0, ...o });
const day = (iso: string) => iso.slice(5);
const b = (rows: ReturnType<typeof row>[], today: string, m: "paper" | "efiling" | null = null) => { const x = fileStepBadge(rows, m, today, day); return `${x.tone}:${x.text}`; };

describe("3 ขั้นงานภาษี (D251)", () => {
  it("50ทวิ: เหลือ / ครบ / ไม่มีรายการ — ไม่มีรายการ ≠ ครบแล้ว", () => {
    expect([whtStepBadge(2, 5), whtStepBadge(0, 5), whtStepBadge(0, 0)].map((x) => `${x.tone}:${x.text}`)).toEqual(["warn:เหลือ 2 ใบ", "ok:ออกครบแล้ว", "neutral:ไม่มีรายการ"]);
    expect([whtPendingNote(0), whtPendingNote(3)]).toEqual([null, "ยังมี 3 บิลที่ยังไม่ได้ออก 50ทวิ"]);
  });
  it("ภพ.30 ต้องยื่นแม้ไม่มียอด · ภงด. ไม่มียอด = ไม่ต้อง", () => {
    expect([mustFile(row("vat")), mustFile(row("pnd3")), mustFile(row("pnd3", { liveAmount: 1 }))]).toEqual([true, false, true]);
    expect(b([row("vat")], "2027-01-10")).toBe("neutral:ภายใน 01-15");
    expect(b([row("pnd3"), row("pnd53")], "2027-02-01")).toBe("neutral:ไม่มียอด");
  });
  it("กำหนดตามวิธียื่น · เลยกำหนด = แดง · วันสุดท้ายยังไม่เลย", () => {
    const r = [row("pnd3", { amount: 10 }), row("pnd53", { amount: 5 })];
    expect(b(r, "2027-01-07")).toBe("neutral:ภายใน 01-07");
    expect(b(r, "2027-01-08")).toBe("crit:เลยกำหนด 01-07");
    expect(b(r, "2027-01-08", "efiling")).toBe("neutral:ภายใน 01-15");
  });
  it("ยื่นแล้ว: ต้องครบทุกแบบที่มียอด", () => {
    expect(b([row("pnd3", { amount: 10, submitted: true }), row("pnd53", { amount: 5 })], "2027-02-01")).toBe("crit:เลยกำหนด 01-07");
    expect(b([row("pnd3", { amount: 10, submitted: true }), row("pnd53")], "2027-02-01")).toBe("ok:ยื่นแล้ว");
    expect(b([row("pnd3", { submitted: true }), row("pnd53")], "2027-02-01")).toBe("ok:ยื่นแล้ว");
    expect(b([row("vat", { submitted: true })], "2027-02-01")).toBe("ok:ยื่นแล้ว");
  });
});

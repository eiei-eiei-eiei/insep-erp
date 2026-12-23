import { describe, it, expect } from "vitest";
import {
  STALE_AFTER_DAYS,
  stockCheckKey,
  stockDriftKey,
  stockCheckStatus,
  stockCheckLine,
  stockDriftMessage,
  summarizeByEntity,
  parseRecomputeResult,
  recomputeResultMessage,
  type CheckRow,
  type DriftRow,
} from "./stockCheck";

/** D225 — ตรรกะที่ไม่แตะ DB ของงานตรวจสต็อกอัตโนมัติ */

const r = (entity_id: string, product_id: string, stored: number, expected: number): DriftRow => ({
  entity_id,
  product_id,
  stored,
  expected,
});

describe("คีย์", () => {
  it("คีย์จองรอบผูกวันที่ไทย · คีย์หลักฐานผูกแถวจองรอบ", () => {
    expect(stockCheckKey("2026-12-27")).toBe("STOCK_CHECK:2026-12-27");
    expect(stockDriftKey(42)).toBe("STOCK_DRIFT:42");
  });
});

describe("summarizeByEntity", () => {
  it("ซ่อมแล้วหายหมด = fixed ทุกกิจการ · นับแถวต่อกิจการ", () => {
    const before = [r("EID01", "P1", 5, 3), r("EID01", "P2", 0, 2), r("EID02", "P9", 1, 0)];
    expect(summarizeByEntity(before, [])).toEqual({
      EID01: { drift: 2, fixed: true },
      EID02: { drift: 1, fixed: true },
    });
  });
  it("กิจการที่ยังเหลือแถวหลังซ่อม = ไม่ fixed (อีกกิจการไม่โดนลาก)", () => {
    const before = [r("EID01", "P1", 5, 3), r("EID02", "P9", 1, 0)];
    const out = summarizeByEntity(before, [r("EID02", "P9", 1, 0)]);
    expect(out.EID01.fixed).toBe(true);
    expect(out.EID02.fixed).toBe(false);
  });
  it("แถวที่โผล่หลังซ่อมแต่ก่อนซ่อมไม่มี ก็นับว่าไม่หาย", () => {
    expect(summarizeByEntity([], [r("EID03", "P1", 1, 2)])).toEqual({ EID03: { drift: 0, fixed: false } });
  });
});

describe("stockDriftMessage", () => {
  it("ซ่อมได้หมด → ⚠️ + ค่าเดิม → ที่ถูก + บอกว่าแปลว่าอะไร + วันที่", () => {
    const msg = stockDriftMessage([{ entityName: null, fixed: true, rows: [{ name: "เหล้าขาว (P1)", stored: 1200, expected: 1180.5 }] }], "2026-12-27");
    expect(msg.split("\n")[0]).toContain("⚠️");
    expect(msg).toContain("คำนวณใหม่ให้แล้ว");
    expect(msg).toContain("• เหล้าขาว (P1): ในระบบ 1,200 → ที่ถูก 1,180.5 ขวด");
    expect(msg).toContain("แจ้งผู้ดูแลระบบ");
    expect(msg).toContain("(ตรวจ 2026-12-27)");
    expect(msg).not.toContain("**"); // LINE ไม่แปล markdown
    expect(msg).not.toContain("["); // กิจการเดียวไม่ขึ้นหัวกิจการ
  });
  it("มีกิจการที่ยังไม่ตรง → 🚨 + ด่วน · หลายกิจการขึ้นหัวชื่อ", () => {
    const msg = stockDriftMessage(
      [
        { entityName: "โรงกลั่น A", fixed: true, rows: [{ name: "A", stored: 1, expected: 2 }] },
        { entityName: "โรงกลั่น B", fixed: false, rows: [{ name: "B", stored: 3, expected: 4 }] },
      ],
      "2026-12-27",
    );
    expect(msg.split("\n")[0]).toContain("🚨");
    expect(msg.split("\n")[0]).toContain("2 รายการ");
    expect(msg).toContain("[โรงกลั่น A]");
    expect(msg).toContain("[โรงกลั่น B]");
    expect(msg).toContain("ด่วน");
  });
  it("เกิน 15 บรรทัดต่อกิจการ → ตัด + บอกที่เหลือ (หัวข้อความยังนับครบ)", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, stored: i, expected: i + 1 }));
    const msg = stockDriftMessage([{ entityName: null, fixed: true, rows }], "2026-12-27");
    expect(msg.split("\n").filter((l) => l.startsWith("• P"))).toHaveLength(15);
    expect(msg).toContain("• และอีก 5 รายการ");
    expect(msg.split("\n")[0]).toContain("20 รายการ");
  });
});

describe("stockCheckStatus — บรรทัดในแท็บสต็อก", () => {
  const now = new Date("2026-12-28T05:00:00Z"); // จ. 28 ธ.ค. 12:00 น. ไทย
  const fmt = (iso: string) => iso.slice(0, 10);
  const row = (over: Partial<CheckRow> = {}): CheckRow => ({
    status: "ok",
    created_at: "2026-12-26T20:10:00Z", // อา. 27 ธ.ค. 03:10 น. ไทย
    message: null,
    payload: { state: "done", entities: {}, remaining: 0 },
    ...over,
  });

  it("ไม่เคยมีรอบ → info บอกว่าตรวจเมื่อไร", () => {
    const s = stockCheckStatus(null, "EID01", now, fmt);
    expect(s.tone).toBe("info");
    expect(s.text).toContain("ยังไม่เคยตรวจ");
  });
  it("ตรงทุกรายการ → ok", () => {
    const s = stockCheckStatus(row(), "EID01", now, fmt);
    expect(s).toEqual({ tone: "ok", text: "ระบบตรวจสต็อกอัตโนมัติล่าสุด 2026-12-26 — ตรงทุกรายการ" });
  });
  it("รอบล้ม → warn + ข้อความ error + ทางออก", () => {
    const s = stockCheckStatus(row({ status: "failed", message: "ตรวจไม่สำเร็จ — timeout" }), "EID01", now, fmt);
    expect(s.tone).toBe("warn");
    expect(s.text).toContain("ไม่สำเร็จ — ตรวจไม่สำเร็จ — timeout");
    expect(s.text).toContain("คำนวณสต็อกใหม่");
  });
  it("ค้างกลางทาง (checking/fixing) → warn ทำไม่จบ", () => {
    for (const state of ["checking", "fixing"] as const) {
      const s = stockCheckStatus(row({ payload: { state } }), "EID01", now, fmt);
      expect(s.tone).toBe("warn");
      expect(s.text).toContain("ทำไม่จบ");
    }
  });
  it(`เกิน ${STALE_AFTER_DAYS} วันไม่มีรอบ → warn cron ไม่ทำงาน · พอดี ${STALE_AFTER_DAYS} วันยังไม่เตือน`, () => {
    const old = stockCheckStatus(row({ created_at: "2026-12-18T20:10:00Z" }), "EID01", now, fmt); // 19 ธ.ค. ไทย = 9 วัน
    expect(old.tone).toBe("warn");
    expect(old.text).toContain("ไม่ได้ทำงานมา 9 วัน");
    const edge = stockCheckStatus(row({ created_at: "2026-12-19T20:10:00Z" }), "EID01", now, fmt); // 20 ธ.ค. = 8 วัน
    expect(edge.tone).toBe("ok");
  });
  it("วันนับตามเวลาไทย — 03:10 น. ไทย = วันเดียวกับ 20:10 UTC ของวันก่อน", () => {
    // 7 ธ.ค. 23:30 UTC = 8 ธ.ค. 06:30 ไทย → ถึง 16 ธ.ค. 06:30 ไทย = 8 วัน (ยังไม่ stale)
    const s = stockCheckStatus(row({ created_at: "2026-12-07T23:30:00Z" }), "EID01", new Date("2026-12-15T23:30:00Z"), fmt);
    expect(s.tone).toBe("ok");
  });
  it("เพี้ยนแล้วซ่อมได้ → warn · ยังไม่ตรง → danger · นับเฉพาะกิจการของจอ", () => {
    const p = { state: "done" as const, entities: { EID01: { drift: 3, fixed: true }, EID02: { drift: 1, fixed: false } } };
    const a = stockCheckStatus(row({ payload: p }), "EID01", now, fmt);
    expect(a.tone).toBe("warn");
    expect(a.text).toContain("ไม่ตรง 3 รายการ — ระบบคำนวณใหม่ให้แล้ว");
    const b = stockCheckStatus(row({ payload: p }), "EID02", now, fmt);
    expect(b.tone).toBe("danger");
    expect(b.text).toContain("ด่วน");
    const c = stockCheckStatus(row({ payload: p }), "EID03", now, fmt);
    expect(c.tone).toBe("ok");
  });
});

describe("stockCheckLine — อ่านไม่ได้ ≠ ไม่เคยตรวจ (D89)", () => {
  const fmt = (iso: string) => iso.slice(0, 10);
  it("อ่านพลาด → warn พร้อมข้อความ error (ไม่ใช่ 'ยังไม่เคยตรวจ')", () => {
    const s = stockCheckLine({ ok: false, error: "permission denied" }, "EID01", new Date(), fmt);
    expect(s.tone).toBe("warn");
    expect(s.text).toContain("อ่านผลตรวจสต็อกอัตโนมัติไม่ได้ — permission denied");
    expect(s.text).not.toContain("ยังไม่เคยตรวจ");
  });
  it("อ่านได้ ไม่มีแถว → ยังไม่เคยตรวจ", () => {
    expect(stockCheckLine({ ok: true, row: null }, "EID01", new Date(), fmt).text).toContain("ยังไม่เคยตรวจ");
  });
});

describe("D227 recomputeResultMessage — ป้ายผลของปุ่มคำนวณสต็อกใหม่", () => {
  it("ไม่เจอเพี้ยน → เขียว ตรงทุกรายการ ไม่ได้แก้อะไร", () => {
    const m = recomputeResultMessage({ before: 0, fixed: 0, after: 0, by_entity: {} });
    expect(m).toEqual({ ok: true, text: "ตรวจแล้ว สต็อกตรงทุกรายการ — ไม่ได้แก้อะไร" });
  });

  it("เจอแล้วแก้หมด → เขียว บอกรายกิจการเรียงตามรหัส (ปุ่มซ่อมทุกกิจการ)", () => {
    const m = recomputeResultMessage({ before: 3, fixed: 3, after: 0, by_entity: { EID02: 1, EID01: 2 } });
    expect(m.warn).toBeUndefined();
    expect(m.text).toBe("เจอสต็อกไม่ตรง 3 รายการ (EID01 2 · EID02 1) — คำนวณใหม่ให้แล้ว");
  });

  it("แก้แล้วยังเหลือ → เหลือง (สำเร็จบางส่วน · D79) ห้ามเขียว", () => {
    const m = recomputeResultMessage({ before: 2, fixed: 2, after: 1, by_entity: { EID01: 2 } });
    expect(m.warn).toBe(true);
    expect(m.text).toContain("ยังไม่ตรง 1 รายการ");
  });

  it("ค่าผิดรูป / null → เหลือง อ่านผลไม่ได้ (ห้ามเดาว่าตรงทุกรายการ)", () => {
    for (const bad of [null, undefined, "x", {}, { before: "1", fixed: 0, after: 0 }, { before: 1, fixed: 1 }]) {
      const m = recomputeResultMessage(bad);
      expect(m.warn, JSON.stringify(bad)).toBe(true);
      expect(m.text).toContain("อ่านผลตรวจไม่ได้");
    }
  });

  it("parseRecomputeResult ทิ้งกิจการที่ยอด 0 / ค่าไม่ใช่ตัวเลข", () => {
    expect(parseRecomputeResult({ before: 1, fixed: 1, after: 0, by_entity: { EID01: 1, EID02: 0, EID03: "2" } }))
      .toEqual({ before: 1, fixed: 1, after: 0, by_entity: { EID01: 1 } });
  });
});

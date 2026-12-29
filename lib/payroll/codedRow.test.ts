import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { nextCodeOf, saveCodedRow, type CodedTable } from "./codedRow";

/** ตารางปลอมที่บังคับคีย์ (entity_id, code) เหมือน PK จริง (0121) */
function fakeDb(seed: { entity_id: string; code: string; label: string }[], o: { readError?: string; onRead?: (n: number) => void } = {}) {
  const rows = seed.map((r) => ({ ...r }) as Record<string, unknown>);
  const writes: string[] = [];
  let reads = 0;
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) => a.entity_id === b.entity_id && a.code === b.code;
  const db = {
    from: () => ({
      select: () => ({
        eq: async (_: string, entity: string) => {
          const data = rows.filter((r) => r.entity_id === entity).map((r) => ({ code: r.code }));
          reads++;
          o.onRead?.(reads);
          return o.readError ? { data: null, error: { message: o.readError } } : { data, error: null };
        },
      }),
      insert: async (r: Record<string, unknown>) => {
        writes.push(`insert ${r.code}`);
        if (rows.some((x) => same(x, r))) return { error: { code: "23505", message: "duplicate key" } };
        rows.push(r);
        return { error: null };
      },
      upsert: async (r: Record<string, unknown>) => {
        writes.push(`upsert ${r.code}`);
        const i = rows.findIndex((x) => same(x, r));
        if (i >= 0) rows[i] = r; else rows.push(r);
        return { error: null };
      },
    }),
  };
  return { db: db as unknown as SupabaseClient, rows, writes };
}
const table: CodedTable = "pay_inputs";
const OLD = [
  { entity_id: "EID01", code: "in1", label: "ขาดงาน" },
  { entity_id: "EID01", code: "in2", label: "โอที" },
  { entity_id: "EID02", code: "in9", label: "ของอีกกิจการ" },
];

describe("nextCodeOf", () => {
  it("นับต่อจากเลขมากสุดของคำขึ้นต้นเดียวกัน · รหัสที่ตั้งเอง/ย้ายมาไม่นับ", () => {
    expect(nextCodeOf([], "in")).toBe("in1");
    expect(nextCodeOf(["in1", "in10", "in2"], "in")).toBe("in11");
    expect(nextCodeOf(["ot_hours", "item7", "in3"], "in")).toBe("in4");
  });
});

describe("saveCodedRow — ของใหม่ห้ามทับของเดิม (D245)", () => {
  it("เพิ่มใหม่ = insert ด้วยรหัสถัดไปของกิจการนั้น · ของเดิมไม่ขยับ", async () => {
    const f = fakeDb(OLD);
    expect(await saveCodedRow(f.db, { entity: "EID01", table, code: " ", row: { label: "เบี้ยขยัน" } })).toBeNull();
    expect(f.writes).toEqual(["insert in3"]);
    expect(f.rows).toHaveLength(4);
    expect(f.rows.find((r) => r.code === "in3")).toMatchObject({ entity_id: "EID01", label: "เบี้ยขยัน" });
  });

  it("🚨 อ่านรหัสเดิมไม่ได้ = ไม่เขียนอะไรเลย + บอกเหตุ (เดิมได้ in1 แล้ว upsert ทับ 'ขาดงาน')", async () => {
    const f = fakeDb(OLD, { readError: "ฐานข้อมูลไม่ตอบ" });
    expect(await saveCodedRow(f.db, { entity: "EID01", table, code: "", row: { label: "เบี้ยขยัน" } })).toMatch(/เพิ่มไม่สำเร็จ.*ฐานข้อมูลไม่ตอบ/);
    expect(f.writes).toEqual([]);
    expect(f.rows[0].label).toBe("ขาดงาน");
  });

  it("สองคนกดเพิ่มพร้อมกัน: ชนรหัส → ได้รหัสถัดไป ของทั้งคู่อยู่ครบ", async () => {
    const f = fakeDb(OLD, { onRead: (n) => { if (n === 1) f.rows.push({ entity_id: "EID01", code: "in3", label: "ของอีกคน" }); } });
    expect(await saveCodedRow(f.db, { entity: "EID01", table, code: "", row: { label: "ของเรา" } })).toBeNull();
    expect(f.writes).toEqual(["insert in3", "insert in4"]);
    expect(f.rows.filter((r) => r.entity_id === "EID01").map((r) => r.label)).toEqual(["ขาดงาน", "โอที", "ของอีกคน", "ของเรา"]);
  });

  it("ชนทุกรอบ = หยุดแล้วบอก ไม่วนไม่จบ", async () => {
    let n = 2;
    const f = fakeDb(OLD, { onRead: () => { n++; f.rows.push({ entity_id: "EID01", code: `in${n}`, label: "x" }); } });
    expect(await saveCodedRow(f.db, { entity: "EID01", table, code: "", row: { label: "ของเรา" } })).toMatch(/พร้อมกัน/);
    expect(f.writes.length).toBeLessThan(10);
  });

  it("แก้ของเดิม = รหัสเดิมเสมอ (งวดเก่าอ้างรหัสนี้) ไม่ต้องอ่านรหัสอื่น", async () => {
    const f = fakeDb(OLD, { readError: "อ่านไม่ได้" });
    expect(await saveCodedRow(f.db, { entity: "EID01", table, code: "in2", row: { label: "ล่วงเวลา" } })).toBeNull();
    expect(f.writes).toEqual(["upsert in2"]);
    expect(f.rows.map((r) => r.label)).toEqual(["ขาดงาน", "ล่วงเวลา", "ของอีกกิจการ"]);
  });
});

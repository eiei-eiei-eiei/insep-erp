import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * D245 — อ่านไม่ได้ ≠ ไม่มีข้อมูล: รัน action จริงกับฐานข้อมูลปลอมที่สั่งให้ตารางใดตารางหนึ่งอ่านไม่ได้
 * ต้อง "ไม่เขียนอะไรเลย" + คืนเหตุผล · และอ่านได้ครบ = บันทึกปกติ (พิสูจน์ 2 ทิศ)
 */
type Res = { data: unknown; error: { message: string } | null; count?: number };
const state = { bad: "", writes: [] as { table: string; op: string; row: unknown }[], tables: {} as Record<string, unknown[]> };

function builder(table: string) {
  let op = "";
  let single = false;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "in", "is", "not", "like", "lt", "lte", "gt", "gte", "or", "order", "limit", "range"]) b[m] = () => b;
  for (const m of ["insert", "update", "delete", "upsert"]) b[m] = (row: unknown) => { op = m; state.writes.push({ table, op: m, row }); return b; };
  b.maybeSingle = () => { single = true; return b; };
  b.single = b.maybeSingle;
  b.then = (ok: (r: Res) => unknown, bad: (e: unknown) => unknown) => {
    const rows = state.tables[table] ?? [];
    const r: Res = state.bad === table && !op
      ? { data: null, error: { message: "ฐานข้อมูลไม่ตอบ" } }
      : { data: op ? null : single ? (rows[0] ?? null) : rows, error: null, count: rows.length };
    return Promise.resolve(r).then(ok, bad);
  };
  return b;
}
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: builder,
    rpc: async (fn: string) => ({ data: fn === "settings_for" ? [] : null, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
  }),
}));

import {
  createPeriodAction, deletePayComponentAction, deletePayInputAction, deletePayVariableAction, savePayComponentAction, savePeriodLinesAction,
} from "@/app/(app)/payroll/actions";

const emp = { emp_id: "EMP-001", entity_id: "EID01", name: "ทดสอบ", group_code: null, wage_type: "monthly", base_wage: 20000, sso_exempt: false, active: true, start_date: "2026-01-01", end_date: null };
const line = { empId: "EMP-001", workDaysOverride: null, values: {}, manual: {}, whtOverride: null } as unknown as Parameters<typeof savePeriodLinesAction>[2][number];

beforeEach(() => {
  state.bad = "";
  state.writes = [];
  state.tables = {
    employees: [emp],
    payroll_periods: [{ period_id: "PR-2026-01", entity_id: "EID01", year: 2026, month: 1, work_days_std: 26, pay_date: null, status: "draft", post_state: {} }],
    payroll_items: [{ emp_id: "EMP-001", emp_name: "ทดสอบ", inputs: {}, computed: {} }],
    pay_components: [{ code: "item1", name: "ค่าตำแหน่ง", kind: "earning", method: "fixed", amount: 1000, active: true, sort: 1 }],
    pay_rates: [{ effective_from: "2020-01-01", sso_rate: 5, sso_wage_min: 1650, sso_wage_max: 15000, pit_brackets: [], expense_rate: 50, expense_cap: 100000, personal_allowance: 60000 }],
  };
});

describe("คำนวณ & บันทึกงวด", () => {
  it("อ่านได้ครบ = บันทึกแถวของพนักงาน และยอดมีรายการเพิ่มอยู่ด้วย", async () => {
    const r = await savePeriodLinesAction("EID01", "PR-2026-01", [line]);
    expect(r).toEqual({ ok: true });
    expect(state.writes.map((w) => `${w.op} ${w.table}`)).toEqual(["update payroll_items"]);
    expect((state.writes[0].row as { gross: number }).gross).toBe(21000);
  });

  it.each(["pay_components", "pay_inputs", "pay_variables", "pay_rates", "employees", "payroll_periods", "payroll_items"])(
    "🚨 อ่าน %s ไม่ได้ = ไม่เขียนแถวไหนเลย + บอกเหตุ", async (t) => {
      state.bad = t;
      const r = await savePeriodLinesAction("EID01", "PR-2026-01", [line]);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/ฐานข้อมูลไม่ตอบ/);
      expect(state.writes).toEqual([]);
    });

  it("คนที่ไม่อยู่ในงวดแล้ว (ถูกเอาออกจากอีกจอ) = ไม่บันทึกใครเลย ไม่ใช่ข้ามเงียบ ๆ", async () => {
    const r = await savePeriodLinesAction("EID01", "PR-2026-01", [line, { ...line, empId: "EMP-009" }]);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/EMP-009.*รีเฟรช/) });
    expect(state.writes).toEqual([]);
  });
});

describe("สร้างงวด", () => {
  const input = { year: 2026, month: 2, workDaysStd: 26, payDate: "" };

  it("อ่านได้ = สร้างงวด + เติมพนักงาน", async () => {
    state.tables.payroll_periods = [];
    state.tables.payroll_items = [];
    expect((await createPeriodAction("EID01", input)).ok).toBe(true);
    expect(state.writes.map((w) => `${w.op} ${w.table}`)).toEqual(["insert payroll_periods", "insert payroll_items"]);
  });

  it("🚨 อ่านทะเบียนพนักงานไม่ได้ = ไม่สร้างงวดเปล่า", async () => {
    state.tables.payroll_periods = [];
    state.bad = "employees";
    expect(await createPeriodAction("EID01", input)).toMatchObject({ ok: false, error: expect.stringMatching(/ทะเบียนพนักงาน/) });
    expect(state.writes).toEqual([]);
  });
});

describe("ลบของที่สูตรอื่นอ้างอยู่ (ลบแล้วยอดคิดเป็น 0 เงียบ ๆ)", () => {
  const cases = [
    { what: "ช่องกรอก", del: deletePayInputAction, code: "in1", table: "pay_inputs", by: "pay_components", row: { code: "item9", name: "ค่าล่วงเวลา", kind: "earning", method: "per_unit", input_keys: ["in1"] } },
    { what: "ช่องกรอกในสูตรวันทำงาน", del: deletePayInputAction, code: "in1", table: "pay_inputs", by: "pay_variables", row: { code: "workdays_daily", name: "วันทำงาน (รายวัน)", source: "work_days_std", steps: [{ op: "sub", kind: "input", inputKey: "in1" }], work_days_for: "daily" } },
    { what: "ตัวแปร", del: deletePayVariableAction, code: "var1", table: "pay_variables", by: "pay_components", row: { code: "item9", name: "ค่าล่วงเวลา", kind: "earning", method: "variable", variable_code: "var1", multiplier: 1.5 } },
    { what: "รายการเพิ่ม/หัก", del: deletePayComponentAction, code: "item1", table: "pay_components", by: "pay_post_legs", row: { code: "leg1", name: "ค่าตำแหน่งแยกก้อน", amount_source: "component", component_code: "item1", category: "เงินเดือน" } },
  ];

  it.each(cases)("$what: มีคนใช้ = ไม่ลบ + บอกชื่อ · ไม่มีใครใช้ = ลบ 1 แถว", async ({ del, code, table, by, row }) => {
    state.tables[by] = [row];
    expect(await del("EID01", code)).toMatchObject({ ok: false, error: expect.stringContaining(row.name) });
    expect(state.writes).toEqual([]);
    state.tables[by] = [];
    expect(await del("EID01", code)).toEqual({ ok: true });
    expect(state.writes.map((w) => `${w.op} ${w.table}`)).toEqual([`delete ${table}`]);
  });

  it.each(cases)("🚨 $what: เช็คไม่ได้ว่ามีใครใช้ = ไม่ลบ", async ({ del, code, by }) => {
    state.bad = by;
    expect(await del("EID01", code)).toMatchObject({ ok: false, error: expect.stringMatching(/ยังไม่ได้ลบ — เช็คไม่ได้.*ฐานข้อมูลไม่ตอบ/) });
    expect(state.writes).toEqual([]);
  });

  it("เปลี่ยนวิธีคิดแล้วไม่เก็บรหัสช่อง/ตัวแปรเก่าค้างในแถว · วิธีคิดที่ใช้ยังเก็บครบ", async () => {
    const c = { code: "item9", name: "ค่าล่วงเวลา", kind: "earning" as const, inputKeys: ["in1"], variableCode: "var1", multiplier: 1.5, amount: 90 };
    await savePayComponentAction("EID01", { ...c, method: "fixed" });
    await savePayComponentAction("EID01", { ...c, method: "per_unit" });
    await savePayComponentAction("EID01", { ...c, method: "variable" });
    expect(state.writes.map((w) => w.row)).toMatchObject([
      { method: "fixed", input_keys: [], variable_code: null },
      { method: "per_unit", input_keys: ["in1"], variable_code: null },
      { method: "variable", input_keys: ["in1"], variable_code: "var1" },
    ]);
  });
});

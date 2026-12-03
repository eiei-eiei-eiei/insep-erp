import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant,
} from "./harness";
import { ENTITY_HEADER, ENTITY_MISMATCH_HINT } from "../../lib/shared/entityWorkspace";

/**
 * D192 — ทาง Y เฟส 5 (เงินเดือน · migration 0121) · พิสูจน์ 2 ทิศ ต่อทุกตารางเงินเดือน (สเปก ENTITY_WORKSPACE_SPEC 9.1)
 *
 *   1. A ไม่เห็นของ B — เลือก A: select ของ B = 0 · update/delete ของ B = 0 แถว (ของ B ยังอยู่) · insert ลง B = ถูกบล็อก
 *   2. A เห็นของตัวเองครบ (กันเทสผ่านเพราะ "ไม่เห็นอะไรเลย") + positive control: insert ลง B จาก "เลือก B" ผ่าน
 *   3. ไม่ส่ง header / header ขยะ / ผู้ใช้ถูกจำกัดส่ง B ⇒ ได้ A
 *   4. RPC ลงบัญชี/ถอน (entity_guard): กิจการ B ขณะเลือก A ⇒ บล็อก "รีเฟรช" · ของ B ไม่ขยับ
 *   5. ครบวง Q7: งวด PR-2026-09 **ชื่อเดียวกัน** ใน 2 กิจการ → ลงบัญชีทั้งคู่ไม่ชนกัน · บิลเข้ากิจการของงวด · ถอนของ B ไม่แตะ A
 *   6. ถอนงวดที่ลงก่อน 0121 (คีย์เดิมไม่มีกิจการ) ได้ — และไม่ไปแตะคีย์เดิมของอีกกิจการ
 *   7. ค่าตั้งเงินเดือนต่อกิจการ: CHECK บังคับ · เห็นเฉพาะของกิจการที่เลือก · เขียนของอีกกิจการไม่ได้
 *   8. คีย์ (Q6/Q7): รหัสกติกาเดียวกันได้ทั้ง 2 กิจการ · บรรทัดงวดชี้งวด/พนักงานคนละกิจการไม่ได้ (FK) · pay_rates ใช้ร่วม
 *   9. fn_payroll_data_entities (ป้าย "งวดเดิมอยู่กิจการอื่น") — คืนเฉพาะกิจการในสิทธิ์
 *
 * ★ ข้อมูลตั้งต้นสร้างด้วย service role (ตรวจผลด้วย service role) · ทุกข้อสิทธิ์ยิงด้วยผู้ใช้จริง (anon key + JWT)
 */

const EA = "EID01";
const EB = "EID02";
const h = (id: string) => ({ [ENTITY_HEADER]: id });
const PER = "PR-2026-09";      // งวดชื่อเดียวกันทั้ง 2 กิจการ (Q7)
const OLD = "PR-2026-08";      // งวดที่ "ลงก่อน 0121" (คีย์เดิม) ทั้ง 2 กิจการ
const ACC = (e: string) => `T-บัญชีเงินเดือน-${e}`;
const EMP = (e: string) => `T-EMP-${e}`;

let T: Tenant;
let cA: SupabaseClient;    // main · เลือก A
let cB: SupabaseClient;    // main · เลือก B
let cNone: SupabaseClient; // main · ไม่มี header → กิจการหลัก (A)
let cJunk: SupabaseClient; // main · header กิจการที่ไม่มีใน tenant → ถูกข้าม → A
let cLim: SupabaseClient;  // payroll_manager จำกัดเห็นแค่ A · ส่ง header B

/** ตารางเงินเดือนที่ทำตามกิจการ (สเปกส่วนที่ 3) — pay_rates ไม่อยู่ (ใช้ร่วม) */
const ALL = [
  "employees", "payroll_periods", "payroll_items",
  "pay_inputs", "pay_components", "pay_variables", "pay_post_legs",
] as const;

/** payload insert ตรง (ใช้ทั้งทิศ "ห้าม" และ positive control) */
const PAYLOAD: Record<string, (e: string, k: string) => Record<string, unknown>> = {
  employees: (e, k) => ({ entity_id: e, emp_id: `T-EX-${k}`, name: `ทดสอบ พนักงาน ${k}` }),
  payroll_periods: (e, k) => ({ entity_id: e, period_id: `PR-2030-${k === "a" ? "01" : "02"}`, year: 2030, month: k === "a" ? 1 : 2, work_days_std: 22 }),
  pay_inputs: (e, k) => ({ entity_id: e, code: `tx_${k}`, label: `ทดสอบ ช่อง ${k}` }),
  pay_components: (e, k) => ({ entity_id: e, code: `tc_${k}`, name: `ทดสอบ รายการ ${k}`, kind: "earning", method: "manual" }),
  pay_variables: (e, k) => ({ entity_id: e, code: `tv_${k}`, name: `ทดสอบ ตัวแปร ${k}`, source: "base_wage" }),
  pay_post_legs: (e, k) => ({ entity_id: e, code: `tl_${k}`, name: `ทดสอบ ขา ${k}`, amount_source: "gross", category: "ทดสอบ", active: false }),
};

async function seedEntity(e: string) {
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: e };
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${e} ${l}: ${r.error.message}`);
  };
  must("บัญชีเงิน", await db.from("bank_accounts").insert(
    { tenant_id: T.tenantId, account_id: `T-ACC-${e}`, account_name: ACC(e), entity_ids: [e], opening_balance: 0 }));
  must("ค่าตั้ง", await db.from("app_settings").insert([
    { ...b, kind: "payroll_pay_account", value: ACC(e) },
    { ...b, kind: "pay_group", value: `ทดสอบ กลุ่ม ${e}` },
  ]));
  // ★ รหัสกติกาเดียวกันทั้ง 2 กิจการ (Q6 — PK พ่วงกิจการ)
  must("ช่องกรอก", await db.from("pay_inputs").insert({ ...b, code: "ot", label: `ทดสอบ โอที ${e}` }));
  must("รายการ", await db.from("pay_components").insert({ ...b, code: "base", name: `ทดสอบ ฐาน ${e}`, kind: "earning", method: "manual" }));
  must("ตัวแปร", await db.from("pay_variables").insert({ ...b, code: "hourly_rate", name: `ทดสอบ อัตรา ${e}`, source: "base_wage" }));
  must("ขา", await db.from("pay_post_legs").insert([
    { ...b, code: "net", name: "สุทธิ", amount_source: "net", split_by_employee: true, category: "เงินเดือน", sort: 1 },
    { ...b, code: "sso", name: "ประกันสังคม", amount_source: "sso_total", split_by_employee: false, category: "ประกันสังคม", sort: 2 },
  ]));
  must("พนักงาน", await db.from("employees").insert({ ...b, emp_id: EMP(e), name: `ทดสอบ พนักงาน ${e}`, base_wage: 15000 }));
  must("งวด", await db.from("payroll_periods").insert([
    { ...b, period_id: PER, year: 2026, month: 9, work_days_std: 22 },
    { ...b, period_id: OLD, year: 2026, month: 8, work_days_std: 22 },
  ]));
  must("บรรทัด", await db.from("payroll_items").insert([
    { ...b, period_id: PER, emp_id: EMP(e), emp_name: `ทดสอบ พนักงาน ${e}`, net: e === EA ? 14000 : 9000, sso: 750, sso_employer: 750 },
    { ...b, period_id: OLD, emp_id: EMP(e), emp_name: `ทดสอบ พนักงาน ${e}`, net: 1000, sso: 0, sso_employer: 0 },
  ]));
  // งวด OLD ลงขา net ไว้แล้ว:
  //   A = "ลงก่อน 0121" → คีย์เดิม (ไม่มีกิจการ) + payload.entityId = A
  //   B = ลงหลัง 0121 → คีย์ใหม่พ่วงกิจการ (ก่อน 0121 สองกิจการถือคีย์เดิมพร้อมกันไม่ได้ — unique ต่อ tenant · นั่นคือปัญหาที่ 0121 แก้)
  const txId = `T-PAYOLD-${e}`;
  must("บิลเดิม", await db.from("transactions").insert({
    ...b, tx_id: txId, transaction_date: "2026-08-31", type: "รายจ่าย", account_name: ACC(e), category: "เงินเดือน",
    contact_name: `ทดสอบ พนักงาน ${e}`, base_amount: 1000, amount_after_discount: 1000, net_amount: 1000,
    status: "ปกติ", payment_date: "2026-08-31", idempotency_key: `${OLD}-net-${EMP(e)}-old-${e}`, source: "payroll",
  }));
  must("งวดเดิมลงแล้ว", await db.from("payroll_periods").update({
    status: "partial", post_state: { net: { txIds: [txId], date: "2026-08-31" } },
  }).eq("tenant_id", T.tenantId).eq("entity_id", e).eq("period_id", OLD));
  must("บันทึกกันซ้ำเดิม", await db.from("integration_log").insert({
    tenant_id: T.tenantId, action: "POST_PAYROLL", idempotency_key: e === EA ? `${OLD}-net` : `${e}:${OLD}-net`, status: "ok",
    message: "ทดสอบ ลงบัญชีงวดเดิม", payload: { entityId: e },
  }));
}

async function countAdmin(table: string, e: string): Promise<number> {
  const { count, error } = await admin().from(table).select("*", { count: "exact", head: true })
    .eq("tenant_id", T.tenantId).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
async function countAs(c: SupabaseClient, table: string, e: string): Promise<number> {
  const { count, error } = await c.from(table).select("*", { count: "exact", head: true }).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
const periodOf = async (e: string, p: string) => {
  const { data, error } = await admin().from("payroll_periods").select("status, post_state")
    .eq("tenant_id", T.tenantId).eq("entity_id", e).eq("period_id", p).single();
  if (error) throw new Error(error.message);
  return data as { status: string; post_state: Record<string, { txIds: string[] }> };
};
const logOf = async (key: string) => {
  const { data, error } = await admin().from("integration_log").select("status, payload")
    .eq("tenant_id", T.tenantId).eq("action", "POST_PAYROLL").eq("idempotency_key", key);
  if (error) throw new Error(error.message);
  return (data ?? []) as { status: string; payload: { entityId?: string } }[];
};
const netPayload = (e: string, amount: number) => ({
  entityId: e, accountName: ACC(e), category: "เงินเดือน", contactName: "",
  lines: [{ empId: EMP(e), contactName: `ทดสอบ พนักงาน ${e}`, description: `ทดสอบ เงินเดือน ${e}`, amount }],
});

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("payY");
  const db = admin();
  const r = await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "เงินเดือนทดสอบกิจการที่สอง", is_vat: true });
  if (r.error) throw new Error(`สร้าง ${EB}: ${r.error.message}`);
  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  cNone = await signIn(T);
  cJunk = await signIn(T, h("EID98"));
  const lim = await seedUser(T, "payroll_manager", h(EB));
  const upd = await db.from("profiles").update({ allowed_entity_ids: [EA] }).eq("id", lim.userId);
  if (upd.error) throw new Error(`จำกัดกิจการ: ${upd.error.message}`);
  cLim = lim.client;
  await seedEntity(EA);
  await seedEntity(EB);
}, 300_000);

afterAll(async () => {
  for (const c of [cA, cB, cNone, cJunk, cLim]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("① + ② ทุกตารางเงินเดือน: A ไม่เห็นของ B · A เห็นของตัวเองครบ", () => {
  it.each(ALL)("%s — select", async (t) => {
    const seededA = await countAdmin(t, EA);
    const seededB = await countAdmin(t, EB);
    expect(seededA, "positive control: ต้องมีข้อมูลของ A").toBeGreaterThan(0);
    expect(seededB, "positive control: ต้องมีข้อมูลของ B").toBeGreaterThan(0);
    expect(await countAs(cA, t, EB), "เลือก A แล้วเห็นของ B").toBe(0);
    expect(await countAs(cA, t, EA), "เลือก A ต้องเห็นของ A ครบ").toBe(seededA);
    expect(await countAs(cB, t, EA), "เลือก B แล้วเห็นของ A").toBe(0);
    expect(await countAs(cB, t, EB), "เลือก B ต้องเห็นของ B ครบ").toBe(seededB);
    // ไม่กรองเองเลย (โค้ดลืมกรอง) ก็ยังเห็นแค่กิจการเดียว = "ลืมกรอง = มองไม่เห็น"
    const { data } = await cA.from(t).select("entity_id");
    expect(new Set((data ?? []).map((x) => x.entity_id))).toEqual(new Set([EA]));
  });

  it.each(ALL)("%s — update/delete ของ B จากฝั่ง A = 0 แถว · ของ B ยังอยู่", async (t) => {
    const before = await countAdmin(t, EB);
    const u = await cA.from(t).update({ entity_id: EB }).eq("entity_id", EB).select();
    expect(u.error, u.error?.message).toBeNull();
    expect(u.data ?? []).toHaveLength(0);
    const d = await cA.from(t).delete().eq("entity_id", EB).select();
    expect(d.data ?? []).toHaveLength(0);
    expect(await countAdmin(t, EB)).toBe(before);
  });

  it.each(Object.keys(PAYLOAD))("%s — insert ลง B จากฝั่ง A ถูกบล็อก · จากฝั่ง B ผ่าน (positive control)", async (t) => {
    const bad = await cA.from(t).insert(PAYLOAD[t](EB, "a"));
    expect(bad.error, "เลือก A แต่ insert ลง B ต้องล้ม").not.toBeNull();
    const ok = await cB.from(t).insert(PAYLOAD[t](EB, "b"));
    expect(ok.error, ok.error?.message).toBeNull();
  });

  it.each(["employees", "payroll_periods", "pay_inputs"])("🚫 %s ไม่มีค่าปริยายของ entity_id — ลืมส่ง = ล้มดัง", async (t) => {
    const p = PAYLOAD[t](EA, "noent");
    delete p.entity_id;
    const r = await cA.from(t).insert(p);
    expect(r.error).not.toBeNull();
  });
});

describe("③ header ไม่ใช่ด่าน — ไม่มี/ขยะ/นอกสิทธิ์ ⇒ ได้กิจการหลัก/ในสิทธิ์", () => {
  it.each([["ไม่มี header", () => cNone], ["header ขยะ", () => cJunk], ["ผู้ใช้จำกัด A ส่ง header B", () => cLim]] as const)(
    "%s ⇒ เห็นแค่ A", async (_l, c) => {
      expect(await countAs(c(), "payroll_items", EB)).toBe(0);
      expect(await countAs(c(), "payroll_items", EA)).toBe(await countAdmin("payroll_items", EA));
      expect(await countAs(c(), "employees", EB)).toBe(0);
    });

  it("ผู้ใช้จำกัด A ลงบัญชีงวดของ B ไม่ได้ · แก้กติกาของ A ได้ (positive control — มี pay.config จริง)", async () => {
    const bad = await cLim.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "sso", p_date: "2026-10-15", p_payload: { amount: 1 } });
    expect(bad.error?.message ?? "").toContain(ENTITY_MISMATCH_HINT);
    const ok = await cLim.from("pay_inputs").update({ sort: 7 }).eq("entity_id", EA).eq("code", "ot").select("code");
    expect(ok.error, ok.error?.message).toBeNull();
    expect(ok.data).toHaveLength(1);
  });
});

describe("④ RPC ลงบัญชี/ถอน: กิจการ B ขณะเลือก A ⇒ บล็อก (entity_guard) · ของ B ไม่ขยับ", () => {
  it("fn_post_payroll / fn_unpost_payroll — ส่งกิจการ B ขณะเลือก A ⇒ บล็อก (บอกให้รีเฟรช) · งวด/บิลของ B ไม่ขยับ", async () => {
    const before = await periodOf(EB, OLD);
    const txB = await countAdmin("transactions", EB);
    const p = await cA.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: netPayload(EB, 9000) });
    expect(p.error?.message ?? "").toContain(ENTITY_MISMATCH_HINT);
    const u = await cA.rpc("fn_unpost_payroll", { p_entity: EB, p_period_id: OLD, p_kind: "net" });
    expect(u.error?.message ?? "").toContain(ENTITY_MISMATCH_HINT);
    expect(await periodOf(EB, OLD)).toEqual(before);
    expect(await countAdmin("transactions", EB)).toBe(txB);
  });

  it("ส่งกิจการว่าง ⇒ บล็อก (ไม่ตกกิจการไหนเงียบ ๆ)", async () => {
    const r = await cA.rpc("fn_post_payroll", { p_entity: "", p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: {} });
    expect(r.error?.message ?? "").toMatch(/ไม่ได้ระบุกิจการ/);
  });

  it("ลายเซ็นเดิม (ไม่มี p_entity) ถูกถอดแล้ว — โค้ดเก่าที่ลืมส่งกิจการล้มดัง ไม่ลงกิจการไหนเงียบ ๆ", async () => {
    const r = await cA.rpc("fn_post_payroll", { p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: {} });
    expect(r.error).not.toBeNull();
  });
});

describe("⑤ ครบวง Q7: งวด PR-2026-09 ชื่อเดียวกันใน 2 กิจการ — ลงบัญชีทั้งคู่ไม่ชน · บิลเข้ากิจการของงวด", () => {
  it("ลงขา net ของ A และ B (งวดชื่อเดียวกัน) → สำเร็จทั้งคู่ · บิลอยู่กิจการของงวด · คีย์พ่วงกิจการ", async () => {
    const a = await cA.rpc("fn_post_payroll", { p_entity: EA, p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: netPayload(EA, 14000) });
    const b = await cB.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: netPayload(EB, 9000) });
    expect(a.error, a.error?.message).toBeNull();
    expect(b.error, b.error?.message).toBeNull();
    expect((a.data as { ok: boolean }).ok).toBe(true);
    expect((b.data as { ok: boolean }).ok).toBe(true);
    const ids = [...(a.data as { tx_ids: string[] }).tx_ids, ...(b.data as { tx_ids: string[] }).tx_ids];
    const { data } = await admin().from("transactions").select("entity_id, net_amount, idempotency_key, account_name")
      .eq("tenant_id", T.tenantId).in("tx_id", ids).order("entity_id");
    expect(data).toEqual([
      { entity_id: EA, net_amount: 14000, idempotency_key: `${EA}:${PER}-net-${EMP(EA)}`, account_name: ACC(EA) },
      { entity_id: EB, net_amount: 9000, idempotency_key: `${EB}:${PER}-net-${EMP(EB)}`, account_name: ACC(EB) },
    ]);
    expect((await logOf(`${EA}:${PER}-net`)).map((x) => x.status)).toEqual(["ok"]);
    expect((await logOf(`${EB}:${PER}-net`)).map((x) => x.status)).toEqual(["ok"]);
  });

  it("🚨 บิลเข้ากิจการของงวดเสมอ — payload.entityId ชี้อีกกิจการก็ไม่มีผล (เลิก payroll_entity · ปิด 2 นิยาม)", async () => {
    const r = await cB.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "sso", p_date: "2026-10-15", p_payload: { entityId: EA, accountName: ACC(EB), category: "ประกันสังคม", contactName: "สปส.", description: "ทดสอบ สปส.", amount: 1500 } });
    expect(r.error, r.error?.message).toBeNull();
    const ids = (r.data as { tx_ids: string[] }).tx_ids;
    const { data } = await admin().from("transactions").select("entity_id, idempotency_key").eq("tenant_id", T.tenantId).in("tx_id", ids);
    expect(data).toEqual([{ entity_id: EB, idempotency_key: `${EB}:${PER}-sso` }]);
  });

  it("สถานะงวดนับขาที่เปิดใช้ \"ของกิจการนี้\" — B ครบ 2 ขา = posted · A ลงขาเดียว = partial", async () => {
    expect((await periodOf(EB, PER)).status).toBe("posted");
    expect((await periodOf(EA, PER)).status).toBe("partial");
  });

  it("บรรทัดงวดผูก tx เฉพาะของกิจการตัวเอง (งวดชื่อเดียวกัน + กรองกิจการ)", async () => {
    const { data } = await admin().from("payroll_items").select("entity_id, tx_id")
      .eq("tenant_id", T.tenantId).eq("period_id", PER).order("entity_id");
    expect(data!.map((x) => x.entity_id)).toEqual([EA, EB]);
    expect(data!.every((x) => x.tx_id)).toBe(true);
    expect(data![0].tx_id).not.toBe(data![1].tx_id);
  });

  it("ถอนขา net ของ B → บิลของ B ยกเลิก · ของ A ไม่ขยับ · บันทึกกันซ้ำของ A ยัง ok", async () => {
    const r = await cB.rpc("fn_unpost_payroll", { p_entity: EB, p_period_id: PER, p_kind: "net" });
    expect(r.error, r.error?.message).toBeNull();
    expect((r.data as { voided: number }).voided).toBe(1);
    // ★ 0125 (D195): บิลที่ยกเลิกได้คีย์ใหม่ <คีย์เดิม>#void-<tx_id> — หาด้วยคีย์ขึ้นต้น
    const row = async (e: string) => (await admin().from("transactions").select("tx_id, status, idempotency_key")
      .eq("tenant_id", T.tenantId).eq("entity_id", e).like("idempotency_key", `${e}:${PER}-net-${EMP(e)}%`).single()).data!;
    const b = await row(EB);
    expect(b.status).toBe("ยกเลิก");
    expect(b.idempotency_key).toBe(`${EB}:${PER}-net-${EMP(EB)}#void-${b.tx_id}`);
    const a = await row(EA);
    expect(a.status).toBe("ปกติ");
    expect(a.idempotency_key).toBe(`${EA}:${PER}-net-${EMP(EA)}`);
    expect((await logOf(`${EB}:${PER}-net`)).map((x) => x.status)).toEqual(["duplicate"]);
    expect((await logOf(`${EA}:${PER}-net`)).map((x) => x.status)).toEqual(["ok"]);
    expect((await periodOf(EB, PER)).post_state).not.toHaveProperty("net");
    expect((await periodOf(EA, PER)).post_state).toHaveProperty("net");
  });

  it("D195 (0125): ถอนแล้วลงขาเดิมซ้ำได้ — 2 รอบ · บิลใหม่ถือคีย์เดิม · บิลที่ยกเลิกยังอยู่ครบ (เดิมชน tx_idem)", async () => {
    for (let round = 1; round <= 2; round++) {
      const p = await cB.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "net", p_date: "2026-09-30", p_payload: netPayload(EB, 9000) });
      expect(p.error, `รอบ ${round}: ${p.error?.message}`).toBeNull();
      expect((p.data as { ok: boolean; duplicate: boolean }).duplicate, `รอบ ${round}`).toBe(false);
      const live = await admin().from("transactions").select("status")
        .eq("tenant_id", T.tenantId).eq("idempotency_key", `${EB}:${PER}-net-${EMP(EB)}`).single();
      expect(live.data!.status).toBe("ปกติ");
      const u = await cB.rpc("fn_unpost_payroll", { p_entity: EB, p_period_id: PER, p_kind: "net" });
      expect(u.error, u.error?.message).toBeNull();
    }
    const all = await admin().from("transactions").select("status, idempotency_key")
      .eq("tenant_id", T.tenantId).eq("entity_id", EB).like("idempotency_key", `${EB}:${PER}-net-%`);
    // ครั้งแรก (เทสก่อนหน้า) + 2 รอบนี้ = ยกเลิก 3 ใบ คีย์ไม่ซ้ำกัน · ของ A ไม่ถูกแตะ
    expect(all.data!.map((x) => x.status)).toEqual(["ยกเลิก", "ยกเลิก", "ยกเลิก"]);
    expect(new Set(all.data!.map((x) => x.idempotency_key)).size).toBe(3);
    expect(all.data!.every((x) => x.idempotency_key!.includes("#void-"))).toBe(true);
  });

  it("D195 (0125): บิลที่ยกเลิกก่อน 0125 (คีย์ยังค้าง) — ลงซ้ำแล้วระบบปล่อยคีย์ให้เอง · บิลอื่นของ tenant ไม่ถูกแตะ", async () => {
    const db = admin();
    const base = { tenant_id: T.tenantId, entity_id: EB, transaction_date: "2026-09-30", type: "รายจ่าย", account_name: ACC(EB),
      category: "เงินเดือน", base_amount: 50, amount_after_discount: 50, net_amount: 50, payment_date: "2026-09-30", source: "payroll" };
    // จำลองบิลที่ถอนด้วย 0121 (ยกเลิกแต่ถือคีย์) + บิลปกติที่คีย์คล้ายกัน (ต้องไม่โดน)
    const i1 = await db.from("transactions").insert({ ...base, tx_id: "T-HEAL-OLD", status: "ยกเลิก", idempotency_key: `${EB}:${PER}-heal` });
    expect(i1.error, i1.error?.message).toBeNull();
    const i2 = await db.from("transactions").insert({ ...base, tx_id: "T-HEAL-OTHER", status: "ยกเลิก", idempotency_key: `${EB}:${PER}-healx` });
    expect(i2.error, i2.error?.message).toBeNull();
    const p = await cB.rpc("fn_post_payroll", { p_entity: EB, p_period_id: PER, p_kind: "heal", p_date: "2026-09-30",
      p_payload: { accountName: ACC(EB), category: "เงินเดือน", contactName: "", description: "ทดสอบ ซ่อมคีย์", amount: 50 } });
    expect(p.error, p.error?.message).toBeNull();
    expect((p.data as { ok: boolean }).ok).toBe(true);
    const keyOf = async (tx: string) => (await db.from("transactions").select("idempotency_key").eq("tenant_id", T.tenantId).eq("tx_id", tx).single()).data!.idempotency_key;
    expect(await keyOf("T-HEAL-OLD")).toBe(`${EB}:${PER}-heal#void-T-HEAL-OLD`);
    expect(await keyOf("T-HEAL-OTHER")).toBe(`${EB}:${PER}-healx`);
    const live = await db.from("transactions").select("status").eq("tenant_id", T.tenantId).eq("idempotency_key", `${EB}:${PER}-heal`).single();
    expect(live.data!.status).toBe("ปกติ");
  });
});

describe("⑥ ถอนงวดที่ลงก่อน 0121 (คีย์เดิมไม่มีกิจการ)", () => {
  it("🚨 B ถอนงวดชื่อเดียวกัน → บันทึกคีย์ใหม่ของ B เป็น duplicate · บันทึกคีย์เดิมของ A (ชื่องวดตรงกัน) ไม่ถูกแตะ", async () => {
    const r = await cB.rpc("fn_unpost_payroll", { p_entity: EB, p_period_id: OLD, p_kind: "net" });
    expect(r.error, r.error?.message).toBeNull();
    expect((r.data as { voided: number }).voided).toBe(1);
    expect((await logOf(`${EB}:${OLD}-net`)).map((x) => x.status)).toEqual(["duplicate"]);
    // คีย์เดิมตรงกับ "PR-2026-08-net" ทุกตัวอักษร แต่ payload เป็นของ A ⇒ ต้องไม่โดน
    expect((await logOf(`${OLD}-net`)).map((x) => [x.payload.entityId, x.status])).toEqual([[EA, "ok"]]);
    expect((await periodOf(EB, OLD)).status).toBe("draft");
    expect((await periodOf(EA, OLD)).status).toBe("partial");
  });

  it("A ถอนงวดที่ลงก่อน 0121 ได้ (หาคีย์เดิมเจอ) → บันทึกคีย์เดิมเป็น duplicate · บิลเดิมของ A ยกเลิก", async () => {
    const r = await cA.rpc("fn_unpost_payroll", { p_entity: EA, p_period_id: OLD, p_kind: "net" });
    expect(r.error, r.error?.message).toBeNull();
    expect((await logOf(`${OLD}-net`)).map((x) => x.status)).toEqual(["duplicate"]);
    const { data } = await admin().from("transactions").select("status").eq("tenant_id", T.tenantId).eq("tx_id", `T-PAYOLD-${EA}`).single();
    expect(data!.status).toBe("ยกเลิก");
  });
});

describe("⑦ ค่าตั้งเงินเดือนต่อกิจการ (app_settings.entity_id · 0121)", () => {
  it("CHECK: ค่าตั้งเงินเดือนไม่มี entity_id = ล้ม (ลืมส่งกิจการไม่ตกเป็นค่ากลาง)", async () => {
    for (const kind of ["payroll_pay_account", "payroll_hours_per_day", "pay_group"]) {
      const r = await admin().from("app_settings").insert({ tenant_id: T.tenantId, kind, value: "ทดสอบ" });
      expect(r.error?.message ?? "", kind).toMatch(/app_settings_entity_scope_check/);
    }
  });

  it("settings_for ได้บัญชีจ่ายเงินเดือนของกิจการที่เลือก (ไม่ปนกัน) · select ตรงก็เห็นแค่ของตัวเอง", async () => {
    const a = await cA.rpc("settings_for", { p_kinds: ["payroll_pay_account"], p_entity: EA });
    const b = await cB.rpc("settings_for", { p_kinds: ["payroll_pay_account"], p_entity: EB });
    expect((a.data as { value: string }[]).map((x) => x.value)).toEqual([ACC(EA)]);
    expect((b.data as { value: string }[]).map((x) => x.value)).toEqual([ACC(EB)]);
    const raw = await cA.from("app_settings").select("value, entity_id").eq("kind", "pay_group");
    expect(raw.data).toEqual([{ value: `ทดสอบ กลุ่ม ${EA}`, entity_id: EA }]);
  });

  it("เลือก A แล้วเขียนค่าตั้งเงินเดือนของ B ไม่ได้ · ลบของ B ได้ 0 แถว", async () => {
    const ins = await cA.from("app_settings").insert({ kind: "payroll_rounding", value: "satang", entity_id: EB });
    expect(ins.error).not.toBeNull();
    const del = await cA.from("app_settings").delete().eq("kind", "payroll_pay_account").eq("entity_id", EB).select();
    expect(del.data ?? []).toHaveLength(0);
    const { data } = await admin().from("app_settings").select("value").eq("tenant_id", T.tenantId).eq("entity_id", EB).eq("kind", "payroll_pay_account");
    expect(data).toEqual([{ value: ACC(EB) }]);
  });
});

describe("⑧ คีย์ (Q6 · Q7)", () => {
  it("รหัสกติกาเดียวกันมีได้ทั้ง 2 กิจการ (PK พ่วงกิจการ) · แต่ซ้ำในกิจการเดียวไม่ได้", async () => {
    for (const t of ["pay_inputs", "pay_components", "pay_variables", "pay_post_legs"]) {
      const { data } = await admin().from(t).select("entity_id").eq("tenant_id", T.tenantId).eq("code", t === "pay_inputs" ? "ot" : t === "pay_components" ? "base" : t === "pay_variables" ? "hourly_rate" : "net");
      expect(new Set((data ?? []).map((x) => x.entity_id)), t).toEqual(new Set([EA, EB]));
    }
    const dup = await cA.from("pay_inputs").insert({ entity_id: EA, code: "ot", label: "ทดสอบ ซ้ำ" });
    expect(dup.error).not.toBeNull();
  });

  it("สูตรวันทำงานชนิดละ 1 แถว \"ต่อกิจการ\" (unique พ่วงกิจการ)", async () => {
    const row = (e: string, code: string) => ({ tenant_id: T.tenantId, entity_id: e, code, name: "ทดสอบ วันทำงาน", source: "work_days_std", work_days_for: "daily" });
    const a = await admin().from("pay_variables").insert(row(EA, "workdays_daily"));
    const b = await admin().from("pay_variables").insert(row(EB, "workdays_daily"));
    expect(a.error ?? b.error).toBeNull();
    const dup = await admin().from("pay_variables").insert(row(EA, "workdays_daily_2"));
    expect(dup.error?.message ?? "").toMatch(/pay_variables_work_days_for_uq/);
  });

  it("🚨 บรรทัดงวดชี้พนักงาน/งวดของอีกกิจการไม่ได้ (FK พ่วงกิจการ — แม้ service role)", async () => {
    const db = admin();
    const crossEmp = await db.from("payroll_items").insert({
      tenant_id: T.tenantId, entity_id: EA, period_id: PER, emp_id: EMP(EB), emp_name: "ทดสอบ ข้ามกิจการ",
    });
    expect(crossEmp.error?.message ?? "").toMatch(/payroll_items_emp_fkey/);
    const crossPeriod = await db.from("payroll_items").insert({
      tenant_id: T.tenantId, entity_id: EA, period_id: "PR-2099-01", emp_id: EMP(EA), emp_name: "ทดสอบ งวดไม่มี",
    });
    expect(crossPeriod.error?.message ?? "").toMatch(/payroll_items_period_fkey/);
  });

  it("ชุดอัตราตามกฎหมาย (pay_rates) ใช้ร่วมทั้ง tenant — เห็นจากทั้ง 2 กิจการ", async () => {
    const ins = await admin().from("pay_rates").insert({ tenant_id: T.tenantId, effective_from: "2026-01-01", sso_rate: 5, sso_wage_max: 15000 });
    expect(ins.error, ins.error?.message).toBeNull();
    for (const c of [cA, cB]) {
      const { data } = await c.from("pay_rates").select("effective_from");
      expect((data ?? []).map((x) => x.effective_from)).toEqual(["2026-01-01"]);
    }
  });
});

describe("⑨ fn_payroll_data_entities — ป้าย 'งวดเดิมอยู่กิจการอื่น'", () => {
  it("main เห็นทุกกิจการที่มีงวด/พนักงาน (ไม่ขึ้นกับกิจการที่เลือก)", async () => {
    const a = await cA.rpc("fn_payroll_data_entities");
    const b = await cB.rpc("fn_payroll_data_entities");
    expect(a.error ?? b.error).toBeNull();
    expect(a.data).toEqual([EA, EB]);
    expect(b.data).toEqual([EA, EB]);
  });
  it("ผู้ใช้จำกัด A — ไม่รู้ว่ากิจการนอกสิทธิ์มีเงินเดือน", async () => {
    const r = await cLim.rpc("fn_payroll_data_entities");
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toEqual([EA]);
  });
  it("กิจการที่ไม่มีงวด/พนักงาน ไม่อยู่ในลิสต์", async () => {
    const r = await admin().from("entities").insert({ tenant_id: T.tenantId, entity_id: "EID03", name: "ไม่มีเงินเดือน" });
    expect(r.error, r.error?.message).toBeNull();
    const x = await cA.rpc("fn_payroll_data_entities");
    expect(x.data).toEqual([EA, EB]);
  });
});

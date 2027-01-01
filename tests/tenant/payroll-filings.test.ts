import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";

/**
 * D251 (migration 0146) — "ยื่นแล้ว" ของเอกสารเงินเดือน · ยิง Supabase จริง
 *
 *   1. กดได้เมื่องวดลงบัญชีแล้ว (ครบ/บางขา) · งวดร่าง/ไม่มีงวด = ไม่ได้ · กดซ้ำ = ไม่ได้ · วันล่วงหน้า = ไม่ได้
 *   2. ถอน = แถวยังอยู่เป็นประวัติ · ถอนแล้วกดใหม่ได้ · ถอนได้เฉพาะ pay.config
 *   3. ใครเห็นอะไร (2 ทิศ): บัญชีเห็นเฉพาะแบบบัญชี · เงินเดือนเห็นเฉพาะแบบเงินเดือน
 *   4. ฝั่งบัญชีถอน/ติ๊กแถวของเงินเดือนไม่ได้ และกลับกัน · เขียนตรงไม่ได้ · กิจการอื่นไม่ได้
 */
let T: Tenant;
let main: SupabaseClient, pay: SupabaseClient, payHead: SupabaseClient, acct: SupabaseClient;
const EB = "EID02";

const file = (c: SupabaseClient, kind: string, period: string, on: string | null = "2026-12-07", e = T.entityId) =>
  c.rpc("fn_file_payroll_doc", { p_entity: e, p_kind: kind, p_period: period, p_filed_on: on, p_note: "" });
const unfile = (c: SupabaseClient, kind: string, period: string, e = T.entityId) =>
  c.rpc("fn_unfile_payroll_doc", { p_entity: e, p_kind: kind, p_period: period, p_note: "" });
const kindsSeen = async (c: SupabaseClient) => {
  const r = await c.from("tax_filings").select("kind").is("reopened_at", null);
  if (r.error) throw new Error(r.error.message);
  return [...new Set((r.data ?? []).map((x) => x.kind as string))].sort();
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("payfiling");
  const e2 = await admin().from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "ทดสอบ กิจการ B", is_vat: true });
  if (e2.error) throw new Error(e2.error.message);
  const p = await admin().from("payroll_periods").insert([
    { tenant_id: T.tenantId, entity_id: T.entityId, period_id: "PR-2026-11", year: 2026, month: 11, work_days_std: 22, status: "posted" },
    { tenant_id: T.tenantId, entity_id: T.entityId, period_id: "PR-2026-10", year: 2026, month: 10, work_days_std: 22, status: "partial" },
    { tenant_id: T.tenantId, entity_id: T.entityId, period_id: "PR-2026-12", year: 2026, month: 12, work_days_std: 22, status: "draft" },
    { tenant_id: T.tenantId, entity_id: T.entityId, period_id: "PR-2025-12", year: 2025, month: 12, work_days_std: 22, status: "draft" },
  ]);
  if (p.error) throw new Error(p.error.message);
  const h = { [ENTITY_HEADER]: T.entityId };
  main = await signIn(T, h);
  pay = (await seedUser(T, "payroll", h)).client;
  payHead = (await seedUser(T, "payroll_manager", h)).client;
  acct = (await seedUser(T, "accounting", h)).client;
}, 180_000);
afterAll(async () => { await cleanupTestTenants(); });

describe("① กดยื่นแล้ว", () => {
  it("งวดที่ลงบัญชีครบ/บางขา = ได้ · พนักงานเงินเดือนกดได้", async () => {
    for (const [k, p] of [["pnd1", "2026-11"], ["sso110", "2026-11"], ["pnd1", "2026-10"], ["pnd1k", "2026"]]) {
      const { data, error } = await file(pay, k, p);
      expect(error, error?.message).toBeNull();
      expect(data, `${k} ${p}`).toMatchObject({ ok: true });
    }
  });
  it("🚨 งวดร่าง / ไม่มีงวด / ปีที่มีแต่งวดร่าง = ไม่ได้ พร้อมบอกให้ลงบัญชีก่อน", async () => {
    for (const [k, p] of [["pnd1", "2026-12"], ["sso110", "2026-01"], ["pnd1k", "2025"]]) {
      const { data } = await file(pay, k, p);
      expect((data as { ok: boolean }).ok, `${k} ${p}`).toBe(false);
      expect((data as { error: string }).error).toMatch(/ลงบัญชี/);
    }
  });
  it("กดซ้ำ = บอกให้ถอนก่อน · ชนิด/งวด/วันที่ผิด = ปฏิเสธ", async () => {
    expect((await file(pay, "pnd1", "2026-11")).data).toMatchObject({ ok: false });
    for (const a of [["vat", "2026-11"], ["pnd1", "2026"], ["pnd1", "2026-13"], ["pnd1k", "2026-11"]] as const) expect((await file(pay, a[0], a[1])).error, a.join()).not.toBeNull();
    expect((await file(pay, "sso110", "2026-10", null)).error).not.toBeNull();
    expect((await file(pay, "sso110", "2026-10", "2099-01-01")).error?.message).toMatch(/ล่วงหน้า/);
  });
});

describe("② ถอน", () => {
  it("🚨 พนักงานเงินเดือนถอนไม่ได้ · หัวหน้าถอนได้ · แถวยังอยู่เป็นประวัติ · กดใหม่ได้", async () => {
    expect((await unfile(pay, "sso110", "2026-11")).error).not.toBeNull();
    expect((await unfile(payHead, "sso110", "2026-11")).data).toMatchObject({ ok: true });
    const all = await admin().from("tax_filings").select("reopened_at, reopened_by").eq("tenant_id", T.tenantId).eq("kind", "sso110").eq("period", "2026-11");
    expect(all.data).toHaveLength(1);
    expect(all.data![0].reopened_by).not.toBeNull();
    expect((await unfile(payHead, "sso110", "2026-11")).data).toMatchObject({ ok: false });
    expect((await file(pay, "sso110", "2026-11")).data).toMatchObject({ ok: true });
  });
});

describe("③ บัญชีกับเงินเดือนไม่ปนกัน", () => {
  it("🚨 ต่างฝ่ายเห็นเฉพาะแบบของตัวเอง · เจ้าของเห็นครบ", async () => {
    const r = await main.rpc("fn_file_tax", { p_kind: "pnd3", p_period: "2026-11", p_entity: T.entityId, p_filed_on: null, p_note: "" });
    expect(r.data, r.error?.message).toMatchObject({ ok: true });
    expect(await kindsSeen(acct)).toEqual(["pnd3"]);
    expect(await kindsSeen(pay)).toEqual(["pnd1", "pnd1k", "sso110"]);
    expect(await kindsSeen(main)).toEqual(["pnd1", "pnd1k", "pnd3", "sso110"]);
  });
  it("🚨 ทางของบัญชีแตะแถวเงินเดือนไม่ได้ และกลับกัน (แม้เป็นเจ้าของ)", async () => {
    for (const fn of ["fn_file_tax", "fn_unfile_tax"]) {
      const { error } = await main.rpc(fn, { p_kind: "pnd1", p_period: "2026-11", p_entity: T.entityId, p_note: "", ...(fn === "fn_file_tax" ? { p_filed_on: null } : {}) });
      expect(error?.message, fn).toMatch(/ไม่รู้จักชนิดภาษี/);
    }
    expect((await unfile(main, "pnd3", "2026-11")).error?.message).toMatch(/ไม่รู้จักเอกสารเงินเดือน/);
    // positive control: ทางของบัญชีถอนแบบของตัวเองยังทำได้
    expect((await main.rpc("fn_unfile_tax", { p_kind: "pnd3", p_period: "2026-11", p_entity: T.entityId, p_note: "" })).data).toMatchObject({ ok: true });
  });
  it("🚨 ฝ่ายบัญชีกดไม่ได้ · เขียนตารางตรงไม่ได้ · กิจการอื่นที่ไม่ได้เลือกอยู่ไม่ได้", async () => {
    expect((await file(acct, "pnd1", "2026-10")).error).not.toBeNull();
    const ins = await pay.from("tax_filings").insert({ tenant_id: T.tenantId, entity_id: T.entityId, kind: "sso110", period: "2026-10" });
    expect(ins.error).not.toBeNull();
    expect((await file(main, "pnd1", "2026-11", "2026-12-07", EB)).error).not.toBeNull();
  });
});

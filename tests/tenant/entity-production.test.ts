import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant,
} from "./harness";
import { ENTITY_HEADER, ENTITY_MISMATCH_HINT } from "../../lib/shared/entityWorkspace";

/**
 * D189 — ทาง Y เฟส 2 (ผลิต · migration 0116) · พิสูจน์ 2 ทิศ ต่อทุกตารางผลิต (สเปก ENTITY_WORKSPACE_SPEC 9.1)
 *
 *   1. A ไม่เห็นของ B — เลือก A: select ของ B = 0 · update/delete ของ B = 0 แถว (ของ B ยังอยู่) · insert ลง B = ถูกบล็อก
 *   2. A เห็นของตัวเองครบ — นับเท่าที่ seed (กันเทสผ่านเพราะ "ไม่เห็นอะไรเลย")
 *      + positive control ของข้อ 1: payload เดียวกัน insert ลง B จาก "เลือก B อยู่" ผ่าน
 *   3. ไม่ส่ง header / header ขยะ / ผู้ใช้ถูกจำกัดส่ง B ⇒ ได้ A (ไม่เห็น B · เขียน B ไม่ได้)
 *   4. RPC ผลิต + สรรพสามิตทุกตัว: กิจการของ B ขณะเลือก A ⇒ บล็อก (ข้อความ "รีเฟรช") · ของ A ⇒ ผ่าน
 *   5. ครบวงในกิจการ B: รับวัตถุดิบ → หมัก → ปิด batch → ปรุง → บรรจุ → ขาย ⇒ ยอดเดือนของ B ครบ · ของ A ว่าง
 *      · สต็อก B ลด A ไม่ขยับ · เลข batch นับต่อกิจการ
 *
 * 🚨 เทสสิทธิ์ต้องล็อกอินเป็นผู้ใช้จริง (anon key + JWT) — service role bypass RLS (ใช้แค่ seed/ตรวจผล)
 */

const EA = "EID01";
const EB = "EID02";
const MONTH = "2026-05";
const h = (id: string) => ({ [ENTITY_HEADER]: id });

let T: Tenant;
let cA: SupabaseClient;    // main · เลือก A
let cB: SupabaseClient;    // main · เลือก B
let cNone: SupabaseClient; // main · ไม่มี header → กิจการหลัก (A)
let cJunk: SupabaseClient; // main · header กิจการที่ไม่มีใน tenant → ถูกข้าม → A
let cLim: SupabaseClient;  // general_staff จำกัดเห็นแค่ A · ส่ง header B

/** ข้อมูลตั้งต้นของทุกตารางผลิตในกิจการหนึ่ง (service role — รหัส/เลขเหมือนกันทั้ง 2 กิจการ = พิสูจน์ Q1/Q5) */
async function seedEntity(e: string) {
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: e };
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${e} ${l}: ${r.error.message}`);
  };
  must("materials", await db.from("materials").insert({ ...b, material_id: "T-M-Y", name: "วัตถุดิบ Y", unit: "กก." }));
  must("containers", await db.from("containers").insert({ ...b, container_id: "T-C-Y", container_type: "ถัง Y", capacity_l: 100 }));
  must("products", await db.from("products").insert({ ...b, product_id: "T-P-Y", name: "สุรา Y", degree: 40, bottle_size_l: 0.7 }));
  must("log_material", await db.from("log_material").insert({ ...b, doc_date: `${MONTH}-02`, trans_type: "รับ", material_id: "T-M-Y", amount: 100 }));
  must("log_ferment", await db.from("log_ferment").insert({
    ...b, ferment_date: `${MONTH}-03`, product_name: "สุรา Y", batch: "T-B1", container_id: "T-C-Y", container_qty: 1,
    material_ids: "T-M-Y", material_amounts: "10",
  }));
  must("log_ferment_monitor", await db.from("log_ferment_monitor").insert({ ...b, measure_date: `${MONTH}-04`, batch: "T-B1", product_name: "สุรา Y", ph: 4 }));
  must("log_distill_run", await db.from("log_distill_run").insert({ ...b, run_id: `DR-Y-${e}`, pot_no: 1, batch: "T-B1", product_name: "สุรา Y", minute: 0, phase: "เริ่มกลั่น" }));
  must("log_distill", await db.from("log_distill").insert({ ...b, distill_date: `${MONTH}-05`, product_name: "สุรา Y", batch: "T-B1", vol: 50, abv: 40 }));
  must("log_dilute", await db.from("log_dilute").insert({ ...b, dilute_date: `${MONTH}-06`, product_name: "สุรา Y", start_vol: 10, start_abv: 40 }));
  must("log_product", await db.from("log_product").insert({ ...b, doc_date: `${MONTH}-07`, trans_type: "รับ", product_id: "T-P-Y", amount: 20 }));
  must("log_ferment_draw", await db.from("log_ferment_draw").insert({ ...b, draw_date: `${MONTH}-08`, product_name: "สุรา Y", batch: "T-B2", vol: 30, abv: 12 }));
  must("log_redistill", await db.from("log_redistill").insert({ ...b, lot_no: "T-L1", product_name: "สุรา Y", draw_date: `${MONTH}-09`, draw_vol: 5, draw_abv: 40 }));
  must("log_redistill_round", await db.from("log_redistill_round").insert({ ...b, lot_no: "T-L1", round_no: 2 }));
  must("excise_month_close", await db.from("excise_month_close").insert({ ...b, month: "2026-01" }));
}

/** payload ที่ insert ได้จริงของแต่ละตาราง (ใช้ทั้งทิศ "ห้าม" และ positive control) */
const PAYLOAD: Record<string, (e: string, k: string) => Record<string, unknown>> = {
  materials: (e, k) => ({ entity_id: e, material_id: `T-M-${k}`, name: `วัตถุดิบ ${k}`, unit: "กก." }),
  containers: (e, k) => ({ entity_id: e, container_id: `T-C-${k}`, container_type: "ถัง", capacity_l: 10 }),
  products: (e, k) => ({ entity_id: e, product_id: `T-P-${k}`, name: `สุรา ${k}`, degree: 40, bottle_size_l: 0.7 }),
  log_material: (e) => ({ entity_id: e, doc_date: `${MONTH}-10`, trans_type: "รับ", material_id: "T-M-Y", amount: 1 }),
  log_ferment: (e, k) => ({ entity_id: e, ferment_date: `${MONTH}-10`, product_name: "สุรา Y", batch: `T-F-${k}` }),
  log_distill: (e, k) => ({ entity_id: e, distill_date: `${MONTH}-10`, product_name: "สุรา Y", batch: `T-D-${k}`, vol: 1, abv: 40 }),
  log_distill_run: (e, k) => ({ entity_id: e, run_id: `DR-${k}`, pot_no: 1, batch: "T-B1", product_name: "สุรา Y", minute: 0, phase: "เริ่มกลั่น" }),
  log_ferment_monitor: (e) => ({ entity_id: e, measure_date: `${MONTH}-10`, batch: "T-B1", product_name: "สุรา Y" }),
  log_dilute: (e) => ({ entity_id: e, dilute_date: `${MONTH}-10`, product_name: "สุรา Y" }),
  log_product: (e) => ({ entity_id: e, doc_date: `${MONTH}-10`, trans_type: "รับ", product_id: "T-P-Y", amount: 1 }),
  log_ferment_draw: (e, k) => ({ entity_id: e, draw_date: `${MONTH}-10`, product_name: "สุรา Y", batch: `T-R-${k}`, vol: 1, abv: 12 }),
  log_redistill: (e, k) => ({ entity_id: e, lot_no: `T-L-${k}`, product_name: "สุรา Y", draw_date: `${MONTH}-10`, draw_vol: 1, draw_abv: 40 }),
  log_redistill_round: (e, k) => ({ entity_id: e, lot_no: "T-L1", round_no: k === "x" ? 7 : 8 }),
};
const WRITABLE = Object.keys(PAYLOAD);
const READ_ONLY = ["stock_product", "excise_month_close"];
const ALL = [...WRITABLE, ...READ_ONLY];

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

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("prodY");
  const db = admin();
  const r = await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "โรงที่สองทดสอบ", is_vat: true });
  if (r.error) throw new Error(`สร้าง ${EB}: ${r.error.message}`);
  await seedEntity(EA);
  await seedEntity(EB);
  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  cNone = await signIn(T);
  cJunk = await signIn(T, h("EID98"));
  const lim = await seedUser(T, "general_staff", h(EB));
  const upd = await db.from("profiles").update({ allowed_entity_ids: [EA] }).eq("id", lim.userId);
  if (upd.error) throw new Error(`จำกัดกิจการ: ${upd.error.message}`);
  cLim = lim.client;
}, 240_000);

afterAll(async () => {
  for (const c of [cA, cB, cNone, cJunk, cLim]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("① + ② ทุกตารางผลิต: A ไม่เห็นของ B · A เห็นของตัวเองครบ", () => {
  it.each(ALL)("%s — select", async (t) => {
    const seededA = await countAdmin(t, EA);
    const seededB = await countAdmin(t, EB);
    expect(seededA, "positive control: ต้องมีข้อมูลของ A").toBeGreaterThan(0);
    expect(seededB, "positive control: ต้องมีข้อมูลของ B").toBeGreaterThan(0);
    expect(await countAs(cA, t, EB), "เลือก A แล้วเห็นของ B").toBe(0);
    expect(await countAs(cA, t, EA), "เลือก A ต้องเห็นของ A ครบ").toBe(seededA);
    expect(await countAs(cB, t, EA), "เลือก B แล้วเห็นของ A").toBe(0);
    expect(await countAs(cB, t, EB), "เลือก B ต้องเห็นของ B ครบ").toBe(seededB);
    // ไม่กรองเองเลย (โค้ดลืมกรอง) ก็ยังเห็นแค่กิจการเดียว = "ลืมกรอง = มองไม่เห็น" (สเปกส่วนที่ 1)
    const { data } = await cA.from(t).select("entity_id");
    expect(new Set((data ?? []).map((x) => x.entity_id))).toEqual(new Set([EA]));
  });

  it.each(WRITABLE)("%s — update/delete ของ B จากฝั่ง A = 0 แถว · ของ B ยังอยู่", async (t) => {
    const before = await countAdmin(t, EB);
    const u = await cA.from(t).update({ entity_id: EB }).eq("entity_id", EB).select();
    expect(u.error, u.error?.message).toBeNull();
    expect(u.data ?? []).toHaveLength(0);
    const d = await cA.from(t).delete().eq("entity_id", EB).select();
    expect(d.data ?? []).toHaveLength(0);
    expect(await countAdmin(t, EB)).toBe(before);
  });

  it.each(WRITABLE)("%s — insert ลง B: เลือก A อยู่ = ถูกบล็อก · เลือก B อยู่ = ผ่าน (positive control)", async (t) => {
    const blocked = await cA.from(t).insert(PAYLOAD[t](EB, "x"));
    expect(blocked.error, "เลือก A อยู่แต่เขียนลง B ได้").not.toBeNull();
    const ok = await cB.from(t).insert(PAYLOAD[t](EB, "y"));
    expect(ok.error, ok.error?.message).toBeNull();
  });

  it.each(READ_ONLY)("%s — ไม่มี write policy: เขียนตรงไม่ได้แม้กิจการของตัวเอง", async (t) => {
    const r = await cA.from(t).update({ entity_id: EA }).eq("entity_id", EA).select();
    expect(r.data ?? []).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("③ ไม่มี header / header ขยะ / ผู้ใช้ถูกจำกัด ⇒ ได้กิจการ A เท่านั้น", () => {
  it.each(ALL)("%s — ไม่มี header = กิจการหลัก · header ขยะถูกข้าม · ผู้ใช้จำกัดส่ง B ได้ A", async (t) => {
    for (const [name, c] of [["ไม่มี header", cNone], ["header ขยะ", cJunk], ["ผู้ใช้จำกัด", cLim]] as const) {
      expect(await countAs(c, t, EB), `${name} เห็นของ B`).toBe(0);
      expect(await countAs(c, t, EA), `${name} ต้องเห็นของ A`).toBeGreaterThan(0);
    }
  });

  it("ผู้ใช้จำกัด (เห็นแค่ A) ส่ง header B แล้วเขียนลง B ไม่ได้ · เขียนลง A ได้", async () => {
    const bad = await cLim.from("log_material").insert(PAYLOAD.log_material(EB, "lim"));
    expect(bad.error).not.toBeNull();
    const ok = await cLim.from("log_material").insert(PAYLOAD.log_material(EA, "lim"));
    expect(ok.error, ok.error?.message).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
type Rpc = { fn: string; args: (e: string) => Record<string, unknown> };
/** RPC ผลิต + สรรพสามิตทุกตัว — args ของ "กิจการ e" (ใช้ข้อมูล seed ที่มีเหมือนกันทั้ง 2 กิจการ) */
const RPCS: Rpc[] = [
  { fn: "fn_save_ferment", args: (e) => ({ p_entity: e, p_date: `${MONTH}-11`, p_product_name: "สุรา Y", p_batch: `T-SF-${e}`, p_container_id: null, p_container_qty: null, p_materials: [{ material_id: "T-M-Y", amount: 1 }] }) },
  { fn: "fn_close_batch", args: (e) => ({ p_entity: e, p_date: `${MONTH}-11`, p_product_name: "สุรา Y", p_batch: `T-CB-${e}`, p_vol: 1, p_abv: 40 }) },
  { fn: "fn_draw_fermented", args: (e) => ({ p_entity: e, p_date: `${MONTH}-11`, p_product_name: "สุรา Y", p_batch: `T-DF-${e}`, p_vol: 1, p_abv: 12 }) },
  { fn: "fn_open_redistill_lot", args: (e) => ({ p_entity: e, p_lot_no: `T-OL-${e}`, p_product_name: "สุรา Y", p_draw_date: `${MONTH}-11`, p_draw_vol: 1, p_draw_abv: 40 }) },
  { fn: "fn_save_redistill_round", args: (e) => ({ p_entity: e, p_lot_no: "T-L1", p_round_no: 3, p_doc_ref: "T-L1 รอบ 3", p_soak_date: null, p_distill_date: null, p_start_vol: null, p_start_abv: null, p_end_vol: 1, p_end_abv: 60 }) },
  { fn: "fn_excise_month_totals", args: (e) => ({ p_entity: e, p_month: MONTH }) },
  { fn: "fn_excise_month_closed", args: (e) => ({ p_entity: e, p_month: MONTH }) },
  { fn: "fn_excise_recompute_hidden", args: (e) => ({ p_entity: e, p_month: MONTH, p_dry: true }) },
  { fn: "fn_excise_close_month", args: (e) => ({ p_entity: e, p_month: "2026-02", p_note: "" }) },
  { fn: "fn_excise_reopen_month", args: (e) => ({ p_entity: e, p_month: "2026-01", p_note: "" }) },
  { fn: "fn_receive_material", args: (e) => ({ p_entity: e, p_idempotency_key: `T-RM-${e}`, p_date: `${MONTH}-11`, p_doc_ref: "T-RM", p_note: "ทดสอบ", p_items: [{ material_name: "วัตถุดิบ Y", amount: 1 }] }) },
  { fn: "fn_sell_product", args: (e) => ({ p_entity: e, p_idempotency_key: `T-SP-${e}`, p_date: `${MONTH}-11`, p_trans_type: "จ่าย", p_note: "ทดสอบ", p_items: [{ product_id: "T-P-Y", amount: 1 }] }) },
  { fn: "fn_suggest_doc_no", args: (e) => ({ p_type: "prod_batch", p_entity: e, p_date: `${MONTH}-11` }) },
  // ทำลาย/ถอน — ไว้ท้ายสุด (ทิศ "ผ่าน" ลบของ A จริง)
  { fn: "fn_delete_redistill_round", args: (e) => ({ p_entity: e, p_lot_no: "T-L1", p_round_no: 3, p_doc_ref: "T-L1 รอบ 3" }) },
  { fn: "fn_reopen_distill_batch", args: (e) => ({ p_entity: e, p_batch: `T-CB-${e}` }) },
  { fn: "fn_delete_ferment_batch", args: (e) => ({ p_entity: e, p_batch: `T-SF-${e}` }) },
  { fn: "fn_delete_redistill_lot", args: (e) => ({ p_entity: e, p_lot_no: `T-OL-${e}` }) },
];

describe("④ RPC ผลิต + สรรพสามิต: กิจการของ B ขณะเลือก A ⇒ บล็อก · ของ A ⇒ ผ่าน", () => {
  it.each(RPCS.map((r) => [r.fn, r] as const))("%s", async (_n, r) => {
    const snapB = await Promise.all(["log_ferment", "log_distill", "log_material", "log_product", "log_redistill", "log_dilute"]
      .map((t) => countAdmin(t, EB)));

    const bad = await cA.rpc(r.fn, r.args(EB));
    expect(bad.error, `${r.fn}: เลือก A แต่สั่งงานของ B แล้วผ่าน`).not.toBeNull();
    // ข้อความเฉพาะเรื่อง (รับวัตถุดิบจากบิล) หรือข้อความกลางของ entity_guard
    const msg = bad.error!.message;
    expect(msg.includes(ENTITY_MISMATCH_HINT) || msg.includes("สลับแถบบน"), msg).toBe(true);

    const good = await cA.rpc(r.fn, r.args(EA));
    expect(good.error, `${r.fn} (ของ A): ${good.error?.message}`).toBeNull();
    const d = good.data as { ok?: boolean; error?: string } | null;
    if (d && typeof d === "object" && "ok" in d) expect(d.ok, `${r.fn}: ${d.error}`).toBe(true);

    const after = await Promise.all(["log_ferment", "log_distill", "log_material", "log_product", "log_redistill", "log_dilute"]
      .map((t) => countAdmin(t, EB)));
    expect(after, "ของ B ต้องไม่ขยับเลย").toEqual(snapB);
  });

  it("ล็อตกลั่นซ้ำ: เลขล็อตเดียวกันเปิดได้ทั้ง 2 กิจการ (Q5) · ซ้ำในกิจการเดียวกัน = ข้อความไทย", async () => {
    const a = await cA.rpc("fn_open_redistill_lot", { p_entity: EA, p_lot_no: "T-SAME", p_product_name: "สุรา Y", p_draw_date: `${MONTH}-12`, p_draw_vol: 1, p_draw_abv: 40 });
    const b = await cB.rpc("fn_open_redistill_lot", { p_entity: EB, p_lot_no: "T-SAME", p_product_name: "สุรา Y", p_draw_date: `${MONTH}-12`, p_draw_vol: 1, p_draw_abv: 40 });
    expect((a.data as { ok: boolean }).ok, a.error?.message ?? JSON.stringify(a.data)).toBe(true);
    expect((b.data as { ok: boolean }).ok, b.error?.message ?? JSON.stringify(b.data)).toBe(true);
    const again = await cB.rpc("fn_open_redistill_lot", { p_entity: EB, p_lot_no: "T-SAME", p_product_name: "สุรา Y", p_draw_date: `${MONTH}-12`, p_draw_vol: 1, p_draw_abv: 40 });
    expect(again.data).toMatchObject({ ok: false });
  });

  it("รอบกลั่นซ้ำต้องอยู่กิจการเดียวกับล็อต (FK 3 คอลัมน์) — ใส่รอบของ B ให้ล็อตที่มีแต่ใน A ไม่ได้", async () => {
    const r = await admin().from("log_redistill_round").insert({
      tenant_id: T.tenantId, entity_id: EB, lot_no: "T-OL-EID01-gone", round_no: 2,
    });
    expect(r.error).not.toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("⑤ ครบวงในกิจการ B: รับ → หมัก → ปิด batch → ปรุง → บรรจุ → ขาย", () => {
  const stockOf = async (e: string) => {
    const { data } = await admin().from("stock_product").select("balance")
      .eq("tenant_id", T.tenantId).eq("entity_id", e).eq("product_id", "T-P-Y").single();
    return Number(data?.balance ?? 0);
  };

  it("วงจรผลิตทั้งวงลง B · ยอดเดือนของ B ครบ · ของ A ว่าง · สต็อก B ลด A ไม่ขยับ · เลข batch ต่อกิจการ", async () => {
    const M = "2026-06";
    const stockA0 = await stockOf(EA);
    const stockB0 = await stockOf(EB);
    const na0 = await cA.rpc("fn_suggest_doc_no", { p_type: "prod_batch", p_entity: EA, p_date: `${M}-01` });
    expect(na0.error, na0.error?.message).toBeNull();

    // เลข batch ถัดไปนับจาก batch ของ B เท่านั้น
    const nb = await cB.rpc("fn_suggest_doc_no", { p_type: "prod_batch", p_entity: EB, p_date: `${M}-01` });
    expect(nb.error, nb.error?.message).toBeNull();
    const batch = String(nb.data);

    const steps: [string, { error: { message: string } | null; data?: unknown }][] = [
      ["รับวัตถุดิบ", await cB.rpc("fn_receive_material", { p_entity: EB, p_idempotency_key: "T-LOOP-RM", p_date: `${M}-01`, p_doc_ref: "T-LOOP", p_note: "ทดสอบ", p_items: [{ material_name: "วัตถุดิบ Y", amount: 40 }] })],
      ["หมัก", await cB.rpc("fn_save_ferment", { p_entity: EB, p_date: `${M}-02`, p_product_name: "สุรา Y", p_batch: batch, p_container_id: "T-C-Y", p_container_qty: 1, p_materials: [{ material_id: "T-M-Y", amount: 30 }] })],
      ["ปิด batch", await cB.rpc("fn_close_batch", { p_entity: EB, p_date: `${M}-05`, p_product_name: "สุรา Y", p_batch: batch, p_vol: 20, p_abv: 60 })],
      ["ปรุง", await cB.from("log_dilute").insert({ entity_id: EB, dilute_date: `${M}-06`, product_name: "สุรา Y", start_vol: 20, start_abv: 60, water: 10, final_vol: 30, final_abv: 40 })],
      ["บรรจุ", await cB.from("log_product").insert({ entity_id: EB, doc_date: `${M}-07`, trans_type: "รับ", product_id: "T-P-Y", amount: 40 })],
      ["ขาย", await cB.rpc("fn_sell_product", { p_entity: EB, p_idempotency_key: "T-LOOP-SELL", p_date: `${M}-08`, p_trans_type: "จ่าย", p_note: "ทดสอบ", p_items: [{ product_id: "T-P-Y", amount: 15 }] })],
    ];
    for (const [n, r] of steps) {
      expect(r.error, `${n}: ${r.error?.message}`).toBeNull();
      const d = r.data as { ok?: boolean; error?: string } | null;
      if (d && typeof d === "object" && "ok" in d) expect(d.ok, `${n}: ${d.error}`).toBe(true);
    }

    // ยอดข้อมูลขาเข้าฟอร์ม ภส. (ตัวเดียวกับที่ปิดเดือนแช่ไว้) — B ครบ
    const tb = await cB.rpc("fn_excise_month_totals", { p_entity: EB, p_month: M });
    expect(tb.error, tb.error?.message).toBeNull();
    const b = tb.data as {
      product: Record<string, { in: number; out: number }>;
      material: Record<string, { in: number; out: number }>;
      distill: Record<string, { n: number; vol: number }>;
    };
    expect(b.material["T-M-Y"]).toEqual({ in: 40, out: 30 });
    expect(b.distill["สุรา Y"]).toEqual({ n: 1, vol: 20 });
    expect(b.product["T-P-Y"]).toEqual({ in: 40, out: 15 });

    // A ว่างทั้งเดือน
    const ta = await cA.rpc("fn_excise_month_totals", { p_entity: EA, p_month: M });
    expect(ta.error, ta.error?.message).toBeNull();
    expect(ta.data).toEqual({ product: {}, material: {}, distill: {}, draw: {} });
    for (const t of ["log_material", "log_ferment", "log_distill", "log_dilute", "log_product"]) {
      const { data } = await cA.from(t).select("id").eq("entity_id", EB);
      expect(data ?? [], `${t}: A เห็นแถวของวงจร B`).toHaveLength(0);
    }

    // สต็อก: B = +40 −15 · A ไม่ขยับ
    expect(await stockOf(EB)).toBe(stockB0 + 25);
    expect(await stockOf(EA)).toBe(stockA0);

    // เลข batch ของ A ไม่นับ batch ที่ B เพิ่งใช้
    const na = await cA.rpc("fn_suggest_doc_no", { p_type: "prod_batch", p_entity: EA, p_date: `${M}-01` });
    expect(na.error, na.error?.message).toBeNull();
    const nb2 = await cB.rpc("fn_suggest_doc_no", { p_type: "prod_batch", p_entity: EB, p_date: `${M}-01` });
    expect(String(nb2.data), "B ต้องข้ามเลขที่ตัวเองใช้แล้ว").not.toBe(batch);
    expect(String(na.data), "A ไม่เห็น batch ของ B — เลขถัดไปของ A ไม่ขยับตาม B").toBe(String(na0.data));
  });
});

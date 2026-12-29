import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { usageByItem } from "@/lib/bar/forecast";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant } from "./harness";

/**
 * บาร์: นับสต็อกไม่ทับยอดขาย · จดว่านับแล้ว · ของเสีย · คืนนี้ควรนับตัวไหน — ยิง Supabase จริง (D248 · migration 0145)
 * 🔴 การรวมยอดอยู่ใน plpgsql ทั้งหมด build/lint/test มองไม่เห็น (D79) · ทุกข้อที่บล็อกมีคู่ที่ทำได้จริง
 */
let A: Tenant;
let asBar: SupabaseClient;
let asMain: SupabaseClient;
let asViewer: SupabaseClient;
/** นาฬิกาฐานข้อมูล − นาฬิกาเครื่องนี้ (ms) */
let skew = 0;
const E = () => A.entityId;
const base = () => ({ tenant_id: A.tenantId, entity_id: A.entityId });
const ago = (sec: number) => new Date(Date.now() + skew - sec * 1000).toISOString();

type Row = { item: string; status: string; before: number; after: number; moved: number };
type Move = { delta: number; qty_after: number; reason: string; counted_at: string | null; note: string | null };

const newItem = async (id: string, qty: number, o: Record<string, unknown> = {}) => {
  const { error } = await admin().from("bar_item").insert({ ...base(), item_id: id, name: `ทดสอบ ${id}`, unit: "ml", qty, cost_per_unit: 1, ...o });
  if (error) throw new Error(error.message);
};
const qtyOf = async (id: string) => {
  const { data, error } = await admin().from("bar_item").select("qty").eq("tenant_id", A.tenantId).eq("entity_id", E()).eq("item_id", id).single();
  if (error) throw new Error(error.message);
  return Number(data.qty);
};
const movesOf = async (id: string) => {
  const { data, error } = await admin().from("bar_move").select("delta, qty_after, reason, counted_at, note")
    .eq("tenant_id", A.tenantId).eq("entity_id", E()).eq("item_id", id).order("id");
  if (error) throw new Error(error.message);
  return data.map((m) => ({ ...m, delta: Number(m.delta), qty_after: Number(m.qty_after) })) as Move[];
};
/** ของเข้า/ออกที่เกิดเมื่อ `sec` วินาทีก่อน (เขียนแบบเดียวกับ bar_apply_move แต่กำหนดเวลาได้) */
const past = async (id: string, delta: number, sec: number, reason = "ขาย", counted = false, note: string | null = null) => {
  const qty = (await qtyOf(id)) + delta;
  const u = await admin().from("bar_item").update({ qty }).eq("tenant_id", A.tenantId).eq("entity_id", E()).eq("item_id", id);
  const m = await admin().from("bar_move").insert({ ...base(), item_id: id, delta, qty_after: qty, reason, note, moved_at: ago(sec), counted_at: counted ? ago(sec) : null });
  if (u.error || m.error) throw new Error((u.error ?? m.error)!.message);
};
const count = async (rows: Record<string, unknown>[], dry = false, cl = asBar) => {
  const { data, error } = await cl.rpc("fn_bar_count", { p_entity: E(), p_rows: rows, p_dry: dry });
  return { rows: ((data as { rows?: Row[] } | null)?.rows ?? []).map((r) => ({ ...r, before: Number(r.before), after: Number(r.after), moved: Number(r.moved) })), err: error?.message ?? "" };
};
const one = async (row: Record<string, unknown>, dry = false) => {
  const r = await count([row], dry);
  if (r.err) throw new Error(r.err);
  return r.rows[0];
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("bar-count");
  asMain = await signIn(A);
  asBar = (await seedUser(A, "bar")).client;
  asViewer = (await seedUser(A, "viewer")).client;
  await newItem("T-CLOCK", 1);
  const t = await admin().from("bar_move").insert({ ...base(), item_id: "T-CLOCK", delta: 0, qty_after: 1, reason: "ปรับยอด" }).select("moved_at").single();
  if (t.error) throw new Error(t.error.message);
  skew = Date.parse(t.data.moved_at as string) - Date.now();
}, 180_000);

afterAll(async () => { await cleanupTestTenants(); }, 120_000);

describe("① นับไม่ทับของที่ขายไประหว่างนับ", () => {
  it("นับได้ 700 เมื่อ 10 นาทีก่อน · ขายไป 90 เมื่อ 5 นาทีก่อน → เหลือ 610 (ไม่ใช่ 700)", async () => {
    await newItem("T-GIN", 1000);
    await past("T-GIN", -60, 900); // ขายก่อนนับ — ไม่เกี่ยว
    await past("T-GIN", -90, 300);
    const row = { item: "T-GIN", qty: 700, ago: 600, note: " นับหลังร้าน " };

    const dry = await one(row, true);
    expect(dry).toMatchObject({ status: "adjusted", before: 850, after: 610, moved: -90 });
    expect(await qtyOf("T-GIN"), "ลองคิด = ไม่บันทึก").toBe(850);
    expect(await movesOf("T-GIN")).toHaveLength(2);

    expect(await one(row)).toMatchObject({ status: "adjusted", after: 610 });
    expect(await qtyOf("T-GIN")).toBe(610);
    const last = (await movesOf("T-GIN")).at(-1)!;
    expect(last).toMatchObject({ delta: -240, qty_after: 610, reason: "ปรับยอด", note: "นับหลังร้าน" });
    expect(Math.abs(Date.parse(last.counted_at!) - (Date.now() + skew - 600_000))).toBeLessThan(15_000);
  });

  it("🚨 กดบันทึกซ้ำ (ไม่ได้คำตอบรอบแรก) = ยอดเดิม ไม่มีแถวเพิ่ม", async () => {
    expect(await one({ item: "T-GIN", qty: 700, ago: 602 })).toMatchObject({ status: "same", after: 610 });
    expect([await qtyOf("T-GIN"), (await movesOf("T-GIN")).length]).toEqual([610, 3]);
  });

  it("รับของเข้าหลังนับก็บวกให้ · นับได้ 0 = หมดจริง", async () => {
    await newItem("T-RUM", 200);
    await past("T-RUM", 700, 60, "รับเข้า");
    expect(await one({ item: "T-RUM", qty: 150, ago: 120 })).toMatchObject({ before: 900, after: 850, moved: 700 });
    expect(await one({ item: "T-RUM", qty: 0, ago: 0 })).toMatchObject({ status: "adjusted", after: 0 });
    expect(await qtyOf("T-RUM")).toBe(0);
  });

  it("มีคนนับทีหลังเราไปแล้ว = ไม่ทับยอดของเขา", async () => {
    await newItem("T-VOD", 500);
    await past("T-VOD", -100, 60, "ปรับยอด", true); // อีกเครื่องนับเมื่อ 1 นาทีก่อน
    expect(await one({ item: "T-VOD", qty: 480, ago: 600 })).toMatchObject({ status: "newer", after: 400 });
    expect([await qtyOf("T-VOD"), (await movesOf("T-VOD")).length]).toEqual([400, 1]);
    // คู่กัน: นับหลังเขา = ใช้ของเรา
    expect(await one({ item: "T-VOD", qty: 480, ago: 5 })).toMatchObject({ status: "adjusted", after: 480 });
  });
});

describe("② ตรงกับระบบ = จดว่านับแล้ว", () => {
  it("แตะตรง · ขายไประหว่างที่จอยังโชว์ยอดเก่า → ยอดระบบไม่ขยับ แต่มีแถวว่านับแล้ว (delta 0)", async () => {
    await newItem("T-TEQ", 700);
    await past("T-TEQ", -45, 100);
    const row = { item: "T-TEQ", qty: 700, ago: 50, same: true, base: ago(200) };
    expect(await one(row)).toMatchObject({ status: "same", before: 655, after: 655 });
    expect(await qtyOf("T-TEQ")).toBe(655);
    const m = await movesOf("T-TEQ");
    expect(m.at(-1)).toMatchObject({ delta: 0, qty_after: 655, reason: "ปรับยอด" });
    expect(m.at(-1)!.counted_at).toBeTruthy();
    // แตะซ้ำใน 2 นาที = ไม่จดซ้ำ
    await one({ ...row, ago: 1 });
    expect(await movesOf("T-TEQ")).toHaveLength(2);
  });

  it("แตะตรงตามยอดบนจอ แต่มีคนนับแก้ยอดไปหลังจอโหลด → ใช้ยอดที่เรายืนยัน หักของที่ขายหลังจากนั้น", async () => {
    await newItem("T-WHI", 300);
    await past("T-WHI", -200, 150, "ปรับยอด", true); // คนอื่นนับได้ 100
    await past("T-WHI", -30, 100);
    expect(await one({ item: "T-WHI", qty: 300, ago: 50, same: true, base: ago(200) })).toMatchObject({ status: "adjusted", before: 70, after: 270 });
  });

  it("พิมพ์เลขเท่าที่จอแสดง (2 ตำแหน่ง) = ตรง ไม่สร้างแถวปรับเศษ", async () => {
    await newItem("T-CHO", 33.3333);
    expect(await one({ item: "T-CHO", qty: 33.33, ago: 0 })).toMatchObject({ status: "same", after: 33.3333 });
    expect((await movesOf("T-CHO")).map((m) => m.delta)).toEqual([0]);
  });

  it("ทางเดิม (ปรับทีละตัว / การ์ด Claude) ก็จดเวลาที่นับ", async () => {
    await newItem("T-OLD", 10);
    const a = await asBar.rpc("fn_bar_adjust", { p_entity: E(), p_item: "T-OLD", p_qty_after: 8, p_reason: "เสียหาย", p_note: null });
    expect(a.error).toBeNull();
    const c = await asBar.rpc("fn_bar_count_card", { p_entity: E(), p_key: "test-key-count-1", p_rows: [{ item: "T-OLD", qty_before: 8, qty_after: 8 }] });
    expect(c.data).toMatchObject({ count: 0, same: 1 });
    const m = await movesOf("T-OLD");
    expect(m.map((x) => [x.delta, x.reason, Boolean(x.counted_at)])).toEqual([[-2, "เสียหาย", true], [0, "ปรับยอด", true]]);
  });
});

describe("③ ข้อมูลผิด = ไม่บันทึกทั้งชุด", () => {
  it("ว่าง · ซ้ำ · ติดลบ · เก่าเกิน 7 วัน · เหตุผลแปลก", async () => {
    await newItem("T-X", 5);
    await newItem("T-Y", 5);
    const good = { item: "T-X", qty: 1, ago: 0 };
    for (const [rows, why] of [
      [[], "ไม่มีรายการ"],
      [[good, good], "ซ้ำกัน"],
      [[good, { item: "T-Y", qty: -1, ago: 0 }], "0 ขึ้นไป"],
      [[good, { item: "T-Y", qty: 1, ago: 8 * 86400 }], "เกิน 7 วัน"],
      [[good, { item: "T-Y", ago: 0 }], "ต้องระบุยอด"],
      [[good, { item: "T-Y", qty: 1, ago: 0, reason: "ขาย" }], "เหตุผลไม่ถูกต้อง"],
    ] as [Record<string, unknown>[], string][]) expect((await count(rows)).err, why).toContain(why);
    expect([await qtyOf("T-X"), (await movesOf("T-X")).length], "แถวที่ถูกในชุดเดียวกันก็ต้องไม่เข้า").toEqual([5, 0]);
    // คู่กัน: ตัวที่ถูกลบไปแล้วไม่ล้มทั้งชุด
    const r = await count([good, { item: "T-NONE", qty: 3, ago: 0 }]);
    expect(r.rows.map((x) => [x.item, x.status]).sort()).toEqual([["T-NONE", "gone"], ["T-X", "adjusted"]]);
  });
});

describe("④ ของเสีย / ชิม", () => {
  it("หักเท่าที่กรอก · รหัสเดิมกดซ้ำไม่หักซ้ำ · ไม่ใช่การนับ", async () => {
    await newItem("T-MILK", 1000);
    const p = { p_entity: E(), p_key: "waste-key-0001", p_item: "T-MILK", p_qty: 250, p_reason: "เสียหาย", p_note: "บูด" };
    expect((await asBar.rpc("fn_bar_waste", p)).data).toMatchObject({ duplicate: false, after: 750 });
    expect((await asBar.rpc("fn_bar_waste", p)).data).toMatchObject({ duplicate: true, after: 750 });
    expect(await movesOf("T-MILK")).toEqual([{ delta: -250, qty_after: 750, reason: "เสียหาย", counted_at: null, note: "บูด" }]);
  });
  it("จำนวน 0 / เหตุผลผิด / ไม่มีวัตถุดิบ = บล็อก และรหัสยังใช้ใหม่ได้", async () => {
    const p = { p_entity: E(), p_key: "waste-key-0002", p_item: "T-MILK", p_qty: 1, p_reason: "ชิม/เทสต์", p_note: null };
    expect((await asBar.rpc("fn_bar_waste", { ...p, p_qty: 0 })).error?.message).toContain("มากกว่า 0");
    expect((await asBar.rpc("fn_bar_waste", { ...p, p_reason: "ขาย" })).error?.message).toContain("เหตุผล");
    expect((await asBar.rpc("fn_bar_waste", { ...p, p_item: "T-NONE" })).error?.message).toContain("ไม่พบวัตถุดิบ");
    expect((await asBar.rpc("fn_bar_waste", p)).data).toMatchObject({ duplicate: false, after: 749 });
  });
});

describe("⑤ คืนนี้ควรนับตัวไหน", () => {
  it("ใช้ไปเท่าไรตรงกับ usageByItem (golden) · เวลานับก่อน/ในวันนี้ · ยอดต้นวัน", async () => {
    await newItem("T-P1", 1000);
    await newItem("T-P2", 50);
    const H = 3600;
    const since = ago(2 * H);
    await past("T-P1", -999, 40 * 24 * H); // เกิน 30 วัน — ไม่นับ
    await past("T-P1", -100, 48 * H);
    await past("T-P1", 30, 47 * H, "ยกเลิกบิล");
    await past("T-P1", 700, 46 * H, "รับเข้า");
    await past("T-P1", -20, 45 * H, "เสียหาย");
    await past("T-P1", 400, 44 * H, "ปรับยอด", true);
    await past("T-P1", 60, 43 * H, "ทำของ", false, "ยกเลิกล็อต"); // คืนวัตถุดิบ = หักออกจากที่ใช้
    await past("T-P1", -500, 42 * H, "ทำของ", false, "ยกเลิกล็อต"); // ถอนของที่ทำ = ไม่ใช่การใช้
    await past("T-P1", -45, 1 * H);
    await past("T-P1", 5, 0.5 * H, "ปรับยอด", true);

    const { data, error } = await asBar.rpc("fn_bar_count_plan", { p_entity: E(), p_since: since });
    expect(error).toBeNull();
    const row = (data as { item_id: string; used: number; last_before: string | null; counted: string | null; qty_start: number }[]);
    const p1 = row.find((r) => r.item_id === "T-P1")!;

    const m = await admin().from("bar_move").select("item_id, delta, reason, note").eq("tenant_id", A.tenantId).eq("item_id", "T-P1")
      .gte("moved_at", ago(30 * 24 * H)).lt("moved_at", since);
    const golden = usageByItem((m.data ?? []).map((x) => ({ itemId: x.item_id as string, delta: Number(x.delta), reason: x.reason as string, note: x.note as string | null })));
    expect(Number(p1.used)).toBe(golden.get("T-P1")!.used);
    expect(Number(p1.used)).toBe(30); // 100 − 30 + 20 − 60
    expect(Math.round((Date.parse(ago(0)) - Date.parse(p1.last_before!)) / 1000 / H)).toBe(44);
    expect(p1.counted).toBeTruthy();
    expect(Number(p1.qty_start)).toBe((await qtyOf("T-P1")) + 45 - 5);
    expect(row.find((r) => r.item_id === "T-P2")).toMatchObject({ last_before: null, counted: null });
  });
});

describe("⑥ ของทำเอง: นับแล้วตรงต้องไม่ล็อกการยกเลิกล็อต", () => {
  it("นับตรง → ยังยกเลิกได้ · นับแล้วปรับยอด → ยกเลิกไม่ได้เหมือนเดิม", async () => {
    await newItem("T-SUGAR", 5000);
    const s = await asBar.rpc("fn_bar_prep_save", { p_entity: E(), p_item_id: null, p_name: "ทดสอบ ไซรัป", p_unit: "ml", p_std_yield: 800, p_inputs: [{ item_id: "T-SUGAR", qty: 500 }], p_note: null });
    expect(s.error).toBeNull();
    const id = (await admin().from("bar_item").select("item_id").eq("tenant_id", A.tenantId).eq("name", "ทดสอบ ไซรัป").single()).data!.item_id as string;
    const make = async () => {
      const r = await asBar.rpc("fn_bar_prep_start", { p_entity: E(), p_item_id: id, p_multiplier: 1, p_inputs: [{ item_id: "T-SUGAR", qty: 500 }], p_yield: 800, p_note: null, p_business_date: "2026-12-30" });
      expect(r.error).toBeNull();
      return (r.data as { batch_id: string }).batch_id;
    };
    const b1 = await make();
    expect(await one({ item: id, qty: 800, ago: 0 })).toMatchObject({ status: "same" });
    expect((await asBar.rpc("fn_bar_prep_cancel", { p_entity: E(), p_batch_id: b1 })).error).toBeNull();
    const b2 = await make();
    expect(await one({ item: id, qty: 700, ago: 0 })).toMatchObject({ status: "adjusted" });
    expect((await asBar.rpc("fn_bar_prep_cancel", { p_entity: E(), p_batch_id: b2 })).error?.message).toContain("ยกเลิกล็อต");
  });
});

describe("⑦ สิทธิ์ + จุดเก็บ", () => {
  it("ดูอย่างเดียวนับ/หักของเสียไม่ได้ · กิจการอื่นไม่ได้ · ตัวช่วยภายในเรียกตรงไม่ได้", async () => {
    const row = { item: "T-X", qty: 9, ago: 0 };
    expect((await count([row], false, asViewer)).err).toContain("ไม่มีสิทธิ์");
    expect((await asViewer.rpc("fn_bar_waste", { p_entity: E(), p_key: "waste-key-0003", p_item: "T-X", p_qty: 1, p_reason: "เสียหาย", p_note: null })).error).toBeTruthy();
    expect((await asBar.rpc("fn_bar_count", { p_entity: "EID77", p_rows: [row], p_dry: false })).error).toBeTruthy();
    expect((await asMain.rpc("bar_count_move", { p_tenant: A.tenantId, p_entity: E(), p_item: "T-X", p_before: 1, p_after: 2, p_at: ago(0), p_reason: "ปรับยอด", p_note: null })).error).toBeTruthy();
    expect((await count([row], false, asMain)).err).toBe("");
  });
  it("พนักงานบาร์ตั้งจุดเก็บได้ · ดูอย่างเดียวไม่ได้ · ข้อความว่าง/ยาวเกินไม่รับ", async () => {
    const set = (cl: SupabaseClient, place: string | null) => cl.from("bar_item").update({ place }).eq("entity_id", E()).eq("item_id", "T-X").select("place");
    expect((await set(asBar, "ตู้เย็น")).data).toEqual([{ place: "ตู้เย็น" }]);
    expect((await set(asViewer, "ห้องเก็บ")).data ?? []).toEqual([]);
    expect((await set(asBar, "")).error).toBeTruthy();
    expect((await set(asBar, "ก".repeat(41))).error).toBeTruthy();
    expect((await set(asBar, null)).data).toEqual([{ place: null }]);
  });
});

/**
 * C10 — connector ฝั่งบาร์ (D236): หน่วย · จับคู่ของ · การ์ด 4 แบบ · กติกาที่อ่านจากซอร์ส
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { BarItem, BarMenu } from "@/lib/bar/types";
import type { PrepDef } from "@/lib/bar/prep";
import { connectorAccess, accessSummary } from "./access";
import {
  billPrimary, billTotals, convertQty, countPrimary, isBarCard, planAddLines, planCount, planPrep, planReceiveCard, prepPrimary, receivePrimary, recipeDetail, unitChoices,
  type BarBillCard, type BarCountCard, type BarPrepCard, type BarReceiveCard, type ReceiveLineArg,
} from "./bar";

const ROOT = path.resolve(__dirname, "../..");
const code = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

const gin: BarItem = { itemId: "i1", name: "Gordon's Gin", unit: "ml", qty: 1000, costPerUnit: 0.8, packSize: 700, packLabel: "ขวด (700 ml)" };
const lime: BarItem = { itemId: "i2", name: "มะนาว", unit: "g", qty: 500, costPerUnit: 0.05 };
const juice: BarItem = { itemId: "i3", name: "น้ำมะนาว", unit: "ml", qty: 100, costPerUnit: 0.2 };
const sugar: BarItem = { itemId: "i4", name: "น้ำตาล", unit: "g", qty: 5000, costPerUnit: 0.03 };
const off: BarItem = { itemId: "i5", name: "Old Rum", unit: "ml", qty: 0, costPerUnit: 0, active: false };
const items = [gin, lime, juice, sugar, off];
const home = new Set(["i3"]);
const rcv = (l: Partial<ReceiveLineArg>) => planReceiveCard([{ bill_text: "x", action: "receive", ...l }], items, home);

describe("C10 — หน่วย: แปลงเฉพาะที่รู้แน่", () => {
  it("กก.→g · ลิตร→ml · ขวด→ml ตามขนาดที่ตั้ง · ทศนิยมไม่เพี้ยน", () => {
    expect(convertQty(3, "กก.", lime)).toBe(3000);
    expect(convertQty(0.9, "ลิตร", juice)).toBe(900);
    expect(convertQty(1.5, "pack", gin)).toBe(1050);
    expect(convertQty(2, "ขวด", gin)).toBe(1400);
    expect(convertQty(1.1, "kg", lime)).toBe(1100);
  });
  it("🚨 ข้ามชนิด / ไม่บอกหน่วย / ไม่มีหน่วยซื้อ = ฟ้อง ไม่เดา", () => {
    expect(convertQty(1, "ลิตร", lime)).toContain("ไม่ได้");
    expect(convertQty(1, undefined, gin)).toContain("ไม่ได้บอกหน่วย");
    expect(convertQty(1, "pack", lime)).toContain("ยังไม่ได้ตั้งขนาด");
    expect(convertQty(1, "ลัง", gin)).toContain("ไม่ได้");
  });
  it("ตัวเลือกหน่วยในการ์ด", () => {
    expect(unitChoices(gin).map((u) => u.value)).toEqual(["ml", "ลิตร", "pack"]);
    expect(unitChoices(lime).map((u) => u.value)).toEqual(["g", "กก."]);
  });
});

describe("C10 — รับของเข้าบาร์", () => {
  it("รับเป็นขวด → เข้าเป็น ml + จำนวนหน่วยซื้อ · ข้ามไม่นับ", () => {
    const p = planReceiveCard([
      { bill_text: "GORDON 70CL", action: "receive", item: "Gordon's Gin", qty: 2, unit: "ขวด", cost_total: 1100 },
      { bill_text: "ถุงขยะ", action: "skip" },
    ], items, home);
    expect(p).toMatchObject({ errors: [], count: 1, added: 0, total: 1100 });
    expect(p.rpcRows).toEqual([{ row: 1, item: "i1", new_ref: null, qty: 1400, qty_pack: 2, cost_total: 1100 }]);
  });
  it("ของใหม่ + รับเข้าในใบเดียว · ชื่อซ้ำของเดิม = ห้าม · ใกล้เคียง = เตือน", () => {
    const ok = rcv({ action: "new", new_item: { name: "Campari", unit: "ml", pack_size: 750, pack_label: "ขวด" }, qty: 1, unit: "pack", cost_total: 900 });
    expect(ok.errors).toEqual([]);
    expect(ok.rpcNew).toEqual([{ ref: "n1", name: "Campari", unit: "ml", pack_size: 750, pack_label: "ขวด" }]);
    expect(ok.rpcRows[0]).toMatchObject({ item: null, new_ref: "n1", qty: 750 });
    expect(rcv({ action: "new", new_item: { name: " gordon's  gin", unit: "ml" }, qty: 1, unit: "ml" }).errors[0]).toContain("อยู่แล้ว");
    expect(rcv({ action: "new", new_item: { name: "มะนาวแป้น", unit: "g" }, qty: 1, unit: "กก." }).rows[0].notes[0]).toContain("มะนาว");
  });
  it("🚨 ไม่รู้ราคา ≠ ฟรี (D213) · ติดลบ/จำนวน 0/ปิดใช้/ไม่พบ = ห้าม", () => {
    expect(rcv({ item: "i1", qty: 1, unit: "pack" }).rpcRows[0].cost_total).toBeNull();
    expect(rcv({ item: "i1", qty: 1, unit: "pack", cost_total: 0 }).rpcRows[0].cost_total).toBe(0);
    for (const bad of [{ item: "i1", qty: 1, unit: "pack", cost_total: -1 }, { item: "i1", qty: 0, unit: "pack" }, { item: "i5", qty: 1, unit: "ml" }, { item: "Tequila", qty: 1, unit: "ml" }])
      expect(rcv(bad).errors).toHaveLength(1);
  });
  it("หน่วยผิดพันเท่า → เตือน และข้อความไม่บอกตัวเลขทุน (D96)", () => {
    const n = rcv({ item: "i2", qty: 3, unit: "g", cost_total: 150 }).rows[0].notes.join();
    expect(n).toContain("3 เท่า");
    expect(n).not.toContain("0.05");
    expect(rcv({ item: "i2", qty: 3, unit: "กก.", cost_total: 150 }).rows[0].notes).toEqual([]);
  });
  it("บิลเคยรับแล้ว = ต้องกดยืนยันว่ารับซ้ำ", () => {
    const c = { errors: [], count: 2, added: 0, duplicates: ["เคยรับ"] } as unknown as BarReceiveCard;
    expect(receivePrimary(c)).toMatchObject({ enabled: true, confirm: true });
    expect(receivePrimary({ ...c, duplicates: [] }).confirm).toBe(false);
    expect(receivePrimary({ ...c, count: 0 }).enabled).toBe(false);
  });
});

describe("C10 — ของทำเอง", () => {
  const def: PrepDef = { itemId: "i3", stdYield: 300, note: null, inputs: [{ itemId: "i2", qty: 1000, lineNo: 1 }, { itemId: "i4", qty: 10, lineNo: 2 }] };
  const base = { item: "น้ำมะนาว", mode: "done" as const };
  it("มะนาว 3 กก. ได้ 900 ml → ล็อต ×3 · ตัวอื่นคูณตามสูตร", () => {
    const p = planPrep({ ...base, inputs: [{ item: "มะนาว", qty: 3, unit: "กก." }], yield_qty: 900, yield_unit: "ml" }, def, items);
    expect(p).toMatchObject({ errors: [], multiplier: 3, std_yield: 900, yield_qty: 900 });
    expect(p.rpcInputs).toEqual([{ item_id: "i2", qty: 3000 }, { item_id: "i4", qty: 30 }]);
    expect(p.rows.map((r) => r.from_recipe)).toEqual([false, true]);
    expect(p.warnings.join()).toContain("ติดลบ"); // มะนาวในระบบเหลือ 500 g
  });
  it("บอกว่า 0 = ไม่ได้ใช้ · ตัวนอกสูตรเพิ่มได้", () => {
    const p = planPrep({ ...base, inputs: [{ item: "i2", qty: 100, unit: "g" }, { item: "น้ำตาล", qty: 0, unit: "g" }, { item: "i1", qty: 5, unit: "ml" }], yield_qty: 30 }, def, items);
    expect(p.rpcInputs).toEqual([{ item_id: "i2", qty: 100 }, { item_id: "i1", qty: 5 }]);
  });
  it("🚨 ไม่บอกว่าได้เท่าไร = บันทึกไม่ได้ (ไม่เติมค่าตามสูตรให้) · แช่ = ไม่ต้องบอก", () => {
    const p = planPrep({ ...base, inputs: [] }, def, items);
    expect(p.yield_qty).toBeNull();
    expect(prepPrimary({ ...p, args: base, duplicates: [], item_name: "น้ำมะนาว" } as unknown as BarPrepCard)).toMatchObject({ enabled: false, label: "ใส่ปริมาณที่ได้จริงก่อน" });
    expect(planPrep({ ...base, mode: "soak" }, def, items).errors).toEqual([]);
  });
  it("ได้จริงห่างจากสูตรมาก (พิมพ์ลิตรเป็น ml) → เตือน", () => {
    expect(planPrep({ ...base, multiplier: 1, yield_qty: 300, yield_unit: "ลิตร" }, def, items).warnings.join()).toContain("ต่างจากที่สูตรคาด");
  });
});

describe("C10 — นับสต็อก", () => {
  it("1 ขวดกับอีก 300 ml = 1000 → ตรงกับระบบ ไม่ต้องบันทึก", () => {
    const p = planCount([{ item: "i1", parts: [{ qty: 1, unit: "ขวด" }, { qty: 300, unit: "ml" }] }], items);
    expect(p).toMatchObject({ errors: [], changed: 0, same: 1 });
    expect(countPrimary({ ...p } as unknown as BarCountCard).enabled).toBe(false);
  });
  it("หมด = 0 ได้ · ซ้ำแถว/ติดลบ/หน่วยแปลก = ห้าม", () => {
    expect(planCount([{ item: "i2", parts: [{ qty: 0, unit: "g" }] }], items).rpcRows).toEqual([{ row: 1, item: "i2", qty_before: 500, qty_after: 0, note: null }]);
    const p = planCount([{ item: "i2", parts: [{ qty: 1, unit: "g" }] }, { item: "มะนาว", parts: [{ qty: 1, unit: "g" }] }, { item: "i4", parts: [{ qty: -1, unit: "g" }] }, { item: "i1", parts: [{ qty: 1, unit: "ถัง" }] }], items);
    expect(p.errors).toHaveLength(3);
  });
});

describe("C10 — บิล", () => {
  const menus: BarMenu[] = [
    { menuId: "m1", name: "Gin Tonic", price: 220, fixedCost: null, categoryId: "c", recipe: [{ slotId: "s1", qty: 45 }, { garnishId: "g1", qty: 1 }], method: null, glass: null, note: null, active: true },
    { menuId: "m2", name: "Gimlet", price: 250, fixedCost: null, categoryId: "c", recipe: [], method: null, glass: null, note: null, active: false },
  ];
  it("ราคามาจากเมนู · แถมต้องเป็น is_comp · เมนูที่ปิดใช้/ไม่พบ/จำนวนเศษ = ห้าม", () => {
    expect(planAddLines([{ menu: "gin tonic", qty: 2, free: true }], menus).cart).toEqual([{ menuId: "m1", menuName: "Gin Tonic", qty: 2, price: 220, isComp: true }]);
    expect(planAddLines([{ menu: "Gimlet", qty: 1 }, { menu: "gin", qty: 1 }, { menu: "m1", qty: 0.5 }], menus).errors).toHaveLength(3);
    expect(planAddLines([{ menu: "gin", qty: 1 }], menus).errors[0]).toContain("m1");
  });
  it("ยอดบิลไม่นับรายการที่ยกเลิก · ส่วนลด %", () => {
    const l = (lineNo: number, price: number, voided = false) => ({ lineNo, menuId: null, menuName: "x", qty: 1, price, voided });
    expect(billTotals([l(1, 220), l(2, 500, true), l(3, 280)], { mode: "pct", value: 10 }, false)).toMatchObject({ subTotal: 500, discount: 50, grandTotal: 450 });
  });
  it("🚨 บิลข้ามวัน: ยังไม่เลือกวัน = รับเงินไม่ได้", () => {
    const c = { errors: [], lines: [{}], cross_day: { open_date: "2026-12-23", now_date: "2026-12-24" }, business_date: null, method: "เงินสด", grand_total: 450 } as unknown as BarBillCard;
    expect(billPrimary(c)).toMatchObject({ enabled: false, label: "เลือกก่อนว่าลงยอดวันไหน" });
    expect(billPrimary({ ...c, business_date: "2026-12-23" }).enabled).toBe(true);
  });
  it("สูตรอ่านครบ: เหล้าประจำบ้านบอกขวดจริง + ชุดตกแต่งบอกของข้างใน", () => {
    const r = recipeDetail(menus[0], items, { slots: [{ slotId: "s1", name: "Gin", itemId: "i1", sort: 1 }], garnishes: [{ garnishId: "g1", name: "มะนาวแว่น", itemId: "i2", qty: 5, qtyText: null, sort: 1 }] });
    expect(r[0]).toEqual({ ingredient: "Gordon's Gin", qty: "45 ml", via: "เหล้าประจำบ้าน Gin" });
    expect(r[1].via).toContain("มะนาว 5 g");
  });
});

describe("C10 — กติกาที่อ่านจากซอร์ส", () => {
  it("สิทธิ์: ไม่ซื้อบาร์ = ไม่มีเครื่องมือบาร์ · เจ้าของเห็นทุน พนักงานไม่เห็น", () => {
    expect(connectorAccess("main", ["accounting"])).toMatchObject({ barRead: false, barWrite: false, barCost: false });
    expect(connectorAccess("main", null)).toMatchObject({ barRead: true, barWrite: true, barCost: true });
    expect(accessSummary(connectorAccess("general_staff", null)).join()).toContain("รับของเข้า");
    expect(connectorAccess("general_staff", null).barCost).toBe(false);
  });
  it("🚨 เครื่องมือเขียนลงทะเบียนหลังด่าน barWrite · เขียนยอด/เงินได้จากการ์ดเท่านั้น", () => {
    const s = code("lib/connector/barTools.ts");
    const gate = s.indexOf("if (!me.access.barWrite) return;");
    expect(gate).toBeGreaterThan(0);
    for (const m of s.matchAll(/\.rpc\("(fn_bar_\w+)"/g)) expect(m.index, m[1]).toBeGreaterThan(gate);
    const save = s.indexOf('"bar_card_save",');
    for (const f of ["fn_bar_receive_card", "fn_bar_prep_card", "fn_bar_count_card", "fn_bar_close_sale", "fn_bar_prep_finish"]) expect(s.indexOf(`rpc("${f}"`), f).toBeGreaterThan(save);
    expect(s.slice(save)).toMatch(/visibility: \["app"\]/);
    expect(s).not.toMatch(/fn_bar_void_sale|fn_bar_post_day|fn_bar_edit/);
  });
  it("🚨 ผู้ไม่มีสิทธิ์เห็นทุน ไม่ได้ทุน/ยอดรวม — ทุกที่ที่ส่งออกมีเงื่อนไข barCost", () => {
    const s = code("lib/connector/barTools.ts");
    for (const m of s.matchAll(/costPerUnit/g)) expect(s.slice(Math.max(0, m.index - 260), m.index)).toMatch(/barCost/);
    expect(s).toMatch(/cost: ctx\.me\.access\.barCost \? p\.cost : null/);
  });
  it("ไม่แตะตารางผลิต/ขาย (D96) · ใช้การ์ดใบเดียวกัน", () => {
    const t = [...(code("lib/connector/barTools.ts") + code("lib/connector/barData.ts")).matchAll(/\.from\("(\w+)"\)/g)].map((m) => m[1]);
    expect(t.length).toBeGreaterThan(10);
    for (const x of t) expect(x).toMatch(/^bar_/);
    const uri = /BILL_CARD_URI = "([^"]+)"/.exec(code("lib/connector/tools.ts"))![1];
    expect(code("lib/connector/barTools.ts")).toContain(`BAR_CARD_URI = "${uri}"`);
  });
  it("การ์ด: รู้จักการ์ดบาร์ก่อนการ์ดอื่น · ปุ่มล็อกระหว่างรอผลตรวจ · ไม่มีสูตรเงินในการ์ด", () => {
    expect(isBarCard({ card: "bar_bill" })).toBe(true);
    expect(isBarCard({ card: "pos" })).toBe(false);
    expect(isBarCard({ card: "toString" })).toBe(false);
    const b = code("lib/connector/card/billCard.ts");
    expect(b.indexOf("isBarCard(sc)")).toBeLessThan(b.indexOf("isPosCard(sc)"));
    const s = code("lib/connector/card/barCard.ts");
    expect(s).toMatch(/busy \|\| dirty \|\| !p\.enabled \? " disabled"/);
    expect(s).toMatch(/if \(!p\.enabled \|\| dirty\) return;/);
    expect(s).not.toMatch(/1\.07|0\.07|Math\.round/);
  });
});

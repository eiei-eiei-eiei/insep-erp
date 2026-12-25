/**
 * บาร์ผ่าน Claude connector — ตรวจรายการ + ข้อมูลการ์ด (D236)
 *
 * 🚨 **ไม่มีสูตรเงิน/ทุนชุดใหม่** — ยอดบิลมาจาก `barTotals()` · ทุนถัวเฉลี่ยคิดใน fn_bar_receive (B3) · ทุนล็อตคิดใน fn_bar_prep_start
 * 🚨 การ์ดเก็บ `args` (สิ่งที่ขอ) + `rows` (ผลที่ server ตรวจ) — แก้ในการ์ด = แก้ args แล้วให้ server ตรวจใหม่ทั้งใบ
 *    ตอนกดบันทึก server ตรวจซ้ำจาก args + DB เสมอ ไม่เชื่อตัวเลขที่การ์ดคิดไว้
 * 🚨 หน่วย: ของที่ซื้อเป็น กก. แต่สต็อกเก็บเป็น g ผิดหน่วยเดียว = สต็อกผิดพันเท่า ⇒ `convertQty()` ไม่เดา
 *    แปลงได้เฉพาะที่รู้แน่ (หน่วยเดียวกัน · หน่วยซื้อที่ตั้งไว้ · กก.↔g · ลิตร↔ml) นอกนั้นฟ้องพร้อมบอกหน่วยที่ใช้ได้
 * ★ ต้นทุนเห็นเฉพาะผู้มี bar.config (D96) — ผู้เรียกส่ง costVisible มา ค่าที่ไม่ควรเห็นไม่ถูกใส่ลงการ์ดเลย
 */
import type { BarItem, BarMenu, CartLine, RecipeRefs } from "@/lib/bar/types";
import { packToBase, numText } from "@/lib/bar/units";
import { scaleInputs, scaledYield, type PrepDef } from "@/lib/bar/prep";
import { barTotals, type BarTotals } from "@/lib/bar/totals";
import { discountBaht, type DiscountInput } from "@/lib/bar/discount";
import { menuMode } from "@/lib/bar/recipe";
import { garnishContent } from "@/lib/bar/houseSlot";
import { PAY_METHODS } from "@/lib/bar/payMethods";

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
export const nameKey = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const flat = (s: unknown) => nameKey(s).replace(/[\s.()\-_/]/g, "");

// ── หน่วย ───────────────────────────────────────────────────────────────────────
const METRIC: Record<string, { family: "g" | "ml"; factor: number }> = {};
for (const u of ["g", "gram", "grams", "กรัม", "ก"]) METRIC[u] = { family: "g", factor: 1 };
for (const u of ["kg", "กก", "กิโล", "กิโลกรัม", "โล"]) METRIC[u] = { family: "g", factor: 1000 };
for (const u of ["ml", "มล", "cc", "ซีซี", "มิลลิลิตร"]) METRIC[u] = { family: "ml", factor: 1 };
for (const u of ["l", "ลิตร", "liter", "litre", "ล"]) METRIC[u] = { family: "ml", factor: 1000 };
const unitKey = (u: unknown) => flat(u);
/** คำแรกของป้ายหน่วยซื้อ — "ขวด (700 ml)" → "ขวด" */
const packWord = (label: string | null | undefined) => unitKey(String(label ?? "").split(/[(\s]/)[0]);
export const PACK_UNIT = "pack";

type UnitItem = Pick<BarItem, "name" | "unit" | "packSize" | "packLabel">;

/** หน่วยที่ใช้กับวัตถุดิบตัวนี้ได้ (ไว้ทำตัวเลือกในการ์ด + ข้อความฟ้อง) */
export function unitChoices(it: Omit<UnitItem, "name">): { value: string; label: string }[] {
  const out = [{ value: it.unit, label: it.unit }];
  const m = METRIC[unitKey(it.unit)];
  if (m && m.factor === 1) out.push(m.family === "g" ? { value: "กก.", label: "กก." } : { value: "ลิตร", label: "ลิตร" });
  if ((it.packSize ?? 0) > 0) out.push({ value: PACK_UNIT, label: it.packLabel?.trim() || `หน่วยซื้อ (${numText(it.packSize!)} ${it.unit})` });
  return out;
}

/** จำนวน+หน่วยที่คนพูด → หน่วยฐานของวัตถุดิบ · แปลงไม่ได้ = ข้อความ (ไม่เดา) */
export function convertQty(qty: number, unit: string | undefined, it: UnitItem): number | string {
  const q = Number(qty);
  if (!Number.isFinite(q)) return `${it.name}: ไม่รู้จำนวน`;
  const u = unitKey(unit);
  const size = it.packSize ?? 0;
  const list = unitChoices(it).map((x) => x.label).join(" / ");
  if (!u) return `${it.name}: ไม่ได้บอกหน่วย (ใช้ได้: ${list})`;
  if (u === unitKey(it.unit)) return r4(q);
  if (size > 0 && (u === PACK_UNIT || u === "หน่วยซื้อ" || u === unitKey(it.packLabel) || (packWord(it.packLabel) && u === packWord(it.packLabel))))
    return r4(packToBase(q, size));
  const a = METRIC[u];
  const b = METRIC[unitKey(it.unit)];
  if (a && b && a.family === b.family) return r4((q * a.factor) / b.factor);
  if (u === PACK_UNIT) return `${it.name}: ยังไม่ได้ตั้งขนาดต่อหน่วยซื้อในแอป — บอกเป็น ${it.unit}`;
  return `${it.name}: แปลงหน่วย "${unit}" เป็น ${it.unit} ไม่ได้ (ใช้ได้: ${list})`;
}

// ── หาวัตถุดิบ ───────────────────────────────────────────────────────────────────
/** รหัส หรือชื่อที่ตรงเป๊ะ (ไม่สนตัวพิมพ์/ช่องว่าง) — ชื่อคล้ายไม่เลือกให้เอง */
export function findItem(ref: string | undefined, items: readonly BarItem[]): BarItem | null {
  const k = nameKey(ref);
  if (!k) return null;
  return items.find((i) => i.itemId === String(ref).trim()) ?? items.find((i) => nameKey(i.name) === k) ?? null;
}

export function similarItems(name: string, items: readonly BarItem[], max = 4): BarItem[] {
  const n = flat(name);
  if (n.length < 2) return [];
  const words = nameKey(name).split(" ").map(flat).filter((w) => w.length >= 3);
  return items
    .filter((i) => {
      const m = flat(i.name);
      return m.length >= 2 && (m.includes(n) || n.includes(m) || words.some((w) => m.includes(w)));
    })
    .slice(0, max);
}

const notFound = (ref: string | undefined, items: readonly BarItem[]) => {
  const sim = similarItems(ref ?? "", items);
  return `ไม่พบวัตถุดิบ "${ref ?? ""}" ในบาร์${sim.length ? ` — ที่ใกล้เคียง: ${sim.map((s) => s.name).join(", ")}` : ""}`;
};

// ── การ์ด: ส่วนหัวร่วม ──────────────────────────────────────────────────────────────
export type BarCardHead = { tenant_slug: string; entity_id: string; entity_name: string };
export type BarItemOption = { id: string; name: string; units: { value: string; label: string }[] };
export const itemOptions = (items: readonly BarItem[]): BarItemOption[] =>
  items.filter((i) => i.active !== false).map((i) => ({ id: i.itemId, name: i.name, units: unitChoices(i) }));

// ── เฟส 1: รับของเข้า ─────────────────────────────────────────────────────────────
export type NewItemArg = { name: string; unit: string; pack_size?: number | null; pack_label?: string | null };
export type ReceiveLineArg = {
  bill_text: string;
  action: "receive" | "new" | "skip";
  item?: string;
  new_item?: NewItemArg;
  qty?: number;
  unit?: string;
  cost_total?: number | null;
};
export type ReceiveArgs = { date?: string; source?: string; bill_ref?: string; lines: ReceiveLineArg[] };

export type ReceiveRowView = {
  bill_text: string;
  action: ReceiveLineArg["action"];
  item_id: string | null;
  item_name: string;
  qty: number | null;
  unit: string;
  units: { value: string; label: string }[];
  /** "3,000 g" — สิ่งที่จะเข้าสต็อกจริง */
  base_text: string;
  cost_total: number | null;
  error: string;
  notes: string[];
};
export type ReceivePlan = {
  rows: ReceiveRowView[];
  errors: string[];
  warnings: string[];
  total: number;
  count: number;
  added: number;
  rpcNew: { ref: string; name: string; unit: string; pack_size: number | null; pack_label: string | null }[];
  rpcRows: { row: number; item: string | null; new_ref: string | null; qty: number; qty_pack: number; cost_total: number | null }[];
};

export function planReceiveCard(lines: readonly ReceiveLineArg[], items: readonly BarItem[], homemade: ReadonlySet<string>): ReceivePlan {
  const out: ReceivePlan = { rows: [], errors: [], warnings: [], total: 0, count: 0, added: 0, rpcNew: [], rpcRows: [] };
  const newNames = new Set<string>();
  const seen = new Map<string, number>();
  lines.forEach((l, i) => {
    const row = i + 1;
    const v: ReceiveRowView = {
      bill_text: String(l.bill_text ?? "").trim() || `แถวที่ ${row}`, action: l.action, item_id: null, item_name: "",
      qty: l.qty ?? null, unit: String(l.unit ?? ""), units: [], base_text: "", cost_total: l.cost_total ?? null, error: "", notes: [],
    };
    out.rows.push(v);
    if (l.action === "skip") return;
    const fail = (t: string) => {
      v.error = t;
      out.errors.push(`แถว ${row}: ${t}`);
    };

    let target: UnitItem;
    let itemId: string | null = null;
    let cost = 0;
    if (l.action === "new") {
      const n = l.new_item;
      const name = String(n?.name ?? "").trim();
      const unit = String(n?.unit ?? "").trim();
      const size = n?.pack_size ?? null;
      target = { name: name || "(ยังไม่มีชื่อ)", unit, packSize: size, packLabel: n?.pack_label?.trim() || null };
      v.item_name = name;
      if (!name) return fail("วัตถุดิบใหม่ยังไม่มีชื่อ");
      if (!unit) return fail(`${name}: ยังไม่มีหน่วยที่สูตรใช้ (ml · g · ชิ้น)`);
      v.units = unitChoices(target);
      const same = findItem(name, items);
      if (same) return fail(`มี "${same.name}" ในบาร์อยู่แล้ว${same.active === false ? " (ปิดใช้อยู่ — เปิดใช้ในแอปก่อน)" : " — เลือกของเดิม"}`);
      if (newNames.has(nameKey(name))) return fail(`วัตถุดิบใหม่ "${name}" ซ้ำกับแถวก่อนหน้า — รวมเป็นแถวเดียว`);
      newNames.add(nameKey(name));
      if (size !== null && !(size > 0)) return fail(`${name}: ขนาดต่อหน่วยซื้อต้องมากกว่า 0`);
      const sim = similarItems(name, items);
      if (sim.length) v.notes.push(`มีของชื่อใกล้เคียงแล้ว: ${sim.map((s) => s.name).join(", ")} — ใช่ตัวเดียวกันไหม`);
    } else {
      const it = findItem(l.item, items);
      if (!it) return fail(notFound(l.item, items));
      target = it;
      itemId = it.itemId;
      cost = it.costPerUnit;
      v.item_id = it.itemId;
      v.item_name = it.name;
      v.units = unitChoices(it);
      if (it.active === false) return fail(`${it.name} ปิดใช้อยู่ — เปิดใช้ในแอปก่อน`);
      if (homemade.has(it.itemId)) v.notes.push("เป็นของทำเอง — ปกติเข้าสต็อกด้วยการบันทึกว่าทำ ไม่ใช่รับซื้อ");
      if (seen.has(it.itemId)) v.notes.push(`ซ้ำกับแถว ${seen.get(it.itemId)} — จะรับเข้าทั้งสองแถว`);
      else seen.set(it.itemId, row);
    }

    if (l.qty === undefined || l.qty === null || !(Number(l.qty) > 0)) return fail(`${target.name}: จำนวนต้องมากกว่า 0`);
    const base = convertQty(l.qty, l.unit, target);
    if (typeof base === "string") return fail(base);
    if (!(base > 0)) return fail(`${target.name}: จำนวนน้อยเกินไป`);
    v.base_text = `${numText(base, 4)} ${target.unit}`;
    const paid = l.cost_total ?? null;
    if (paid !== null && !(Number(paid) >= 0)) return fail(`${target.name}: ราคาติดลบไม่ได้`);
    // D213 — ว่าง = ไม่รู้ราคา ≠ ฟรี
    if (paid === null) v.notes.push(cost > 0 ? "ไม่ใส่ราคา — ทุนต่อหน่วยคงเดิม" : "ไม่ใส่ราคา — ยังไม่มีทุนของตัวนี้ เมนูที่ใช้จะดูกำไรเกินจริง");
    else if (paid === 0) v.notes.push("ราคา 0 = ของฟรี — ทุนเฉลี่ยจะลดลง");
    else if (cost > 0) {
      // ผิดหน่วย (กก. ↔ g · ขวด ↔ ml) โผล่ที่ราคาต่อหน่วยก่อนเสมอ — ไม่บอกตัวเลขทุน (พนักงานบาร์ไม่เห็นทุน · D96)
      const ratio = paid / base / cost;
      if (ratio > 3 || ratio < 1 / 3) v.notes.push("ราคาต่อหน่วยต่างจากของเดิมเกิน 3 เท่า — เช็คจำนวน/หน่วยอีกครั้ง");
    }
    const size = target.packSize ?? 0;
    const ref = itemId ? null : `n${row}`;
    if (ref) {
      out.rpcNew.push({ ref, name: target.name, unit: target.unit, pack_size: size > 0 ? size : null, pack_label: target.packLabel ?? null });
      out.added++;
    }
    out.rpcRows.push({ row, item: itemId, new_ref: ref, qty: base, qty_pack: size > 0 ? r4(base / size) : base, cost_total: paid === null ? null : r2(paid) });
    out.total = r2(out.total + (paid ?? 0));
    out.count++;
  });
  if (!lines.length) out.errors.push("ยังไม่มีรายการ");
  return out;
}

/** หมายเหตุบนแถวรับของ — ใช้รู้ว่าบิลใบนี้รับเข้าแล้ว (เทียบตรงตัว ห้าม like · D231) */
export const receiveNote = (ref: string | undefined) => (String(ref ?? "").trim() ? `บิล ${String(ref).trim()}` : null);

export type BarReceiveCard = BarCardHead & {
  card: "bar_receive"; key: string; args: ReceiveArgs; date: string; source: string; bill_ref: string;
  rows: ReceiveRowView[]; total: number; count: number; added: number;
  errors: string[]; warnings: string[]; duplicates: string[]; options: BarItemOption[];
};
export function receivePrimary(d: BarReceiveCard): { enabled: boolean; label: string; confirm: boolean } {
  if (d.errors.length) return { enabled: false, label: "แก้แถวที่แดงก่อน", confirm: false };
  if (!d.count) return { enabled: false, label: "ไม่มีรายการให้รับเข้า", confirm: false };
  const what = `${d.count} รายการ${d.added ? ` · เพิ่มวัตถุดิบใหม่ ${d.added}` : ""}`;
  return d.duplicates.length ? { enabled: true, label: `รับซ้ำอยู่ดี ${what}`, confirm: true } : { enabled: true, label: `รับเข้าบาร์ ${what}`, confirm: false };
}

// ── เฟส 2: ของทำเอง ───────────────────────────────────────────────────────────────
export type PrepInputArg = { item: string; qty: number; unit: string };
export type PrepArgs = {
  item: string; mode: "done" | "soak" | "finish"; batch_id?: string; multiplier?: number;
  inputs?: PrepInputArg[]; yield_qty?: number; yield_unit?: string; date?: string; note?: string;
};
export type PrepRowView = { item_id: string; item_name: string; qty: number; unit: string; stock_text: string; short: boolean; from_recipe: boolean };
export type PrepPlan = {
  rows: PrepRowView[]; multiplier: number; std_yield: number; yield_qty: number | null; unit: string;
  errors: string[]; warnings: string[]; rpcInputs: { item_id: string; qty: number }[];
  /** ทุนล็อตโดยประมาณ (ตัวจริงคิดใน DB) — ผู้เรียกตัดทิ้งถ้าไม่มีสิทธิ์เห็นทุน */
  cost: number;
};

/**
 * สูตรมาตรฐาน + สิ่งที่ผู้ใช้บอกว่าใช้จริง → วัตถุดิบที่จะตัด
 * · บอกมาแค่ตัวหลัก ("มะนาว 3 กก.") → จำนวนล็อต = 3 กก. ÷ สูตร แล้วตัวอื่นในสูตรคูณตาม (ติดป้าย from_recipe)
 * · บอกตัวไหนเป็น 0 = ไม่ได้ใช้ตัวนั้น · ตัวที่ไม่อยู่ในสูตร = เพิ่ม
 */
export function planPrep(a: PrepArgs, def: PrepDef, items: readonly BarItem[]): PrepPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const out = items.find((i) => i.itemId === def.itemId);
  const given = new Map<string, number>();
  for (const x of a.inputs ?? []) {
    const it = findItem(x.item, items);
    if (!it) { errors.push(notFound(x.item, items)); continue; }
    if (it.itemId === def.itemId) { errors.push(`ใช้ ${it.name} ทำตัวมันเองไม่ได้`); continue; }
    if (given.has(it.itemId)) { errors.push(`${it.name} ซ้ำสองแถว — รวมเป็นแถวเดียว`); continue; }
    if (!(Number(x.qty) >= 0)) { errors.push(`${it.name}: จำนวนติดลบไม่ได้`); continue; }
    const base = convertQty(x.qty, x.unit, it);
    if (typeof base === "string") { errors.push(base); continue; }
    given.set(it.itemId, base);
  }
  let mult = Number(a.multiplier) > 0 ? Number(a.multiplier) : 0;
  if (!mult) {
    const lead = [...def.inputs].sort((x, y) => x.lineNo - y.lineNo).find((i) => (given.get(i.itemId) ?? 0) > 0);
    mult = lead ? r4(given.get(lead.itemId)! / lead.qty) || 1 : 1;
  }
  const rows: PrepRowView[] = [];
  let cost = 0;
  const push = (id: string, qty: number, fromRecipe: boolean) => {
    const it = items.find((i) => i.itemId === id);
    if (!it) { errors.push("สูตรอ้างวัตถุดิบที่ถูกลบไปแล้ว — แก้สูตรในแอปก่อน"); return; }
    if (!(qty > 0)) return;
    const short = it.qty < qty;
    rows.push({ item_id: id, item_name: it.name, qty, unit: it.unit, stock_text: `${numText(it.qty)} ${it.unit}`, short, from_recipe: fromRecipe });
    cost += r2(qty * it.costPerUnit); // ปัดทีละบรรทัดเหมือน fn_bar_prep_start
    if (short) warnings.push(`${it.name}: ใช้ ${numText(qty)} แต่ในระบบเหลือ ${numText(it.qty)} ${it.unit} — บันทึกได้ แต่ยอดจะติดลบ (ลืมรับของเข้าไหม)`);
  };
  for (const s of scaleInputs(def, mult)) {
    const id = s.itemId as string;
    push(id, given.has(id) ? given.get(id)! : Number(s.qty), !given.has(id));
  }
  for (const [id, q] of given) if (!def.inputs.some((i) => i.itemId === id)) push(id, q, false);
  if (!rows.length && !errors.length) errors.push("ไม่มีวัตถุดิบที่ใช้");

  const std = scaledYield(def, mult);
  const y = planYield(a, out, std, a.mode === "soak");
  errors.push(...y.errors);
  warnings.push(...y.warnings);
  return {
    rows, multiplier: mult, std_yield: std, yield_qty: y.qty, unit: out?.unit ?? "", errors, warnings, cost: r2(cost),
    rpcInputs: rows.map((r) => ({ item_id: r.item_id, qty: r.qty })),
  };
}

/** ปริมาณที่ได้จริง — 🚨 ห้ามเติมค่าตามสูตรให้เอง (ทุนต่อหน่วยขึ้นกับเลขนี้ตัวเดียว · D130) */
export function planYield(
  a: Pick<PrepArgs, "yield_qty" | "yield_unit">, out: BarItem | undefined, std: number, soak: boolean,
): { qty: number | null; errors: string[]; warnings: string[] } {
  if (soak) return { qty: null, errors: [], warnings: [] };
  if (a.yield_qty === undefined || a.yield_qty === null || !(Number(a.yield_qty) > 0))
    return { qty: null, errors: ["ยังไม่ได้บอกว่าได้จริงเท่าไร"], warnings: [] };
  if (!out) return { qty: null, errors: ["ไม่พบของทำเองนี้"], warnings: [] };
  const y = convertQty(a.yield_qty, a.yield_unit || out.unit, out);
  if (typeof y === "string") return { qty: null, errors: [y], warnings: [] };
  const ratio = std > 0 ? y / std : 1;
  return {
    qty: y, errors: [],
    warnings: ratio > 2 || ratio < 0.5 ? [`ได้จริง ${numText(y)} ${out.unit} ต่างจากที่สูตรคาด (${numText(std)}) มาก — เช็คจำนวน/หน่วยอีกครั้ง`] : [],
  };
}

export type BarPrepCard = BarCardHead & {
  card: "bar_prep"; key: string; args: PrepArgs; date: string; item_id: string; item_name: string; unit: string;
  rows: PrepRowView[]; multiplier: number; std_yield: number; yield_qty: number | null; batch_id: string | null;
  /** null = ผู้ใช้ไม่มีสิทธิ์เห็นทุน */
  cost: number | null; errors: string[]; warnings: string[]; duplicates: string[];
};
export function prepPrimary(d: BarPrepCard): { enabled: boolean; label: string; confirm: boolean } {
  if (d.errors.length) return { enabled: false, label: d.args.mode !== "soak" && d.yield_qty === null ? "ใส่ปริมาณที่ได้จริงก่อน" : "แก้รายการก่อน", confirm: false };
  const base = d.args.mode === "soak" ? `เริ่มแช่ ${d.item_name}` : `บันทึก ${d.item_name} ได้ ${numText(d.yield_qty ?? 0)} ${d.unit}`;
  return d.duplicates.length ? { enabled: true, label: `${base} (อีกล็อต)`, confirm: true } : { enabled: true, label: base, confirm: false };
}

// ── เฟส 4: นับสต็อก ───────────────────────────────────────────────────────────────
/** นับเป็นหลายหน่วยรวมกันได้ — "1 ขวด กับอีก 300 ml" = 2 parts */
export type CountLineArg = { item: string; parts: { qty: number; unit: string }[]; note?: string };
export type CountArgs = { lines: CountLineArg[] };
export type CountRowView = {
  item_id: string | null; item_name: string; before: number; after: number | null; diff: number; unit: string;
  said: string; units: { value: string; label: string }[]; error: string; notes: string[];
};
export type CountPlan = {
  rows: CountRowView[]; errors: string[]; changed: number; same: number;
  rpcRows: { row: number; item: string; qty_before: number; qty_after: number; note: string | null }[];
};

export function planCount(lines: readonly CountLineArg[], items: readonly BarItem[]): CountPlan {
  const out: CountPlan = { rows: [], errors: [], changed: 0, same: 0, rpcRows: [] };
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    const row = i + 1;
    const it = findItem(l.item, items);
    const label = (u: string) => (unitKey(u) === PACK_UNIT ? it?.packLabel?.split("(")[0].trim() || "หน่วยซื้อ" : u);
    const v: CountRowView = {
      item_id: it?.itemId ?? null, item_name: it?.name ?? l.item, before: it?.qty ?? 0, after: null, diff: 0, unit: it?.unit ?? "",
      said: l.parts.map((p) => `${numText(p.qty)} ${label(p.unit)}`).join(" + "), units: it ? unitChoices(it) : [], error: "", notes: [],
    };
    out.rows.push(v);
    const fail = (t: string) => { v.error = t; out.errors.push(`แถว ${row}: ${t}`); };
    if (!it) return fail(notFound(l.item, items));
    if (seen.has(it.itemId)) return fail(`${it.name} นับซ้ำสองแถว — รวมเป็นแถวเดียว`);
    seen.add(it.itemId);
    if (!l.parts.length) return fail(`${it.name}: ยังไม่ได้บอกยอดที่นับ`);
    let sum = 0;
    for (const p of l.parts) {
      if (!(Number(p.qty) >= 0)) return fail(`${it.name}: ยอดที่นับติดลบไม่ได้`);
      const b = convertQty(p.qty, p.unit, it);
      if (typeof b === "string") return fail(b);
      sum += b;
    }
    v.after = r4(sum);
    v.diff = r4(v.after - it.qty);
    if (it.qty > 0 && v.diff !== 0 && (v.after > it.qty * 2 || v.after < it.qty / 2))
      v.notes.push("ต่างจากระบบมาก — นับ/หน่วยถูกไหม หรือลืมรับของเข้า");
    if (v.diff === 0) out.same++; else out.changed++;
    out.rpcRows.push({ row, item: it.itemId, qty_before: it.qty, qty_after: v.after, note: l.note?.trim() || null });
  });
  if (!lines.length) out.errors.push("ยังไม่มีรายการที่นับ");
  return out;
}

export type BarCountCard = BarCardHead & {
  card: "bar_count"; key: string; args: CountArgs; rows: CountRowView[]; changed: number; same: number; errors: string[]; warnings: string[];
};
export function countPrimary(d: BarCountCard): { enabled: boolean; label: string; confirm: boolean } {
  if (d.errors.length) return { enabled: false, label: "แก้แถวที่แดงก่อน", confirm: false };
  if (!d.changed) return { enabled: false, label: "ยอดตรงกับระบบทุกตัว ไม่ต้องบันทึก", confirm: false };
  return { enabled: true, label: `บันทึกยอดที่นับ ${d.changed} รายการ`, confirm: false };
}

// ── เฟส 3: บิล ────────────────────────────────────────────────────────────────────
export type BillLine = CartLine & { lineNo: number; voided: boolean };
export type AddLineArg = { menu: string; qty: number; free?: boolean };

/** เมนูที่สั่ง → บรรทัดบิล (ราคาจากเมนูใน DB เท่านั้น) */
export function planAddLines(lines: readonly AddLineArg[], menus: readonly BarMenu[]): { cart: CartLine[]; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const cart: CartLine[] = [];
  const live = menus.filter((m) => m.active !== false);
  lines.forEach((l, i) => {
    const k = nameKey(l.menu);
    const hits = live.filter((m) => m.menuId === l.menu.trim() || nameKey(m.name) === k);
    if (hits.length !== 1) {
      const n = flat(l.menu);
      const sim = hits.length ? hits : live.filter((m) => { const f = flat(m.name); return n.length >= 2 && (f.includes(n) || n.includes(f)); }).slice(0, 6);
      errors.push(`รายการที่ ${i + 1}: ${hits.length ? `มีเมนูชื่อ "${l.menu}" หลายตัว — ใช้ menu_id` : `ไม่พบเมนู "${l.menu}"`}${sim.length ? ` · ${sim.map((m) => `${m.name} (${m.menuId})`).join(", ")}` : ""}`);
      return;
    }
    if (!(Number(l.qty) > 0) || !Number.isInteger(Number(l.qty))) return void errors.push(`${hits[0].name}: จำนวนต้องเป็นจำนวนเต็มมากกว่า 0`);
    if (menuMode(hits[0]) === "unset") warnings.push(`${hits[0].name}: ยังไม่ตั้งสูตร — ขายได้แต่ไม่ตัดสต็อก`);
    cart.push({ menuId: hits[0].menuId, menuName: hits[0].name, qty: Number(l.qty), price: hits[0].price, isComp: Boolean(l.free) });
  });
  if (!lines.length) errors.push("ยังไม่ได้บอกเมนู");
  return { cart, errors, warnings };
}

export function billTotals(lines: readonly BillLine[], disc: DiscountInput, roundCash: boolean): BarTotals {
  const live = lines.filter((l) => !l.voided);
  const sub = barTotals(live).subTotal;
  return barTotals(live, { discount: discountBaht(disc, sub), roundCash });
}

export type BillArgs = { sale_no: string; discount_mode?: "baht" | "pct"; discount_value?: number; method?: string; business_date?: string };
export type BarBillCard = BarCardHead & {
  card: "bar_bill"; args: BillArgs; sale_no: string; tab_name: string; opened_at: string;
  lines: { line_no: number; name: string; qty: number; price: number; amount: number; free: boolean; discount: number }[];
  sub_total: number; discount: number; rounding: number; grand_total: number;
  method: string; methods: string[]; is_vat: boolean;
  /** บิลเปิดตั้งแต่วันขายก่อน — ต้องให้ผู้ใช้เลือกวันเอง (D163 · ห้ามเลือกให้ก่อน) */
  cross_day: { open_date: string; now_date: string } | null;
  business_date: string | null;
  errors: string[]; warnings: string[];
};
export function billPrimary(d: BarBillCard): { enabled: boolean; label: string; confirm: boolean } {
  if (d.errors.length) return { enabled: false, label: d.errors[0], confirm: false };
  if (!d.lines.length) return { enabled: false, label: "บิลนี้ยังไม่มีรายการ", confirm: false };
  if (d.cross_day && !d.business_date) return { enabled: false, label: "เลือกก่อนว่าลงยอดวันไหน", confirm: false };
  return { enabled: true, label: `รับเงิน${d.method} ${d.grand_total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท · ปิดบิล`, confirm: false };
}
export const BILL_METHODS: readonly string[] = PAY_METHODS;

// ── รวมการ์ด ─────────────────────────────────────────────────────────────────────
export type BarCard = BarReceiveCard | BarPrepCard | BarCountCard | BarBillCard;
export type BarCardKind = BarCard["card"];
const KINDS: Record<BarCardKind, true> = { bar_receive: true, bar_prep: true, bar_count: true, bar_bill: true };
export function isBarCard(x: unknown): x is BarCard {
  return !!x && typeof x === "object" && Object.hasOwn(KINDS, String((x as { card?: unknown }).card));
}
export function barPrimary(d: BarCard): { enabled: boolean; label: string; confirm: boolean } {
  switch (d.card) {
    case "bar_receive": return receivePrimary(d);
    case "bar_prep": return prepPrimary(d);
    case "bar_count": return countPrimary(d);
    case "bar_bill": return billPrimary(d);
  }
}

// ── สูตรเมนู ──────────────────────────────────────────────────────────────────────
/** สูตรแบบอ่านได้ครบ — ช่องเหล้าประจำบ้าน/ชุดตกแต่ง บอกทั้งชื่อช่องและขวดจริงที่ใช้อยู่ตอนนี้ */
export function recipeDetail(m: BarMenu, items: readonly BarItem[], refs: RecipeRefs): { ingredient: string; qty: string; via?: string }[] {
  const it = (id: string | null | undefined) => items.find((i) => i.itemId === id);
  return m.recipe.map((r) => {
    if (r.slotId !== undefined) {
      const s = refs.slots.find((x) => x.slotId === r.slotId);
      const i = it(s?.itemId);
      return { ingredient: i?.name ?? "(ไม่พบวัตถุดิบ)", qty: `${numText(r.qty, 4)} ${i?.unit ?? ""}`.trim(), via: s ? `เหล้าประจำบ้าน ${s.name}` : "เหล้าประจำบ้านที่ถูกลบ" };
    }
    if (r.garnishId !== undefined) {
      const g = refs.garnishes.find((x) => x.garnishId === r.garnishId);
      return { ingredient: g?.name ?? "(ไม่พบชุดตกแต่ง)", qty: `${numText(r.qty, 4)} ชุด`, via: g ? `ชุดตกแต่ง: ${garnishContent(g, new Map(items.map((x) => [x.itemId, x])))}` : undefined };
    }
    const i = it(r.itemId);
    return { ingredient: i?.name ?? "(ไม่พบวัตถุดิบ)", qty: `${numText(r.qty, 4)} ${i?.unit ?? ""}`.trim() };
  });
}

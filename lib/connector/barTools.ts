import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { mapDbError } from "@/lib/shared/dbError";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { businessDate, shiftDateISO } from "@/lib/bar/businessDate";
import { crossDayChoice } from "@/lib/bar/billDay";
import { lineAmount } from "@/lib/bar/totals";
import { shortages, menuMode } from "@/lib/bar/recipe";
import { itemUses } from "@/lib/bar/houseSlot";
import { prepRecipeText } from "@/lib/bar/prep";
import { stockText, isLowStock, numText } from "@/lib/bar/units";
import { stockForecast, forecastCaveat } from "@/lib/bar/forecast";
import { DEFAULT_PAY_METHOD, PAY_METHODS } from "@/lib/bar/payMethods";
import { dateArg } from "./reports";
import { entityDbFor, type Ctx, type EntityDb } from "./entityDb";
import type { ConnectorAccess } from "./access";
import {
  billTotals, convertQty, findItem, itemOptions, nameKey, planAddLines, planCount, planPrep, planReceiveCard, planYield, receiveNote, similarItems, recipeDetail,
  type BarBillCard, type BarCard, type BarCountCard, type BarPrepCard, type BarReceiveCard, type BillArgs, type CountArgs, type PrepArgs, type ReceiveArgs,
} from "./bar";
import { barEntityFor, loadBarItems, loadBarMenus, loadBarSettings, loadBatches, loadBills, loadMoves, loadSales, type OpenBill } from "./barData";

/**
 * เครื่องมือบาร์ของ Claude connector (D236)
 *
 * ★ อ่าน (bar.read): วัตถุดิบ/สต็อก · สูตรเมนู · ของทำเองวันนี้ · บิลที่เปิด · ยอดขาย · ควรซื้ออะไร
 * ★ เขียน (bar.write): การ์ดรับของ / ทำของ / นับสต็อก / เช็คบิล → ผู้ใช้กดในการ์ด → bar_card_save (visibility: app)
 *   ทำได้โดยไม่ต้องกดการ์ด มี 2 อย่าง: เพิ่มเมนูลงบิลที่ยังเปิด (ลบได้ในการ์ดบิล) · ตั้งจุดเตือนของใกล้หมด (ไม่แตะยอด/เงิน)
 * 🚨 เขียนผ่าน RPC ของบาร์เท่านั้น (ทุนถัวเฉลี่ย · ตัดสูตร · ออกเลขใบ คิดใน DB ตัวเดิม) · การ์ดใบเดิมกดซ้ำ = 0140 กันไว้
 * 🚨 ไม่มีเครื่องมือยกเลิกบิล/แก้บิลที่ปิดแล้ว/ลงบัญชี/ใบกำกับเต็มรูป — ทำในแอปเท่านั้น
 * 🚨 ต้นทุน/ยอดเงินรวม ส่งเฉพาะ barCost (bar.config · D96)
 */

/** ต้องตรงกับ BILL_CARD_URI ใน tools.ts (การ์ดชุดเดียว · เทสเทียบ) — ประกาศซ้ำกัน import วนกัน */
export const BAR_CARD_URI = "ui://insep-erp/bill-card";

const text = (s: string, isError = false) => ({ content: [{ type: "text" as const, text: s }], ...(isError ? { isError: true } : {}) });
const json = (o: unknown) => text(JSON.stringify(o));
const errText = (e: unknown) => text((e as Error).message, true);

/** คู่มือสั้น — อยู่ใน who_am_i ด้วย เพราะ client บางตัวตัดคำแนะนำของ server ที่ยาว */
export const BAR_GUIDE = (a: ConnectorAccess): string[] => [
  "Bar tools work inside the business that owns the bar (found automatically); results name it. Quote numbers from the tools, never compute stock or money yourself.",
  ...(a.barWrite ? [
    "Purchase bill: only when the user says the bill is for the bar, after/beside the accounting card (preview_bill), call bar_items then bar_receive_preview — a SEPARATE card that adds stock and does not post accounting. Match lines to existing items; skip lines that are not bar ingredients; propose action=new for something that clearly looks like a new bar ingredient.",
    "Homemade (squeezed juice, syrup): bar_prep_day tells what is already recorded for a day, so ask the user only about what is missing; then bar_prep_preview with what was used and the ACTUAL yield. Never invent the yield.",
    "Open bills: bar_add_to_bill adds menus directly. bar_bill_card shows the bill for payment; only the user can close it, in the card.",
    "Stock count by voice: bar_items scope=menu, ask one item at a time (short question, name + purchase unit, e.g. bottles), repeat back only if unclear, then ONE bar_count_preview with all answers. scope=not_in_menu only when the user asks to count the rest.",
  ] : []),
  "What to buy: bar_stock_plan (usage per open night, nights left, suggested reorder point). If you can see the user's bookings, pass cover_days / busy accordingly and say what you assumed.",
];
export const BAR_INSTRUCTIONS = (a: ConnectorAccess) => `Bar module:\n${BAR_GUIDE(a).map((x) => `- ${x}`).join("\n")}`;

const entityShape = {
  entity_id: z.string().optional().describe("Business that owns the bar. Omit = found automatically."),
};
const DATE = "YYYY-MM-DD, Gregorian (Thai year minus 543)";

const receiveShape = {
  ...entityShape,
  date: z.string().optional().describe(`Date received, ${DATE}. Omit = today`),
  source: z.string().max(120).optional().describe("Shop / seller name"),
  bill_ref: z.string().max(80).optional().describe("Reference of the bill, used to detect receiving it twice: the invoice/receipt number printed on it; none printed = tx_id of the saved accounting bill"),
  lines: z.array(z.object({
    bill_text: z.string().max(200).describe("The line as printed on the bill"),
    action: z.enum(["receive", "new", "skip"]).describe("receive = existing bar item · new = create a bar ingredient and receive it · skip = not a bar ingredient"),
    item: z.string().max(120).optional().describe("action=receive: item_id or exact name from bar_items"),
    new_item: z.object({
      name: z.string().max(120),
      unit: z.string().max(20).describe("Unit recipes use: ml, g, ชิ้น, ขวด"),
      pack_size: z.number().nullable().optional().describe("How many recipe units in one purchase unit, e.g. 700 for a 700 ml bottle"),
      pack_label: z.string().max(60).nullable().optional().describe("e.g. ขวด (700 ml)"),
    }).optional().describe("action=new"),
    qty: z.number().optional().describe("Quantity bought, in `unit`"),
    unit: z.string().max(30).optional().describe("One of the item's units from bar_items, or pack (purchase unit), กก., g, ลิตร, ml"),
    cost_total: z.number().nullable().optional().describe("Baht actually paid for the whole line: after discount and INCLUDING VAT. Omit if unknown (0 means free goods)"),
  })).min(1).max(80),
};
const prepShape = {
  ...entityShape,
  item: z.string().max(120).describe("Homemade item: item_id or exact name (homemade=true in bar_items)"),
  mode: z.enum(["done", "soak", "finish"]).default("done").describe("done = made and ready · soak = started infusing, yield not known yet · finish = strain a batch already soaking (needs batch_id)"),
  batch_id: z.string().max(40).optional().describe("mode=finish: from bar_prep_day"),
  multiplier: z.number().positive().optional().describe("Number of standard batches. Omit when inputs say how much was used"),
  inputs: z.array(z.object({ item: z.string().max(120), qty: z.number().min(0), unit: z.string().max(30) })).max(40).optional()
    .describe("What was actually used. Items of the standard recipe that are not mentioned are scaled automatically; qty 0 = not used"),
  yield_qty: z.number().positive().optional().describe("ACTUAL amount obtained, as told by the user. Never estimate"),
  yield_unit: z.string().max(30).optional(),
  date: z.string().optional().describe(`Date made, ${DATE}. Omit = tonight's business date`),
  note: z.string().max(200).optional(),
};
const countShape = {
  ...entityShape,
  lines: z.array(z.object({
    item: z.string().max(120).describe("item_id or exact name from bar_items"),
    parts: z.array(z.object({ qty: z.number().min(0), unit: z.string().max(30) })).min(1).max(6)
      .describe('Counted amount, added together: "1 bottle and 300 ml" = [{qty:1,unit:"pack"},{qty:300,unit:"ml"}]. Half a bottle = 0.5 pack. Nothing left = 0'),
    note: z.string().max(200).optional(),
  })).min(1).max(200),
};
const billShape = {
  ...entityShape,
  sale_no: z.string().max(40).describe("From bar_open_bills"),
  discount_mode: z.enum(["baht", "pct"]).optional(),
  discount_value: z.number().min(0).optional().describe("Discount on the whole bill"),
  method: z.enum(PAY_METHODS).optional(),
  business_date: z.string().optional(),
};
const SCHEMA = {
  bar_receive: z.object(receiveShape),
  bar_prep: z.object(prepShape),
  bar_count: z.object(countShape),
  bar_bill: z.object(billShape),
} as const;

const head = (ctx: Ctx, e: EntityDb) => ({ tenant_slug: ctx.me.tenantSlug, entity_id: e.entity.id, entity_name: e.entity.name });

/** วันที่จาก Claude → ISO · ว่าง = ค่าปริยาย · อนาคต/ปี พ.ศ. = ข้อความ */
function pickDate(raw: string | undefined, fallback: string): { date: string; error: string } {
  if (!raw?.trim()) return { date: fallback, error: "" };
  const d = dateArg(raw);
  if (!d) return { date: fallback, error: `วันที่ "${raw}" ไม่ถูกต้อง (ใช้ ค.ศ. YYYY-MM-DD)` };
  if (d > bangkokDateISO()) return { date: fallback, error: "วันที่เป็นวันในอนาคตไม่ได้" };
  return { date: d, error: "" };
}

// ── สร้างการ์ด (ใช้ทั้งตอนเปิด · แก้ในการ์ด · กดบันทึก) ──────────────────────────────
async function buildReceive(ctx: Ctx, e: EntityDb, a: ReceiveArgs, key: string) {
  const { db, entity } = e;
  const [core, set] = await Promise.all([loadBarItems(db, entity.id), loadBarSettings(db, entity.id)]);
  const plan = planReceiveCard(a.lines, core.items, core.homemade);
  const d = pickDate(a.date, businessDate(new Date(), set.window));
  const errors = d.error ? [d.error, ...plan.errors] : plan.errors;
  const duplicates: string[] = [];
  const note = receiveNote(a.bill_ref);
  if (note) {
    const r = await db.from("bar_receive").select("id, doc_date").eq("entity_id", entity.id).eq("note", note).limit(1);
    if (r.error) throw new Error("ตรวจการรับซ้ำไม่สำเร็จ: " + mapDbError(r.error));
    if (r.data?.length) duplicates.push(`${note} เคยรับเข้าบาร์แล้ว (ลงวันที่ ${r.data[0].doc_date})`);
  }
  const ids = plan.rpcRows.flatMap((r) => (r.item ? [r.item] : []));
  if (!duplicates.length && ids.length) {
    const r = await db.from("bar_receive").select("item_id, qty, cost_total").eq("entity_id", entity.id).eq("doc_date", d.date).in("item_id", ids);
    if (r.error) throw new Error("ตรวจการรับซ้ำไม่สำเร็จ: " + mapDbError(r.error));
    const hit = plan.rpcRows.filter((p) => (r.data ?? []).some((x) => x.item_id === p.item && Number(x.qty) === p.qty && Math.abs(Number(x.cost_total) - (p.cost_total ?? 0)) < 0.005));
    if (hit.length) duplicates.push(`วันเดียวกันมีการรับของจำนวน+ราคาเท่ากันอยู่แล้ว: ${hit.map((h) => core.items.find((i) => i.itemId === h.item)?.name ?? h.item).join(", ")}`);
  }
  const card: BarReceiveCard = {
    card: "bar_receive", ...head(ctx, e), key, args: a, date: d.date, source: a.source?.trim() ?? "", bill_ref: a.bill_ref?.trim() ?? "",
    rows: plan.rows, total: plan.total, count: plan.count, added: plan.added, errors, warnings: plan.warnings, duplicates, options: itemOptions(core.items),
  };
  return { card, plan, note };
}

async function buildPrep(ctx: Ctx, e: EntityDb, a: PrepArgs, key: string) {
  const { db, entity } = e;
  const [core, set] = await Promise.all([loadBarItems(db, entity.id), loadBarSettings(db, entity.id)]);
  const it = findItem(a.item, core.items);
  if (!it) {
    const sim = similarItems(a.item, core.items);
    throw new Error(`ไม่พบ "${a.item}" ในบาร์${sim.length ? ` — ที่ใกล้เคียง: ${sim.map((s) => s.name).join(", ")}` : ""}`);
  }
  const def = core.preps.find((p) => p.itemId === it.itemId);
  if (!def) throw new Error(`${it.name} ยังไม่ได้ตั้งเป็น "ของทำเอง" — ตั้งสูตรครั้งแรกในแอป บาร์ → สต็อก → ของทำเอง ก่อน`);
  const d = pickDate(a.date, businessDate(new Date(), set.window));
  const batches = await loadBatches(db, entity.id, d.date);
  const base = { card: "bar_prep" as const, ...head(ctx, e), key, args: a, date: d.date, item_id: it.itemId, item_name: it.name, unit: it.unit };
  const dateErr = d.error ? [d.error] : [];

  if (a.mode === "finish") {
    const b = batches.find((x) => x.batchId === a.batch_id && x.itemId === it.itemId && x.status === "กำลังแช่");
    if (!b) throw new Error(`ไม่พบล็อต ${a.batch_id ?? "(ไม่ได้ระบุ)"} ของ ${it.name} ที่กำลังแช่อยู่ — ดูจาก bar_prep_day`);
    const y = planYield(a, it, 0, false);
    const card: BarPrepCard = {
      ...base, batch_id: b.batchId, multiplier: 1, std_yield: 0, yield_qty: y.qty, cost: null, duplicates: [],
      rows: b.lines.map((l) => ({ item_id: l.itemId, item_name: l.label, qty: l.qty, unit: l.unit, stock_text: "", short: false, from_recipe: false })),
      errors: [...dateErr, ...y.errors], warnings: [`วัตถุดิบถูกตัดไปแล้วตั้งแต่เริ่มแช่ (${b.startDate})`],
    };
    return { card, inputs: [] };
  }
  const p = planPrep(a, def, core.items);
  const same = batches.filter((b) => b.itemId === it.itemId && b.startDate === d.date);
  const card: BarPrepCard = {
    ...base, batch_id: null, rows: p.rows, multiplier: p.multiplier, std_yield: p.std_yield, yield_qty: p.yield_qty,
    cost: ctx.me.access.barCost ? p.cost : null, errors: [...dateErr, ...p.errors], warnings: p.warnings,
    duplicates: same.length ? [`วันนี้บันทึก ${it.name} ไปแล้ว ${same.length} ล็อต (${same.map((b) => (b.yieldQty === null ? "กำลังแช่" : `ได้ ${numText(b.yieldQty)} ${it.unit}`)).join(", ")})`] : [],
  };
  return { card, inputs: p.rpcInputs };
}

async function buildCount(ctx: Ctx, e: EntityDb, a: CountArgs, key: string) {
  const core = await loadBarItems(e.db, e.entity.id);
  const plan = planCount(a.lines, core.items);
  const card: BarCountCard = { card: "bar_count", ...head(ctx, e), key, args: a, rows: plan.rows, changed: plan.changed, same: plan.same, errors: plan.errors, warnings: [] };
  return { card, plan };
}

async function buildBill(ctx: Ctx, e: EntityDb, a: BillArgs) {
  const { db, entity } = e;
  const [bills, set] = await Promise.all([loadBills(db, entity.id, a.sale_no.trim()), loadBarSettings(db, entity.id)]);
  const b = bills[0];
  if (!b) throw new Error(`ไม่พบบิล ${a.sale_no} ในกิจการ ${entity.id} (${entity.name})`);
  const live = b.lines.filter((l) => !l.voided);
  const t = billTotals(b.lines, { mode: a.discount_mode ?? "baht", value: a.discount_value ?? 0 }, set.roundCash);
  const cross = b.status === "เปิดอยู่" ? crossDayChoice(b.openedAt, new Date(), set.window) : null;
  const okDates = cross ? [cross.openDate, cross.nowDate] : [];
  const errors: string[] = [];
  if (b.status !== "เปิดอยู่") errors.push(b.status === "ยกเลิก" ? "บิลนี้ถูกยกเลิกแล้ว" : "บิลนี้ปิดไปแล้ว");
  const card: BarBillCard = {
    card: "bar_bill", ...head(ctx, e), args: a, sale_no: b.saleNo, tab_name: b.tabName, opened_at: b.openedAt,
    lines: live.map((l) => ({ line_no: l.lineNo, name: l.menuName, qty: l.qty, price: l.price, amount: lineAmount(l), free: Boolean(l.isComp), discount: l.lineDiscount ?? 0 })),
    sub_total: t.subTotal, discount: t.discount, rounding: t.rounding, grand_total: t.grandTotal,
    method: a.method ?? DEFAULT_PAY_METHOD, methods: [...PAY_METHODS], is_vat: ctx.me.entities.find((x) => x.entity_id === entity.id)?.is_vat ?? true,
    cross_day: cross ? { open_date: cross.openDate, now_date: cross.nowDate } : null,
    business_date: a.business_date && okDates.includes(a.business_date) ? a.business_date : null,
    errors, warnings: [],
  };
  return { card, today: businessDate(new Date(), set.window) };
}

type AnyArgs = Record<string, unknown>;
async function rebuild(ctx: Ctx, e: EntityDb, kind: keyof typeof SCHEMA, raw: AnyArgs, key: string): Promise<BarCard> {
  const p = SCHEMA[kind].safeParse(raw);
  if (!p.success) throw new Error("ข้อมูลในการ์ดไม่ถูกต้อง: " + p.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).slice(0, 3).join(" · "));
  switch (kind) {
    case "bar_receive": return (await buildReceive(ctx, e, p.data as ReceiveArgs, key)).card;
    case "bar_prep": return (await buildPrep(ctx, e, p.data as PrepArgs, key)).card;
    case "bar_count": return (await buildCount(ctx, e, p.data as CountArgs, key)).card;
    case "bar_bill": return (await buildBill(ctx, e, p.data as BillArgs)).card;
  }
}

/** สิ่งที่ Claude เห็นเป็นข้อความ (การ์ดเต็มไปทาง structuredContent) */
function previewText(c: BarCard) {
  const base = { ok: c.errors.length === 0, entity: { id: c.entity_id, name: c.entity_name }, errors: c.errors, warnings: c.warnings, next: "The card is on screen. Nothing is saved until the user presses the button in it." };
  switch (c.card) {
    case "bar_receive": return { ...base, receive: c.count, new_items: c.added, total_paid: c.total, duplicates: c.duplicates, row_notes: c.rows.flatMap((r) => r.notes.map((n) => `${r.item_name}: ${n}`)) };
    case "bar_prep": return { ...base, item: c.item_name, used: c.rows.map((r) => `${r.item_name} ${numText(r.qty)} ${r.unit}`), yield: c.yield_qty, unit: c.unit, duplicates: c.duplicates };
    case "bar_count": return { ...base, changed: c.changed, same: c.same, rows: c.rows.map((r) => ({ item: r.item_name, system: r.before, counted: r.after, diff: r.diff, unit: r.unit, notes: r.notes })) };
    case "bar_bill": return { ...base, sale_no: c.sale_no, name: c.tab_name, lines: c.lines, total: c.grand_total };
  }
}
const cardResult = (c: BarCard) => ({ ...json(previewText(c)), structuredContent: c as unknown as Record<string, unknown> });

const billSummary = (b: OpenBill) => {
  const live = b.lines.filter((l) => !l.voided);
  return {
    sale_no: b.saleNo, name: b.tabName || null, opened_at: b.openedAt,
    lines: live.map((l) => ({ menu: l.menuName, qty: l.qty, amount: lineAmount(l), ...(l.isComp ? { free: true } : {}) })),
    total_before_bill_discount: billTotals(b.lines, { mode: "baht", value: 0 }, false).subTotal,
  };
};

export function registerBarTools(server: McpServer, ctx: Ctx): void {
  const { me } = ctx;

  server.registerTool(
    "bar_items",
    {
      title: "วัตถุดิบบาร์ + สต็อก",
      description: "Bar ingredients with stock, units, reorder point and how many menus use them. Use it to match bill lines, and as the question list for a stock count: scope=menu lists ingredients used by menus (most used first, including what goes into homemade items), scope=not_in_menu the rest (spirits sold by the shot etc.), scope=low what is at or below its reorder point. Works by voice: ask the items one at a time in this order.",
      inputSchema: { ...entityShape, scope: z.enum(["all", "menu", "not_in_menu", "low"]).default("all"), search: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const [core, menu] = await Promise.all([loadBarItems(e.db, e.entity.id), loadBarMenus(e.db, e.entity.id)]);
        const uses = itemUses(menu.menus.filter((m) => m.active !== false), menu.refs);
        // วัตถุดิบของของทำเองที่เมนูใช้ (มะนาวลูก → น้ำมะนาว → เมนู) = ตัวหลักด้วย
        const forPrep = new Map<string, string[]>();
        for (const p of core.preps) if (uses.has(p.itemId)) for (const i of p.inputs) forPrep.set(i.itemId, [...(forPrep.get(i.itemId) ?? []), core.items.find((x) => x.itemId === p.itemId)?.name ?? p.itemId]);
        const main = (id: string) => uses.has(id) || forPrep.has(id);
        const q = nameKey(a.search);
        const rows = core.items.filter((i) => i.active !== false)
          .filter((i) => !q || nameKey(i.name).includes(q))
          .filter((i) => a.scope === "all" || (a.scope === "low" ? isLowStock(i) : a.scope === "menu" ? main(i.itemId) : !main(i.itemId)))
          .sort((x, y) => (uses.get(y.itemId)?.menus ?? 0) - (uses.get(x.itemId)?.menus ?? 0) || x.name.localeCompare(y.name, "th"));
        return json({
          entity: e.entity, count: rows.length,
          items: rows.map((i) => ({
            item_id: i.itemId, name: i.name, unit: i.unit, stock: i.qty, stock_text: stockText(i),
            ...(i.packSize ? { purchase_unit: i.packLabel || "pack", purchase_unit_size: i.packSize } : {}),
            reorder_point: i.lowQty, ...(isLowStock(i) ? { low: true } : {}), used_in_menus: uses.get(i.itemId)?.menus ?? 0,
            ...(forPrep.has(i.itemId) ? { used_to_make: forPrep.get(i.itemId) } : {}), ...(core.homemade.has(i.itemId) ? { homemade: true } : {}),
            ...(me.access.barCost ? { cost_per_unit: i.costPerUnit } : {}),
          })),
        });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_recipes",
    {
      title: "สูตรเมนูบาร์",
      description: "Full recipes of the bar menus: every ingredient with amount, house-spirit slot (and the bottle it currently points to), garnish set, method, glass, note, price, category. Also the standard recipes of homemade items (juice, syrup, infusion). Use the menu names here for bar_add_to_bill.",
      inputSchema: { ...entityShape, search: z.string().max(80).optional().describe("Part of a menu name, or an ingredient name to find the menus using it"), include_inactive: z.boolean().default(false) },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const [core, menu] = await Promise.all([loadBarItems(e.db, e.entity.id), loadBarMenus(e.db, e.entity.id)]);
        const q = nameKey(a.search);
        const menus = menu.menus.filter((m) => a.include_inactive || m.active !== false)
          .map((m) => ({ m, recipe: recipeDetail(m, core.items, menu.refs) }))
          .filter(({ m, recipe }) => !q || nameKey(m.name).includes(q) || recipe.some((r) => nameKey(`${r.ingredient} ${r.via ?? ""}`).includes(q)));
        const preps = core.preps.map((p) => ({ p, it: core.items.find((i) => i.itemId === p.itemId) }))
          .filter(({ p, it }) => it && (!q || nameKey(it.name).includes(q) || p.inputs.some((x) => nameKey(core.items.find((i) => i.itemId === x.itemId)?.name).includes(q))));
        return json({
          entity: e.entity, count: menus.length,
          menus: menus.map(({ m, recipe }) => ({
            menu_id: m.menuId, name: m.name, price: m.price, category: menu.categories.get(m.categoryId) ?? null, recipe,
            ...(menuMode(m) === "recipe" ? {} : { stock_not_cut: menuMode(m) === "fixed" ? "fixed cost, no recipe" : "recipe not set yet" }),
            method: m.method || undefined, glass: m.glass || undefined, note: m.note || undefined, ...(m.active === false ? { inactive: true } : {}),
          })),
          homemade: preps.map(({ p, it }) => ({ item_id: p.itemId, name: it!.name, recipe: prepRecipeText(p, core.items, it!.unit), note: p.note || undefined })),
        });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_prep_day",
    {
      title: "ของทำเอง — วันนี้ทำอะไรไปแล้ว",
      description: "Homemade items (squeezed juice, syrup, infusions): what is already recorded as made on a day, what is still soaking (batch_id), and what has NOT been recorded, with stock left. Call it before asking the user what was squeezed/made that day, and ask only about not_recorded items that make sense. Bookings are not in this system; use the user's calendar tools for those.",
      inputSchema: { ...entityShape, date: z.string().optional().describe(`${DATE}. Omit = tonight's business date`) },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const [core, set] = await Promise.all([loadBarItems(e.db, e.entity.id), loadBarSettings(e.db, e.entity.id)]);
        const d = pickDate(a.date, businessDate(new Date(), set.window));
        if (d.error) return text(d.error, true);
        const batches = await loadBatches(e.db, e.entity.id, d.date);
        const it = (id: string) => core.items.find((i) => i.itemId === id);
        const today = batches.filter((b) => b.startDate === d.date || b.finishDate === d.date);
        const show = (b: (typeof batches)[number]) => ({ batch_id: b.batchId, item: it(b.itemId)?.name ?? b.itemId, status: b.status, started: b.startDate, used: b.lines.map((l) => `${l.label} ${numText(l.qty)} ${l.unit}`), yield: b.yieldQty, unit: it(b.itemId)?.unit });
        const done = new Set(today.map((b) => b.itemId));
        return json({
          entity: e.entity, date: d.date, recorded: today.map(show), soaking: batches.filter((b) => b.status === "กำลังแช่").map(show),
          not_recorded: core.preps.filter((p) => !done.has(p.itemId) && it(p.itemId)?.active !== false).map((p) => ({ item_id: p.itemId, name: it(p.itemId)?.name, stock: it(p.itemId) ? stockText(it(p.itemId)!) : null, standard_recipe: prepRecipeText(p, core.items, it(p.itemId)?.unit ?? "") })),
          ...(core.preps.length ? {} : { note: "ยังไม่มีของทำเองในบาร์ — ตั้งครั้งแรกในแอป บาร์ → สต็อก → ของทำเอง" }),
        });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_open_bills",
    {
      title: "บิลบาร์ที่เปิดอยู่",
      description: "Bills currently open at the bar with their items and totals.",
      inputSchema: { ...entityShape },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        return json({ entity: e.entity, open: (await loadBills(e.db, e.entity.id)).map(billSummary) });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_sales",
    {
      title: "ประวัติขายบาร์",
      description: `Closed bar sales over a period: open nights, bills per night and quantity sold per menu${me.access.barCost ? ", with amounts" : ""}. Open and cancelled bills are not counted.`,
      inputSchema: { ...entityShape, from: z.string().optional().describe(`${DATE}. Omit = 30 days back`), to: z.string().optional().describe(`${DATE}. Omit = today`) },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const today = bangkokDateISO();
        const to = pickDate(a.to, today);
        const from = pickDate(a.from, shiftDateISO(to.date, -29));
        const bad = to.error || from.error || (from.date > to.date ? "วันเริ่มต้องไม่หลังวันสุดท้าย" : "");
        if (bad) return text(bad, true);
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const s = await loadSales(e.db, e.entity.id, from.date, to.date);
        const money = me.access.barCost;
        const days = new Map<string, { bills: number; total: number }>();
        for (const b of s.bills) { const d = days.get(b.date) ?? { bills: 0, total: 0 }; days.set(b.date, { bills: d.bills + 1, total: d.total + b.total }); }
        const menus = new Map<string, { menu: string; qty: number; free: number; amount: number }>();
        for (const l of s.lines) {
          const k = l.menuId ?? l.menuName;
          const m = menus.get(k) ?? { menu: l.menuName, qty: 0, free: 0, amount: 0 };
          menus.set(k, { menu: m.menu, qty: m.qty + l.qty, free: m.free + (l.isComp ? l.qty : 0), amount: m.amount + l.amount });
        }
        const r = (v: number) => Math.round(v * 100) / 100;
        return json({
          entity: e.entity, from: from.date, to: to.date, open_nights: days.size, bills: s.bills.length,
          ...(money ? { total: r(s.bills.reduce((x, b) => x + b.total, 0)) } : { note: "บัญชีนี้ไม่มีสิทธิ์ดูยอดเงินรวมของบาร์" }),
          by_night: [...days].map(([date, d]) => ({ date, bills: d.bills, ...(money ? { total: r(d.total) } : {}) })),
          by_menu: [...menus.values()].sort((x, y) => y.qty - x.qty).map((m) => ({ menu: m.menu, qty: r(m.qty), ...(m.free ? { of_which_free: r(m.free) } : {}), ...(money ? { amount_before_bill_discount: r(m.amount) } : {}) })),
        });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_stock_plan",
    {
      title: "ของบาร์: ใช้เท่าไร ควรซื้ออะไร",
      description: "Compares stock with real usage: amount used per OPEN night (sales, prep, waste), open nights left, what to buy or make to cover the coming nights, and a suggested reorder point. Homemade items appear as things to make, not buy. Advice only; writes nothing. Tell the user the period and assumptions, and repeat the caveat when there is one.",
      inputSchema: {
        ...entityShape,
        days_back: z.number().int().min(7).max(180).default(30).describe("Calendar days of history to use"),
        cover_days: z.number().min(1).max(60).default(4).describe("Open nights the stock should last (e.g. number of booked nights coming)"),
        lead_days: z.number().min(1).max(30).default(2).describe("Open nights between ordering and delivery; used for the reorder point"),
        busy: z.number().min(0.2).max(10).default(1).describe("Multiplier if the coming nights are busier than usual"),
        all: z.boolean().default(false).describe("true = every item; false = only items to buy/make or at the reorder point"),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const to = bangkokDateISO();
        const from = shiftDateISO(to, -(a.days_back - 1));
        const [core, moves, sales] = await Promise.all([loadBarItems(e.db, e.entity.id), loadMoves(e.db, e.entity.id, from), loadSales(e.db, e.entity.id, from, to)]);
        const openDays = new Set(sales.bills.map((b) => b.date)).size;
        const rows = stockForecast(core.items, moves, core.homemade, { openDays, coverDays: a.cover_days, leadDays: a.lead_days, busy: a.busy });
        const shown = a.all ? rows : rows.filter((r) => r.need > 0 || r.belowLow);
        return json({
          entity: e.entity, period: { from, to, open_nights: openDays }, assumptions: { cover_nights: a.cover_days, lead_nights: a.lead_days, busy: a.busy },
          caveat: forecastCaveat(openDays), items_checked: rows.length,
          items: shown.map((r) => {
            const it = core.items.find((i) => i.itemId === r.itemId)!;
            return {
              item_id: r.itemId, name: r.name, unit: r.unit, stock: r.stock, stock_text: stockText(it), used_per_open_night: r.perOpenDay, open_nights_left: r.openDaysLeft,
              action: r.need > 0 ? (r.homemade ? "make" : "buy") : "ok", need: r.need, ...(r.needPacks !== null && r.need > 0 ? { need_purchase_units: r.needPacks, purchase_unit: it.packLabel || "pack" } : {}),
              reorder_point: r.lowQty, suggested_reorder_point: r.suggestedLow, ...(r.belowLow ? { below_reorder_point: true } : {}),
              ...(r.adjusted < 0 ? { lost_in_counts: r.adjusted } : {}), ...(me.access.barCost && r.need > 0 && !r.homemade ? { estimated_cost: Math.round(r.need * it.costPerUnit) } : {}),
            };
          }),
        });
      } catch (err) { return errText(err); }
    },
  );

  if (!me.access.barWrite) return;

  const preview = (name: string, kind: Exclude<keyof typeof SCHEMA, "bar_bill">, title: string, description: string, inputSchema: typeof receiveShape | typeof prepShape | typeof countShape) =>
    registerAppTool(
      server, name,
      { title, description, inputSchema: inputSchema as z.ZodRawShape, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: BAR_CARD_URI } } },
      async (raw: AnyArgs) => {
        try {
          const { entity_id, ...rest } = raw;
          const e = await barEntityFor(ctx, entity_id as string | undefined);
          if (typeof e === "string") return text(e, true);
          return cardResult(await rebuild(ctx, e, kind, rest, randomUUID()));
        } catch (err) { return errText(err); }
      },
    );

  preview("bar_receive_preview", "bar_receive", "รับของเข้าบาร์ — ตรวจก่อนรับ",
    "Show a card that receives purchased goods into bar stock (stock and ingredient cost only; it does NOT record the expense, that is preview_bill). ONLY for bills the user says are for the bar. Include EVERY line of the bill: match to bar_items (action=receive), skip what is not a bar ingredient, and use action=new only for a clear new bar ingredient. The user edits and presses the button in the card.",
    receiveShape);
  preview("bar_prep_preview", "bar_prep", "ของทำเอง — ตรวจก่อนบันทึก",
    "Show a card that records something made in the bar (squeezed lime juice, syrup, infusion): cuts the ingredients used and adds the actual yield to stock. One card per item. The item must already be set up as homemade in the app.",
    prepShape);
  preview("bar_count_preview", "bar_count", "นับสต็อก — ตรวจก่อนบันทึก",
    "Show a card comparing counted amounts with the system, for the user to save. Put all counted items of the session in ONE call. Only include items the user actually gave a number for; never fill in the rest.",
    countShape);

  registerAppTool(
    server, "bar_bill_card",
    {
      title: "บิลบาร์ — เช็คบิล",
      description: "Show an open bar bill as a card so the user can remove lines, set a discount, choose the payment method and close the bill. You cannot close it yourself: closing issues the receipt number immediately.",
      inputSchema: billShape,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: BAR_CARD_URI } },
    },
    async (a) => {
      try {
        const { entity_id, ...rest } = a;
        const e = await barEntityFor(ctx, entity_id);
        if (typeof e === "string") return text(e, true);
        return cardResult(await rebuild(ctx, e, "bar_bill", rest, ""));
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_add_to_bill",
    {
      title: "เพิ่มเมนูลงบิลบาร์",
      description: "Add menus to an open bar bill, or open a new bill when sale_no is omitted. Prices come from the menu; stock is cut right away. Only on the user's explicit order. If the call fails or times out, check bar_open_bills before trying again, so nothing is added twice. Wrong lines are removed by the user in bar_bill_card.",
      inputSchema: {
        ...entityShape,
        sale_no: z.string().max(40).optional().describe("Open bill to add to. Omit = open a new bill"),
        name: z.string().max(80).optional().describe("New bill: table or customer name"),
        allow_same_name: z.boolean().default(false).describe("true only if the user really wants a second open bill with the same name"),
        lines: z.array(z.object({ menu: z.string().max(120).describe("Exact menu name or menu_id from bar_recipes"), qty: z.number().int().positive(), free: z.boolean().optional().describe("Given for free") })).min(1).max(40),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const { db, entity } = e;
        const [core, menu, open] = await Promise.all([loadBarItems(db, entity.id), loadBarMenus(db, entity.id), loadBills(db, entity.id)]);
        const p = planAddLines(a.lines, menu.menus);
        if (p.errors.length) return text("ยังไม่ได้เพิ่มอะไร: " + p.errors.join(" · "), true);
        let saleNo = a.sale_no?.trim() ?? "";
        const name = a.name?.trim() ?? "";
        if (saleNo && !open.some((b) => b.saleNo === saleNo)) return text(`ไม่มีบิล ${saleNo} ที่เปิดอยู่ — ดูจาก bar_open_bills`, true);
        if (!saleNo) {
          const same = name ? open.filter((b) => nameKey(b.tabName) === nameKey(name)) : [];
          if (same.length && !a.allow_same_name) return text(`มีบิลชื่อ "${name}" เปิดอยู่แล้ว: ${same.map((b) => b.saleNo).join(", ")} — เพิ่มลงใบนั้น (sale_no) หรือถามผู้ใช้ว่าจะเปิดใบใหม่ไหม`, true);
          const r = await db.rpc("fn_bar_open_sale", { p_entity: entity.id, p_tab_name: name || null, p_channel: "บาร์", p_customer: null });
          if (r.error) return text("เปิดบิลไม่สำเร็จ: " + mapDbError(r.error), true);
          saleNo = String((r.data as { sale_no: string }).sale_no);
        }
        const short = shortages(p.cart, menu.menus, core.items, menu.refs).short;
        const r = await db.rpc("fn_bar_add_lines", {
          p_entity: entity.id, p_sale_no: saleNo,
          p_items: p.cart.map((l) => ({ menu_id: l.menuId, menu_name: l.menuName, qty: l.qty, price: l.price, line_discount: 0, line_discount_pct: null, is_comp: Boolean(l.isComp), amount: lineAmount(l) })),
        });
        if (r.error) return text(`เพิ่มรายการไม่สำเร็จ (บิล ${saleNo}${a.sale_no ? "" : " ถูกเปิดไว้แล้วแต่ยังว่าง"}): ${mapDbError(r.error)}`, true);
        const bill = (await loadBills(db, entity.id, saleNo))[0];
        return json({ ok: true, entity, opened_new: !a.sale_no, bill: bill ? billSummary(bill) : { sale_no: saleNo }, warnings: [...p.warnings, ...short.map((s) => `${s.name}: ต้องใช้ ${numText(s.need)} แต่ในระบบเหลือ ${numText(s.have)} ${s.unit} — ยอดติดลบ`)] });
      } catch (err) { return errText(err); }
    },
  );

  server.registerTool(
    "bar_set_reorder_points",
    {
      title: "ตั้งจุดเตือนของใกล้หมด",
      description: "Set the reorder point (low-stock alert) of bar ingredients. Only the values the user agreed to: show them first (bar_stock_plan suggests some). Does not touch stock or cost.",
      inputSchema: {
        ...entityShape,
        points: z.array(z.object({ item: z.string().max(120), qty: z.number().min(0).nullable().describe("null = no alert"), unit: z.string().max(30).optional().describe("Unit of qty; omit = the item's recipe unit") })).min(1).max(100),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (a) => {
      try {
        const e = await barEntityFor(ctx, a.entity_id);
        if (typeof e === "string") return text(e, true);
        const core = await loadBarItems(e.db, e.entity.id);
        const todo: { id: string; name: string; unit: string; before: number | null; after: number | null }[] = [];
        const bad: string[] = [];
        for (const p of a.points) {
          const it = findItem(p.item, core.items);
          if (!it) { bad.push(`ไม่พบวัตถุดิบ "${p.item}"`); continue; }
          const v = p.qty === null ? null : convertQty(p.qty, p.unit || it.unit, it);
          if (typeof v === "string") { bad.push(v); continue; }
          todo.push({ id: it.itemId, name: it.name, unit: it.unit, before: it.lowQty ?? null, after: v });
        }
        if (bad.length) return text("ยังไม่ได้แก้อะไร: " + bad.join(" · "), true);
        const done: typeof todo = [];
        for (const t of todo) {
          const r = await e.db.from("bar_item").update({ low_qty: t.after }).eq("entity_id", e.entity.id).eq("item_id", t.id).select("item_id");
          // RLS ปัดแถวทิ้งเงียบ ๆ = 0 แถวไม่มี error ⇒ ต้องนับแถวที่แก้ได้จริง
          if (r.error || !r.data?.length)
            return text(`แก้ ${t.name} ไม่สำเร็จ: ${r.error ? mapDbError(r.error) : "ไม่มีสิทธิ์หรือถูกลบไปแล้ว"} · แก้ไปแล้ว: ${done.map((d) => d.name).join(", ") || "ไม่มี"}`, true);
          done.push(t);
        }
        return json({ ok: true, entity: e.entity, updated: done.map((d) => ({ item: d.name, unit: d.unit, before: d.before, after: d.after })) });
      } catch (err) { return errText(err); }
    },
  );

  // ── เรียกจากการ์ดเท่านั้น (visibility: app) — การกดปุ่มในการ์ดคือการยืนยันของผู้ใช้ ─────────
  const cardShape = {
    tenant_slug: z.string(),
    entity_id: z.string().min(1).describe("entity the card was opened for"),
    kind: z.enum(["bar_receive", "bar_prep", "bar_count", "bar_bill"]),
    key: z.string().max(80),
    args: z.record(z.string(), z.unknown()),
  };
  /** การ์ดผูกกิจการที่เปิด — ตรวจ tenant + ให้ DB ยืนยันว่าได้กิจการนั้นจริง */
  const cardEntity = async (a: { tenant_slug: string; entity_id: string }) =>
    a.tenant_slug.trim().toLowerCase() !== me.tenantSlug.toLowerCase()
      ? `ไม่บันทึก: การ์ดนี้เป็นของ "${a.tenant_slug}" แต่เชื่อมต่ออยู่กับ ${me.tenantSlug}`
      : entityDbFor(ctx, a.entity_id);

  registerAppTool(
    server, "bar_card_recalc",
    {
      title: "ตรวจการ์ดบาร์ใหม่ (การ์ด)", description: "Re-check a bar card after the user edits it (called by the card).",
      inputSchema: cardShape, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: BAR_CARD_URI, visibility: ["app"] } },
    },
    async (a) => {
      try {
        const e = await cardEntity(a);
        if (typeof e === "string") return text(e, true);
        return cardResult(await rebuild(ctx, e, a.kind, a.args, a.key));
      } catch (err) { return errText(err); }
    },
  );

  registerAppTool(
    server, "bar_void_line",
    {
      title: "ลบรายการในบิลบาร์ (การ์ด)", description: "Remove one line from an open bar bill and return its stock (called by the card).",
      inputSchema: { tenant_slug: z.string(), entity_id: z.string().min(1), sale_no: z.string(), line_no: z.number().int().positive() },
      _meta: { ui: { resourceUri: BAR_CARD_URI, visibility: ["app"] } },
    },
    async (a) => {
      try {
        const e = await cardEntity(a);
        if (typeof e === "string") return text(e, true);
        const b = (await loadBills(e.db, e.entity.id, a.sale_no))[0];
        // fn_bar_void_line แก้บิลที่ปิดแล้ว (ยังไม่ออกใบ) ได้ — จาก Claude ให้แค่บิลที่เปิดอยู่
        if (!b || b.status !== "เปิดอยู่") return text("ลบได้เฉพาะบิลที่ยังเปิดอยู่ — บิลที่ปิดแล้วแก้ในแอป", true);
        const r = await e.db.rpc("fn_bar_void_line", { p_entity: e.entity.id, p_sale_no: a.sale_no, p_line_no: a.line_no, p_reason: "ลบจากการ์ด Claude" });
        if (r.error) return text("ลบไม่สำเร็จ: " + mapDbError(r.error), true);
        return json({ ok: true });
      } catch (err) { return errText(err); }
    },
  );

  registerAppTool(
    server, "bar_card_save",
    {
      title: "บันทึกการ์ดบาร์ (การ์ด)", description: "Save a bar card (called by the card when the user presses the main button).",
      inputSchema: {
        ...cardShape,
        confirm_duplicate: z.boolean().default(false),
        expected_total: z.number().optional().describe("bar_bill: total shown on the card"),
        expected_before: z.record(z.string(), z.number()).optional().describe("bar_count: system stock shown on the card, by item_id"),
      },
      _meta: { ui: { resourceUri: BAR_CARD_URI, visibility: ["app"] } },
    },
    async (a) => {
      try {
        const e = await cardEntity(a);
        if (typeof e === "string") return text(e, true);
        const { db, entity } = e;
        // ★ ตรวจใหม่ทั้งใบจาก args + DB — ไม่เชื่อตัวเลขที่การ์ดคิดไว้ (ตัวเลขที่ต้องตรงกับที่ผู้ใช้เห็นเทียบแยก)
        const parsed = SCHEMA[a.kind].safeParse(a.args);
        if (!parsed.success) return text("ข้อมูลในการ์ดไม่ถูกต้อง — ให้ Claude เปิดการ์ดใหม่", true);
        const stop = (c: BarCard, why: string) => ({ ...text("ยังไม่ได้บันทึก: " + why), structuredContent: { saved: false, why, card: c } as Record<string, unknown> });
        const ok = (message: string, ref: string | null = null) => ({ ...json({ saved: true, message }), structuredContent: { saved: true, message, ref } as Record<string, unknown> });
        const already = () => ok("การ์ดใบนี้บันทึกไปแล้วก่อนหน้านี้ — ไม่ได้บันทึกซ้ำ");

        if (a.kind === "bar_receive") {
          const { card, plan, note } = await buildReceive(ctx, e, parsed.data as ReceiveArgs, a.key);
          // 🪤 บันทึกสำเร็จแล้วแต่คำตอบหาย → กดซ้ำ: ของใหม่มีชื่ออยู่แล้ว/บิลเคยรับ ทำให้ขึ้น error ชี้ผิดทาง ทั้งที่การ์ดนี้บันทึกไปแล้ว
          //    ⇒ ถาม DB ก่อนด้วยแถวว่าง: การ์ดเคยบันทึก = duplicate · ยังไม่เคย = ชื่อว่างถูกปฏิเสธเสมอ (ถอยทั้งทรานแซกชัน ไม่มีอะไรเข้า)
          if (card.errors.length || (card.duplicates.length && !a.confirm_duplicate)) {
            const probe = await db.rpc("fn_bar_receive_card", { p_entity: entity.id, p_key: a.key, p_new: [{ ref: "probe", name: "", unit: "" }], p_rows: [{}] });
            if (!probe.error && (probe.data as { duplicate?: boolean } | null)?.duplicate) return already();
          }
          if (card.errors.length) return stop(card, card.errors[0]);
          if (!card.count) return stop(card, "ไม่มีรายการให้รับเข้า");
          if (card.duplicates.length && !a.confirm_duplicate) return stop(card, card.duplicates[0]);
          const r = await db.rpc("fn_bar_receive_card", { p_entity: entity.id, p_key: a.key, p_new: plan.rpcNew, p_rows: plan.rpcRows, p_date: card.date, p_source: card.source || null, p_note: note });
          if (r.error) return stop(card, mapDbError(r.error));
          const d = r.data as { duplicate: boolean; count: number; added: number };
          return d.duplicate ? already() : ok(`รับเข้าบาร์แล้ว ${d.count} รายการ${d.added ? ` · เพิ่มวัตถุดิบใหม่ ${d.added}` : ""}${note ? ` · ${note}` : ""}`);
        }
        if (a.kind === "bar_prep") {
          const { card, inputs } = await buildPrep(ctx, e, parsed.data as PrepArgs, a.key);
          if (card.errors.length) return stop(card, card.errors[0]);
          if (card.duplicates.length && !a.confirm_duplicate) return stop(card, card.duplicates[0]);
          if (card.args.mode === "finish") {
            const r = await db.rpc("fn_bar_prep_finish", { p_entity: entity.id, p_batch_id: card.batch_id, p_yield: card.yield_qty, p_business_date: card.date });
            if (r.error) return stop(card, mapDbError(r.error));
            return ok(`${card.item_name} เสร็จแล้ว ได้ ${numText(card.yield_qty ?? 0)} ${card.unit} เข้าสต็อก`, card.batch_id);
          }
          const r = await db.rpc("fn_bar_prep_card", {
            p_entity: entity.id, p_key: a.key, p_item_id: card.item_id, p_multiplier: card.multiplier, p_inputs: inputs, p_yield: card.yield_qty, p_note: card.args.note?.trim() || null, p_business_date: card.date,
          });
          if (r.error) return stop(card, mapDbError(r.error));
          const d = r.data as { duplicate: boolean; batch_id?: string };
          if (d.duplicate) return already();
          return ok(card.args.mode === "soak" ? `เริ่มแช่ ${card.item_name} แล้ว · ล็อต ${d.batch_id} — กรองเสร็จแล้วบอกปริมาณที่ได้` : `บันทึก ${card.item_name} ได้ ${numText(card.yield_qty ?? 0)} ${card.unit} แล้ว · ตัดวัตถุดิบแล้ว · ล็อต ${d.batch_id}`, d.batch_id ?? null);
        }
        if (a.kind === "bar_count") {
          const { card, plan } = await buildCount(ctx, e, parsed.data as CountArgs, a.key);
          if (card.errors.length) return stop(card, card.errors[0]);
          // 🚨 ส่งยอดในระบบ "ที่ผู้ใช้เห็นบนการ์ด" ไม่ใช่ที่เพิ่งอ่าน — DB เทียบกับยอดจริงตอนล็อกแถว (0140)
          const seen = a.expected_before ?? {};
          if (plan.rpcRows.some((r) => seen[r.item] === undefined)) return stop(card, "การ์ดไม่มียอดในระบบ — ตรวจยอดใหม่");
          const r = await db.rpc("fn_bar_count_card", { p_entity: entity.id, p_key: a.key, p_rows: plan.rpcRows.map((x) => ({ ...x, qty_before: seen[x.item] })) });
          if (r.error) return stop(card, mapDbError(r.error));
          const d = r.data as { duplicate: boolean; count: number; same: number };
          return d.duplicate ? already() : ok(`บันทึกยอดที่นับแล้ว ${d.count} รายการ${d.same ? ` · ตรงกับระบบ ${d.same}` : ""}`);
        }
        const { card, today } = await buildBill(ctx, e, parsed.data as BillArgs);
        if (card.errors.length) return stop(card, card.errors[0]);
        if (!card.lines.length) return stop(card, "บิลนี้ยังไม่มีรายการ");
        if (card.cross_day && !card.business_date) return stop(card, "เลือกก่อนว่าลงยอดวันไหน");
        if (a.expected_total === undefined || Math.abs(card.grand_total - a.expected_total) > 0.005) return stop(card, "รายการในบิลเปลี่ยนหลังเปิดการ์ด — ตรวจยอดใหม่แล้วกดอีกครั้ง");
        const pct = card.args.discount_mode === "pct" && card.discount > 0 ? card.args.discount_value ?? null : null;
        const r = await db.rpc("fn_bar_close_sale", {
          p_entity: entity.id, p_sale_no: card.sale_no, p_method: card.method, p_discount: card.discount, p_discount_pct: pct, p_rounding: card.rounding, p_business_date: card.business_date ?? today,
        });
        if (r.error) return stop(card, mapDbError(r.error));
        const rcpt = (r.data as { rcpt_no?: string | null } | null)?.rcpt_no;
        return ok(`ปิดบิล ${card.sale_no}${card.tab_name ? ` (${card.tab_name})` : ""} แล้ว · รับ${card.method} ${numText(card.grand_total)} บาท${rcpt ? ` · ใบกำกับอย่างย่อ ${rcpt}` : ""} · พิมพ์ใบได้ในแอป บาร์ → ประวัติบิล`, card.sale_no);
      } catch (err) { return errText(err); }
    },
  );
}

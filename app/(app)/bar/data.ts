import "server-only";
import { createClient } from "@/lib/supabase/server";
import { mustRead } from "@/lib/shared/dbError";
import { can, toRole } from "@/lib/shared/roles";
import { unpostedDays, type UnpostedDay } from "@/lib/bar/posting";
import { defaultLayout, type ReceiptLayout } from "@/lib/bar/layout";
import { businessDate } from "@/lib/bar/businessDate";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { hasModule } from "@/lib/shared/workspaces";
import type { BarCategory, BarGarnish, BarItem, BarMenu, BarRecipeLine, HouseSlot, SaleWindow } from "@/lib/bar/types";
import type { PromptPayType } from "@/lib/bar/promptpay";
import { BAR_SETTING_KINDS, readSettings } from "@/lib/shared/entitySettings";
import { fetchAllRows } from "@/lib/shared/paginate";

/**
 * ชั้นอ่านข้อมูลของโมดูลบาร์ (D96)
 *
 * 🚨 **กติกาเหล็กข้อ 1: ห้ามแตะตารางฝั่งผลิต/ขายแม้แถวเดียว**
 *    `lib/bar/isolation.test.ts` อ่านไฟล์นี้เป็นข้อความมาตรวจ
 *
 * 🚨 **ต้นทุน/กำไรห้ามหลุดไปที่ client ของพนักงานบาร์**
 *    RLS ซ่อนได้แค่ "แถว" ไม่ได้ซ่อน "คอลัมน์" → ต้องตัดที่นี่ ไม่ใช่ซ่อนด้วย CSS
 *    (ดู `stripCost()` ท้ายไฟล์ · เป็นกติกาความเป็นส่วนตัวระดับหน้าจอ
 *     ไม่ใช่ขอบเขตความปลอดภัยระดับ DB — คนที่ตั้งใจยิง API ตรงยังอ่านได้)
 *
 * 🚨 อ่านไม่สำเร็จต้องฟ้อง ไม่ใช่คืนลิสต์ว่าง (D89) → ใช้ `mustRead()` ทุกจุด
 */

export type BarSaleLine = {
  lineNo: number;
  menuId: string | null;
  menuName: string;
  qty: number;
  price: number;
  lineDiscount: number;
  /** % ที่ผู้ใช้กรอก — คำอธิบายเท่านั้น ตัวเงินคือ `lineDiscount` (D96) */
  lineDiscountPct: number | null;
  isComp: boolean;
  amount: number;
  voidedAt: string | null;
};

export type BarOpenSale = {
  saleNo: string;
  tabName: string | null;
  customerId: string | null;
  channel: string;
  openedAt: string;
  lines: BarSaleLine[];
};

export type BarCustomerRow = {
  customerId: string;
  name: string;
  nickname: string | null;
  phone: string | null;
  taxId: string | null;
  branch: string | null;
  address: string | null;
  note: string | null;
};

export type BarSettings = {
  entityId: string;
  promptPayType: PromptPayType;
  promptPayId: string;
  channels: string[];
  window: SaleWindow;
  roundCash: boolean;
  blockNegative: boolean;
  footer: string;
  revenueAccount: string;
  /** D116 — บัญชีที่ยอดเงินสดลง · ว่าง = ใช้ revenueAccount */
  cashAccount: string;
  incomeCat: string;
};

export type BarSeller = {
  name: string;
  address: string | null;
  taxId: string | null;
  branch: string | null;
  phone: string | null;
  isVat: boolean;
  /** D205 — โลโก้ของกิจการ (บิลที่ผังไม่ได้ใส่โลโก้ของบาร์เอง) */
  logoUrl: string | null;
};

export type BarBoot = {
  role: string;
  userName: string;
  /** D248 — เวลาก่อนอ่านยอดวัตถุดิบ (นาฬิกา server) · การนับที่แตะ "ตรงกับระบบ" ยืนยันยอด ณ เวลานี้ */
  readAt: string;
  /**
   * กิจการของจอ (ทาง Y เฟส 4 · D191) = กิจการที่เลือกบนแถบบนตอนเปิดหน้า (page.tsx → readScreenEntity)
   * 🚨 ทุก action บันทึกส่งค่านี้กลับไป — DB บล็อกถ้าอีกแท็บสลับกิจการไปแล้ว (ไม่บันทึกผิดกิจการเงียบ ๆ)
   * ★ เลิกค่าตั้ง "กิจการของบาร์" (bar_entity · Q9) — ไม่มีสถานะ "ยังไม่ได้ตั้งกิจการ" อีกแล้ว
   */
  entityId: string;
  /**
   * กิจการอื่น (ในสิทธิ์ของผู้ใช้) ที่มีข้อมูลบาร์ — ใช้ทำป้าย "บาร์อยู่กิจการอื่น — สลับไป?"
   * เมื่อกิจการของจอยังไม่มีข้อมูลบาร์เลย (สเปกส่วนที่ 11 · DB เจ้าของบาร์อยู่ EID02)
   */
  barElsewhere: { id: string; name: string }[];
  seller: BarSeller | null;
  settings: BarSettings;
  categories: BarCategory[];
  menus: BarMenu[];
  items: BarItem[];
  /** ช่องเหล้าประจำบ้าน (D127) — สูตรอ้างช่องได้ แปลงเป็นขวดด้วย `resolveRecipe()` */
  houseSlots: HouseSlot[];
  /** ชุดตกแต่ง (D127) — ปุ่มลัดในหน้าสร้างเมนู */
  garnishes: BarGarnish[];
  customers: BarCustomerRow[];
  openSales: BarOpenSale[];
  /**
   * บัญชีเงินที่เลือกให้รายได้บาร์เข้าได้ (D96 เฟส E)
   * ★ D124 — ไม่มี "บัญชีนอกระบบภาษี" แล้ว ยอดบาร์เข้า ภพ.30 ตามกิจการของบาร์เสมอ ไม่ว่าเลือกบัญชีไหน
   */
  bankAccounts: { name: string }[];
  /** ซื้อโมดูลบัญชีไว้ไหม — ไม่ได้ซื้อ = ซ่อนทั้งการ์ดลงบัญชี (บาร์ต้องขายแยกได้) */
  hasAccounting: boolean;
  /** วันที่ขายแล้วแต่ยังไม่ได้ลงบัญชี — **ไม่รวมวันขายของตอนนี้** (ยังขายอยู่) */
  unposted: UnpostedDay[];
  /** ผังหน้าตาบิลที่ผู้ใช้จัดเอง (D96 เฟส G) */
  layout: ReceiptLayout;
  /** เห็นต้นทุน/กำไรไหม — ตัดสินจาก cap ไม่ใช่ชื่อบทบาท */
  canSeeCost: boolean;
  canWrite: boolean;
  canConfig: boolean;
};

const DEFAULT_SETTINGS = (entityId: string): BarSettings => ({
  entityId,
  promptPayType: "mobile",
  promptPayId: "",
  channels: [],
  window: { start: "00:00", end: "00:00" },
  roundCash: false,
  blockNegative: false,
  footer: "",
  revenueAccount: "",
  cashAccount: "",
  incomeCat: "",
});

/**
 * อ่านผังหน้าตาบิลจาก JSON ที่บันทึกไว้
 * 🚨 **JSON พังต้องไม่ทำให้พิมพ์บิลไม่ได้ทั้งร้าน** — ตกกลับไปใช้ผังปริยายเงียบ ๆ
 *    (ตัว `resolveLayout()` ทนคีย์แปลก/คีย์ขาดอยู่แล้วอีกชั้น)
 */
function readLayout(raw: string): ReceiptLayout {
  if (!raw) return defaultLayout();
  try {
    return { ...defaultLayout(), ...(JSON.parse(raw) as Partial<ReceiptLayout>) };
  } catch {
    return defaultLayout();
  }
}

/**
 * D248 — อ่านครบทุกแถว (PostgREST ตัดที่ 1,000 แถวเงียบ ๆ · D212) สำหรับตารางที่โตได้เรื่อย ๆ
 * 🚨 ต้องมี .order ปิดท้ายด้วยคอลัมน์ที่ไม่ซ้ำ ไม่งั้นแบ่งก้อนแล้วแถวซ้ำ/หล่น · อ่านพลาด = throw พร้อมชื่อของที่อ่าน (D89)
 */
type Page = PromiseLike<{ data: unknown; error: { message: string } | null }>;
function allRows(what: string, q: (from: number, to: number) => Page): Promise<Record<string, unknown>[]> {
  return fetchAllRows(async (from, to) => {
    const { data, error } = await q(from, to);
    return { data: mustRead({ data: data as Record<string, unknown>[] | null, error }, what) };
  }, { label: what });
}

export async function getBarBootstrap(entityId: string): Promise<BarBoot> {
  const supabase = await createClient();

  // ★ D191: ค่าตั้งบาร์เป็นของกิจการ — อ่านผ่าน settings_for() ของกิจการของจอ (ตัวอ่านเดียวของค่าตั้งต่อกิจการ · D190)
  //   🚨 readSettings โยน error เมื่ออ่านไม่ได้ (D89) — ไม่ใช่ "ยังไม่ได้ตั้ง"
  const [{ data: user }, settingRows, entityRows, barEnts] = await Promise.all([
    supabase.auth.getUser(),
    readSettings(supabase, BAR_SETTING_KINDS, entityId),
    supabase.from("entities").select("entity_id, name, address, tax_id, branch, phone, is_vat, logo_url"),
    supabase.rpc("fn_bar_data_entities"),
  ]);

  let role = "viewer";
  let userName = "";
  if (user.user) {
    const { data: p } = await supabase
      .from("profiles")
      .select("role, display_name, username")
      .eq("id", user.user.id)
      .single();
    role = (p?.role as string) ?? "viewer";
    userName = p?.display_name ?? p?.username ?? "";
  }
  const r = toRole(role);

  const rows = settingRows;
  const one = (kind: string) => rows.find((x) => x.kind === kind)?.value ?? "";
  const many = (kind: string) => rows.filter((x) => x.kind === kind).map((x) => x.value as string);

  const entities = mustRead({ data: entityRows.data, error: entityRows.error }, "กิจการ");
  // 🚨 D89: อ่านไม่ได้ ≠ ไม่มีบาร์ที่อื่น — แต่ป้ายนี้เป็นตัวช่วย ไม่ใช่ข้อมูลเงิน ⇒ อ่านไม่ได้ = ไม่โชว์ป้าย (ไม่ล้มทั้งหน้า)
  const withBar = new Set(((barEnts.error ? [] : barEnts.data) ?? []) as string[]);
  //   ★ กิจการของจอมีข้อมูลบาร์อยู่แล้ว = ไม่ต้องบอก (มีบาร์หลายกิจการเป็นเรื่องปกติ)
  const barElsewhere = withBar.has(entityId)
    ? []
    : entities
        .filter((e) => withBar.has(e.entity_id as string) && e.entity_id !== entityId)
        .map((e) => ({ id: e.entity_id as string, name: e.name as string }));

  const settings: BarSettings = {
    ...DEFAULT_SETTINGS(entityId),
    promptPayType: ((one("bar_promptpay_type") as string) || "mobile") as PromptPayType,
    promptPayId: one("bar_promptpay_id") as string,
    channels: many("bar_channels"),
    window: {
      start: (one("bar_day_start") as string) || "00:00",
      end: (one("bar_day_end") as string) || "00:00",
    },
    roundCash: one("bar_round_cash") === "1",
    blockNegative: one("bar_block_negative") === "1",
    footer: one("bar_receipt_footer") as string,
    revenueAccount: one("bar_revenue_account") as string,
    cashAccount: (one("bar_cash_account") as string) || "",
    incomeCat: one("bar_income_cat") as string,
  };

  const ent = entities.find((e) => e.entity_id === entityId);
  const seller: BarSeller | null = ent
    ? {
        name: ent.name as string,
        address: (ent.address as string) ?? null,
        taxId: (ent.tax_id as string) ?? null,
        branch: (ent.branch as string) ?? null,
        phone: (ent.phone as string) ?? null,
        isVat: Boolean(ent.is_vat),
        logoUrl: (ent.logo_url as string | null) ?? null,
      }
    : null;

  const base: BarBoot = {
    role,
    userName,
    readAt: new Date().toISOString(),
    entityId,
    barElsewhere,
    seller,
    settings,
    categories: [],
    menus: [],
    items: [],
    houseSlots: [],
    garnishes: [],
    customers: [],
    openSales: [],
    bankAccounts: [],
    hasAccounting: false,
    unposted: [],
    layout: readLayout(one("bar_receipt_layout") as string),
    canSeeCost: can(r, "bar.config"),
    canWrite: can(r, "bar.write"),
    canConfig: can(r, "bar.config"),
  };

  // ★ D191: ไม่รู้กิจการของจอ (ผู้ใช้ไม่มีสิทธิ์กิจการใดเลย) — page.tsx กันไว้แล้ว นี่คือชั้นสำรอง
  if (!entityId) return base;

  const [cats, menus, recipes, items, customers, sales, slotRecipes, slots, garnishes, garnishRecipes] = await Promise.all([
    supabase.from("bar_category").select("category_id, name, sort, is_system")
      // ตัวตัดสินรอง: sort ซ้ำจากข้อมูลเก่า (D101) ต้องไม่ทำให้ลำดับสลับไปมาทุกครั้งที่โหลด (บทเรียน D86)
      .eq("entity_id", entityId).order("sort").order("category_id"),
    supabase
      .from("bar_menu")
      .select("menu_id, name, price, fixed_cost, category_id, method, glass, note, created_for, active, sort, sort_all")
      .eq("entity_id", entityId),
    allRows("สูตรเมนู", (from, to) =>
      supabase.from("bar_recipe").select("menu_id, item_id, qty").eq("entity_id", entityId)
        .order("menu_id").order("item_id").range(from, to)),
    allRows("วัตถุดิบบาร์", (from, to) =>
      supabase
        .from("bar_item")
        .select("item_id, name, unit, qty, cost_per_unit, pack_size, pack_label, low_qty, active, pin_sort, place")
        .eq("entity_id", entityId)
        .order("name").order("item_id").range(from, to)),
    allRows("ลูกค้าบาร์", (from, to) =>
      supabase
        .from("bar_customer")
        .select("customer_id, name, nickname, phone, tax_id, branch, address, note")
        .eq("entity_id", entityId)
        .eq("active", true)
        .order("name").order("customer_id").range(from, to)),
    supabase
      .from("bar_sale")
      .select("sale_no, tab_name, customer_id, channel, opened_at")
      .eq("entity_id", entityId)
      .eq("status", "เปิดอยู่")
      .order("opened_at"),
    // D127 — บรรทัดสูตรที่อ้างช่องเหล้าประจำบ้าน · ช่อง · ชุดตกแต่ง
    supabase.from("bar_recipe_slot").select("menu_id, slot_id, qty").eq("entity_id", entityId),
    supabase.from("bar_house_slot").select("slot_id, name, item_id, sort").eq("entity_id", entityId),
    supabase.from("bar_garnish").select("garnish_id, name, item_id, qty, qty_text, sort").eq("entity_id", entityId),
    // D131 — บรรทัดสูตรที่อ้างชุดตกแต่ง
    supabase.from("bar_recipe_garnish").select("menu_id, garnish_id, qty").eq("entity_id", entityId),
  ]);

  /**
   * ── ของฝั่ง "ลงบัญชี" (D96 เฟส E) ────────────────────────────────────────
   * 🚨 อ่านแยกจากบล็อกหลักโดยตั้งใจ — บาร์ต้องเปิดใช้ได้แม้ไม่ได้ซื้อโมดูลบัญชี
   *    ⇒ ถ้าไม่ได้ซื้อ ไม่ต้องยิง query พวกนี้เลย
   */
  const plan = await getTenantPlan();
  const hasAccounting = hasModule(plan.modules, "accounting");
  let bankAccounts: BarBoot["bankAccounts"] = [];
  let unposted: UnpostedDay[] = [];
  if (hasAccounting) {
    // 🐛 D248 — เดิมอ่านครั้งเดียว: ร้านที่ปิดบิลเกิน 1,000 ใบ รายการ "วันที่ยังไม่ลงบัญชี" ขาดเงียบ ๆ (D212)
    const [banks, closed, posts] = await Promise.all([
      supabase.from("bank_accounts").select("account_name, entity_ids, active").order("account_name"),
      allRows("บิลที่ปิดแล้ว", (from, to) =>
        supabase
          .from("bar_sale")
          .select("sale_no, business_date, grand_total")
          .eq("entity_id", entityId)
          .eq("status", "ปกติ")
          .not("business_date", "is", null)
          .order("sale_no").range(from, to)),
      allRows("การลงบัญชี", (from, to) =>
        supabase
          .from("bar_post")
          .select("post_date")
          .eq("entity_id", entityId)
          .eq("status", "ปกติ")
          .order("post_date").range(from, to)),
    ]);

    const bankRows = mustRead({ data: banks.data, error: banks.error }, "บัญชีเงิน");
    // ★ กรองบัญชีที่ผูกกับกิจการของบาร์ · `entity_ids` ว่าง = ใช้ได้ทุกกิจการ (กติกาเดิมของ 0001)
    // ★ D125: ตัดบัญชีที่ปิดใช้ออก แต่คงบัญชีที่ตั้งไว้อยู่แล้ว (ไม่งั้นช่องว่างแล้วกดบันทึก = ล้างค่าตั้ง)
    const rows = bankRows as { account_name: string; entity_ids: string[] | null; active: boolean | null }[];
    const keep = new Set([settings.revenueAccount, settings.cashAccount].filter(Boolean));
    const forBar = rows.filter((b) => keep.has(b.account_name) || accountsFor([b], entityId).length > 0);
    bankAccounts = forBar.map((b) => ({ name: b.account_name }));

    unposted = unpostedDays(
      closed.map((x) => ({
        businessDate: (x.business_date as string) ?? "",
        grandTotal: Number(x.grand_total) || 0,
      })),
      posts.map((x) => x.post_date as string),
      businessDate(new Date(), settings.window),
    );
  }

  const byMenu = new Map<string, BarRecipeLine[]>();
  const pushLine = (k: string, line: BarRecipeLine) => {
    const list = byMenu.get(k);
    if (list) list.push(line);
    else byMenu.set(k, [line]);
  };
  // ★ D127: บรรทัดช่องเหล้าประจำบ้านขึ้นก่อน (เหล้าฐานอยู่บนสุดของสูตร) — ไม่มีคอลัมน์ลำดับบรรทัดใน DB
  //   🐛 เจอตอนเทสเบราว์เซอร์: เดิมต่อท้าย ⇒ กรอก House บรรทัดแรก เปิดแก้แล้วไปอยู่ท้ายสุด
  // 🚨 อ่านไม่ได้ ≠ ไม่มีบรรทัดช่อง (D89) — ไม่งั้นเมนูที่ใช้ House Gin จะดูเหมือนไม่มีสูตร
  for (const x of mustRead({ data: slotRecipes.data, error: slotRecipes.error }, "สูตรเมนู (เหล้าประจำบ้าน)")) {
    pushLine(x.menu_id as string, { slotId: x.slot_id as string, qty: Number(x.qty) });
  }
  for (const x of recipes) pushLine(x.menu_id as string, { itemId: x.item_id as string, qty: Number(x.qty) });
  // ★ D131: บรรทัดชุดตกแต่งอยู่ท้ายสูตร (ของแต่งแก้ว) · อ่านไม่ได้ ≠ ไม่มี (D89)
  for (const x of mustRead({ data: garnishRecipes.data, error: garnishRecipes.error }, "สูตรเมนู (ชุดตกแต่ง)")) {
    pushLine(x.menu_id as string, { garnishId: x.garnish_id as string, qty: Number(x.qty) });
  }

  const openSaleRows = mustRead({ data: sales.data, error: sales.error }, "บิลที่เปิดอยู่");
  let openSales: BarOpenSale[] = [];
  if (openSaleRows.length) {
    const lines = mustRead(
      await supabase
        .from("bar_sale_item")
        .select("sale_no, line_no, menu_id, menu_name, qty, price, line_discount, line_discount_pct, is_comp, amount, voided_at")
        .eq("entity_id", entityId)
        .in("sale_no", openSaleRows.map((s) => s.sale_no as string))
        .order("line_no"),
      "รายการในบิล",
    );
    openSales = openSaleRows.map((s) => ({
      saleNo: s.sale_no as string,
      tabName: (s.tab_name as string) ?? null,
      customerId: (s.customer_id as string) ?? null,
      channel: (s.channel as string) ?? "บาร์",
      openedAt: s.opened_at as string,
      lines: lines
        .filter((l) => l.sale_no === s.sale_no)
        .map((l) => ({
          lineNo: Number(l.line_no),
          menuId: (l.menu_id as string) ?? null,
          menuName: l.menu_name as string,
          qty: Number(l.qty),
          price: Number(l.price),
          lineDiscount: Number(l.line_discount),
          lineDiscountPct: l.line_discount_pct == null ? null : Number(l.line_discount_pct),
          isComp: Boolean(l.is_comp),
          amount: Number(l.amount),
          voidedAt: (l.voided_at as string) ?? null,
        })),
    }));
  }

  return {
    ...base,
    bankAccounts,
    hasAccounting,
    unposted,
    categories: mustRead({ data: cats.data, error: cats.error }, "หมวดเมนู").map((c) => ({
      categoryId: c.category_id as string,
      name: c.name as string,
      sort: Number(c.sort),
      isSystem: Boolean(c.is_system),
    })),
    menus: mustRead({ data: menus.data, error: menus.error }, "เมนูบาร์").map((m) => ({
      menuId: m.menu_id as string,
      name: m.name as string,
      price: Number(m.price),
      fixedCost: m.fixed_cost === null ? null : Number(m.fixed_cost),
      categoryId: m.category_id as string,
      recipe: byMenu.get(m.menu_id as string) ?? [],
      method: (m.method as string) ?? null,
      glass: (m.glass as string) ?? null,
      note: (m.note as string) ?? null,
      createdFor: (m.created_for as string) ?? null,
      active: m.active !== false,
      sort: m.sort === null ? null : Number(m.sort),
      sortAll: m.sort_all === null || m.sort_all === undefined ? null : Number(m.sort_all),
    })),
    items: stripCost(
      items.map((i) => ({
        itemId: i.item_id as string,
        name: i.name as string,
        unit: i.unit as string,
        qty: Number(i.qty),
        costPerUnit: Number(i.cost_per_unit),
        packSize: i.pack_size === null ? null : Number(i.pack_size),
        packLabel: (i.pack_label as string) ?? null,
        lowQty: i.low_qty === null ? null : Number(i.low_qty),
        active: i.active !== false,
        pinSort: i.pin_sort === null || i.pin_sort === undefined ? null : Number(i.pin_sort),
        place: (i.place as string | null) ?? null,
      })),
      base.canSeeCost,
    ),
    houseSlots: mustRead({ data: slots.data, error: slots.error }, "เหล้าประจำบ้าน").map((x) => ({
      slotId: x.slot_id as string,
      name: x.name as string,
      itemId: x.item_id as string,
      sort: Number(x.sort),
    })),
    garnishes: mustRead({ data: garnishes.data, error: garnishes.error }, "ชุดตกแต่ง").map((x) => ({
      garnishId: x.garnish_id as string,
      name: x.name as string,
      // D131: ชุดที่ไม่ตัดสต็อก = วัตถุดิบ/จำนวนว่างทั้งคู่
      itemId: (x.item_id as string | null) ?? null,
      qty: x.qty === null ? null : Number(x.qty),
      qtyText: (x.qty_text as string | null) ?? null,
      sort: Number(x.sort),
    })),
    customers: customers.map((c) => ({
      customerId: c.customer_id as string,
      name: c.name as string,
      nickname: (c.nickname as string) ?? null,
      phone: (c.phone as string) ?? null,
      taxId: (c.tax_id as string) ?? null,
      branch: (c.branch as string) ?? null,
      address: (c.address as string) ?? null,
      note: (c.note as string) ?? null,
    })),
    openSales,
  };
}

/**
 * ตัดต้นทุนออกก่อนส่งไป client เมื่อผู้ใช้ไม่มี `bar.config`
 *
 * 🚨 **ซ่อนด้วย CSS ไม่พอ** — พนักงานบาร์เปิด devtools แล้วอ่าน payload ได้
 *    ⇒ ต้องไม่ส่งค่ามาตั้งแต่แรก
 * ⚠️ นี่คือกติกาความเป็นส่วนตัว**ระดับหน้าจอ** ไม่ใช่ขอบเขตความปลอดภัยระดับ DB —
 *    RLS ซ่อนแถวได้ แต่ซ่อนคอลัมน์ไม่ได้ · คนที่ตั้งใจยิง PostgREST ตรงยังอ่านได้
 *    (กรอบเดียวกับที่ `lib/shared/taxCustomer.ts` ประกาศตัวเองไว้)
 */
function stripCost(items: BarItem[], canSeeCost: boolean): BarItem[] {
  if (canSeeCost) return items;
  return items.map((i) => ({ ...i, costPerUnit: 0 }));
}

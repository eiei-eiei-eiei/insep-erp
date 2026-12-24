import "server-only";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { hasModule } from "@/lib/shared/workspaces";
import { createClient } from "@/lib/supabase/server";
import type { OrderState } from "@/lib/sales/orders";
import type { SalesPayment } from "@/lib/sales/payments";
import type { Installment } from "@/lib/sales/installments";
import { companyFromEntity, pickDocEntity, type EntityDocRow } from "@/lib/sales/company";
import { DEFAULT_DOC_FORMAT, DOC_DATE_FORMAT_KIND, toDateFormat } from "@/lib/shared/dateFormat";
import { fetchAllRows, fetchUpTo } from "@/lib/shared/paginate";
import { LIST_STEP } from "@/lib/shared/loadMore";

const SYNC_HISTORY_STEP = LIST_STEP.syncHistory;
import { mustRead } from "@/lib/shared/dbError";
import type { ReviveFacts } from "@/lib/sales/reviveOrder";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { menuWithStock } from "@/lib/sales/menuStock";
import { loadPlansFor, mapPayment, PAYMENT_COLS, orderItemsFor, orderStateFor, customerIdFor, warehouseStockFor } from "@/lib/sales/orderLoaders";
import { readSettings, settingValue } from "@/lib/shared/entitySettings";
import { snapshotMatches, SNAPSHOT_ORDER_COLS, SNAPSHOT_INSTALLMENT_FIELDS } from "@/lib/sales/voidPayment";

async function db() {
  return createClient();
}

export type MenuRow = {
  name: string;
  price: number;
  category: string;
  itemCode: string;
  multiplier: number;
  stockQty: number | null;
  isLive: boolean;
};

export type CustomerRow = {
  id: string;
  name: string;
  address: string;
  taxId: string;
  branch: string;
  phone: string;
  creditTerm: number;
  saleName: string;
  isExport: boolean;
};

// D208 — + โลโก้และตำแหน่ง/ขนาดบนหัวเอกสาร (0128) · D222 — + พร้อมเพย์ (QR บนใบเสนอราคา/ใบแจ้งหนี้ · 0130)
const ENTITY_DOC_COLS = "entity_id, name, name_eng, tax_id, branch, address, phone, bank_line, is_vat, logo_url, doc_logo_position, doc_logo_size, promptpay_type, promptpay_id";

/**
 * ข้อมูลตั้งต้นหน้าขาย: role + ลูกค้า (contacts) + เมนู (+ live stock) + หัวเอกสาร
 * ★ D190 (ทาง Y เฟส 3) — `entityId` = กิจการของจอ: หัวเอกสาร/VAT/ลูกค้าขาจร เป็นของกิจการนี้
 *   (เลิก sales_doc_entity — กิจการของขาย = กิจการที่เลือกบนแถบบน) · ตารางขายกรองด้วย RLS ตามกิจการเดียวกัน
 */
export async function getSalesBootstrap(entityId: string) {
  const supabase = await db();
  const [{ data: user }, contacts, menu, stockP, whStock, entities, docSettings] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("contacts")
      .select("contact_id, name, address, tax_id, branch, phone, credit_term, sale_name, is_export, contact_type, roles")
      .order("name"),
    supabase.from("sale_menu").select("menu_name, price, category, product_id, multiplier").order("menu_name"),
    supabase.from("stock_product").select("product_id, balance"),
    supabase.from("warehouse_stock").select("item_code, qty"),
    supabase.from("entities").select(ENTITY_DOC_COLS).order("entity_id"),
    // D148 — income_cat = ลิสต์ "ประเภทรายได้" (หมวดหมู่รายรับของบัญชี · เรียงตาม sort เหมือนหน้าบัญชี)
    // D190 — pos_walkin_contact เป็นค่าต่อกิจการ (settings_for: ของกิจการ → ไม่มี ⇒ ค่ากลาง)
    // D196 — sales_revenue_account: ป๊อปอัพรับเงินบอกตั้งแต่เปิดเมื่อกิจการนี้ยังไม่ตั้ง (ตัวตัดสินจริงยังเป็นด่าน server)
    readSettings(supabase, ["pos_walkin_contact", "income_cat", DOC_DATE_FORMAT_KIND, "sales_revenue_account"], entityId),
  ]);

  let role = "viewer";
  // D86 — ชื่อผู้ใช้จริง ใช้เป็น p_user ของ stock_moves และ sale_name ของบิลหน้าร้าน
  //  🪤 ของเดิม WarehouseTab ส่ง "warehouse" ฮาร์ดโค้ด → ทุกแถวในประวัติสต็อกชื่อเดียวกันหมด
  let userName = "";
  if (user.user) {
    const { data: p } = await supabase
      .from("profiles")
      .select("role, display_name, username")
      .eq("id", user.user.id)
      .single();
    role = p?.role ?? "viewer";
    userName = ((p?.display_name as string) || (p?.username as string) || "").trim();
  }

  // D172 — ตัวคิดย้ายไป lib/sales/menuStock (ใช้ร่วมกับ Claude connector)
  const menuList: MenuRow[] = menuWithStock(
    mustRead(menu, "เมนูขาย"),
    mustRead(stockP, "สต็อกสุรา"),
    mustRead(whStock, "สต็อกคลัง"),
  );

  // เฉพาะลูกค้า (ไม่เอาคู่ค้าที่เป็น "ผู้ขาย" ล้วน) — roles มี 'ลูกค้า' หรือ type ไม่ใช่ 'ผู้ขาย'
  const isCustomer = (c: { contact_type?: unknown; roles?: unknown }) => {
    const roles = (c.roles as string[]) ?? [];
    const type = (c.contact_type as string) ?? "";
    if (roles.includes("ลูกค้า")) return true;
    return type !== "ผู้ขาย";
  };
  const customers: CustomerRow[] = mustRead(contacts, "ทะเบียนลูกค้า").filter(isCustomer).map((c) => ({
    id: c.contact_id as string,
    name: c.name as string,
    address: (c.address as string) ?? "",
    taxId: (c.tax_id as string) ?? "",
    branch: (c.branch as string) ?? "",
    phone: (c.phone as string) ?? "",
    creditTerm: Number(c.credit_term) || 0,
    saleName: (c.sale_name as string) ?? "",
    isExport: Boolean(c.is_export),
  }));

  // หัวเอกสารการค้า = ข้อมูลกิจการจาก DB (D44) — ไม่ hardcode แล้ว
  // ★ D190 — ผู้ขายบนหัวเอกสาร = กิจการของจอ (ตัวเดียวกับที่ออเดอร์/เลข/บิลรายรับลง)
  const st = docSettings;
  // 🚨 D89 — ว่าง = หัวเอกสารการค้าไม่มีชื่อ/เลขภาษีผู้ขาย และ isVat เด้งเป็น true
  //    → กิจการที่ไม่จด VAT จะโชว์บรรทัด VAT บนใบเสนอราคา
  const docEntity = pickDocEntity(mustRead(entities, "ข้อมูลกิจการ") as EntityDocRow[], entityId);
  // D161 เฟส 3 — รูปแบบวันที่บนเอกสาร (ไม่ตั้ง = 06/11/2569 เท่าเดิม)
  const company = {
    ...companyFromEntity(docEntity),
    dateFormat: toDateFormat(st.find((r) => r.kind === DOC_DATE_FORMAT_KIND)?.value, DEFAULT_DOC_FORMAT),
  };

  // 4.3 — กิจการที่ออกเอกสารจด VAT ไหม · ใช้ซ่อนบรรทัด VAT ในตะกร้าและเปลี่ยนชื่อเอกสาร
  // ★ ค่านี้ส่งไปหน้าจอเพื่อ "แสดงผล" เท่านั้น — ตอนบันทึกจริง server อ่านใหม่เองเสมอ
  //   (client แก้ค่าที่ส่งกลับมาได้ · ห้ามเชื่อ)
  const isVat = (docEntity as { is_vat?: boolean } | null)?.is_vat !== false;

  // D86 — ลูกค้าปริยายของหน้าขายหน้าร้าน · ว่าง = ยังไม่ได้ตั้ง (หน้าจอจะขึ้นการ์ดเตือน)
  //  ★ เก็บเป็น contact_id ไม่ใช่ชื่อ — เปลี่ยนชื่อลูกค้าแล้วยังชี้ถูก
  //  ★ ต้องยืนยันว่ายังมีอยู่จริงใน contacts ด้วย (ลบลูกค้าทิ้งแล้วค่าค้างใน app_settings
  //    = ขายไม่ได้พร้อม error FK ที่อ่านไม่รู้เรื่อง)
  const walkinRaw = settingValue(st, "pos_walkin_contact");
  const posWalkinId = customers.some((c) => c.id === walkinRaw) ? walkinRaw : "";

  // D133 — ไม่มีโมดูลผลิต = ประโยคในแอปขายไม่พูดถึงสุรา/ฟอร์ม ภส.
  const plan = await getTenantPlan();
  const hasProduction = hasModule(plan.modules, "production");
  // D148 — ประเภทรายได้ = หมวดหมู่รายรับของบัญชี (ส่งค่าที่ตั้งจริง · ว่าง = lib ใช้ค่าเริ่มต้น)
  const revenueCats = st.filter((r) => r.kind === "income_cat").map((r) => String(r.value ?? ""));
  const hasAccounting = hasModule(plan.modules, "accounting");
  const hasRevenueAccount = settingValue(st, "sales_revenue_account").trim() !== "";
  return { role, userName, customers, menu: menuList, company, isVat, posWalkinId, hasProduction, revenueCats, hasAccounting, hasRevenueAccount };
}

export type OrderRow = {
  quNo: string;
  orderNo: string;
  /** วันที่สร้างใบเสนอราคา (yyyy-MM-dd ตามเวลาไทย) — D161: จอจัดรูปเองตามค่าตั้ง */
  createdOn: string;
  customerId: string;
  customerName: string;
  customerAddress: string;
  customerTaxId: string;
  customerBranch: string;
  subTotal: number;
  discount: number;
  subDiscount: number;
  vatAmount: number;
  grandTotal: number;
  status: string;
  deposit: number;
  outstandingBalance: number;
  dueDate: string;
  paymentMethod: string;
  invNo: string;
  taxNo1: string;
  taxNo2: string;
  remarks: string;
  docDate1: string;
  docDate2: string;
  checkDetail1: string;
  checkDetail2: string;
  whtPercent: number;
  whtAmount: number;
  netPayable: number;
  docToPrint: string;
  nextStatus: string;
  category: string;
  saleName: string;
  isDeposit: boolean;
  depositPercent: number;
  // D45 — ใบแจ้งหนี้ค่ามัดจำ (ออกก่อนรับเงิน)
  depInvNo: string;
  depInvDate: string;
  depInvAmount: number;
  depDueDate: string;
  // D89 — เลขใบเสร็จของกิจการที่ไม่จด VAT (คู่ขนานกับ taxNo1/taxNo2)
  rcptNo1: string;
  rcptNo2: string;
  /** D156 — ยอดรับชำระแล้ว ณ วันออกใบแจ้งหนี้ของออเดอร์แบ่งงวด (null = ไม่รู้ → ตัวพิมพ์ใช้ deposit) */
  invPaidBefore: number | null;
  /** D168 — ฉบับแก้ไขของใบเสนอราคา (0 = ฉบับแรก) + วันที่ของฉบับล่าสุด (ISO · ว่าง = ยังไม่เคยแก้) */
  quRev: number;
  quRevOn: string;
  /** D147 — แผนงวด (ว่าง = จ่ายแบบเดิม) · getOrders เติมให้ · ที่อื่นที่ไม่เติม = ไม่มีแผน */
  installments?: Installment[];
  /** D147 — การรับเงินรายงวด (บิลยังไม่ยกเลิก) */
  instPayments?: SalesPayment[];
  /**
   * D230 — ออเดอร์นี้มีการรับเงินที่ "ยกเลิกการรับเงินครั้งนี้" ไปแล้ว ⇒ ปุ่ม "แก้/ยกเลิกการรับเงิน" ต้องยังโชว์
   * (ยกเลิกครั้งเดียวที่มี = ยอดค้างกลับเต็ม ⇒ hasReceivedPayment เป็น false แต่ใบที่ยกเลิกยังต้องพิมพ์พร้อมตราได้)
   */
  hasVoidedPayment?: boolean;
};

const ORDER_COLS =
  "qu_no, order_no, created_at, customer_id, customer_name, sale_name, sub_total, discount, sub_discount, vat_amount, grand_total, status, deposit, outstanding_balance, due_date, payment_method, inv_no, tax_no1, tax_no2, remarks, doc_date1, doc_date2, check_detail1, check_detail2, wht_percent, wht_amount, net_payable, doc_to_print, next_status, category, is_deposit, deposit_percent, dep_inv_no, dep_inv_date, dep_inv_amount, dep_due_date, rcpt_no1, rcpt_no2, inv_paid_before, qu_rev, qu_rev_on";

type SoRow = Record<string, unknown>;
function mapOrder(r: SoRow, contactMap: Map<string, { address: string; taxId: string; branch: string }>): OrderRow {
  const c = contactMap.get((r.customer_id as string) ?? "") ?? { address: "", taxId: "", branch: "" };
  return {
    quNo: (r.qu_no as string) ?? "",
    orderNo: (r.order_no as string) ?? "",
    // 🪤 D161 เฟส 0: created_at เป็น timestamptz (UTC) — ตัด 10 ตัวแรกตรง ๆ ได้วันที่ UTC
    //    ⇒ ออเดอร์ที่สร้างเที่ยงคืน–7 โมงเช้าขึ้นเป็นวันก่อนหน้า (ไฟล์นี้รันบน server = UTC)
    // ★ เฟส 2: ส่ง ISO ไม่จัดรูปบน server แล้ว (จอใช้ useDateFmt · ใบเสนอราคาที่พิมพ์ซ้ำจัดรูปเอง)
    createdOn: r.created_at ? bangkokDateISO(new Date(String(r.created_at))) : "",
    customerId: (r.customer_id as string) ?? "",
    customerName: (r.customer_name as string) ?? "",
    customerAddress: c.address,
    customerTaxId: c.taxId,
    customerBranch: c.branch,
    subTotal: Number(r.sub_total) || 0,
    discount: Number(r.discount) || 0,
    subDiscount: Number(r.sub_discount) || 0,
    vatAmount: Number(r.vat_amount) || 0,
    grandTotal: Number(r.grand_total) || 0,
    status: (r.status as string) ?? "รอคอนเฟิร์ม",
    deposit: Number(r.deposit) || 0,
    outstandingBalance: Number(r.outstanding_balance) || 0,
    // ★ D161: ISO — ผู้ใช้ค่านี้ดูแค่ว่าว่างหรือไม่ (เลือกชนิดเอกสาร) ไม่มีที่ไหนแสดงผล
    dueDate: r.due_date ? String(r.due_date).substring(0, 10) : "",
    paymentMethod: (r.payment_method as string) ?? "",
    invNo: (r.inv_no as string) ?? "",
    taxNo1: (r.tax_no1 as string) ?? "",
    taxNo2: (r.tax_no2 as string) ?? "",
    remarks: (r.remarks as string) ?? "",
    docDate1: (r.doc_date1 as string) ?? "",
    docDate2: (r.doc_date2 as string) ?? "",
    checkDetail1: (r.check_detail1 as string) ?? "",
    checkDetail2: (r.check_detail2 as string) ?? "",
    whtPercent: Number(r.wht_percent) || 0,
    whtAmount: Number(r.wht_amount) || 0,
    netPayable: Number(r.net_payable) || Number(r.grand_total) || 0,
    docToPrint: (r.doc_to_print as string) ?? "",
    nextStatus: (r.next_status as string) ?? "",
    category: (r.category as string) ?? "รายได้ค่าสินค้า",
    saleName: (r.sale_name as string) ?? "",
    isDeposit: Boolean(r.is_deposit),
    depositPercent: Number(r.deposit_percent) || 0,
    depInvNo: (r.dep_inv_no as string) ?? "",
    depInvDate: (r.dep_inv_date as string) ?? "",
    depInvAmount: Number(r.dep_inv_amount) || 0,
    depDueDate: (r.dep_due_date as string) ?? "",
    rcptNo1: (r.rcpt_no1 as string) ?? "",
    rcptNo2: (r.rcpt_no2 as string) ?? "",
    invPaidBefore: r.inv_paid_before == null ? null : Number(r.inv_paid_before),
    quRev: Number(r.qu_rev) || 0,
    quRevOn: r.qu_rev_on ? String(r.qu_rev_on).substring(0, 10) : "",
  };
}

async function contactInfoMap(supabase: Awaited<ReturnType<typeof db>>) {
  // 🚨 D89 — ว่าง = ใบกำกับภาษีออกโดยไม่มีที่อยู่/เลขผู้เสียภาษีของลูกค้า
  const data = mustRead(await supabase.from("contacts").select("contact_id, address, tax_id, branch"), "ทะเบียนลูกค้า");
  const map = new Map<string, { address: string; taxId: string; branch: string }>();
  for (const c of data ?? [])
    map.set(c.contact_id as string, { address: (c.address as string) ?? "", taxId: (c.tax_id as string) ?? "", branch: (c.branch as string) ?? "" });
  return map;
}

/**
 * ดึงออเดอร์ทุกแถวแบบแบ่งหน้า — กัน PostgREST cap `max_rows` ตัดออเดอร์เก่าเงียบ ๆ (ประวัติขาด)
 * ตรรกะวน/ตรวจยอดกับ count อยู่ที่ lib/shared/paginate (มี unit test)
 */
async function fetchAllOrders(supabase: Awaited<ReturnType<typeof db>>): Promise<SoRow[]> {
  return fetchAllRows<SoRow>(
    async (from, to) => {
      const { data, error, count } = await supabase
        .from("sales_orders")
        .select(ORDER_COLS, from === 0 ? { count: "exact" } : undefined)
        .order("created_at", { ascending: false })
        .order("qu_no", { ascending: false })
        .range(from, to);
      return { data: (data ?? []) as SoRow[], error, count };
    },
    { label: "ออเดอร์ขาย" },
  );
}

/** ประวัติออเดอร์ทั้งหมด (ใหม่สุดก่อน) */
export async function getOrders(): Promise<OrderRow[]> {
  const supabase = await db();
  const [orders, cmap] = await Promise.all([
    fetchAllOrders(supabase),
    contactInfoMap(supabase),
  ]);
  // D147 — แผนงวด + การรับเงินรายงวด (การ์ดออเดอร์โชว์ตารางงวด) · คำขอเดียวทั้งหน้า
  // D230 — ออเดอร์ที่มีการรับเงินที่ยกเลิกแล้ว (ปุ่มเปิดกล่องพิมพ์ใบที่ยกเลิก) · วนอ่านครบ (D212)
  const [{ plans, payments }, voidedRows] = await Promise.all([
    loadPlansFor(supabase),
    fetchAllRows<{ qu_no: string }>(
      async (from, to) => {
        const { data, error, count } = await supabase
          .from("sales_payments")
          .select("qu_no", from === 0 ? { count: "exact" } : undefined)
          .not("voided_at", "is", null)
          .order("qu_no")
          .order("seq")
          .range(from, to);
        return { data: (data ?? []) as { qu_no: string }[], error, count };
      },
      { label: "การรับเงินที่ยกเลิก" },
    ),
  ]);
  const voidedQu = new Set(voidedRows.map((v) => v.qu_no));
  return orders.map((r) => ({
    ...mapOrder(r, cmap),
    installments: plans.get(r.qu_no as string) ?? [],
    instPayments: payments.get(r.qu_no as string) ?? [],
    hasVoidedPayment: voidedQu.has(r.qu_no as string),
  }));
}

export async function getOrderItems(quNo: string) {
  return orderItemsFor(await db(), quNo);
}

/**
 * การรับเงินของออเดอร์ทีละครั้ง (D143) — ใบเสร็จอ่านวิธีชำระ/เช็คของครั้งนั้นจากที่นี่
 * 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — คืนว่างเงียบ ๆ = ใบเสร็จตกไปใช้ช่องเดิมของออเดอร์ซึ่งอาจเป็นของครั้งอื่น
 */
export async function getOrderPayments(quNo: string): Promise<SalesPayment[]> {
  const supabase = await db();
  const data = mustRead(
    await supabase.from("sales_payments").select(PAYMENT_COLS).eq("qu_no", quNo).order("seq"),
    "การรับเงินของออเดอร์",
  );
  const pays = (data ?? []).map((r) => mapPayment(r as Record<string, unknown>));
  // D154 — บิลของแต่ละครั้งมี VAT ไหม → ใบเสร็จรายงวดพิมพ์ซ้ำได้หัวตามที่ออกจริง (lib/sales/docVat)
  //   🚨 อ่านไม่ได้ต้องฟ้อง (D89) — เดาเป็น "ไม่รู้" เงียบ ๆ = หัวเอกสารกลับไปตามสถานะวันนี้
  const txIds = pays.map((p) => p.txId).filter(Boolean);
  if (txIds.length) {
    const tx = mustRead(
      await supabase.from("transactions").select("tx_id, vat_amount").in("tx_id", txIds),
      "บิลรายรับของการรับเงิน",
    );
    const vat = new Map((tx ?? []).map((t) => [t.tx_id as string, (Number(t.vat_amount) || 0) > 0]));
    for (const p of pays) p.txVat = vat.get(p.txId) ?? null;
  }
  return pays;
}

/**
 * D230 — ข้อมูลพิมพ์ใบของการรับเงินที่ยกเลิกไปแล้ว (พร้อมตรายกเลิก) จากภาพแช่ของแถวนั้น
 * ★ ออเดอร์ตอนนี้ถูกคืนค่าไปแล้ว (ไม่มีเลขใบนั้น) ⇒ ใช้ `order_after` = ออเดอร์ตอนที่ใบออก · `order_before` = ใบที่มีอยู่ก่อน
 *   แปลงด้วย mapOrder ตัวเดียวกับรายการออเดอร์ (ภาพแช่ = แถว sales_orders ทั้งแถว · fn_sales_order_snapshot 0135)
 * ★ ที่อยู่/เลขผู้เสียภาษีลูกค้าอ่านจากทะเบียนตอนนี้ — แบบเดียวกับพิมพ์ใบที่ยกเลิกของออเดอร์ (D153)
 * 🚨 ไม่ใช่ครั้งที่ยกเลิก / ไม่มีภาพ = โยน error (ไม่พิมพ์ใบที่ไม่รู้ว่าออกจริงหน้าตาแบบไหน)
 */
export async function getVoidedPaymentPrint(quNo: string, seq: number) {
  const supabase = await db();
  const [payR, cmap] = await Promise.all([
    supabase.from("sales_payments").select(`${PAYMENT_COLS}, order_before, order_after`).eq("qu_no", quNo).eq("seq", seq).maybeSingle(),
    contactInfoMap(supabase),
  ]);
  const row = mustRead<Record<string, unknown> | null>(payR, "การรับเงินที่ยกเลิก");
  if (!row) throw new Error(`ไม่พบการรับเงินครั้งที่ ${seq} ของ ${quNo}`);
  if (row.voided_at == null) throw new Error(`การรับเงินครั้งที่ ${seq} ยังไม่ได้ยกเลิก`);
  const before = row.order_before as Record<string, unknown> | null;
  const after = row.order_after as Record<string, unknown> | null;
  if (!before || !after) throw new Error(`การรับเงินครั้งที่ ${seq} ไม่มีภาพออเดอร์ตอนรับเงิน — พิมพ์ใบที่ยกเลิกไม่ได้`);
  const pay = mapPayment(row);
  if (pay.txId) {
    const tx = mustRead<{ vat_amount: unknown } | null>(
      await supabase.from("transactions").select("vat_amount").eq("tx_id", pay.txId).maybeSingle(),
      "บิลรายรับของการรับเงิน",
    );
    pay.txVat = tx ? (Number(tx.vat_amount) || 0) > 0 : null; // D154 — หัวใบตามที่ออกจริง
  }
  const plan = (s: Record<string, unknown>): Installment[] =>
    ((s.installments as Record<string, unknown>[] | null) ?? []).map((i) => ({
      seq: Number(i.seq),
      label: (i.label as string) ?? "",
      percent: i.percent == null ? null : Number(i.percent),
      amount: Number(i.amount) || 0,
      dueDate: (i.due_date as string) ?? "",
      invNo: (i.inv_no as string) ?? "",
      invDate: (i.inv_date as string) ?? "",
      shipPoint: !!i.ship_point,
      paid: false, // ใช้แค่ตัดสิน QR — ใบที่ยกเลิกไม่มี QR อยู่แล้ว
    }));
  return {
    before: { ...mapOrder(before, cmap), installments: plan(before) },
    after: { ...mapOrder(after, cmap), installments: plan(after) },
    payment: pay,
  };
}

/**
 * แผนงวดของออเดอร์ (D145) — ว่าง = จ่ายแบบเดิม
 * ★ "รับแล้ว" = มีแถวการรับเงินของงวดนั้นที่บิลยังไม่ถูกยกเลิก (กติกาเดียวกับ sales_installment_paid ใน 0101)
 * 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — คืนว่างเงียบ ๆ = ออเดอร์แบ่งงวดถูกมองเป็นจ่ายครั้งเดียว
 */
export async function getOrderPlan(quNo: string): Promise<Installment[]> {
  const supabase = await db();
  return (await loadPlansFor(supabase, [quNo])).plans.get(quNo) ?? [];
}

/** ออเดอร์รอคลังจัดส่ง + items */
export async function getPendingWarehouse() {
  const supabase = await db();
  const [orders, cmap] = await Promise.all([
    supabase.from("sales_orders").select(ORDER_COLS).eq("status", "รอคลังจัดส่ง").order("created_at"),
    contactInfoMap(supabase),
  ]);
  const list = mustRead(orders, "คิวออเดอร์รอจัดส่ง").map((r) => mapOrder(r as SoRow, cmap));
  const quNos = list.map((o) => o.quNo);
  const itemsByQu = new Map<string, { name: string; qty: number; price: number }[]>();
  const paysByQu = new Map<string, SalesPayment[]>();
  if (quNos.length) {
    const [items, pays] = await Promise.all([
      supabase.from("sales_order_items").select("qu_no, item_name, qty, price").in("qu_no", quNos),
      // D143 — หน้าคลังพิมพ์ใบกำกับภาษีมัดจำได้ ต้องได้วิธีชำระของครั้งนั้น
      supabase.from("sales_payments").select(PAYMENT_COLS).in("qu_no", quNos).order("seq"),
    ]);
    for (const it of mustRead(items, "รายการสินค้าในออเดอร์") ?? []) {
      const arr = itemsByQu.get(it.qu_no as string) ?? [];
      arr.push({ name: it.item_name as string, qty: Number(it.qty) || 0, price: Number(it.price) || 0 });
      itemsByQu.set(it.qu_no as string, arr);
    }
    for (const p of mustRead(pays, "การรับเงินของออเดอร์") ?? []) {
      const arr = paysByQu.get(p.qu_no as string) ?? [];
      arr.push(mapPayment(p as Record<string, unknown>));
      paysByQu.set(p.qu_no as string, arr);
    }
  }
  // D147 — ใบแจ้งหนี้/ใบส่งสินค้าของออเดอร์แบ่งงวดพิมพ์ "รับชำระแล้ว" แทน "มัดจำรับแล้ว"
  const { plans } = await loadPlansFor(supabase, quNos);
  return list.map((o) => ({
    ...o,
    items: itemsByQu.get(o.quNo) ?? [],
    payments: paysByQu.get(o.quNo) ?? [],
    installments: plans.get(o.quNo) ?? [],
  }));
}

/** สต็อกรวม: สุรา (stock_product live) + ทั่วไป (warehouse_stock) — ตัวจริงอยู่ lib/sales/orderLoaders (D172) */
export async function getWarehouseStock() {
  return warehouseStockFor(await db());
}

/** ประวัติเชื่อมระบบ (integration_log) — แทนหน้าคิว sync เดิม */
export async function getSyncHistory(limit: number = SYNC_HISTORY_STEP) {
  const supabase = await db();
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ SYNC_HISTORY_STEP · fetchUpTo รู้ว่ายังมีเก่ากว่านี้ไหม (อ่านพลาด = throw · D89)
  const { rows: data, hasMore } = await fetchUpTo<Record<string, unknown>>(async (from, to) => {
    // ★ error ส่งต่อให้ fetchUpTo → throw (D89) — ไม่ทิ้ง
    const res = await supabase
      .from("integration_log")
      .select("id, action, idempotency_key, status, message, created_at")
      .in("action", ["SELL_PRODUCT", "RECEIVE_REVENUE"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    return { data: (res.data ?? []) as Record<string, unknown>[], error: res.error };
  }, Math.max(SYNC_HISTORY_STEP, Math.floor(limit)));
  const rows = data.map((r) => ({
    id: r.id as number,
    action: r.action as string,
    key: (r.idempotency_key as string) ?? "",
    status: r.status as string,
    message: (r.message as string) ?? "",
    // 🪤 D161: timestamp ดิบ — จอจัดรูปเป็นเวลาไทยเอง (เดิม toLocaleString บน server = UTC ช้าไป 7 ชม.)
    createdAt: r.created_at ? String(r.created_at) : "",
  }));
  return { rows, hasMore };
}

/** สถานะออเดอร์ปัจจุบัน (สำหรับ processOrder ฝั่ง action) — ตัวจริงอยู่ lib/sales/orderLoaders (D172) */
export async function getOrderState(quNo: string): Promise<OrderState | null> {
  return orderStateFor(await db(), quNo);
}

export async function getCustomerId(quNo: string): Promise<string | null> {
  return customerIdFor(await db(), quNo);
}

// ── จัดการเมนูขาย (sale_menu CRUD) ───────────────────────────────────────────
export type SaleMenuRow = {
  id: number;
  menuName: string;
  price: number;
  category: string;
  productId: string;
  multiplier: number;
};

export async function getSaleMenuFull(): Promise<SaleMenuRow[]> {
  const supabase = await db();
  const data = mustRead(
    await supabase.from("sale_menu").select("id, menu_name, price, category, product_id, multiplier").order("menu_name"),
    "เมนูขาย",
  );
  return (data ?? []).map((m) => ({
    id: m.id as number,
    menuName: m.menu_name as string,
    price: Number(m.price) || 0,
    category: (m.category as string) ?? "",
    productId: (m.product_id as string) ?? "",
    multiplier: Number(m.multiplier) || 1,
  }));
}

/** ตัวเลือก product_id: สินค้าผลิต (products) + รหัสสต็อกทั่วไป (warehouse_stock) */
export async function getMenuLinkOptions() {
  const supabase = await db();
  const [prods, wh] = await Promise.all([
    supabase.from("products").select("product_id, name").order("product_id"),
    supabase.from("warehouse_stock").select("item_code, item_name").order("item_code"),
  ]);
  return {
    products: mustRead(prods, "ทะเบียนสินค้า").map((p) => ({ id: p.product_id as string, name: p.name as string })),
    warehouse: mustRead(wh, "รหัสสต็อกคลัง").map((w) => ({ id: w.item_code as string, name: (w.item_name as string) ?? "" })),
  };
}

// ── D159 — ใบลดหนี้ตอนยกเลิกออเดอร์ ─────────────────────────────────────────────

/** ใบลดหนี้ที่บันทึกไว้ (ข้อมูลพิมพ์ตาม ม.86/10) */
export type CreditNoteRow = {
  cnNo: string;
  quNo: string;
  cnDate: string;
  reasonText: string;
  refs: { docNo: string; date: string; preVat: number; vat: number }[];
  original: number;
  correct: number;
  diff: number;
  vat: number;
  total: number;
  refund: number;
  wht: number;
  refundAccount: string;
  /** D160 — cancel = ยกเลิกทั้งออเดอร์ · return = คืนบางรายการ · discount = ลดราคา */
  kind: "cancel" | "return" | "discount";
  /** รายการที่คืน (kind = return) */
  items: { id: number; name: string; qty: number; price: number }[];
  restocked: boolean;
  /** D232 — ยกเลิกแล้วไม่ลบแถว (เลขไม่ใช้ซ้ำ) · พิมพ์ซ้ำได้พร้อมตรายกเลิก */
  voided: boolean;
  voidedAt: string;
  voidReason: string;
  /** D232 — ใบนี้ออกแทนใบเลขที่ (ออกใบใหม่แทน) */
  replacesCnNo: string;
  txId: string;
  /** เวลาที่ออก — ตัดสิน "ใบล่าสุด" (D232) */
  createdAt: string;
};

const CN_COLS = "cn_no, qu_no, cn_date, reason_text, refs, original_value, correct_value, diff_value, vat_amount, total_amount, refund_amount, wht_amount, refund_account, kind, items, restocked, status, voided_at, void_reason, replaces_cn_no, tx_id, created_at";
function mapCreditNote(r: Record<string, unknown>): CreditNoteRow {
  const refs = (r.refs as Record<string, unknown>[] | null) ?? [];
  return {
    cnNo: r.cn_no as string,
    quNo: r.qu_no as string,
    cnDate: (r.cn_date as string) ?? "",
    reasonText: (r.reason_text as string) ?? "",
    refs: refs.map((x) => ({ docNo: (x.doc_no as string) ?? "", date: (x.date as string) ?? "", preVat: Number(x.pre_vat) || 0, vat: Number(x.vat) || 0 })),
    original: Number(r.original_value) || 0,
    correct: Number(r.correct_value) || 0,
    diff: Number(r.diff_value) || 0,
    vat: Number(r.vat_amount) || 0,
    total: Number(r.total_amount) || 0,
    refund: Number(r.refund_amount) || 0,
    wht: Number(r.wht_amount) || 0,
    refundAccount: (r.refund_account as string) ?? "",
    kind: ((r.kind as string) ?? "cancel") as CreditNoteRow["kind"],
    items: ((r.items as Record<string, unknown>[] | null) ?? []).map((x) => ({
      id: Number(x.id) || 0, name: (x.name as string) ?? "", qty: Number(x.qty) || 0, price: Number(x.price) || 0,
    })),
    restocked: Boolean(r.restocked),
    voided: r.status === "ยกเลิก",
    voidedAt: (r.voided_at as string) ?? "",
    voidReason: (r.void_reason as string) ?? "",
    replacesCnNo: (r.replaces_cn_no as string) ?? "",
    txId: (r.tx_id as string) ?? "",
    createdAt: (r.created_at as string) ?? "",
  };
}

/** ใบลดหนี้ทุกใบของออเดอร์ เรียงตามที่ออก (D160 — หลายใบต่อออเดอร์ได้) */
export async function getCreditNotes(quNo: string): Promise<CreditNoteRow[]> {
  const supabase = await db();
  const data = mustRead(
    await supabase.from("sales_credit_notes").select(CN_COLS).eq("qu_no", quNo).order("created_at").order("cn_no"),
    "ใบลดหนี้ของออเดอร์",
  );
  return (data ?? []).map((r) => mapCreditNote(r as Record<string, unknown>));
}

/** เลขใบลดหนี้ของทุกออเดอร์ (qu_no → ทุกใบ รวมใบที่ยกเลิก · D232) — ปุ่ม ใบลดหนี้ */
export type CnNoRow = { cnNo: string; voided: boolean };
export async function getCreditNoteNos(): Promise<Record<string, CnNoRow[]>> {
  const supabase = await db();
  const data = mustRead(await supabase.from("sales_credit_notes").select("qu_no, cn_no, status").order("cn_no"), "เลขใบลดหนี้");
  const out: Record<string, CnNoRow[]> = {};
  for (const r of data ?? []) (out[r.qu_no as string] ??= []).push({ cnNo: r.cn_no as string, voided: r.status === "ยกเลิก" });
  return out;
}

/**
 * D160 — ข้อมูลประกอบกล่องใบลดหนี้บางส่วน: บิลที่มี VAT · รายการขาย (id) · ใบลดหนี้ที่ออกไปแล้ว · ยอด/หัก ณ ที่จ่ายของออเดอร์
 * ★ ตัวเลขบนจอกับตอนบันทึกคิดจาก partialTotals() ตัวเดียว (lib/sales/creditNote.ts)
 */
export async function getPartialCreditPlan(quNo: string) {
  const supabase = await db();
  const base = await getCancelPlan(quNo);
  const [items, prior, order] = await Promise.all([
    supabase.from("sales_order_items").select("id, item_name, qty, price").eq("qu_no", quNo).order("id"),
    // ★ D232: ใบที่ยกเลิกไม่นับ (ฝาแฝดกรองใน fn_sales_credit_note 0137)
    supabase.from("sales_credit_notes").select("diff_value, vat_amount, total_amount, wht_amount, items").eq("qu_no", quNo).eq("status", "ปกติ"),
    supabase.from("sales_orders").select("status, grand_total, wht_percent").eq("qu_no", quNo).maybeSingle(),
  ]);
  const o = mustRead<{ status: string; grand_total: number; wht_percent: number } | null>(order, "ออเดอร์");
  return {
    ...base,
    status: o?.status ?? "",
    grandTotal: Number(o?.grand_total) || 0,
    whtPercent: Number(o?.wht_percent) || 0,
    items: (mustRead(items, "รายการในออเดอร์") ?? []).map((r) => ({
      id: Number(r.id), name: r.item_name as string, qty: Number(r.qty) || 0, price: Number(r.price) || 0,
    })),
    prior: (mustRead(prior, "ใบลดหนี้ที่ออกแล้ว") ?? []).map((r) => ({
      pre: Number(r.diff_value) || 0, vat: Number(r.vat_amount) || 0, total: Number(r.total_amount) || 0, wht: Number(r.wht_amount) || 0,
      items: ((r.items as Record<string, unknown>[] | null) ?? []).map((x) => ({ id: Number(x.id) || 0, qty: Number(x.qty) || 0 })),
    })),
  };
}

/**
 * ข้อมูลประกอบการตัดสินตอนกดยกเลิก (D159) — บิลรายรับของออเดอร์ · เดือนที่ยื่น ภพ.30 แล้ว · บัญชีที่ใช้คืนเงินได้
 * ★ เลือกบิลด้วยเงื่อนไขเดียวกับ fn_cancel_order (idempotency_key ของออเดอร์ + แถวการรับเงิน)
 * 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — เดาว่า "ไม่มีใบกำกับ" = ยกเลิกแบบเดิมทั้งที่ต้องออกใบลดหนี้
 */
export async function getCancelPlan(quNo: string) {
  const supabase = await db();
  const order = mustRead<{ order_no: string | null } | null>(
    await supabase.from("sales_orders").select("order_no").eq("qu_no", quNo).maybeSingle(),
    "ออเดอร์",
  );
  if (!order) throw new Error(`ไม่พบออเดอร์ ${quNo}`);
  const ref = order.order_no || quNo;
  const pays = mustRead(
    await supabase.from("sales_payments").select("tx_id").eq("qu_no", quNo).not("tx_id", "is", null),
    "การรับเงินของออเดอร์",
  );
  const txIds = (pays ?? []).map((p) => p.tx_id as string);
  const cols = "tx_id, transaction_date, tax_invoice_no, tax_invoice_date, amount_after_discount, vat_amount, net_amount, wht_amount, entity_id, status";
  const [byKey, byPay, filings, accounts] = await Promise.all([
    supabase.from("transactions").select(cols).in("idempotency_key", [ref, `${ref}-balance`]),
    txIds.length ? supabase.from("transactions").select(cols).in("tx_id", txIds) : Promise.resolve({ data: [], error: null }),
    supabase.from("tax_filings").select("entity_id, period").eq("kind", "vat").is("reopened_at", null),
    supabase.from("bank_accounts").select("account_name, entity_ids, active").order("account_name"),
  ]);
  const seen = new Map<string, Record<string, unknown>>();
  for (const r of [...(mustRead(byKey, "บิลรายรับของออเดอร์") ?? []), ...(mustRead(byPay, "บิลรายรับของงวด") ?? [])]) {
    if ((r as Record<string, unknown>).status !== "ยกเลิก") seen.set((r as Record<string, unknown>).tx_id as string, r as Record<string, unknown>);
  }
  const rows = [...seen.values()];
  const bills = rows.map((r) => ({
    txId: r.tx_id as string,
    date: (r.transaction_date as string) ?? "",
    taxInvoiceNo: (r.tax_invoice_no as string) ?? "",
    taxInvoiceDate: (r.tax_invoice_date as string) ?? "",
    preVat: Number(r.amount_after_discount) || 0,
    vat: Number(r.vat_amount) || 0,
    net: Number(r.net_amount) || 0,
    wht: Number(r.wht_amount) || 0,
  })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txId < b.txId ? -1 : 1));
  const entityIds = new Set(rows.map((r) => r.entity_id as string));
  const filedVatMonths = (mustRead(filings, "การยื่น ภพ.30") ?? [])
    .filter((f) => entityIds.has(f.entity_id as string))
    .map((f) => f.period as string);
  const accs = (mustRead(accounts, "บัญชีเงิน") ?? []) as { account_name: string; entity_ids: string[] | null; active: boolean | null }[];
  return { bills, filedVatMonths, entityId: [...entityIds][0] ?? "", accounts: accs };
}

/**
 * D230 — ข้อมูลตัดสินปุ่ม "ยกเลิกการรับเงินครั้งนี้" (หน้าต่างรับเงินของจัดการออเดอร์)
 * ★ แยกจากตัวอ่านเดิม: คอลัมน์ snapshot (`order_before/order_after/voided_at`) มาพร้อม migration 0135 —
 *   อ่านพลาดต้องพังเฉพาะหน้าต่างนี้ ไม่ลากหน้าจัดการออเดอร์ทั้งหน้าไปด้วย
 * 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — เดาว่า "ยกเลิกได้" = ปุ่มกดได้แล้วไปชนด่าน DB
 * ★ ตัวตัดสินอยู่ `lib/sales/voidPayment.ts` · ด่านจริงอยู่ `fn_sales_void_payment`
 */
export async function getVoidPaymentPlan(quNo: string) {
  const supabase = await db();
  const order = mustRead<Record<string, unknown> & { status: string; entity_id: string } | null>(
    await supabase.from("sales_orders").select(`entity_id, ${SNAPSHOT_ORDER_COLS.join(", ")}`).eq("qu_no", quNo).maybeSingle(),
    "ออเดอร์",
  );
  if (!order) throw new Error(`ไม่พบออเดอร์ ${quNo}`);
  // แผนงวดตอนนี้ — ส่วนหนึ่งของ "ไม่มีอะไรเกิดหลังจากนั้น" (ช่องชุดเดียวกับ fn_sales_order_snapshot)
  const inst = mustRead(
    await supabase.from("sales_installments").select(SNAPSHOT_INSTALLMENT_FIELDS.join(", ")).eq("qu_no", quNo).order("seq"),
    "แผนงวดของออเดอร์",
  ) ?? [];
  const now = { ...order, installments: inst };
  const [paysR, cnR, filingsR] = await Promise.all([
    supabase.from("sales_payments").select("seq, tx_id, order_before, order_after, voided_at").eq("qu_no", quNo).order("seq"),
    // ★ D232: ใบที่ยกเลิกไม่นับ (ฝาแฝดด่าน 3 ใน fn_sales_void_payment 0137)
    supabase.from("sales_credit_notes").select("cn_no").eq("qu_no", quNo).eq("status", "ปกติ").limit(1),
    supabase.from("tax_filings").select("period").eq("kind", "vat").eq("entity_id", order.entity_id).is("reopened_at", null),
  ]);
  const pays = (mustRead(paysR, "การรับเงินของออเดอร์") ?? []) as {
    seq: number; tx_id: string | null; order_before: unknown; order_after: Record<string, unknown> | null; voided_at: string | null;
  }[];
  const txIds = pays.map((p) => p.tx_id).filter((x): x is string => Boolean(x));
  const tx = txIds.length
    ? (mustRead(await supabase.from("transactions").select("tx_id, status, transaction_date, vat_amount").in("tx_id", txIds), "บิลรายรับของการรับเงิน") ?? [])
    : [];
  const txById = new Map(tx.map((t) => [t.tx_id as string, t]));
  const rows = pays.map((p) => {
    const t = p.tx_id ? txById.get(p.tx_id) : undefined;
    return {
      seq: Number(p.seq),
      voided: Boolean(p.voided_at) || t?.status === "ยกเลิก",
      hasSnapshot: p.order_before != null,
      afterMatches: snapshotMatches(p.order_after, now),
      bill: t ? { date: String(t.transaction_date ?? ""), vat: Number(t.vat_amount) || 0 } : null,
    };
  });
  return {
    orderStatus: order.status,
    hasCreditNote: (mustRead(cnR, "ใบลดหนี้ของออเดอร์") ?? []).length > 0,
    rows,
    todayMonth: bangkokDateISO().slice(0, 7),
    filedVatMonths: (mustRead(filingsR, "การยื่น ภพ.30") ?? []).map((f) => String(f.period)),
  };
}

/**
 * D232 — ข้อมูลกล่อง "ใบลดหนี้" ของออเดอร์ (ยกเลิกใบ · ออกใบใหม่แทน)
 * ★ ทุกใบรวมใบที่ยกเลิก (พิมพ์ซ้ำพร้อมตรา) · สถานะเงินคืนอ่านจากบิล `ลดหนี้ขาย` ของใบ (Q2 กล่องเหลือง)
 * 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — เดาว่า "ยังไม่คืนเงิน" = ไม่เตือนทั้งที่เงินคืนจะหายจากยอดบัญชี
 * ★ ตัวตัดสินปุ่มอยู่ `lib/sales/voidCreditNote.ts` · ด่านจริงอยู่ `fn_sales_cn_void_row` (0137)
 */
export async function getCreditNoteVoidPlan(quNo: string) {
  const supabase = await db();
  const cns = await getCreditNotes(quNo);
  const order = mustRead<{ entity_id: string } | null>(
    await supabase.from("sales_orders").select("entity_id").eq("qu_no", quNo).maybeSingle(),
    "ออเดอร์",
  );
  if (!order) throw new Error(`ไม่พบออเดอร์ ${quNo}`);
  const txIds = cns.map((c) => c.txId).filter(Boolean);
  const [txR, filingsR, accountsR] = await Promise.all([
    txIds.length
      ? supabase.from("transactions").select("tx_id, status, account_name, ap_ar_status, settled_on, transaction_date, net_amount").in("tx_id", txIds)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("tax_filings").select("period").eq("kind", "vat").eq("entity_id", order.entity_id).is("reopened_at", null),
    supabase.from("bank_accounts").select("account_name, entity_ids, active").order("account_name"),
  ]);
  const tx = (mustRead(txR, "บิลของใบลดหนี้") ?? []) as {
    tx_id: string; status: string; account_name: string | null; ap_ar_status: string | null;
    settled_on: string | null; transaction_date: string; net_amount: number;
  }[];
  return {
    entityId: order.entity_id,
    cns,
    txById: Object.fromEntries(tx.map((t) => [t.tx_id, t])),
    filedVatMonths: (mustRead(filingsR, "การยื่น ภพ.30") ?? []).map((f) => String(f.period)),
    accounts: (mustRead(accountsR, "บัญชีเงิน") ?? []) as { account_name: string; entity_ids: string[] | null; active: boolean | null }[],
  };
}

/**
 * D234 — ข้อมูลป๊อปอัพ "ฟื้นออเดอร์ (ยกเลิกผิด)"
 * ★ อ่านผ่าน RPC fn_sales_revive_plan (definer · sales.config + entity_guard) — ข้อเท็จจริงชุดเดียวกับที่
 *   fn_sales_revive_order ใช้ตัดสิน (จออ่าน log_product / excise_month_close / tax_filings เองไม่ได้ทุกบทบาท)
 * ★ ตัวตัดสินปุ่ม/ประโยคอยู่ lib/sales/reviveOrder.ts · 🚨 อ่านไม่ได้ต้องฟ้อง (D89) ไม่เดาว่ากดได้
 */
export async function getRevivePlan(quNo: string) {
  const supabase = await db();
  const order = mustRead<{ entity_id: string } | null>(
    await supabase.from("sales_orders").select("entity_id").eq("qu_no", quNo).maybeSingle(),
    "ออเดอร์",
  );
  if (!order) throw new Error(`ไม่พบออเดอร์ ${quNo}`);
  const facts = mustRead<ReviveFacts>(
    await supabase.rpc("fn_sales_revive_plan", { p_entity: order.entity_id, p_qu_no: quNo }),
    "ข้อมูลการฟื้นออเดอร์",
  );
  return { entityId: order.entity_id, facts };
}

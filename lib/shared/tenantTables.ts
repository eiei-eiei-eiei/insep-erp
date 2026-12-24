/**
 * รายชื่อตารางที่มีคอลัมน์ `tenant_id` — **แหล่งเดียวของความจริง** (D79)
 *
 * ทำไมต้องมีไฟล์นี้: รายชื่อเดียวกันนี้ถูกก๊อปไว้ 4 ที่ (fn_mig_truncate ใน SQL ·
 * RESTORE_ORDER · backup-tables · harness ของเทส) และ **พลาดมาแล้ว 3 รอบ**
 * (D67 ลืม pay_* · D69 ลืม pay_variables/pay_post_legs · D78 ลืม log_ferment_draw)
 *
 * 🚨 อาการเวลาลืม ไม่ฟ้องตอน build/lint/test เลย — ไปโผล่ตอน:
 *    · ลบ/รีเซ็ตลูกค้า → ติด FK ของ `tenants` (ตารางที่ลืมยังมีแถวค้าง)
 *    · สำรอง/ย้อนข้อมูล → ข้อมูลตารางที่ลืม **หายเงียบ ๆ** ไม่มี error
 *
 * เพิ่มตารางใหม่ที่มี tenant_id → เติมที่นี่ แล้ว `npm run test` จะฟ้องเองว่าอีก 3 ที่ยังไม่ตาม
 */
export const TENANT_TABLES = [
  "entities", "bank_accounts", "app_settings", "contacts", "counters", "integration_log",
  "materials", "containers", "products",
  "log_material", "log_ferment", "log_distill", "log_distill_run",
  "log_ferment_monitor", "log_dilute", "log_ferment_draw", "log_product", "stock_product",
  "log_redistill", "log_redistill_round",
  "transactions", "transaction_items", "tax_summaries", "tax_payments", "tax_filings", "wht_certificates",
  "sale_menu", "sales_orders", "sales_order_items", "sales_payments", "sales_installments", "sales_credit_notes", "warehouse_stock", "stock_moves",
  // D234 — ประวัติการยกเลิกออเดอร์ (ฟื้นออเดอร์ที่ยกเลิกผิดอ่านจากที่นี่)
  "sales_order_cancels",
  // D96 — บาร์/POS (แยกขาดจากสต็อก/เอกสารฝั่งผลิตและขายโดยตั้งใจ)
  "bar_category", "bar_item", "bar_customer", "bar_menu", "bar_recipe", "bar_customer_fav",
  // D127 — เหล้าประจำบ้าน/ชุดตกแต่ง (แม่ก่อนลูก: item → house_slot → recipe_slot)
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  // D129 — ห้องทดลอง (แม่ก่อนลูก: category/recipe → use → use_line)
  "bar_lab_category", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  // D130 — ของทำเอง (แม่ก่อนลูก: prep → input · batch → batch_line)
  "bar_prep", "bar_prep_input", "bar_prep_batch", "bar_prep_batch_line",
  "bar_receive", "bar_sale", "bar_sale_item", "bar_move", "bar_post",
  // D224 — ใบกำกับภาษีเต็มรูป (FK ไป bar_sale + contacts)
  "bar_tax_invoice",
  // D228 — ใบลดหนี้บาร์ (FK ไป bar_tax_invoice + contacts)
  "bar_credit_note",
  "pay_inputs", "pay_components", "pay_rates", "pay_variables", "pay_post_legs",
  "employees", "payroll_periods", "payroll_items",
  "report_runs", "excise_month_close", "doc_numbering", "edit_log", "profiles",
] as const;

export type TenantTable = (typeof TENANT_TABLES)[number];

/**
 * ชื่อไทยของตาราง — ใช้ในหน้า **ตั้งค่า → ประวัติการแก้ไข** (D80)
 * ผู้ใช้ไม่ได้เขียนโค้ด ห้ามโชว์ชื่อตารางดิบ ๆ ให้อ่านเอง
 */
export const TABLE_LABEL_TH: Partial<Record<TenantTable, string>> = {
  entities: "กิจการ",
  bank_accounts: "บัญชีเงิน",
  app_settings: "ค่าตั้งระบบ",
  contacts: "คู่ค้า/ลูกค้า",
  materials: "วัตถุดิบ (ข้อมูลหลัก)",
  containers: "ภาชนะ",
  products: "สินค้า/สุรา (ข้อมูลหลัก)",
  log_material: "บันทึกวัตถุดิบ",
  log_ferment: "บันทึกลงหมัก",
  log_distill: "ปิด batch กลั่น",
  log_distill_run: "ค่าระหว่างกลั่น",
  log_ferment_monitor: "ค่าติดตามหมัก",
  log_dilute: "ปรุง/ปรับดีกรี",
  log_ferment_draw: "รินน้ำสุราแช่",
  log_redistill: "ล็อตกลั่นซ้ำ",
  log_redistill_round: "รอบกลั่นซ้ำ",
  log_product: "บรรจุ/จ่ายขวด",
  stock_product: "สต็อกขวด",
  transactions: "บิลบัญชี",
  transaction_items: "รายการในบิล",
  tax_summaries: "ยอด ภพ.30",
  tax_payments: "การชำระภาษี",
  tax_filings: "การยื่นแบบภาษี",
  wht_certificates: "หนังสือรับรอง 50ทวิ",
  sale_menu: "เมนูขาย",
  sales_orders: "ออเดอร์ขาย",
  sales_order_items: "รายการในออเดอร์",
  sales_payments: "การรับเงินของออเดอร์",
  sales_installments: "แผนงวดของออเดอร์",
  sales_credit_notes: "ใบลดหนี้",
  sales_order_cancels: "ประวัติการยกเลิกออเดอร์",
  warehouse_stock: "สต็อกคลัง",
  stock_moves: "ความเคลื่อนไหวคลัง",
  // D96 — บาร์/POS · ★ ชื่อต้องไม่ซ้ำกับของฝั่งขาย (เมนูขาย / สต็อกคลัง / ความเคลื่อนไหวคลัง)
  bar_category: "หมวดเมนูบาร์",
  bar_item: "วัตถุดิบบาร์",
  bar_customer: "ลูกค้าบาร์",
  bar_menu: "เมนูบาร์",
  bar_recipe: "สูตรเมนูบาร์",
  bar_customer_fav: "เมนูโปรดของลูกค้าบาร์",
  bar_house_slot: "เหล้าประจำบ้าน (บาร์)",
  bar_recipe_slot: "สูตรเมนูบาร์ (ช่องเหล้าประจำบ้าน)",
  bar_garnish: "ชุดตกแต่ง (บาร์)",
  bar_recipe_garnish: "สูตรเมนูบาร์ (ชุดตกแต่ง)",
  bar_lab_category: "หมวดการใช้ (ห้องทดลองบาร์)",
  bar_lab_recipe: "สูตรทดลอง (บาร์)",
  bar_lab_use: "การใช้ในห้องทดลอง (บาร์)",
  bar_lab_use_line: "บรรทัดการใช้ในห้องทดลอง (บาร์)",
  bar_prep: "ของทำเองในร้าน (บาร์)",
  bar_prep_input: "สูตรของทำเอง (บาร์)",
  bar_prep_batch: "ล็อตของทำเอง (บาร์)",
  bar_prep_batch_line: "วัตถุดิบในล็อตของทำเอง (บาร์)",
  bar_receive: "รับของเข้าบาร์",
  bar_sale: "บิลขายบาร์",
  bar_sale_item: "รายการในบิลบาร์",
  bar_move: "ความเคลื่อนไหวสต็อกบาร์",
  bar_post: "ลงบัญชียอดขายบาร์",
  bar_tax_invoice: "ใบกำกับภาษีเต็มรูป (บาร์)",
  bar_credit_note: "ใบลดหนี้ (บาร์)",
  pay_inputs: "ช่องกรอกเงินเดือน",
  pay_components: "รายการคำนวณเงินเดือน",
  pay_rates: "อัตราตามกฎหมาย",
  pay_variables: "ตัวแปรกลางเงินเดือน",
  pay_post_legs: "ขาลงบัญชีเงินเดือน",
  employees: "ทะเบียนพนักงาน",
  payroll_periods: "งวดจ่าย",
  payroll_items: "แถวงวดจ่ายรายคน",
  report_runs: "ประวัติสร้างรายงาน",
  excise_month_close: "ปิดเดือนสรรพสามิต",
  doc_numbering: "รูปแบบเลขเอกสาร",
  // ★ 3 ตัวนี้ไม่เคยโผล่ให้ผู้ใช้เห็นจนกระทั่ง D82 เอาไปทำ**ชื่อชีต Excel**
  //   ไม่มีชื่อไทย = ลูกค้าเปิดไฟล์แล้วเจอชื่อตารางดิบ ๆ ซึ่งผิดกฎที่เขียนไว้หัวบล็อกนี้เอง
  counters: "เลขรันนิ่งเอกสาร",
  integration_log: "ประวัติเชื่อมระบบ",
  edit_log: "ประวัติการแก้ไข",
  profiles: "ผู้ใช้",
};

export const tableLabel = (t: string): string =>
  TABLE_LABEL_TH[t as TenantTable] ?? t;

/**
 * ตารางที่มี trigger `audit_*` เขียนลง `edit_log` — ใช้ทำดร็อปดาวน์ตัวกรองในหน้าประวัติการแก้ไข
 *
 * 🚨 ต้องตรงกับ `create trigger audit_… on …` ในไฟล์ migration เสมอ
 *    (`tenantTables.test.ts` ไล่อ่าน SQL มาเทียบให้) — ถ้าเพิ่ม trigger แล้วลืมเติมที่นี่
 *    ผู้ใช้จะกรองหาการแก้ของตารางนั้นไม่เจอ ทั้งที่ระบบบันทึกไว้แล้ว
 */
export const AUDITED_TABLES: readonly TenantTable[] = [
  "transactions", "sales_orders", "sales_payments", "sales_installments",
  "log_material", "log_ferment", "log_distill", "log_distill_run",
  "log_ferment_monitor", "log_dilute", "log_ferment_draw", "log_product",
  "log_redistill", "log_redistill_round",
  "employees", "payroll_items", "pay_components",
  // D80 — ข้อมูลหลัก + คอนฟิกเงินเดือน
  "products", "materials", "containers", "entities", "contacts", "bank_accounts",
  "pay_rates", "pay_inputs", "pay_variables", "pay_post_legs",
  // D96 — ข้อมูลหลัก + ตัวเงินของบาร์ · ไม่ audit `bar_move` (เป็น log อยู่แล้ว)
  //        และไม่ audit `bar_post` (เขียนผ่าน RPC ที่จดใครลง/ใครถอนไว้ในแถวตัวเอง)
  "bar_category", "bar_item", "bar_menu", "bar_recipe", "bar_customer",
  "bar_sale", "bar_sale_item",
  // D127 — เปลี่ยนขวดในช่องเหล้าประจำบ้าน = ต้นทุนทุกเมนูที่อ้างช่องเปลี่ยน ⇒ ต้องตอบได้ว่าใครเปลี่ยนเมื่อไร
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  // D129 — ห้องทดลอง · ไม่ audit บรรทัด (รายละเอียดของรายการที่ audit อยู่แล้ว แบบ bar_move)
  "bar_lab_category", "bar_lab_recipe", "bar_lab_use",
  // D130 — ของทำเอง · ไม่ audit บรรทัดล็อต (แบบเดียวกับห้องทดลอง)
  "bar_prep", "bar_prep_input", "bar_prep_batch",
  // D100 — เปลี่ยนรูปแบบแล้วเลขบนใบกำกับเปลี่ยน ⇒ ต้องตอบได้ว่าใครเปลี่ยนเมื่อไร
  "doc_numbering",
  // D180 — ออก/แก้/ยกเลิกใบ 50ทวิ (เอกสารที่ให้คู่ค้า + ยื่นสรรพากร) ต้องตอบได้ว่าใครทำเมื่อไร
  "wht_certificates",
];

/**
 * ★ D82: ระบบ snapshot ในแอปถูกตัดทิ้งแล้ว (`SNAPSHOT_SKIP` เดิมย้ายไปเป็น `RESTORE_SKIP`
 *   ใน `lib/export/tenantExport.ts`) — ตาราง `snapshots` ถูก drop ใน migration 0049
 *   ตอนนี้เหลือ **ดาวน์โหลดไฟล์** (ลูกค้า) + **`npm run restore:tenant`** (เจ้าของ)
 */

/**
 * ตารางที่ **จงใจ** ไม่อยู่ใน `fn_mig_truncate` (ลบข้อมูลของ tenant เดียว)
 * · profiles = ลบทางเดียวคือลบ auth user แล้ว cascade ตามมา
 */
export const MIG_TRUNCATE_SKIP: readonly TenantTable[] = ["profiles"];

/**
 * ตารางที่มีคอลัมน์ `entity_id` ผูก FK ไป `entities` (0026/0027 + 0040)
 *
 * 🚨 ใช้คุม **ลำดับ** ใน `fn_mig_truncate` — ทุกตัวต้องถูกลบ **ก่อน** `entities`
 *    ไม่งั้น `delete from entities` ติด FK แล้วล้มทั้งฟังก์ชัน = ลบ/รีเซ็ตลูกค้าไม่ได้เลย
 *
 * 🪤 D82 เจอของจริง: `report_runs` อยู่หลัง `entities` มาตั้งแต่ 0029 (ก๊อปต่อถึง 0046/0049)
 *    แต่ **`test:tenant` จับไม่ได้** เพราะ tenant ที่เทสสร้างไม่เคยมีแถวใน `report_runs`
 *    → FK ไม่มีอะไรให้ละเมิด · เจอตอนเอาข้อมูลลูกค้าจริงที่เคยออกฟอร์ม ภส. กลับ
 *    **ลิสต์ที่ "ครบ" ไม่ได้แปลว่า "เรียงถูก"**
 */
export const ENTITY_SCOPED_TABLES: readonly TenantTable[] = [
  "contacts", "materials", "containers", "products",
  "log_material", "log_ferment", "log_distill", "log_distill_run",
  "log_ferment_monitor", "log_dilute", "log_ferment_draw", "log_product", "stock_product",
  "log_redistill", "log_redistill_round",
  "transactions", "tax_summaries", "tax_payments", "tax_filings", "wht_certificates",
  "sale_menu", "sales_orders", "warehouse_stock", "stock_moves",
  // D190 — ลูกของออเดอร์มี entity_id แล้ว (FK ผ่านออเดอร์) · app_settings มี FK ตรงไป entities (ค่าตั้งขายต่อกิจการ · 0118)
  //        🪤 app_settings อยู่หลัง entities มาตลอด จนเจอตอน test:tenant หลังลง 0118 → แก้ลำดับใน 0119
  "sales_order_items", "sales_payments", "sales_installments", "sales_credit_notes", "app_settings",
  // D234 — ประวัติการยกเลิกมี FK ไปออเดอร์ (ผ่าน entity_id) ⇒ ก่อน entities
  "sales_order_cancels",
  "employees", "payroll_periods", "report_runs", "excise_month_close", "doc_numbering",
  // D96 — ทุกตารางของบาร์มี entity_id (บางตัว FK ตรงไป entities, ที่เหลือผ่านแม่ของมัน)
  //        ⇒ ต้องถูกลบก่อน `entities` ทั้งหมด
  "bar_category", "bar_item", "bar_customer", "bar_menu", "bar_recipe", "bar_customer_fav",
  // D127 — เหล้าประจำบ้าน/ชุดตกแต่ง (แม่ก่อนลูก: item → house_slot → recipe_slot)
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  // D129 — ห้องทดลอง (แม่ก่อนลูก: category/recipe → use → use_line)
  "bar_lab_category", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  // D130 — ของทำเอง (แม่ก่อนลูก: prep → input · batch → batch_line)
  "bar_prep", "bar_prep_input", "bar_prep_batch", "bar_prep_batch_line",
  "bar_receive", "bar_sale", "bar_sale_item", "bar_move", "bar_post",
  // D224 — FK ตรงไป entities
  "bar_tax_invoice",
  // D228 — FK ตรงไป entities
  "bar_credit_note",
];

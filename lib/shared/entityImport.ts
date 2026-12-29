/**
 * lib/shared/entityImport — แกนกลาง "นำเข้าจากอีกกิจการ" (ทาง Y เฟส 7 · Q13 · D194 · migration 0123)
 *
 * สเปก: docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 8
 * ตัวทำงานจริงคือ SQL `fn_import_from_entity(p_to, p_kind, p_from, p_apply)` (definer · ทรานแซกชันเดียว)
 * ไฟล์นี้คือ "ทะเบียนหมวด" ฝั่ง TS — ป้ายบนจอ · ตารางที่คัดลอก · คอลัมน์ที่คัดลอก (whitelist) · ของที่ไม่คัดลอก
 *
 * 🚨 ฝาแฝด SQL (lib/shared/entityImportSql.test.ts อ่านไฟล์ migration มาเทียบ):
 *    · ทุก key ใน IMPORT_KINDS มีบล็อก `when '<key>'` ใน fn_import_from_entity และกลับกัน
 *    · คอลัมน์ใน `insert into <ตาราง>(…)` ของฟังก์ชันหมวด = `copies` ของตารางนั้นเป๊ะ
 *    · คอลัมน์ต้องห้าม (FORBIDDEN_COLUMNS) / ตารางต้องห้าม (FORBIDDEN_TABLES) ไม่อยู่ในคำสั่ง insert ใดเลย
 *
 * ── วิธีเพิ่มหมวดใหม่ในอนาคต (สเปก 8.2) ────────────────────────────────────────
 *   1. เพิ่ม entry ใน IMPORT_KINDS (ป้าย · โมดูล · ฟังก์ชัน SQL · ตาราง + คอลัมน์ที่คัดลอก · ของที่ไม่คัดลอก)
 *   2. migration ใหม่: ฟังก์ชันหมวด `fn_import_<kind>(p_tenant, p_from, p_to) returns jsonb` (ปิดจาก authenticated)
 *      + ยก fn_import_from_entity มาเติม `when '<kind>'` ด้วยสคริปต์ + diff (D79/D85 · ห้ามแก้ไฟล์ 0123)
 *      แต่ละแถวที่รายงานคืน `{table, name, action}` · action ใช้ค่าใน IMPORT_ACTION_LABEL เท่านั้น
 *   3. เทสอ่านซอร์สจะแดงจนกว่าทั้ง 2 ฝั่งครบ · เพิ่ม test:tenant 2 ทิศ (ปลายทางได้ครบ · ต้นทางไม่ขยับ ·
 *      สต็อก/ยอดปลายทางเป็นศูนย์ · นำเข้ารอบ 2 = ข้ามหมด · ไม่ใช่ main / ต้นทาง tenant อื่น = บล็อก)
 */
import { hasModule, type ModuleKey } from "./workspaces";

export type ImportKind = "bar" | "payroll_rules";

export type ImportTableDef = {
  table: string;
  label: string;
  /** คอลัมน์ที่คัดลอก (นอกจาก tenant_id/entity_id) — ต้องตรงกับคำสั่ง insert ใน SQL เป๊ะ */
  copies: readonly string[];
};

export type ImportKindDef = {
  label: string;
  module: ModuleKey;
  /** ฟังก์ชันหมวดใน SQL (0123) */
  sqlFn: string;
  /** กติกาของหมวดนี้ที่ต้องบอกบนจอก่อนกด */
  rule: string;
  tables: readonly ImportTableDef[];
  /** ของที่ตั้งใจไม่คัดลอก — บอกบนจอ (ผู้ใช้ต้องรู้ว่าต้องตั้งเองอะไรบ้าง) */
  notCopied: readonly string[];
};

export const IMPORT_KINDS: Record<ImportKind, ImportKindDef> = {
  bar: {
    label: "บาร์ทั้งชุด",
    module: "bar",
    sqlFn: "fn_import_bar",
    rule: "ชื่อซ้ำกับของที่กิจการนี้มีอยู่แล้ว = ข้าม (ไม่เขียนทับ) และสูตรที่นำเข้าจะชี้ของเดิมในกิจการนี้แทน",
    tables: [
      { table: "bar_category", label: "หมวดเมนู", copies: ["category_id", "name", "sort", "is_system"] },
      { table: "bar_item", label: "วัตถุดิบ", copies: ["item_id", "name", "unit", "pack_size", "pack_label", "low_qty", "active"] },
      { table: "bar_house_slot", label: "เหล้าประจำบ้าน", copies: ["slot_id", "name", "item_id", "sort"] },
      { table: "bar_garnish", label: "ชุดตกแต่ง", copies: ["garnish_id", "name", "item_id", "qty", "qty_text", "sort"] },
      { table: "bar_prep", label: "สูตรของทำเอง", copies: ["item_id", "std_yield", "note"] },
      { table: "bar_prep_input", label: "ส่วนผสมของทำเอง", copies: ["item_id", "input_item_id", "line_no", "qty"] },
      { table: "bar_menu", label: "เมนู", copies: ["menu_id", "name", "price", "category_id", "method", "glass", "note", "active"] },
      { table: "bar_recipe", label: "สูตรเมนู (วัตถุดิบ)", copies: ["menu_id", "item_id", "qty"] },
      { table: "bar_recipe_slot", label: "สูตรเมนู (เหล้าประจำบ้าน)", copies: ["menu_id", "slot_id", "qty"] },
      { table: "bar_recipe_garnish", label: "สูตรเมนู (ชุดตกแต่ง)", copies: ["menu_id", "garnish_id", "qty"] },
      { table: "bar_lab_category", label: "หมวดห้องทดลอง", copies: ["category_id", "name", "sort", "is_system"] },
    ],
    notCopied: [
      "ยอดคงเหลือ (เริ่มที่ 0 — รับของ/นับสต็อกเอง)",
      "ทุนต่อหน่วยและประวัติราคารับของ",
      "ต้นทุนคงที่ของเมนู",
      "ลำดับและปุ่มลัดบนหน้าขาย",
      "เมนูที่สร้างให้ลูกค้าเฉพาะราย และรายชื่อลูกค้าบาร์",
      "สูตรห้องทดลอง (สูตรเก็บอยู่ในรอบทดลองซึ่งเป็นประวัติการใช้)",
      "บิลขาย ล็อตของทำเอง และการใช้ทุกชนิด",
      "ค่าตั้งบาร์ — พร้อมเพย์/บัญชีรับเงิน ต้องตั้งเองที่ บาร์ → ตั้งค่า (QR ผิด = เงินเข้าผิดบริษัท)",
    ],
  },
  payroll_rules: {
    label: "ชุดกติกาเงินเดือน",
    module: "payroll",
    sqlFn: "fn_import_payroll_rules",
    rule: "นำเข้าได้เฉพาะเมื่อกิจการนี้ยังไม่มีกติกาเงินเดือนเลย — คัดลอกทั้งชุดด้วยรหัสเดิม (กติกาอ้างกันด้วยรหัส ปน 2 ชุดแล้วสูตรคำนวณผิดเงียบ ๆ)",
    tables: [
      { table: "pay_inputs", label: "ช่องกรอก", copies: ["code", "label", "unit", "sort", "active", "carry_forward"] },
      {
        table: "pay_variables",
        label: "ตัวแปร / สูตรวันทำงาน",
        copies: ["code", "name", "source", "const_value", "input_key", "steps", "rounding", "work_days_for", "sort", "active"],
      },
      {
        table: "pay_components",
        label: "รายการรายได้/รายหัก",
        copies: [
          "code", "name", "kind", "method", "amount", "rate", "multiplier", "tiers",
          "input_keys", "input_agg", "group_codes", "taxable", "sso_base", "ot_base", "prorate_base", "regular",
          "variable_code", "wage_types", "sort", "active",
        ],
      },
      {
        table: "pay_post_legs",
        label: "ขาลงบัญชี",
        copies: ["code", "name", "amount_source", "component_code", "split_by_employee", "category", "contact_name", "suggest_day", "sort", "active"],
      },
      { table: "app_settings", label: "ค่าตั้ง (กลุ่ม · ชั่วโมงต่อวัน · ปัดเศษ)", copies: ["kind", "value", "sort"] },
    ],
    notCopied: [
      "พนักงาน และงวดเงินเดือน",
      "บัญชีเงินของขาลงบัญชี (ใช้ \"บัญชีหลัก\" ของกิจการนี้แทน) และบัญชีจ่ายเงินเดือน/ประกันสังคม/ภาษี — ต้องตั้งเอง",
      "ชุดอัตราตามกฎหมาย (ใช้ร่วมทุกกิจการอยู่แล้ว)",
    ],
  },
};

/** ลำดับหมวดบนจอ */
export const IMPORT_KIND_ORDER: readonly ImportKind[] = ["bar", "payroll_rules"];

/**
 * 🚫 คอลัมน์ต้องห้าม (สเปก 8.1) — สต็อก/ทุน/ลำดับหน้าขาย/ผูกลูกค้า/บัญชีเงิน · เทสตรวจว่าไม่อยู่ในคำสั่ง insert ใด
 */
export const FORBIDDEN_COLUMNS: Record<string, readonly string[]> = {
  bar_item: ["qty", "cost_per_unit", "pin_sort", "place"],
  bar_menu: ["fixed_cost", "created_for", "sort", "sort_all"],
  pay_post_legs: ["account_name"],
};

/** 🚫 ตารางต้องห้าม — ธุรกรรม/บิล/ล็อต/การใช้/งวด/พนักงาน/ลูกค้าบาร์/ตัวนับเลขเอกสาร/สต็อก */
export const FORBIDDEN_TABLES: readonly string[] = [
  "bar_sale", "bar_sale_item", "bar_move", "bar_post", "bar_receive", "bar_customer", "bar_customer_fav",
  "bar_prep_batch", "bar_prep_batch_line", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  "employees", "payroll_periods", "payroll_items", "pay_rates",
  "transactions", "transaction_items", "stock_product", "log_product", "log_material", "doc_numbering", "counters",
];

export type ImportAction = "new" | "skip_dup" | "skip_kept" | "skip_custom";

/** ป้ายของผลแต่ละแถว (D84: ป้ายตาม key ใช้ Record) — ฝาแฝดค่า action ใน SQL */
export const IMPORT_ACTION_LABEL: Record<ImportAction, string> = {
  new: "นำเข้า",
  skip_dup: "ข้าม — ชื่อซ้ำ (ใช้ของเดิมในกิจการนี้)",
  skip_kept: "ข้าม — วัตถุดิบนี้มีอยู่แล้วในกิจการนี้ (ไม่แตะสูตรเดิม)",
  skip_custom: "ข้าม — เมนูที่สร้างให้ลูกค้าเฉพาะราย",
};

export type ImportRow = { table: string; name: string; action: ImportAction; note?: string | null };
export type ImportResult = {
  ok: boolean;
  kind: ImportKind;
  from: string;
  to: string;
  applied: boolean;
  rows: ImportRow[];
  counts: Partial<Record<ImportAction, number>>;
};

/** ป้ายตารางของหมวด (แถวรายงาน) — ไม่รู้จัก = ชื่อตารางดิบ */
export function importTableLabel(kind: ImportKind, table: string): string {
  return IMPORT_KINDS[kind].tables.find((t) => t.table === table)?.label ?? table;
}

/** หมวดที่ลูกค้าเห็นได้ — ตามโมดูลที่ซื้อ (ไม่รู้ = เห็นครบ · hasModule fail-open D53/D78) */
export function importKindsFor(modules: string[] | null | undefined): ImportKind[] {
  return IMPORT_KIND_ORDER.filter((k) => hasModule(modules, IMPORT_KINDS[k].module));
}

/** สรุปบรรทัดเดียว "นำเข้า N · ข้าม M" — ตัดสินที่นี่ ไม่แต่งในคอมโพเนนต์ (D84/D91) */
export function importSummary(r: Pick<ImportResult, "counts" | "applied">): string {
  const n = r.counts.new ?? 0;
  const skip = (r.counts.skip_dup ?? 0) + (r.counts.skip_kept ?? 0) + (r.counts.skip_custom ?? 0);
  const verb = r.applied ? "นำเข้าแล้ว" : "จะนำเข้า";
  if (n === 0 && skip === 0) return "ต้นทางไม่มีอะไรให้นำเข้า";
  return `${verb} ${n} รายการ${skip > 0 ? ` · ข้าม ${skip} รายการ` : ""}`;
}

/** กิจการที่เลือกเป็นต้นทางได้ — ทุกกิจการที่เห็นยกเว้นกิจการบนแถบบน (ปลายทาง) */
export function importSources<T extends { entity_id: string }>(entities: readonly T[], to: string): T[] {
  return entities.filter((e) => e.entity_id !== to);
}

/**
 * lib/shared/editLog — แปลงแถว `edit_log` ให้เป็นภาษาคน (D80)
 *
 * 🚨 หน้าประวัติการแก้ไข **ห้ามเทดัมพ์ JSON ดิบลงจอ** — ผู้ใช้อ่านโค้ดไม่ได้ (กติกาใน CLAUDE.md)
 *    และแถว `transactions` มี ~28 คอลัมน์ ถ้าโชว์ทั้งก้อนจะหาไม่เจอว่าอะไรเปลี่ยน
 *    → โชว์เฉพาะ "ฟิลด์ที่ต่างกันจริง" พร้อมชื่อไทย
 *
 * ★ ไฟล์นี้บริสุทธิ์ (ไม่แตะ DB/React) จึงเทสได้ — ตรรกะ diff คือส่วนที่พลาดแล้วเงียบที่สุด
 */

import { DOC_TYPE_INFO, DATE_FMT_LABEL, RESET_LABEL, ERA_LABEL, SEP_LABEL } from "./docNumbering";

export type EditAction = "insert" | "update" | "delete";

export type EditLogRow = {
  id: number;
  tableName: string;
  rowPk: string;
  action: EditAction;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  userId: string | null;
  userName: string;
  createdAt: string;
};

export type FieldChange = {
  key: string;
  label: string;
  before: string;
  after: string;
};

/**
 * คอลัมน์ที่ไม่ต้องโชว์ — เป็นของระบบล้วน ไม่ใช่สิ่งที่ผู้ใช้ "แก้"
 * ★ `tenant_id` ห้ามโชว์เด็ดขาด: ไม่มีความหมายกับผู้ใช้ และเป็น uuid ยาวที่กินพื้นที่จอ
 */
const SKIP = new Set(["tenant_id", "created_at", "updated_at", "updated_by"]);
// ★ updated_by (D100 · doc_numbering) = uuid ของคนแก้ — ซ้ำกับคอลัมน์ "ใครแก้" ที่โชว์ชื่ออยู่แล้ว

/**
 * ค่าที่เป็นรหัส → ภาษาคน แยกตามตาราง (ชื่อคอลัมน์อย่าง `reset` อาจซ้ำข้ามตารางได้)
 * ★ ใช้ป้ายชุดเดียวกับหน้าตั้งค่า (lib/shared/docNumbering) — ไม่เขียนคำแปลซ้ำอีกชุด
 */
const docTypeLabel: Record<string, string> = Object.fromEntries(
  Object.entries(DOC_TYPE_INFO).map(([k, v]) => [k, v.label]),
);
const VALUE_LABEL_BY_TABLE: Record<string, Record<string, Record<string, string>>> = {
  doc_numbering: {
    doc_type: docTypeLabel,
    date_fmt: DATE_FMT_LABEL,
    reset: RESET_LABEL,
    era: ERA_LABEL,
    sep: SEP_LABEL,
  },
};

/** "รายการที่" ของแถว — ตารางที่คีย์เป็นรหัสภายในแปลงเป็นชื่อไทย (ไม่รู้จัก = คงเดิม) */
export function rowPkLabel(tableName: string, pk: string): string {
  if (tableName === "doc_numbering") return docTypeLabel[pk] ?? pk;
  return pk;
}

/** ชื่อไทยของคอลัมน์ที่เจอบ่อย — ไม่มีในนี้ = โชว์ชื่อคอลัมน์ตามจริง (ดีกว่าเดาผิด) */
export const COLUMN_LABEL_TH: Record<string, string> = {
  // ทั่วไป
  name: "ชื่อ",
  entity_id: "กิจการ",
  note: "หมายเหตุ",
  status: "สถานะ",
  amount: "จำนวน",
  doc_date: "วันที่",
  doc_ref: "เลขที่อ้างอิง",
  trans_type: "ประเภทรายการ",
  active: "เปิดใช้งาน",
  // กิจการ / เอกสาร
  tax_id: "เลขประจำตัวผู้เสียภาษี",
  excise_id: "เลขทะเบียนสรรพสามิต",
  sso_employer_no: "เลขที่บัญชีนายจ้าง ปกส.",
  branch: "สาขา",
  address: "ที่อยู่",
  phone: "เบอร์โทร",
  bank_line: "ช่องทางการโอนเงิน",
  promptpay_type: "ชนิดพร้อมเพย์",
  promptpay_id: "เลขพร้อมเพย์",
  name_eng: "ชื่อ (อังกฤษ)",
  is_vat: "จดทะเบียน VAT",
  // สินค้า / วัตถุดิบ
  product_id: "รหัสสินค้า",
  material_id: "รหัสวัตถุดิบ",
  container_id: "รหัสภาชนะ",
  degree: "ดีกรี",
  bottle_size_l: "ขนาดขวด (ล.)",
  liquor_type: "ประเภทสุรา",
  liquor_kind: "ชนิดสุรา",
  unit: "หน่วยนับ",
  capacity_l: "ความจุ (ล.)",
  // ผลิต
  batch: "Batch",
  product_name: "ชื่อสุรา",
  vol: "ปริมาณ (ล.)",
  abv: "ดีกรี@20",
  final_vol: "ปริมาณหลังปรุง (ล.)",
  final_abv: "ดีกรีหลังปรุง",
  ferment_date: "วันลงหมัก",
  distill_date: "วันกลั่นเสร็จ",
  draw_date: "วันริน",
  // บัญชี
  tx_id: "เลขที่บิล",
  transaction_date: "วันที่รายการ",
  type: "ประเภท",
  category: "หมวดหมู่",
  contact_name: "คู่ค้า",
  account_name: "บัญชี",
  description: "รายละเอียด",
  base_amount: "ยอดก่อน VAT",
  vat_amount: "VAT",
  wht_rate: "อัตราหัก ณ ที่จ่าย (%)",
  wht_amount: "ภาษีหัก ณ ที่จ่าย",
  wht_base: "ยอดที่ใช้คิดหัก ณ ที่จ่าย",
  net_amount: "ยอดสุทธิ",
  tax_invoice_no: "เลขที่ใบกำกับภาษี",
  tax_invoice_date: "วันที่ใบกำกับ",
  ap_ar_status: "สถานะบิลค้าง",
  due_date: "วันครบกำหนด",
  item_name: "ชื่อรายการ",
  quantity: "จำนวน",
  discount: "ส่วนลด",
  amount_after_discount: "ยอดหลังหักส่วนลด",
  contact_id: "รหัสคู่ค้า",
  source: "ที่มาของรายการ",
  payment_date: "วันที่ชำระ",
  po_group_id: "กลุ่มบิลแบ่งงวด",
  installment_no: "งวดที่",
  installment_total: "จำนวนงวด",
  transfer_id: "เลขที่โอนระหว่างบัญชี",
  idempotency_key: "คีย์กันบันทึกซ้ำ",
  receipt_image_url: "รูปใบเสร็จ",
  item_category: "หมวดหมู่ของรายการ",
  item_job: "งานของรายการ",
  advance_for_entity: "สำรองจ่ายให้กิจการ",
  advance_status: "สถานะสำรองจ่าย",
  advance_clear_id: "เลขที่การเคลียสำรองจ่าย",
  advance_src_tx: "มาจากบิลสำรองจ่าย",
  // D180 — ใบ 50ทวิ
  doc_no: "เลขที่เอกสาร",
  issue_date: "วันออกหนังสือ",
  pnd_type: "ประเภท ภ.ง.ด.",
  income_type: "ระบุประเภทเงินได้",
  income_seq: "ประเภทเงินได้ (ข้อ)",
  tx_ids: "บิลที่อ้างถึง",
  tax_year: "ปีภาษี",
  cancelled_at: "วันเวลาที่ยกเลิก",
  cancelled_by: "ผู้ยกเลิก",
  cancel_reason: "เหตุผลที่ยกเลิก",
  // ขาย
  qu_no: "เลขที่ใบเสนอราคา",
  order_no: "เลขที่ออเดอร์",
  customer_name: "ลูกค้า",
  grand_total: "ยอดรวมทั้งสิ้น",
  outstanding_balance: "ยอดค้าง",
  price: "ราคา",
  // เงินเดือน
  emp_id: "รหัสพนักงาน",
  emp_name: "ชื่อพนักงาน (ที่แช่ไว้)",
  base_wage: "ค่าจ้างฐาน",
  wage_type: "ชนิดค่าจ้าง",
  wage_types: "ใช้กับชนิดค่าจ้าง",
  work_days_for: "สูตรวันทำงานของชนิดค่าจ้าง",
  carry_forward: "จำค่าจากงวดก่อน",
  group_code: "กลุ่มพนักงาน",
  sso_exempt: "ยกเว้นประกันสังคม",
  wht_mode: "วิธีคิดภาษี",
  wht_fixed: "ภาษีคงที่",
  tax_allowances: "ค่าลดหย่อนภาษี",
  regular: "จ่ายประจำทุกเดือน",
  allowance_caps: "เพดานค่าลดหย่อน",
  start_date: "วันเริ่มงาน",
  end_date: "วันพ้นสภาพ",
  effective_from: "มีผลตั้งแต่",
  gross: "รวมเงินได้",
  sso: "ประกันสังคม",
  net: "สุทธิ",
  // D100 — รูปแบบเลขเอกสาร
  doc_type: "ชนิดเอกสาร",
  prefix: "ตัวอักษรนำหน้า",
  date_fmt: "ส่วนวันที่ในเลข",
  era: "ปี ค.ศ./พ.ศ.",
  reset: "เริ่มนับใหม่",
  digits: "จำนวนหลักเลขรัน",
  sep: "ตัวคั่น",
  num_first: "เลขรันอยู่หน้าวันที่",
};

export const columnLabel = (key: string): string => COLUMN_LABEL_TH[key] ?? key;

/**
 * ป้ายคอลัมน์ที่ความหมายต่างตามตาราง — ชื่อคอลัมน์เดียวกันแต่คนละเรื่อง
 * D180: `base_amount` ของบิล = ยอดก่อน VAT · ของใบ 50ทวิ = "จำนวนเงินที่จ่าย" ที่พิมพ์บนใบ (ยอดที่ใช้คิดหัก)
 */
const COLUMN_LABEL_BY_TABLE: Record<string, Record<string, string>> = {
  wht_certificates: {
    base_amount: "จำนวนเงินที่จ่าย (บนใบ)",
    wht_amount: "ภาษีที่หัก (บนใบ)",
  },
};

/**
 * คอลัมน์ที่ซ่อนเฉพาะตาราง — ซ้ำกับคอลัมน์ "เมื่อไหร่ / ใครแก้" ของหน้าประวัติอยู่แล้ว
 * D180: ผู้ยกเลิกเป็น uuid · เวลายกเลิกเป็น ISO ดิบ = อ่านไม่ออก และคือแถวเดียวกับที่ยกเลิก
 */
const SKIP_BY_TABLE: Record<string, Set<string>> = {
  wht_certificates: new Set(["cancelled_by", "cancelled_at"]),
};

export const ACTION_LABEL_TH: Record<EditAction, string> = {
  insert: "เพิ่ม",
  update: "แก้ไข",
  delete: "ลบ",
};

/** ค่าที่โชว์บนจอ — ว่าง/null เป็น "—" เสมอ จะได้เห็นว่า "ลบค่าทิ้ง" ต่างจาก "ไม่ได้แตะ" */
export function fmtVal(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "ใช่" : "ไม่ใช่";
  if (Array.isArray(v)) return v.length ? v.map((x) => fmtVal(x)).join(", ") : "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * ฟิลด์ที่เปลี่ยนจริงของแถวนี้
 * · update = เฉพาะที่ค่าต่างกัน
 * · insert = ทุกฟิลด์ที่มีค่า (ก่อน = "—")
 * · delete = ทุกฟิลด์ที่มีค่า (หลัง = "—") — เก็บไว้ให้ก๊อปค่ากลับได้ตอนลบผิด
 */
export function changedFields(
  row: Pick<EditLogRow, "action" | "before" | "after"> & { tableName?: string },
): FieldChange[] {
  const before = row.before ?? {};
  const after = row.after ?? {};
  const labels = VALUE_LABEL_BY_TABLE[row.tableName ?? ""] ?? {};
  // แปลงรหัสก่อน fmtVal — ตัวคั่น "" ต้องเป็น "ไม่มีตัวคั่น" ไม่ใช่ "—" (ว่างที่มีความหมาย)
  const show = (key: string, v: unknown) =>
    typeof v === "string" && labels[key]?.[v] !== undefined ? labels[key][v] : fmtVal(v);
  const skipT = SKIP_BY_TABLE[row.tableName ?? ""];
  const labelT = COLUMN_LABEL_BY_TABLE[row.tableName ?? ""] ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => !SKIP.has(k) && !skipT?.has(k),
  );

  const out: FieldChange[] = [];
  for (const key of keys) {
    const b = key in before ? show(key, before[key]) : "—";
    const a = key in after ? show(key, after[key]) : "—";
    if (row.action === "update" && b === a) continue;
    if (row.action !== "update" && b === "—" && a === "—") continue; // แถวใหม่/ที่ลบ ไม่ต้องโชว์ช่องว่าง
    out.push({ key, label: labelT[key] ?? columnLabel(key), before: b, after: a });
  }
  return out;
}

/**
 * ค่าที่ควรให้ปุ่ม "คัดลอกค่าเก่า" ก๊อป — ค่าก่อนแก้
 * 🚨 คืน **ค่าดิบตามที่เก็บ** ไม่ใช่ค่าที่ฟอร์แมตแล้ว — ผู้ใช้เอาไปวางกลับในช่องกรอก
 *    ถ้าก๊อป "—" หรือ "ใช่" ไปวาง จะกรอกกลับไม่ได้
 */
export function rawBefore(
  row: Pick<EditLogRow, "before">,
  key: string,
): string {
  const v = (row.before ?? {})[key];
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** D202 — ประวัติการแก้ไข (ตั้งค่า) โหลดทีละเท่านี้ · ใช้ทั้ง server (settings-data) และปุ่มโหลดเพิ่ม */
export const EDIT_HISTORY_STEP = 200;

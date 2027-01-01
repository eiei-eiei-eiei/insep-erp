/**
 * lib/accounting/billInfo — D243 ข้อความ "รายละเอียดบิล" + ชื่อบัญชีในรายการค้นบิล
 *
 * ใช้ร่วม 2 จอ: ค้นบิล (การ์ดรายละเอียด) และ statement ในแท็บบัญชี & เงินสด (ป๊อปอัพ) ⇒ สองจอพูดเหมือนกันเสมอ
 * ★ แสดงผลอย่างเดียว ไม่คำนวณยอดเงิน/ภาษีใหม่ — เลขทุกตัวคือค่าที่บันทึกไว้ในบิล
 */
import { num } from "./calc";
import { advanceStatusLabel } from "./advance";

const TRANSFER_TYPE = "โอนระหว่างบัญชี";

export type BillInfoTx = {
  type: string;
  transaction_date?: string | null;
  settled_on?: string | null;
  category?: string | null;
  account_name?: string | null;
  contact_name?: string | null;
  description?: string | null;
  advance_for_entity?: string | null;
  advance_status?: string | null;
  tax_invoice_no?: string | null;
  tax_invoice_date?: string | null;
  amount_after_discount?: number | string | null;
  vat_amount?: number | string | null;
  wht_amount?: number | string | null;
  net_amount?: number | string | null;
  transfer_id?: string | null;
};

export type BillInfoRow = { k: string; v: string; /** ข้อความยาว — กินเต็มแถว */ wide?: boolean };

/** หัวข้อในรายละเอียดบิล ตามลำดับที่แสดง · entityText ว่าง = มีกิจการเดียว ไม่ต้องบอก */
export function billInfoRows(
  tx: BillInfoTx,
  ctx: { money: (n: number) => string; date: (iso: string | null | undefined) => string; entityText?: string },
): BillInfoRow[] {
  const text = (s: string | null | undefined) => String(s ?? "").trim() || "-";
  const money = (n: number | string | null | undefined) => ctx.money(num(n as number | string));
  const rows: BillInfoRow[] = [{ k: "วันที่รายการ", v: ctx.date(tx.transaction_date) || "-" }];
  // D123 — บิลค้างที่ชำระแล้ว: statement เรียงตามวันชำระ ไม่ใช่วันที่รายการ ⇒ ต้องเห็นทั้งสองวัน
  if (tx.settled_on) rows.push({ k: "วันที่ชำระ", v: ctx.date(tx.settled_on) || "-" });
  if (ctx.entityText) rows.push({ k: "กิจการ", v: ctx.entityText });
  rows.push({ k: "ประเภท", v: tx.type });

  // โอนระหว่างบัญชี: ไม่มีคู่ค้า/ใบกำกับ/VAT (DB เก็บ 0 กับวันที่โอน) — โชว์ไปก็อ่านว่าเป็นบิลยอด 0
  if (tx.type === TRANSFER_TYPE) {
    rows.push(
      { k: "บัญชี", v: text(tx.account_name) },
      { k: "ยอดโอน", v: ctx.money(Math.abs(num(tx.net_amount as number | string))) },
      { k: "เลขที่โอน", v: text(tx.transfer_id) },
    );
  } else {
    rows.push({ k: "หมวดหมู่", v: text(tx.category) }, { k: "บัญชี", v: text(tx.account_name) }, { k: "คู่ค้า", v: text(tx.contact_name) });
    if (tx.advance_for_entity) {
      rows.push({ k: "สำรองจ่ายให้", v: `${tx.advance_for_entity} · ${advanceStatusLabel(tx.type, tx.advance_status) || "-"}` });
    }
    rows.push(
      { k: "ใบกำกับ", v: text(tx.tax_invoice_no) },
      { k: "วันที่ใบกำกับ", v: ctx.date(tx.tax_invoice_date) || "-" },
      { k: "ยอดก่อนหัก", v: money(tx.amount_after_discount) },
      { k: "VAT", v: money(tx.vat_amount) },
    );
    // มีหัก ณ ที่จ่ายเท่านั้น — ไม่บอกแล้ว ยอดก่อนหัก + VAT ไม่เท่ากับสุทธิ
    if (num(tx.wht_amount as number | string)) rows.push({ k: "หัก ณ ที่จ่าย", v: money(tx.wht_amount) });
    rows.push({ k: "สุทธิ", v: money(tx.net_amount) });
  }
  rows.push({ k: "รายละเอียด", v: text(tx.description), wide: true });
  return rows;
}

/**
 * การ์ดค้นบิลบนมือถือ — หัวการ์ด + บรรทัดบัญชี
 * · ไม่มีคู่ค้า (โอนเงิน · ยอดขายบาร์) = ใช้ชื่อบัญชีเป็นหัวการ์ดแทน "—" และไม่พิมพ์บัญชีซ้ำอีกบรรทัด
 */
export function billCardText(r: Pick<BillInfoTx, "contact_name" | "account_name">): { title: string; accountLine: string } {
  const contact = String(r.contact_name ?? "").trim();
  const account = String(r.account_name ?? "").trim();
  if (contact) return { title: contact, accountLine: account ? `บัญชี ${account}` : "" };
  return { title: account || "—", accountLine: "" };
}

const SHEET_HEAD = ["วันที่รายการ", "ประเภท", "คู่ค้า"];
const SHEET_MONEY = ["ยอดก่อนหัก", "VAT", "หัก ณ ที่จ่าย", "สุทธิ", "ยอดโอน"];
/**
 * แผ่นดูบิลบนมือถือ (D251) — หัวข้อชุดเดียวกับ `billInfoRows` แยกเป็น บรรทัดยอดเงิน / ข้อมูลอื่น
 * (คู่ค้า · ประเภท · วันที่ อยู่หัวแผ่นแล้ว · ช่องที่ไม่มีค่า "-" ไม่ขึ้น)
 */
export function billSheetRows(rows: readonly BillInfoRow[]): { money: BillInfoRow[]; info: BillInfoRow[] } {
  return {
    money: rows.filter((r) => SHEET_MONEY.includes(r.k)),
    info: rows.filter((r) => !SHEET_MONEY.includes(r.k) && !SHEET_HEAD.includes(r.k) && r.v !== "-"),
  };
}

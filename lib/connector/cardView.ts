/**
 * lib/connector/cardView — ข้อมูลและการตัดสินของ "การ์ดตรวจบิล" ใน Claude (MCP App · D141)
 *
 * ★ ไฟล์นี้ใช้ 2 ฝั่ง: server ประกอบ CardData · การ์ด (เบราว์เซอร์ใน Claude) ตัดสินปุ่ม/ข้อความ
 *   ⇒ ห้าม import ของฝั่ง server (supabase, server-only) และห้ามคิดเงิน — ตัวเลขทุกตัวมาจาก server
 * ★ ประโยคบนการ์ดตัดสินที่นี่ (มีเทสคุม) ไม่ใช่ในตัวการ์ด (D84/D91)
 */
import type { BillDraft, Computed, Mismatch } from "./bill";
import type { NewName } from "./jobs";

/** คู่ค้าของบิล: มีในทะเบียน · ใหม่ (จะเพิ่มตอนบันทึก) · ไม่ผูก */
export type CardContact =
  | { kind: "existing"; contact_id: string; name: string; tax_id: string | null }
  | { kind: "new"; name: string; tax_id: string | null; branch: string | null; address: string | null }
  | { kind: "none" };

/** ข้อมูลที่ preview_bill / recalc_bill ส่งให้การ์ด (structuredContent) */
export type CardData = {
  v: 1;
  /** รหัสประจำการ์ด (D239) — ออกตอน preview_bill เท่านั้น · บันทึกได้ใบเดียวต่อรหัส · recalc ไม่ส่งมา การ์ดเก็บของเดิม */
  key?: string;
  tenant_slug: string;
  tenant_name: string;
  /** ค่าปัจจุบันของบิล (+ ธงยืนยันว่าไม่ซ้ำ ที่ save_bill รับ) */
  draft: BillDraft & { confirm_not_duplicate?: boolean };
  /** กิจการทั้งหมดที่ผู้ใช้เห็น — การ์ดโชว์ตัวเลือกเมื่อมีมากกว่า 1 */
  entities: { entity_id: string; name: string; is_vat: boolean }[];
  /** หมวดที่เสนอให้กด (ตัวที่เลือกอยู่ + ที่คู่ค้าเจ้านี้เคยใช้ · สูงสุด CATEGORY_CHIPS) */
  category_chips: string[];
  /** หมวดทั้งหมดของประเภทนี้ (ปุ่ม อื่น ๆ กางในการ์ด ไม่ต้องย้อนไปแชท) */
  categories_all: string[];
  /** บัญชีเงินของกิจการที่เลือก */
  accounts: string[];
  /** งานที่เคยใช้ (งานของคู่ค้าเจ้านี้ก่อน · jobs.rankJobs) */
  jobs: string[];
  /** กิจการนี้เคยใช้งาน ⇒ ทุกแถวต้องเลือกงาน หรือ ไม่ระบุงาน */
  jobs_required: boolean;
  /** หมวดสินค้าที่เคยใช้ (รายแถว · item_category · ไม่บังคับ · รอบ 5) */
  item_categories: string[];
  contact: CardContact;
  /** มี VAT จริงไหม (บิลมี VAT และกิจการจด VAT) */
  vat_effective: boolean;
  computed: Computed | null;
  mismatch: Mismatch | null;
  used_bill_amounts: boolean;
  /** error ที่ไม่ใช่เรื่องยอดไม่ตรง (เช่น ยังไม่เลือกบัญชี) */
  errors: string[];
  warnings: string[];
  possible_duplicates: { tx_id: string; transaction_date: string; net_amount: number; tax_invoice_no: string | null }[];
  /** D174 — หมวดสินค้า/งานในบิลที่ยังไม่เคยใช้ (jobs.newNames) · การ์ดโชว์ป้าย ใหม่ + ปุ่มใช้ชื่อเดิม */
  new_names: NewName[];
};

export const CATEGORY_CHIPS = 3;
/** การ์ดย่อโชว์รายการได้เท่านี้แถว ที่เหลือบอกจำนวน (ข้อจำกัดการ์ดในแชท: ห้ามเลื่อนในตัว) */
export const INLINE_ITEMS = 3;

/**
 * หมวดที่เสนอเป็นปุ่ม — ตัวที่เลือกอยู่ก่อน แล้วตามด้วยหมวดที่คู่ค้าเจ้านี้เคยใช้ (ใหม่สุดก่อน)
 * 🚨 เฉพาะหมวดที่มีอยู่ในผังบัญชีจริง (save_bill ปฏิเสธหมวดนอกผังอยู่แล้ว — โชว์ไปก็กดแล้วล้ม)
 */
export function categoryChips(current: string, history: string[], all: readonly string[]): string[] {
  const ok = new Set(all);
  const out: string[] = [];
  for (const c of [current, ...history].map((x) => String(x ?? "").trim())) {
    if (c && ok.has(c) && !out.includes(c)) out.push(c);
    if (out.length >= CATEGORY_CHIPS) break;
  }
  return out;
}

const baht = (n: number) =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type PrimaryKind = "save" | "confirm_dup" | "switch_mode" | "use_bill_amounts" | "ask_claude" | "fix";

export type Primary = {
  kind: PrimaryKind;
  label: string;
  /** บรรทัดอธิบายใต้ปุ่ม (ทุกครั้งที่ปุ่มไม่ใช่ "บันทึก" ต้องบอกว่าทำไม · D83) */
  hint: string;
  /** ข้อความที่ส่งเข้าแชทเมื่อกด (เฉพาะ ask_claude) */
  message?: string;
};

/**
 * ปุ่มหลักของการ์ด — 3 ขั้นของยอดไม่ตรง (สลับโหมด → ยอดตามบิล ≤ 1 บาท → ให้ Claude อ่านใหม่) + ด่านอื่น
 * 🚨 ลำดับสำคัญ: ด่านที่ยังเลือกไม่ครบมาก่อนเรื่องยอด (ยอดอาจเปลี่ยนเมื่อเลือกกิจการ) · บิลซ้ำมาหลังสุด
 */
export function primaryAction(d: CardData): Primary {
  if (d.errors.length) {
    return { kind: "fix", label: "บันทึก", hint: d.errors[0] };
  }
  const m = d.mismatch;
  if (m && !d.used_bill_amounts) {
    if (m.altPriceMode) {
      const to = m.altPriceMode === "in" ? "รวม VAT" : "ไม่รวม VAT";
      return {
        kind: "switch_mode",
        label: `นับราคาเป็น${to}`,
        hint: `คิดได้ ${baht(m.computed)} บนบิล ${baht(m.onBill)} — ถ้าราคาบนบิลเป็นราคา${to} จะตรงพอดี`,
      };
    }
    if (m.split) {
      return m.canUseBillAmounts
        ? {
            kind: "use_bill_amounts",
            label: "ใช้ VAT ตามบิล",
            hint: `ยอดรวมตรงบิล แต่ VAT บนบิล ${baht(m.split.billVat)} ระบบคิดได้ ${baht(m.split.computedVat)} — ผู้ขายปัดเศษคนละวิธี กดเพื่อบันทึกตามใบกำกับ`,
          }
        : {
            kind: "ask_claude",
            label: "ให้ Claude อ่าน VAT ใหม่",
            hint: `VAT บนบิล ${baht(m.split.billVat)} ต่างจากที่คิดได้ ${baht(m.split.computedVat)} เกินเรื่องปัดเศษ`,
            message: "ยอดก่อน VAT / VAT ที่อ่านจากบิลไม่ตรงกับที่ระบบคิด ช่วยอ่านตัวเลขบนบิลใหม่อีกครั้ง",
          };
    }
    if (m.canUseBillAmounts) {
      // บิลมี VAT ต้องมียอดก่อน VAT + VAT ที่อ่านจากบิล — ไม่มีให้ Claude อ่านเพิ่ม (การ์ดไม่เดาตัวเลข)
      if (d.vat_effective && (d.draft.bill_before_vat == null || d.draft.bill_vat == null)) {
        return {
          kind: "ask_claude",
          label: "ให้ Claude อ่านยอดก่อน VAT",
          hint: `ต่าง ${baht(Math.abs(m.diff))} มักเกิดจากผู้ขายปัดเศษ — ต้องใช้ยอดก่อน VAT และ VAT ที่พิมพ์บนบิล`,
          message: "อ่านยอดก่อน VAT และ VAT ที่พิมพ์บนบิลนี้ แล้วเปิดการ์ดใหม่พร้อม bill_before_vat และ bill_vat",
        };
      }
      return {
        kind: "use_bill_amounts",
        label: "ใช้ยอดตามบิล",
        hint: `คิดได้ ${baht(m.computed)} บนบิล ${baht(m.onBill)} ต่าง ${baht(Math.abs(m.diff))} — มักเกิดจากผู้ขายปัดเศษคนละวิธี`,
      };
    }
    const n = m.suspectLines.length;
    return {
      kind: "ask_claude",
      label: "ให้ Claude อ่านใหม่",
      hint: `ไม่ตรงบิล ต่าง ${baht(Math.abs(m.diff))}${n ? ` — เช็คแถวที่ไฮไลต์ (${n} แถว)` : ""} หรือแก้รายการเอง`,
      message: "ยอดไม่ตรงกับบิล ช่วยอ่านรายการ จำนวน และราคาบนบิลใหม่อีกครั้ง",
    };
  }
  if (d.possible_duplicates.length && !d.draft.confirm_not_duplicate) {
    const x = d.possible_duplicates[0];
    return {
      kind: "confirm_dup",
      label: "เป็นบิลใหม่ บันทึกเลย",
      hint: `มีบิลหน้าตาเหมือนกันแล้ว ${x.tx_id} (${x.transaction_date} · ${baht(x.net_amount)}) — กดเฉพาะเมื่อแน่ใจว่าไม่ซ้ำ`,
    };
  }
  return { kind: "save", label: "บันทึก", hint: "" };
}

/**
 * บรรทัดสถานะใต้ยอดรวม (รอบ 8 ย้ายมาจากตัวการ์ด เพื่อให้มีเทสคุม)
 * ok = สีเขียว · false = สีแดง · null = ยังคิดไม่ได้
 */
export function totalStatus(d: CardData): { ok: boolean; text: string } | null {
  const m = d.mismatch;
  if (m?.split) {
    return d.used_bill_amounts
      ? { ok: true, text: `ใช้ VAT ตามบิล ${baht(m.split.billVat)} (ระบบคิดได้ ${baht(m.split.computedVat)}) · ยอดรวม ${baht(m.onBill)} ตรงบิล` }
      : { ok: false, text: `ยอดรวมตรงบิล แต่ VAT ไม่ตรง — บนบิล ${baht(m.split.billVat)} คิดได้ ${baht(m.split.computedVat)}` };
  }
  if (d.used_bill_amounts && m) return { ok: true, text: `ใช้ยอดตามบิล ${baht(m.onBill)} (ระบบคิดได้ ${baht(m.computed)})` };
  if (m) return { ok: false, text: `ไม่ตรงบิล — คิดได้ ${baht(m.computed)} บนบิล ${baht(m.onBill)}` };
  if (d.computed) return { ok: true, text: `ตรงกับยอดบนบิล ${baht(d.draft.total_on_bill)}` };
  return null;
}

/**
 * บรรทัดส่วนลดท้ายบิล (รอบ 8) — ฐานเดียวกับราคาที่กรอก (โหมดรวม VAT = ส่วนลดรวม VAT)
 * 🚨 แสดงค่าที่ Claude ส่งมาตรง ๆ ไม่คิดเงินในการ์ด · ไม่มีส่วนลด = ไม่มีบรรทัด
 */
export function billDiscountLine(d: CardData): { label: string; amount: number } | null {
  const x = Number(d.draft.bill_discount) || 0;
  if (!(x > 0)) return null;
  const basis = d.vat_effective ? (d.draft.price_mode === "in" ? " (รวม VAT)" : " (ก่อน VAT)") : "";
  return { label: `ส่วนลดท้ายบิล${basis}`, amount: x };
}

/**
 * D207 — ฐานราคาของรายการในการ์ด
 * 🪤 เดิมเขียน "ราคา(ไม่)รวม VAT" ตาม price_mode ทุกบิล — บิลไม่มี VAT ที่ Claude ส่ง "in" มาเลยขึ้น "ราคารวม VAT"
 *    ทั้งที่ VAT = 0 (คนอ่านเข้าใจผิด) · ไม่มี VAT จริง (vat_effective = false) ต้องบอกตรง ๆ ว่า "ไม่มี VAT"
 */
export function priceBasisLabel(d: Pick<CardData, "vat_effective" | "draft">): string {
  if (!d.vat_effective) return "ไม่มี VAT";
  return d.draft.price_mode === "in" ? "ราคารวม VAT" : "ราคาไม่รวม VAT (VAT บวกเพิ่ม)";
}

/** แถวที่ต้องไฮไลต์ในรายการ (ขั้น 3) */
export function suspectSet(d: CardData): Set<number> {
  return new Set(d.mismatch && !d.mismatch.altPriceMode && !d.mismatch.canUseBillAmounts ? d.mismatch.suspectLines : []);
}

/** คำเตือนตอนกด "แก้ยอดบนบิล" — ต้องแก้ตามกระดาษ ไม่ใช่แก้ให้ตรง (ผู้ใช้ตัดสิน D141) */
export const EDIT_TOTAL_WARN =
  "แก้ช่องนี้เฉพาะเมื่อ Claude อ่านยอดรวมบนบิลผิด — ใส่ตัวเลขที่พิมพ์บนกระดาษเท่านั้น ห้ามใส่ยอดที่ทำให้ตรงกับที่ระบบคิด";

/** ข้อความที่การ์ดบอก Claude หลังบันทึกสำเร็จ (กัน Claude เรียก save_bill ซ้ำ) */
export function savedContextText(txId: string, contact?: SavedContact | null): string {
  const c = contact ? ` · ${savedContactText(contact)}` : "";
  return `ผู้ใช้กดบันทึกบิลในการ์ดแล้ว เลขที่ ${txId}${c} — ไม่ต้องเรียก save_bill ซ้ำ`;
}

/**
 * คู่ค้าของบิลที่บันทึกแล้ว (รอบ 7)
 * · added = เพิ่มคู่ค้าใหม่เข้าทะเบียนตอนกดบันทึกใบนี้
 * · linked = การ์ดเปิดมาเป็น "คู่ค้าใหม่" แต่ตอนกดบันทึกมีในทะเบียนแล้ว (เช่น เพิ่งบันทึกบิลอื่นของร้านเดียวกัน) ⇒ ผูกตัวเดิม
 */
export type SavedContact = { contact_id: string; name: string; status: "added" | "linked" };

export function savedContactText(c: SavedContact): string {
  return c.status === "added"
    ? `เพิ่มคู่ค้าใหม่ ${c.contact_id} ${c.name}`
    : `ใช้คู่ค้าเดิม ${c.contact_id} ${c.name} (มีในทะเบียนแล้ว ไม่เพิ่มซ้ำ)`;
}

/** บรรทัดในกล่องคู่ค้าใหม่ — ส่งหลายบิลของร้านเดียวกันพร้อมกันได้ ไม่ต้องแยกรอบ */
export const NEW_CONTACT_SHARED_NOTE = "ถ้าบันทึกบิลอื่นของคู่ค้านี้ไปก่อน ใบนี้จะผูกกับคู่ค้าเดิมให้เอง ไม่เพิ่มซ้ำ";

// ── การ์ดตรวจคู่ค้าใหม่ (add_contact · D141 รอบ 4) ───────────────────────────────
/**
 * ผู้ใช้ขอ: เพิ่มคู่ค้าใหม่ต้องมีการ์ดให้รีเช็คก่อน (รอบ 3 Claude เพิ่มผ่าน edit_bill ทันทีโดยไม่มีอะไรให้ดู)
 * ★ ใช้การ์ดชุดเดียวกับการ์ดบิล — แยกด้วย kind
 */
export type ContactCardData = {
  v: 1;
  kind: "contact";
  tenant_slug: string;
  tenant_name: string;
  /** ค่าที่กรอกอยู่ (แก้ในการ์ดได้) */
  input: { name: string; tax_id?: string; branch?: string; address?: string; type: "รายจ่าย" | "รายรับ" };
  /** แถวที่จะเพิ่ม (ผ่านการตรวจแล้ว) · null = ยังไม่ผ่าน */
  row: { name: string; tax_id: string | null; branch: string | null; address: string | null; contact_type: string } | null;
  /** มีในทะเบียนแล้ว (เลขภาษี+สาขาตรง) ⇒ ใช้ตัวเดิม ไม่เพิ่มซ้ำ */
  existing: { contact_id: string; name: string; tax_id: string | null; branch: string | null } | null;
  error: string | null;
  /** บิลที่จะผูกหลังเพิ่ม (เฉพาะบิลที่บันทึกผ่าน Claude) */
  link: { tx_id: string; summary: string; error: string | null } | null;
};

export type AnyCard = CardData | ContactCardData;
export const isContactCard = (d: unknown): d is ContactCardData =>
  Boolean(d && typeof d === "object" && (d as { kind?: string }).kind === "contact");

export type ContactPrimary = { kind: "create" | "use_existing" | "fix"; label: string; hint: string };

/** ปุ่มหลักของการ์ดคู่ค้า — ทุกครั้งที่ไม่ใช่ปุ่มเพิ่ม ต้องบอกเหตุผล (D83) */
export function contactPrimary(d: ContactCardData): ContactPrimary {
  const linkBad = d.link?.error;
  if (d.error || (!d.row && !d.existing)) return { kind: "fix", label: "เพิ่มคู่ค้า", hint: d.error ?? "กรอกข้อมูลคู่ค้าให้ครบ" };
  if (linkBad) return { kind: "fix", label: "เพิ่มคู่ค้า", hint: linkBad };
  const tail = d.link ? ` แล้วผูกกับบิล ${d.link.tx_id}` : "";
  if (d.existing) {
    return {
      kind: "use_existing",
      label: d.link ? "ผูกกับคู่ค้าเดิม" : "ใช้คู่ค้าเดิม",
      hint: `มีในทะเบียนแล้ว ${d.existing.contact_id} ${d.existing.name} — ไม่เพิ่มซ้ำ${tail}`,
    };
  }
  return { kind: "create", label: d.link ? "เพิ่มและผูกกับบิล" : "เพิ่มคู่ค้า", hint: "" };
}

/** ข้อความบอก Claude หลังเพิ่ม/ผูกคู่ค้าจากการ์ด */
export function contactDoneText(contactId: string, created: boolean, linkedTx: string | null): string {
  return `ผู้ใช้กด${created ? "เพิ่มคู่ค้า" : "ใช้คู่ค้าเดิม"} ${contactId} ในการ์ดแล้ว${linkedTx ? ` และผูกกับบิล ${linkedTx} แล้ว` : ""} — ไม่ต้องทำซ้ำ`;
}

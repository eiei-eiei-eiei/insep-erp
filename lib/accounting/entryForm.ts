/**
 * กติกาของฟอร์มบันทึกบิล (บัญชี) ที่ไม่ใช่สูตรเงิน แต่กระทบข้อมูลที่ลงรายงานภาษี (D114)
 * แยกมาไว้ใน lib เพื่อให้มีเทสคุม — ตัดสินในคอมโพเนนต์แล้วแก้ข้างเดียวไม่มีอะไรฟ้อง
 */

/**
 * วันที่ใบกำกับ เมื่อผู้ใช้แก้ "เลขที่ใบกำกับภาษี" (ทำแบบเดียวกับติ๊ก VAT อัตโนมัติ)
 * · ลบเลขจนว่าง  → วันที่ว่าง (ไม่มีใบกำกับ = ไม่มีวันที่ใบกำกับ)
 *   🪤 ปล่อยค้าง = บิลที่ไม่มีใบกำกับถูกบันทึก tax_invoice_date ของใบก่อนติดไป
 * · มีเลข + วันที่ยังว่าง → ใช้วันที่รายการ
 * · มีเลข + มีวันที่อยู่แล้ว → คงไว้ (ผู้ใช้อาจแก้เป็นวันบนใบจริงไว้แล้ว ห้ามเขียนทับระหว่างพิมพ์)
 */
export function taxDateOnNoChange(newNo: string, curDate: string, txDate: string): string {
  if (newNo.trim() === "") return "";
  return curDate || txDate;
}

/**
 * วันที่ใบกำกับ เมื่อผู้ใช้แก้ "วันที่รายการ"
 * ★ เดินตามเฉพาะตอนที่ยังเท่ากับวันที่รายการเดิม (= ยังเป็นค่าที่ระบบเติมให้)
 *   ถ้าผู้ใช้แก้เป็นวันอื่นไว้แล้ว ถือว่าเป็นวันบนใบจริง ไม่แตะ
 */
export function taxDateOnTxDateChange(no: string, curDate: string, oldTx: string, newTx: string): string {
  if (no.trim() !== "" && curDate === oldTx) return newTx;
  return curDate;
}

/**
 * เปิดฟอร์มแล้วควรเปลี่ยนวันที่รายการที่ค้างในร่างเป็นวันนี้ไหม
 * · ร่างมาจากวันอื่น + ไม่มีบิลที่ยังไม่บันทึกค้างอยู่ → ใช่ (วันที่ที่คงไว้หลังบันทึกมีไว้คีย์ต่อเนื่อง
 *   ในรอบเดียวกัน — วันรุ่งขึ้นเปิดมาแล้วยังเป็นวันเมื่อวาน = บิลลงวันผิดเงียบ ๆ)
 * · มีบิลค้างกรอกอยู่ → ไม่ (ผู้ใช้อาจตั้งใจลงย้อนหลัง และยังไม่ได้บันทึก)
 * · ร่างเก่าที่ไม่มี savedOn → ถือว่าวันอื่น
 */
export function shouldRefreshDraftDate(savedOn: string | undefined, today: string, hasUnsaved: boolean): boolean {
  return savedOn !== today && !hasUnsaved;
}

/**
 * D117 — กด Enter ในแถวรายการสินค้า = เพิ่มรายการใหม่ (Ctrl/⌘+Enter = บันทึกบิล จับที่ระดับฟอร์ม)
 * · ทุกช่องในแถว รวมช่องชื่อที่มีรายการแนะนำ (เดิมยกเว้นช่อง datalist → Enter ในช่องชื่อไม่ทำอะไรเลย)
 * · Shift+Enter ไม่เพิ่ม (เผื่อคนกดค้างผิด) · ระหว่างพิมพ์ด้วย IME (isComposing) ไม่เพิ่ม
 * · นอกแถวรายการ (ปุ่มโหมด VAT · ช่องในการ์ดสรุป) ไม่เพิ่ม
 */
export function isAddRowKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing?: boolean; inItemRow: boolean }): boolean {
  return e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing && e.inItemRow;
}

/** คำกำกับคีย์ลัดใต้ตารางรายการ — เฉพาะฟอร์มบันทึก (ฟอร์มแก้บิลไม่มีคีย์ลัดนี้ ห้ามบอก) */
export const ITEM_KEYS_HINT = "Enter ในแถวรายการ = เพิ่มรายการใหม่ · Ctrl+Enter = บันทึกบิล";

/**
 * บิล **รายจ่าย** ที่ผู้ขายในทะเบียนคู่ค้า "ไม่มีเลขประจำตัวผู้เสียภาษี" → ติ๊ก VAT ไม่ได้ (D173)
 * ผู้ขายที่ไม่มีเลขผู้เสียภาษีออกใบกำกับภาษีไม่ได้ ⇒ ไม่มีภาษีซื้อให้ขอคืน
 *
 * 🚨 เฉพาะรายจ่าย — ฝั่ง **รายรับ** ห้ามใช้กติกานี้: ขายให้บุคคลทั่วไปที่ไม่มีเลขภาษี
 *    กิจการที่จด VAT ก็ยังต้องเก็บ VAT และนำส่ง (ปิดช่อง = ภาษีขายหายจาก ภพ.30)
 * 🪤 ชื่อที่พิมพ์เองและไม่อยู่ในทะเบียน = ไม่รู้ ⇒ ไม่บล็อก (ไม่รู้ ≠ ไม่มี)
 * 🪤 ชื่อเดียวกันหลายสาขา: บล็อกเมื่อ **ทุกแถว** ไม่มีเลข (มีสักแถวที่มีเลข = ปล่อย)
 */
export function sellerHasNoTaxId(
  type: string,
  contactName: string,
  contacts: { name: string; tax_id?: string | null }[],
): boolean {
  if (type !== "รายจ่าย") return false;
  const name = contactName.trim();
  if (!name) return false;
  const hits = contacts.filter((c) => c.name.trim() === name);
  return hits.length > 0 && hits.every((c) => !(c.tax_id ?? "").trim());
}

export const NO_TAX_ID_VAT_REASON =
  "คู่ค้ารายนี้ไม่มีเลขประจำตัวผู้เสียภาษี จึงออกใบกำกับภาษีไม่ได้ — ถ้ามีเลขจริง ให้แก้ที่ ตั้งค่า → คู่ค้า";


// ── หน้าบันทึกบนมือถือ (D251) ─────────────────────────────────────────

/** วันที่ + n วัน (ISO) — ชิป "เมื่อวาน" และวันครบกำหนด 7/15/30 วัน */
export function addDaysISO(iso: string, n: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) ? "" : new Date(t + n * 86_400_000).toISOString().slice(0, 10);
}

/** รายรับกับรายจ่ายเป็นคนละฝั่ง (หมวด/บัญชีคนละชุด) · สำรองจ่ายใช้หมวดฝั่งจ่าย · อย่างอื่นไม่ใช่บิลที่เอามาเทียบได้ */
const sideOf = (type: string) => (type === "รายรับ" ? "in" : type === "รายจ่าย" || type === "สำรองจ่าย" ? "out" : null);

/**
 * สิ่งที่ยังขาดก่อนบันทึก (บอกบนแถบล่าง + ปุ่มบันทึกเทา · D83) — เงื่อนไขชุดเดียวกับ `validate()` ใน useEntry
 * · รายรับไม่บังคับบัญชี · ใบเช็คราคาบังคับแค่รายการ
 */
export function entryLacks(p: {
  entity: boolean; type: string; advanceFor: boolean; category: boolean; account: boolean; unpaid: boolean; hasItems: boolean;
}): string[] {
  if (!p.entity) return ["กิจการ"];
  if (p.type === "เช็คราคา") return p.hasItems ? [] : ["ชื่อรายการ"];
  return [
    p.type === "สำรองจ่าย" && !p.advanceFor ? "กิจการที่จ่ายแทน" : "",
    p.category ? "" : "หมวดหมู่",
    p.type === "รายรับ" || p.unpaid || p.account ? "" : "บัญชี",
    p.hasItems ? "" : "รายการ",
  ].filter(Boolean);
}

/** บรรทัดใต้ยอดบนแถบล่าง: ยังขาดอะไร → ไม่ขาด = ที่มาของยอด */
export function entryDockText(p: { lacks: string[]; type: string; count: number; vat: string; wht: string; hasVat: boolean; hasWht: boolean }): string {
  if (p.lacks.length) return `ยังขาด ${p.lacks.join(" · ")}`;
  if (p.type === "เช็คราคา") return `${p.count} รายการ`;
  const parts = [p.hasVat ? `VAT ${p.vat}` : "", p.hasWht ? `หัก ${p.wht}` : ""].filter(Boolean);
  return [...(parts.length ? parts : [`${p.count} รายการ`]), "แตะดูที่มา"].join(" · ");
}

type PastBill = { type: string; items: { itemName: string; itemCategory: string; itemJob: string; exVat: number; inVat: number }[] };
/** ของที่เคยซื้อ/ขายกับคู่ค้ารายนี้ (บิลเรียงใหม่ → เก่า) — ชื่อละ 1 ตัว ราคาของครั้งล่าสุด · ตัดชื่อที่อยู่ในบิลแล้ว */
export function pastItems<T extends PastBill>(bills: readonly T[], type: string, have: readonly string[]): T["items"][number][] {
  const pc = type === "เช็คราคา";
  const seen = new Set(have.map((n) => n.trim()));
  const out: T["items"][number][] = [];
  for (const b of bills) {
    // ราคาที่ร้านแค่เสนอ (เช็คราคา) ไม่ใช่ราคาที่เคยซื้อ — นับเฉพาะตอนกำลังเช็คราคาอยู่
    if (pc ? b.type === "รายรับ" : sideOf(b.type) !== sideOf(type)) continue;
    for (const it of b.items) {
      const name = it.itemName.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(it);
    }
  }
  return out;
}

export type FillField = "category" | "account" | "vat" | "wht";
export type LastBillFill = { date: string; category?: string; accountName?: string; hasVat?: boolean; whtRate?: number };
/**
 * เลือกคู่ค้าแล้วเติม หมวด/บัญชี/VAT/หัก ณ ที่จ่าย จากบิลล่าสุดของเขา (มือถือเท่านั้น · D251)
 * · ไม่เติมรายการและยอด (เจ้าของสั่ง) · `skip` = ช่องที่ผู้ใช้เลือกเองในบิลนี้แล้ว ห้ามทับ
 * · บัญชี: บิลล่าสุดประเภทเดียวกันที่มีบัญชี (บิลค้างไม่มี) และบัญชีนั้นยังเลือกได้อยู่
 */
export function fillFromLastBill(
  bills: readonly { type: string; date: string; category: string; accountName: string; vatAmount: number; whtRate: number }[],
  o: { type: string; accounts: readonly string[]; vatAllowed: boolean; skip: readonly FillField[] },
): LastBillFill | null {
  const side = sideOf(o.type);
  const last = side && bills.find((b) => sideOf(b.type) === side);
  if (!last) return null;
  const free = (f: FillField) => !o.skip.includes(f);
  const fill: LastBillFill = { date: last.date };
  if (free("category") && last.category) fill.category = last.category;
  const acc = bills.find((b) => b.type === o.type && b.accountName && o.accounts.includes(b.accountName));
  if (free("account") && acc) fill.accountName = acc.accountName;
  if (free("vat")) fill.hasVat = o.vatAllowed && last.vatAmount > 0;
  if (free("wht")) fill.whtRate = last.whtRate > 0 ? last.whtRate : 0;
  return Object.keys(fill).length > 1 ? fill : null;
}

/** "เติม หมวดหมู่ · บัญชี · VAT 7% จากบิลล่าสุด 12/12/2569" — บอกเฉพาะของที่เติมจริง · null = ไม่มีอะไรให้บอก */
export function fillText(f: LastBillFill, date: string): string | null {
  const parts = [f.category && "หมวดหมู่", f.accountName && "บัญชี", f.hasVat && "VAT 7%", f.whtRate && `หัก ณ ที่จ่าย ${f.whtRate}%`].filter(Boolean);
  return parts.length ? `เติม ${parts.join(" · ")} จากบิลล่าสุด ${date} แล้ว` : null;
}

export const ENTRY_READONLY_TEXT = "หน้านี้ใช้บันทึกบิล — บทบาทของคุณดูข้อมูลได้อย่างเดียว ดูบิลได้ที่หน้า ค้นบิล";

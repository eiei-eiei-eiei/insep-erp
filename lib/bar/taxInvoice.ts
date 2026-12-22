/**
 * lib/bar/taxInvoice — ใบกำกับภาษีเต็มรูปของบาร์ (golden **B31** · D224 · "เฟส F2" ของ D96)
 *
 * ── ⚖️ ไฟล์นี้คือ "ที่เดียว" ของกติกาที่เจ้าของสั่งให้ใช้ไปก่อน แล้วผู้ทำบัญชียืนยันทีหลัง ──
 *   Q1 ผู้ซื้อต้องมีครบ 4 ช่องเสมอ (สาขาเลือก "ไม่ระบุ" ได้) · ราคาบรรทัดรวม VAT ถอดท้ายใบ (B11)
 *   Q3 ใบย้อนหลังลงวันที่ = วันขายของบิล · เดือนที่ยื่น ภพ.30 แล้ว = เตือน ไม่บล็อก
 *   Q4 เลขผู้เสียภาษีตรวจแค่ 13 หลักตัวเลข (ไม่ตรวจ checksum)
 *   Q6 ข้อความ "ออกแทน…" / "ถูกแทนด้วย…"
 * 🚨 ฝาแฝด SQL อยู่ใน migration 0132 (`fn_bar_issue_tax_invoice` + CHECK `bar_tax_invoice_buyer_check`)
 *    `taxInvoice.test.ts` อ่านซอร์ส SQL มาเทียบ regex/ช่องบังคับ — แก้ข้างเดียว = เทสแดง
 *    ผู้ทำบัญชีตอบต่าง ⇒ แก้ที่นี่ + migration ใหม่ ไม่ต้องไล่ทั้งโมดูล (GOLIVE_CHECKLIST D224)
 *
 * ── ทำไมแช่ข้อมูลผู้ซื้อ ──────────────────────────────────────────────────────
 * ใบกำกับภาษีที่ออกไปแล้วอยู่ในมือลูกค้า · แก้/ลบลูกค้าบาร์ทีหลัง (PDPA ลบได้) ใบพิมพ์ซ้ำต้องไม่เปลี่ยน
 * ⇒ ใบอ่านจาก `bar_tax_invoice` เท่านั้น ห้ามอ่าน `bar_customer` สด (ต่างจากบล็อกลูกค้าบนสลิปเดิม)
 */
import { missingText, type FieldCheck } from "../shared/forms";
import { branchToSave, type BranchMode } from "../shared/taxCustomer";
import { vatFromGross, type VatSplit } from "./vat";

/** Q4 — 13 หลักตัวเลขล้วน · 🚨 ฝาแฝด SQL: `'^[0-9]{13}$'` (เทสเทียบซอร์ส) */
export const TAX_ID_PATTERN = "^[0-9]{13}$";
const TAX_ID_RE = new RegExp(TAX_ID_PATTERN);

/** สาขาที่บันทึกได้: '' (ไม่ระบุ · D223) · 'สำนักงานใหญ่' · เลข 5 หลัก — ฝาแฝด SQL `'^[0-9]{5}$'` */
export const BRANCH_HQ = "สำนักงานใหญ่";
export const BRANCH_NO_PATTERN = "^[0-9]{5}$";
const BRANCH_NO_RE = new RegExp(BRANCH_NO_PATTERN);

/** ผู้ซื้อในรูปที่เก็บจริง (แช่ลง `bar_tax_invoice`) */
export type TaxBuyer = {
  name: string;
  address: string;
  taxId: string;
  /** '' = ไม่ระบุ · 'สำนักงานใหญ่' · '00012' */
  branch: string;
};

/** ช่องของป๊อปอัพ — สาขาเป็น 3 ทาง (D223 · `BranchRadios`) */
export type TaxBuyerForm = {
  name: string;
  address: string;
  taxId: string;
  branchMode: BranchMode;
  branchNumber: string;
};

/** ตัดขีด/ช่องว่างที่คนชอบพิมพ์ (0-1055-58123-45-6) — ไม่เดาอย่างอื่น */
export function normalizeTaxId(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/[\s-]/g, "");
}

/** ผู้ซื้อที่จะส่งให้ server (trim + สาขาตามกติกา D223) */
export function buyerFromForm(f: TaxBuyerForm): TaxBuyer {
  return {
    name: f.name.trim(),
    address: f.address.trim(),
    taxId: normalizeTaxId(f.taxId),
    branch: branchToSave({ noTaxId: false, branchMode: f.branchMode, branchNumber: f.branchNumber.trim() }),
  };
}

/** สาขาที่บันทึกแล้วถูกรูปไหม */
export function isValidBranch(branch: string): boolean {
  return branch === "" || branch === BRANCH_HQ || BRANCH_NO_RE.test(branch);
}

/**
 * Q1 — ช่องที่ยังขาด (ลำดับ = ลำดับบนจอ) · ใช้ทำข้อความใต้ปุ่มเทา (D83)
 * 🪤 สาขา "สาขาที่" ต้องกรอกเลข 1-5 หลัก — ตรวจ **ค่าที่พิมพ์** ไม่ใช่ค่าหลัง pad (บทเรียนใน taxCustomer)
 */
export function buyerChecks(f: TaxBuyerForm): FieldCheck[] {
  return [
    { label: "ชื่อผู้ซื้อ", ok: f.name.trim() !== "" },
    { label: "ที่อยู่", ok: f.address.trim() !== "" },
    { label: "เลขผู้เสียภาษี 13 หลัก", ok: TAX_ID_RE.test(normalizeTaxId(f.taxId)) },
    { label: "เลขสาขา", ok: f.branchMode !== "branch" || /^\d{1,5}$/.test(f.branchNumber.trim()) },
  ];
}

/** ข้อความใต้ปุ่มยืนยัน — null = ครบ */
export function buyerMissingText(f: TaxBuyerForm): string | null {
  return missingText(buyerChecks(f), "ข้อมูลผู้ซื้อยังไม่ครบ");
}

/**
 * ตรวจผู้ซื้อในรูปที่เก็บ (ฝั่ง server ก่อนเรียก RPC · ฝาแฝดของด่านใน SQL)
 * @returns ข้อความไทย หรือ null = ผ่าน
 */
export function buyerError(b: TaxBuyer): string | null {
  if (!b.name.trim()) return "ต้องกรอกชื่อผู้ซื้อ";
  if (!b.address.trim()) return "ต้องกรอกที่อยู่ผู้ซื้อ";
  if (!TAX_ID_RE.test(b.taxId)) return "เลขผู้เสียภาษีของผู้ซื้อต้องเป็นตัวเลข 13 หลัก";
  if (!isValidBranch(b.branch)) return "สาขาของผู้ซื้อไม่ถูกต้อง — เลือก สำนักงานใหญ่ · สาขาที่ (ตัวเลข) · หรือ ไม่ระบุ";
  return null;
}

/** Q3 — วันที่บนใบ = วันขายของบิลเสมอ (ไม่มีช่องให้เลือก) · ฝาแฝด SQL: `issue_date := v_sale.business_date` */
export function issueDateOf(sale: { businessDate: string | null }): string | null {
  return sale.businessDate;
}

/** ยอดบนใบ — ถอดจากยอดสุทธิของบิล (B11 · สูตรเดียวกับสลิปและ `fn_bar_post_day`) */
export function taxInvoiceAmounts(grandTotal: number): VatSplit {
  return vatFromGross(grandTotal);
}

// ── ปุ่ม: ออกได้ไหม / ยกเลิกได้ไหม — เหตุผลบนจอ (D83 · Q10: เทา + เหตุผล ไม่ซ่อน) ─────────

/** ตัวจัดรูปวันที่บนจอ (D161 · `useDateFmt().date`) — ไม่ส่ง = DD/MM/YYYY ค.ศ. (ตรงกับข้อความจาก SQL ก่อนแปลง D198) */
export type DateText = (iso: string) => string;

/**
 * F2-5 — ใบเต็มรูปต้องมีชื่อ **ที่อยู่** และเลขผู้เสียภาษีของผู้ขาย (ม.86/4)
 * 🐛 เจอบนจอ: กิจการที่ 2 ของ siamdist ไม่มีที่อยู่ในทะเบียน → ใบออกได้แต่ใช้ไม่ได้ ไม่มีอะไรฟ้อง
 * @returns ชื่อช่องที่ยังว่าง (ว่าง = ครบ)
 */
export function sellerMissingFields(
  seller: { name?: string | null; address?: string | null; taxId?: string | null } | null | undefined,
): string[] {
  const blank = (v: string | null | undefined) => !String(v ?? "").trim();
  const out: string[] = [];
  if (!seller || blank(seller.name)) out.push("ชื่อกิจการ");
  if (!seller || blank(seller.address)) out.push("ที่อยู่");
  if (!seller || String(seller.taxId ?? "").replace(/\D/g, "").length !== 13) out.push("เลขผู้เสียภาษี 13 หลัก");
  return out;
}

export type IssueState = {
  isVat: boolean;
  /** `sellerMissingFields(seller)` — ข้อมูลผู้ขายที่ยังว่าง */
  sellerMissing: readonly string[];
  fmtDate?: DateText;
  status: "เปิดอยู่" | "ปกติ" | "ยกเลิก";
  /** วันขายของบิลลงบัญชีแล้ว (มี bar_post ปกติ) */
  dayPosted: boolean;
  /** มีใบเต็มรูปปกติอยู่แล้ว */
  hasLive: boolean;
  /** มีสิทธิ์ bar.write (Q8: พนักงานบาร์ออกได้) */
  canWrite: boolean;
  businessDate: string | null;
  /** ยอดสุทธิของบิล — 0 = ไม่มีภาษีให้ออกใบ (บิลแถมทั้งบิล) */
  grandTotal: number;
};

/** null = ออกได้ */
export function issueBlockReason(s: IssueState): string | null {
  if (!s.isVat) return "กิจการนี้ไม่ได้จด VAT — ออกใบกำกับภาษีไม่ได้ตามกฎหมาย (ใช้ใบเสร็จรับเงินแทน)";
  if (!s.canWrite) return "ไม่มีสิทธิ์ขายในโมดูลบาร์";
  if (s.sellerMissing.length)
    return `ข้อมูลกิจการยังไม่ครบ: ${s.sellerMissing.join(" · ")} — ใบกำกับภาษีเต็มรูปต้องมีชื่อ ที่อยู่ และเลขผู้เสียภาษีของผู้ขาย (กรอกที่ ตั้งค่า → กิจการ)`;
  if (s.status === "เปิดอยู่") return "บิลยังไม่ได้รับเงิน — ปิดบิลก่อนแล้วจึงออกใบกำกับภาษีเต็มรูป";
  if (s.status === "ยกเลิก") return "บิลนี้ถูกยกเลิกแล้ว";
  if (s.hasLive) return "บิลนี้ออกใบกำกับภาษีเต็มรูปไปแล้ว — ถ้าข้อมูลผิด ให้ยกเลิกใบเดิมแล้วออกใหม่";
  if (!(s.grandTotal > 0)) return "บิลยอด 0 บาท — ไม่มีภาษีให้ออกใบกำกับภาษี";
  if (s.dayPosted) return postedDayText(s.businessDate, "ออกใบกำกับภาษีเต็มรูป", s.fmtDate);
  return null;
}

export type VoidState = {
  /** มีสิทธิ์ bar.config (Q8: หัวหน้าบาร์ + เจ้าของ) */
  canConfig: boolean;
  dayPosted: boolean;
  businessDate: string | null;
  fmtDate?: DateText;
};

/** null = ยกเลิกใบได้ */
export function voidBlockReason(s: VoidState): string | null {
  if (!s.canConfig) return "ยกเลิกใบกำกับภาษีได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.dayPosted) return postedDayText(s.businessDate, "ยกเลิกใบกำกับภาษีเต็มรูป", s.fmtDate);
  return null;
}

/** ประโยคเดียวกับด่านใน SQL (ขั้นตอน: ถอน → ทำ → ลงใหม่) */
export function postedDayText(businessDate: string | null, action: string, fmtDate: DateText = dmy): string {
  const d = businessDate ? fmtDate(businessDate) : "ของบิลนี้";
  return `ยอดวันที่ ${d} ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้ว${action} แล้วลงบัญชีใหม่`;
}

/**
 * Q3 — เดือนของวันขายยื่น ภพ.30 ไปแล้ว ⇒ **เตือนเหลือง ไม่บล็อก**
 * @param filedMonths งวด 'yyyy-MM' ที่มี `tax_filings kind='vat'` ยังไม่ถูกถอน
 */
export function filedMonthWarn(
  businessDate: string | null,
  filedMonths: readonly string[],
  fmtMonth: (period: string) => string = (p) => `${p.slice(5, 7)}/${p.slice(0, 4)}`,
): string | null {
  if (!businessDate) return null;
  const m = businessDate.slice(0, 7);
  if (!filedMonths.includes(m)) return null;
  return (
    `ภพ.30 เดือน ${fmtMonth(m)} ยื่นไปแล้ว — ยอดภาษีรวมของเดือนไม่เปลี่ยน ` +
    "แต่รายงานภาษีขายจะมีแถวผู้ซื้อรายนี้แยกออกมา (แถวรวมรายวันลดลงเท่ากัน) · ถ้าต้องยื่นเพิ่มเติม ปรึกษาผู้ทำบัญชี"
  );
}

/**
 * Q3 — ผู้ใช้ที่ไม่มีสิทธิ์ดูฝั่งบัญชี (พนักงานบาร์) อ่าน `tax_filings` ไม่ได้ (RLS acct.read)
 * 🚨 อ่านไม่ได้ ≠ ยังไม่ยื่น (D89) ⇒ ห้ามเงียบ — บอกบนจอว่าเช็กให้ไม่ได้ แล้วให้ทำอะไร
 */
export const FILED_UNKNOWN_TEXT =
  "บัญชีผู้ใช้นี้ดูไม่ได้ว่าเดือนของวันขายยื่น ภพ.30 ไปแล้วหรือยัง — ถ้าเป็นใบย้อนหลังเดือนก่อน ๆ แจ้งเจ้าของ/ผู้ทำบัญชีด้วย";

/**
 * บิลที่มีใบเต็มรูปปกติ — ยกเลิกทั้งบิล/ย้ายวันขายไม่ได้ (ด่านใน `fn_bar_void_sale` · `fn_bar_edit_sale` ของ 0132)
 * ★ บอกบนจอก่อนกด (D83) · เปลี่ยนวิธีรับเงินยังได้ (วันที่ยังไม่ลงบัญชี)
 */
export function liveInvoiceLockText(taxNo: string): string {
  return `บิลนี้มีใบกำกับภาษีเต็มรูปเลขที่ ${taxNo} — ยกเลิกทั้งบิลหรือย้ายวันขายไม่ได้ ต้องให้หัวหน้าบาร์ยกเลิกใบกำกับภาษีก่อน (เปลี่ยนวิธีรับเงินยังทำได้)`;
}

/** แดชบอร์ด — จำนวนใบเต็มรูป**ปกติ**ต่อวันขาย (`issue_date` = วันขาย · Q3) */
export function taxFullCountByDay(rows: readonly { issue_date: string; status: string }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.status === "ปกติ") m.set(r.issue_date, (m.get(r.issue_date) ?? 0) + 1);
  return m;
}

/**
 * แดชบอร์ด — ประโยคใต้ "แยกวิธีรับเงิน" ของวันที่มีใบเต็มรูป
 * ★ ใบเต็มรูป 1 ใบ = แถวบัญชีของผู้ซื้อ 1 แถว แยกจากแถวรวมรายวิธีรับเงิน (I2)
 */
export function taxFullDayText(n: number, posted: boolean): string | null {
  if (!(n > 0)) return null;
  return posted ? `เต็มรูป ${n} ใบ · แยกแถวในบัญชี ${n} แถว` : `เต็มรูป ${n} ใบ (ลงบัญชีแล้วแยกแถวของผู้ซื้อ)`;
}

/** ใบที่ออกแล้ว: ประโยค toast (บอกเลขที่ + วันที่บนใบ = วันขาย) */
export function issuedText(taxNo: string, businessDate: string | null, fmtDate: DateText = dmy): string {
  return `ออกใบกำกับภาษีเต็มรูป ${taxNo} แล้ว${businessDate ? ` (ลงวันที่ ${fmtDate(businessDate)} = วันขาย)` : ""}`;
}

// ── Q6 — ข้อความอ้างอิงบนกระดาษ ────────────────────────────────────────────────

/** บนใบเต็มรูป: ออกแทนใบอย่างย่อของบิลเดียวกัน */
export function replacesAbbrText(abbrNo: string | null | undefined): string | null {
  const n = String(abbrNo ?? "").trim();
  return n ? `ออกแทนใบกำกับภาษีอย่างย่อเลขที่ ${n}` : null;
}

/** บนใบเต็มรูปที่ออกใหม่หลังยกเลิกใบเดิม */
export function replacesFullText(replacesNo: string | null | undefined): string | null {
  const n = String(replacesNo ?? "").trim();
  return n ? `ออกแทนใบกำกับภาษีเต็มรูปเลขที่ ${n} (ยกเลิก)` : null;
}

/** ตราบนใบอย่างย่อที่พิมพ์ซ้ำ เมื่อบิลมีใบเต็มรูปปกติแล้ว */
export function replacedStampText(taxNo: string | null | undefined): string | null {
  const n = String(taxNo ?? "").trim();
  return n ? `ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ ${n}` : null;
}

// ── ใบที่ออกแล้ว (ค่าแช่จาก `bar_tax_invoice`) — ใบพิมพ์ทั้ง A4 และ 80 มม. ประกอบจากตัวนี้เท่านั้น ──

/** หัวกระดาษ — คำว่า "ใบกำกับภาษี" ขึ้นก่อนและเด่น (ม.86/4) · บิลรับเงินแล้วทุกใบ จึงเป็นใบเสร็จในตัว */
export const TAX_FULL_TITLE = "ใบกำกับภาษี/ใบเสร็จรับเงิน";
/** ตราบนใบที่ยกเลิกแล้วพิมพ์ซ้ำ — ใบที่ยกเลิกต้องบอกบนกระดาษเสมอ (แบบ `voidStamp` ของบิล) */
export const TAX_VOID_STAMP = "ใบกำกับภาษีนี้ถูกยกเลิก";

export type TaxInvoiceRecord = {
  taxNo: string;
  saleNo: string;
  /** วันที่บนใบ = วันขายของบิล (Q3) */
  issueDate: string;
  status: "ปกติ" | "ยกเลิก";
  buyer: TaxBuyer;
  gross: number;
  base: number;
  vat: number;
  /** เลขใบอย่างย่อของบิลเดียวกัน (ออกแทน…) */
  abbrNo: string | null;
  /** เลขใบเต็มรูปที่ถูกยกเลิกแล้วใบนี้ออกแทน */
  replacesNo: string | null;
  voidReason: string | null;
};

/** แถว `bar_tax_invoice` (snake_case จาก DB) → ค่าที่ใบพิมพ์ใช้ */
export function taxInvoiceFromRow(r: Record<string, unknown>): TaxInvoiceRecord {
  const s = (k: string) => (r[k] == null ? null : String(r[k]));
  return {
    taxNo: String(r.tax_no ?? ""),
    saleNo: String(r.sale_no ?? ""),
    issueDate: String(r.issue_date ?? ""),
    status: r.status === "ยกเลิก" ? "ยกเลิก" : "ปกติ",
    buyer: {
      name: String(r.buyer_name ?? ""),
      address: String(r.buyer_address ?? ""),
      taxId: String(r.buyer_tax_id ?? ""),
      branch: String(r.buyer_branch ?? ""),
    },
    gross: Number(r.gross),
    base: Number(r.base),
    vat: Number(r.vat),
    abbrNo: s("abbr_no"),
    replacesNo: s("replaces_no"),
    voidReason: s("void_reason"),
  };
}

/**
 * สาขาที่พิมพ์บนใบ
 * · ผู้ซื้อ:  = ไม่ระบุ ⇒ **ไม่พิมพ์** (D223 — บุคคลธรรมดาไม่มีสาขา) · สำนักงานใหญ่ · 00002 → "สาขาที่ 00002"
 * · ผู้ขาย (`entities.branch`): ว่าง/-/00000 = สำนักงานใหญ่ (กติกาเดียวกับ `formatBranch` ของ ภพ.30)
 */
export function branchText(branch: string | null | undefined, who: "buyer" | "seller"): string | null {
  const b = String(branch ?? "").trim();
  if (who === "buyer" && b === "") return null;
  if (b === "" || b === "-" || b === BRANCH_HQ || b === "00000") return BRANCH_HQ;
  return `สาขาที่ ${/^[0-9]{1,4}$/.test(b) ? b.padStart(5, "0") : b}`;
}

/** บรรทัดอ้างอิงใต้เลขที่ (Q6) — ใบอย่างย่อที่ใบนี้แทน · ใบเต็มรูปเดิมที่ถูกยกเลิก */
export function taxRefLines(rec: Pick<TaxInvoiceRecord, "abbrNo" | "replacesNo">): string[] {
  return [replacesAbbrText(rec.abbrNo), replacesFullText(rec.replacesNo)].filter((x): x is string => Boolean(x));
}

/** ชื่อไฟล์/ป้ายหน้า — "ใบกำกับภาษี BT261110-001" */
export function taxInvoiceDocTitle(taxNo: string): string {
  return `ใบกำกับภาษี ${taxNo}`.trim();
}

function dmy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

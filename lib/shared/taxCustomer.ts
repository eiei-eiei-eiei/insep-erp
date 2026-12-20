/**
 * lib/shared/taxCustomer — กติกาการกรอกข้อมูลคู่ค้าตอนเพิ่มลูกค้าใหม่ (D86)
 *
 * ★ ย้ายมาจาก `lib/sales/customer.ts` ใน D96 (ไฟล์เดิมเหลือแค่ re-export)
 *   เพราะโมดูลบาร์ต้องใช้กฎชุดเดียวกันตอนออกใบกำกับให้ลูกค้าที่ขอในนามบริษัท
 *   แต่ `lib/bar` ห้าม import `lib/sales` (กติกา D92 — lib ห้ามข้ามโดเมนกัน)
 *   ⇒ **ตัวเนื้อไม่ถูกแก้แม้บรรทัดเดียว** golden S13 จึงผ่านโดยไม่แก้ไฟล์เทส
 *
 * ทำไมต้องดึงออกมาจาก component: เดิมเป็น `if` 3 บรรทัดในฟอร์ม ซึ่งพอกฎกลายเป็น
 * "บังคับ **เว้นแต่** ลูกค้าทั่วไป หรือ ลูกค้าต่างประเทศ" มันมี 3 ตัวแปรที่พันกัน
 * — เงื่อนไขแบบนี้พังเงียบได้ง่ายและ build/lint/test มองไม่เห็นถ้าฝังอยู่ใน JSX
 *
 * 🚨 นี่คือกติกา **คุณภาพข้อมูล ไม่ใช่ขอบเขตความปลอดภัย** — `saveCustomerAction`
 *    ฝั่ง server ไม่ได้ตรวจ (และ DB ยอมให้ `tax_id` ว่างมาตั้งแต่แรก) ยิง API ตรงก็ผ่าน
 *    เจตนาคือกัน "พนักงานเผลอสร้างคู่ค้า B2B โดยไม่ใส่เลขภาษี" ไม่ใช่กันคนตั้งใจเลี่ยง
 */

export type BranchMode = "hq" | "branch" | "none";

export type NewCustomerInput = {
  name: string;
  taxId: string;
  /**
   * D223 — "none" = ไม่ระบุสาขา (บุคคลธรรมดาที่ไม่ได้จด VAT) ⇒ บันทึกสาขาว่าง ⇒ เอกสารไม่พิมพ์วงเล็บสาขา
   * แต่ยังพิมพ์เลขผู้เสียภาษี (ต่างจาก `noTaxId` ที่ไม่มีเลขเลย)
   */
  branchMode: BranchMode;
  branchNumber: string;
  /** ลูกค้าทั่วไป/ขาจร — ไม่มีเลขประจำตัวผู้เสียภาษี (ผู้ใช้ติ๊กเอง) */
  noTaxId: boolean;
  /** ลูกค้าจำหน่ายต่างประเทศ — ผู้ซื้อต่างชาติไม่มีเลขภาษีไทย */
  isExport: boolean;
};

/**
 * ต้องกรอกเลขประจำตัวผู้เสียภาษีไหม
 *
 * 🪤 `isExport` **ผ่อนกฎอย่างเดียว ไม่ล้างช่อง** — ลูกค้าที่ซื้อไปส่งออกอาจเป็น
 *    นิติบุคคลไทยที่มีเลขภาษีจริง (กรอกได้ตามปกติ) ต่างจาก `noTaxId` ที่แปลว่า
 *    "ไม่มีจริง ๆ" จึงซ่อนช่องและบันทึกเป็นค่าว่าง
 */
export function taxIdRequired(input: Pick<NewCustomerInput, "noTaxId" | "isExport">): boolean {
  return !input.noTaxId && !input.isExport;
}

/** ติ๊ก "ไม่มีเลขภาษี" = ไม่มีสาขาด้วย (ลูกค้าขาจรเป็นบุคคล ไม่มีสำนักงานใหญ่/สาขา) */
export function hidesBranch(input: Pick<NewCustomerInput, "noTaxId">): boolean {
  return input.noTaxId;
}

/** สาขาที่จะบันทึกจริง — ว่าง = ไม่พิมพ์วงเล็บสาขาบนเอกสาร (`branchLabel` คืน "") */
export function branchToSave(input: Pick<NewCustomerInput, "noTaxId" | "branchMode" | "branchNumber">): string {
  if (input.noTaxId || input.branchMode === "none") return "";
  return input.branchMode === "hq" ? "สำนักงานใหญ่" : input.branchNumber.padStart(5, "0");
}

/**
 * D223 — เลขผู้เสียภาษีนี้เป็นของบุคคลธรรมดาไหม (เลขบัตรประชาชนขึ้นต้น 1-8 · นิติบุคคลขึ้นต้น 0)
 * 🪤 ใช้แค่ "เดาค่าเริ่มต้น" ของช่องสาขา ห้ามใช้ตัดสิน — บุคคลธรรมดาที่จด VAT ก็มีสำนักงานใหญ่จริง
 */
export function isPersonalTaxId(taxId: string | null | undefined): boolean {
  return /^[1-9]/.test(String(taxId ?? "").trim());
}

/** D223 — ช่องสาขาตั้งต้นตามเลขผู้เสียภาษี: บุคคลธรรมดา = ไม่ระบุ · นอกนั้น (รวมยังไม่กรอก) = สำนักงานใหญ่ */
export function defaultBranchModeFor(taxId: string | null | undefined): Exclude<BranchMode, "branch"> {
  return isPersonalTaxId(taxId) ? "none" : "hq";
}

/**
 * D223 — พิมพ์/แก้เลขผู้เสียภาษีแล้ว ช่องสาขาควรเป็นอะไร
 * · เลือก "สาขาที่" ไว้ = คงไว้ (ผู้ใช้ตั้งใจ)
 * · ชนิดเลขเปลี่ยน (นิติบุคคล ↔ บุคคลธรรมดา) = ตั้งตามชนิดใหม่
 * · ชนิดเดิม = คงที่ผู้ใช้เลือกไว้ (เลือก สนญ. ให้บุคคลที่จด VAT แล้วพิมพ์เลขต่อ ต้องไม่เด้งกลับเป็น "ไม่ระบุ")
 */
export function branchModeOnTaxIdChange(prevTaxId: string, nextTaxId: string, current: BranchMode): BranchMode {
  if (current === "branch") return current;
  const prev = defaultBranchModeFor(prevTaxId);
  const next = defaultBranchModeFor(nextTaxId);
  return prev === next ? current : next;
}

/** เลขภาษีที่จะบันทึกจริง — ติ๊กไม่มีเลขภาษีแล้วห้ามเก็บค่าที่เผลอพิมพ์ค้างไว้ */
export function taxIdToSave(input: Pick<NewCustomerInput, "noTaxId" | "taxId">): string {
  return input.noTaxId ? "" : input.taxId.trim();
}

/**
 * D223 — คำอธิบายใต้ตัวเลือก "ไม่ระบุ" (ประโยคมีเงื่อนไข ⇒ ตัดสินที่นี่ มีเทสคุม · กติกา D84/D91)
 * เลขนิติบุคคลแต่เลือกไม่ระบุ = เตือน: ใบกำกับภาษีของผู้ซื้อที่จด VAT ต้องมีสำนักงานใหญ่/สาขา
 */
export function branchNoneHint(taxId: string | null | undefined): { tone: "info" | "warn"; text: string } {
  if (String(taxId ?? "").trim() && !isPersonalTaxId(taxId)) {
    return { tone: "warn", text: "เลขนี้เป็นของนิติบุคคล — ใบกำกับภาษีที่ออกให้ผู้ซื้อที่จด VAT ต้องระบุสำนักงานใหญ่หรือสาขา" };
  }
  return { tone: "info", text: "เอกสารจะพิมพ์เลขผู้เสียภาษีโดยไม่มี (สำนักงานใหญ่)/สาขา ต่อท้าย — ใช้กับบุคคลธรรมดาที่ไม่ได้จด VAT · ถ้าจด VAT ให้เลือกสำนักงานใหญ่" };
}

/** ข้อความบอกว่ากรอกไม่ผ่านตรงไหน · `null` = ผ่าน */
export function validateNewCustomer(input: NewCustomerInput): string | null {
  if (!input.name.trim()) return "กรอกชื่อลูกค้า";
  if (taxIdRequired(input) && !/^\d{13}$/.test(input.taxId.trim())) {
    return "เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก — ลูกค้าทั่วไปที่ไม่มีเลข ให้ติ๊กช่อง “ไม่มีเลขประจำตัวผู้เสียภาษี”";
  }
  // 🪤 ต้องตรวจ **ค่าที่ผู้ใช้พิมพ์** ไม่ใช่ค่าที่ padStart แล้ว —
  //    ของเดิมตรวจค่าหลัง pad ทำให้ "เลือกสาขาแต่ไม่กรอกเลข" กลายเป็น "00000" ผ่านไปเงียบ ๆ
  //    แล้วไปพิมพ์ "(สาขาที่ 00000)" บนใบกำกับภาษี (00000 คือรหัสของสำนักงานใหญ่ ไม่ใช่สาขา)
  if (!hidesBranch(input) && input.branchMode === "branch" && !/^\d{1,5}$/.test(input.branchNumber.trim())) {
    return "เลขสาขาต้องเป็นตัวเลข 1-5 หลัก";
  }
  return null;
}

/**
 * D125 — แปลงคู่ค้าที่บันทึกไว้แล้ว กลับเป็นช่องของฟอร์ม (ฟอร์มแก้คู่ค้าในหน้าตั้งค่าบัญชี)
 * · ไม่มีเลขภาษี + ไม่มีสาขา = ลูกค้าทั่วไป (noTaxId)
 * · "สำนักงานใหญ่" / "00000" = สำนักงานใหญ่
 * · ว่าง (มีเลขภาษี) = ไม่ระบุสาขา (D223) — เอกสารพิมพ์ตามค่าที่เก็บ = ไม่มีวงเล็บสาขา
 *   ⇒ ฟอร์มต้องโชว์ "ไม่ระบุ" ให้ตรงกับที่พิมพ์ (เดิมโชว์ สนญ. แล้วกดบันทึกเฉย ๆ ก็ได้ "(สำนักงานใหญ่)" งอกมา)
 *   🪤 ของที่ "ว่าง = สนญ." จริง ๆ คือสาขาที่ Claude อ่านจากบิล — ตัดสินที่ `lib/connector/contact.ts` ไม่ใช่ที่นี่
 * · นอกนั้นดึงตัวเลขออกมาเป็นเลขสาขา (ข้อมูลเก่าอาจเขียน "สาขา 2" หรือ "00002")
 *   🪤 ไม่มีตัวเลขเลย (เช่น "สาขาบางนา") → คืน branchNumber ว่าง ⇒ validateNewCustomer ฟ้องให้กรอก
 *      ไม่เดาว่าเป็นสำนักงานใหญ่ (เดาผิด = ใบกำกับพิมพ์สาขาผิดเงียบ ๆ)
 */
export function branchFormOf(branch: string | null | undefined, taxId: string | null | undefined):
  Pick<NewCustomerInput, "branchMode" | "branchNumber" | "noTaxId"> {
  const b = String(branch ?? "").trim();
  const t = String(taxId ?? "").trim();
  if (!t && !b) return { branchMode: "hq", branchNumber: "", noTaxId: true };
  if (!b) return { branchMode: "none", branchNumber: "", noTaxId: false };
  if (b === "สำนักงานใหญ่" || /^0+$/.test(b)) return { branchMode: "hq", branchNumber: "", noTaxId: false };
  const digits = (b.match(/\d+/g) ?? []).join("");
  return { branchMode: "branch", branchNumber: digits ? String(Number(digits)) : "", noTaxId: false };
}

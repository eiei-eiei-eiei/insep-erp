/**
 * lib/payroll/types — โครงข้อมูลของโมดูลเงินเดือน
 *
 * 🎯 หลักการของทั้งโมดูล: **โค้ดเป็นกลาง ไม่มีเกณฑ์ของบริษัทใดอยู่ในนี้**
 *   สิ่งที่ล็อกในโค้ด = ลำดับการคำนวณ + สูตรที่กฎหมายกำหนด (ภาษี/ประกันสังคม)
 *   สิ่งที่ลูกค้าตั้งเอง = รายการเพิ่ม/หัก · กลุ่มพนักงาน · ตัวคูณ · อัตรา
 *   → โรงที่คิดเบี้ยขยันแปลก ๆ ตั้งค่าเอาเองได้ โดยไม่ต้องมีโค้ดเฉพาะเจ้า
 */

/** วิธีคิดค่าจ้างฐาน — ต่อ "ลูกจ้าง" ไม่ใช่ต่อบริษัท (โรงเดียวมีทั้งประจำและรายวันได้) */
export type WageType =
  /** เงินเดือนเต็มจำนวน ไม่ลดตามวันมาทำงาน (ขาดงานหักผ่านรายการหักแทน) */
  | "monthly"
  /** เงินเดือน ÷ วันมาตรฐานของงวด × วันมาทำงานจริง */
  | "monthly_prorate"
  /** ค่าแรงต่อวัน × วันมาทำงานจริง */
  | "daily";

/** ที่มาของยอดภาษีหัก ณ ที่จ่าย */
export type WhtMode =
  /** ไม่หัก */
  | "none"
  /** หักยอดคงที่ทุกงวด */
  | "fixed"
  /** คำนวณจากประมาณการทั้งปี (annualized) */
  | "auto";

/**
 * วิธีคิดยอดของรายการเพิ่ม/หัก — **ชุดปิด ห้ามขยายเป็นภาษาสูตร**
 *
 * 🚨 เหตุผลที่ต้องปิด: สูตรที่ลูกค้าเขียนเอง golden test ไม่ได้ และขัดกติกาเหล็กข้อ 1
 *    (สูตรที่มีผลต่อบัญชี/ภาษีต้องเทียบค่าได้) · เจอเคสนอกเหนือ → ใช้ `manual`
 *    ซึ่งครอบ 100% ที่เหลือโดยไม่ต้องมี engine ตีความสูตร
 */
export type PayMethod =
  /** จำนวนเงินคงที่ต่องวด (ค่าตำแหน่ง ค่าอาหารเหมา) */
  | "fixed"
  /** amount × จำนวนหน่วยที่กรอก (ค่าอาหาร 50 × วันมาทำงาน · หักสาย 100 × ครั้ง) */
  | "per_unit"
  /** rate% ของค่าจ้างฐาน (ค่าครองชีพ 5%) */
  | "percent_base"
  /** ค่าตัวแปรกลาง × multiplier × ค่าจากช่องกรอก (ค่าล่วงเวลา ฯลฯ) */
  | "variable"
  /** ตารางขั้นบันได: ค่าที่กรอก → เงิน (เบี้ยขยันตามวันขาด) */
  | "tier_table"
  /** กรอกยอดเองต่อคนต่องวด — ทางออกของเคสที่ชุดปิดไม่ครอบ */
  | "manual";

/** 1 ขั้นของ tier_table — `upTo` คือขอบบน (รวมค่าขอบ) · เรียงจากน้อยไปมาก */
export type PayTier = { upTo: number; amount: number };

/** รายการเพิ่ม/หัก 1 ตัว (config ต่อ tenant) */
export type PayComponent = {
  code: string;
  name: string;
  kind: "earning" | "deduction";
  method: PayMethod;

  /** ใช้กับ fixed / per_unit (จำนวนเงินต่อหน่วย) */
  amount?: number;
  /** ใช้กับ percent_base — หน่วยเป็น % (5 = 5%) */
  rate?: number;
  /** ใช้กับ variable (1.5 / 2 / 3) */
  multiplier?: number;
  /** ใช้กับ tier_table */
  tiers?: PayTier[];
  /** ใช้กับ variable — อ้าง PayVariable.code */
  variableCode?: string;

  /** ช่องกรอกที่ป้อนค่าให้รายการนี้ (อ้าง pay_inputs.code) */
  inputKeys?: string[];
  /** รวมค่าจากหลายช่องยังไง — ค่าปริยาย sum */
  inputAgg?: "sum" | "avg";

  /**
   * กลุ่มพนักงานที่ได้รายการนี้ — ว่าง/ไม่ระบุ = ทุกกลุ่ม
   * ★ ตัวคูณ OT ที่ต่างกันตามกลุ่ม ทำได้ด้วยการสร้าง 2 แถวคนละ groupCodes
   *   (คนอยู่ได้กลุ่มเดียว → รายการที่ไม่ตรงกลุ่มถูกข้าม ไม่มีทางนับซ้ำ)
   */
  groupCodes?: string[];
  /** ชนิดค่าจ้างที่ได้รายการนี้ — ว่าง/ไม่ระบุ = ทุกชนิด · ต้องผ่านทั้งด่านนี้และด่านกลุ่ม */
  wageTypes?: WageType[];

  // ── 4 ธงที่ตัดสินว่ารายการนี้ไหลเข้าฐานไหนบ้าง ──────────────────────────────
  /** เข้าเงินได้พึงประเมิน (ฐานภาษี) */
  taxable?: boolean;
  /** เข้า "ค่าจ้าง" ตาม พ.ร.บ.ประกันสังคม
   *  🚨 ไม่เท่ากับ taxable — ค่าล่วงเวลา/โบนัสเข้าฐานภาษี แต่ไม่ใช่ค่าจ้างของ สปส. */
  ssoBase?: boolean;
  /** เข้าฐานคำนวณอัตราต่อชั่วโมงของ OT (ค่าตำแหน่งมักไม่เข้า) */
  otBase?: boolean;
  /** เข้าฐานที่เอาไป prorate ตามวันมาทำงาน */
  prorateBase?: boolean;
  /**
   * จ่ายประจำทุกเดือนไหม — ใช้คิดภาษี (D242): ประจำ = คูณจำนวนงวดของปี · ไม่ประจำ (โบนัส/OT) = นับครั้งเดียว
   * null/ไม่ระบุ = ให้ระบบตัดสินจากวิธีคิด (`isRegularPay` ใน lib/payroll/taxYear)
   */
  regular?: boolean | null;

  sort?: number;
  active?: boolean;
};

/**
 * ค่าที่เอามาใช้เป็นตัวตั้ง/ตัวหารของตัวแปรกลางได้ — **ชุดปิด ใช้ชุดเดียวกันทุกช่อง**
 * ★ `work_days_std` มาจาก "งวดนั้น" → เปลี่ยนได้ทุกเดือนโดยไม่ต้องแก้ตัวแปร
 *   (เดือนหน้าตั้งวันมาตรฐานเป็น 26 อัตราต่อชั่วโมงก็ขยับเอง)
 */
export type VarSource =
  | "base_wage"
  | "prorated_base"
  /** รายวัน = ฐาน · รายเดือน = ฐาน ÷ วันมาตรฐาน — ตัวแปรตัวเดียวใช้ได้ทุกชนิดค่าจ้าง */
  | "wage_per_day"
  | "work_days_std"
  | "work_days_actual"
  | "hours_per_day"
  | "input"
  | "constant";

/**
 * ตัวดำเนินการของ 1 ขั้น — **ชุดปิด 4 ตัว ห้ามเพิ่ม**
 *
 * 🚨 ที่เพิ่ม +−× เข้ามาจากเดิมที่มีแต่ ÷ (D70) **ไม่ได้แปลว่ากติกา "ห้ามทำภาษาสูตร" ถูกยกเลิก**
 *    สิ่งที่กติกานั้นปกป้องคือ *ไม่มี parser · ไม่มีลำดับความสำคัญของตัวดำเนินการ ·
 *    เส้นทางคำนวณนับได้จนครบ* — การขยายชุดปิดยังรักษาครบทั้ง 3 ข้อ
 *    ถ้าวันหนึ่งมีคนอยากได้ "วงเล็บ" หรือ "ตัวแปรอ้างตัวแปร" → **นั่นคือเส้นที่ห้ามข้าม**
 */
export type VarOp = "add" | "sub" | "mul" | "div";

/**
 * 1 ขั้นของการคำนวณตัวแปร
 * ★ `op` ไม่ระบุ = `div` — ข้อมูลที่บันทึกไว้ก่อน D70 ไม่มีช่องนี้และเป็นการหารเสมอ
 *   (ค่าปริยายนี้คือสิ่งเดียวที่กันไม่ให้ตัวเลขของลูกค้าเดิมขยับ **ห้ามเปลี่ยน**)
 */
export type VarStep = { op?: VarOp; kind: VarSource; value?: number; inputKey?: string };

/** ชื่อเดิมสมัยที่ยังหารได้อย่างเดียว — คงไว้ให้โค้ดเก่าที่อ้างถึงยังคอมไพล์ผ่าน */
export type VarDivisor = VarStep;

/**
 * ความละเอียดของค่าที่ตัวแปรเก็บ
 * 🪤 ค่าปริยาย `none` = ไม่ปัดเลย (พฤติกรรมเดิมก่อน D70) — **ห้ามเปลี่ยนค่าปริยาย**
 *    เปลี่ยนเมื่อไหร่ = อัตราต่อชั่วโมงของลูกค้าที่ตั้งไว้แล้วขยับเงียบ ๆ ทุกเจ้าพร้อมกัน
 */
export type VarRounding = "none" | "int" | "dec2";

/**
 * ตัวแปรกลาง — คำนวณชั้นแรกก่อนเอาไปคิดเป็นรายการเพิ่ม/หัก
 *
 * ทำไมต้องมี: อัตราค่าล่วงเวลาต่อชั่วโมงของแต่ละโรงคิดไม่เหมือนกัน
 * (บางที่หารวันทำงานจริงของเดือน บางที่หาร 30 ตายตัว บางที่ใช้อัตราเหมา)
 * ของเดิมฮาร์ดโค้ดสูตรไว้ในโค้ด = ลูกค้าตั้งเองไม่ได้
 *
 * 🚨 ยังไม่ใช่ภาษาสูตร: ตัวตั้ง ÷ ตัวหารไม่เกิน 2 ชั้น ทุกช่องเลือกจากชุดปิด
 */
export type PayVariable = {
  code: string;
  name: string;
  source: VarSource;
  constValue?: number;
  inputKey?: string;
  /**
   * ขั้นการคำนวณต่อจากตัวตั้ง — คิด **เรียงซ้ายไปขวาทีละขั้น ไม่มีลำดับความสำคัญ**
   * `ฐาน − A ÷ B` ที่นี่ = `((ฐาน − A) ÷ B)` **ไม่ใช่** `ฐาน − (A ÷ B)` ตามกฎคณิตศาสตร์
   * → หน้าจอต้องแสดงวงเล็บตามลำดับที่คิดจริงเสมอ (`variableFormulaText`)
   */
  steps?: VarStep[];
  /**
   * @deprecated ชื่อเดิมของ `steps` สมัยที่หารได้อย่างเดียว
   * ★ ยังอ่านอยู่โดยตั้งใจ เพื่อให้ golden test ชุดก่อน D70 ผ่านโดยไม่ต้องแก้ไฟล์เทส
   *   (= หลักฐานว่าเส้นทางคำนวณเดิมไม่ขยับ) · โค้ดใหม่ให้ใช้ `steps` เท่านั้น
   */
  divisors?: VarStep[];
  /** ปัดค่าที่ได้ — ไม่ระบุ = ไม่ปัด (พฤติกรรมเดิม) */
  rounding?: VarRounding;
  /** มีค่า = แถวนี้คือสูตรวันทำงานของชนิดค่าจ้างนั้น ไม่ใช่ตัวแปรที่รายการเอาไปใช้ */
  workDaysFor?: WorkDayWageType;
  sort?: number;
  active?: boolean;
};

/** ชนิดค่าจ้างที่ใช้วันทำงานคิดเงิน — รายเดือนเต็มไม่อยู่ในนี้ */
export type WorkDayWageType = Exclude<WageType, "monthly">;

/** ยอดที่ขาลงบัญชีหนึ่งจะลง — ชุดปิด */
export type LegAmountSource =
  | "net"
  | "gross"
  | "sso_employee"
  | "sso_employer"
  | "sso_total"
  | "wht"
  /** ยอดรวมของรายการเพิ่ม/หักตัวหนึ่ง (ดู componentCode) */
  | "component";

/**
 * ขาลงบัญชี 1 ขา — ลูกค้าตั้งเองได้ กี่ขาก็ได้
 *
 * ของเดิมล็อกไว้ 3 ขาในโค้ด (net/สปส./ภาษี) แต่แต่ละเจ้าอยากแยกไม่เหมือนกัน
 * และหมวดรายจ่ายที่ใช้ก็ไม่ได้อยู่ในรายการหมวดเดิมของเขา
 *
 * 🚨 ขาที่ตั้งเอง **ซ้อนกันได้** เช่นตั้งขา 'โอที' เพิ่มทั้งที่โอทีอยู่ในยอดสุทธิแล้ว
 *    = ลงรายจ่ายซ้ำ และไม่มีอะไรใน DB ฟ้อง → หน้าจอต้องโชว์ตัวเลขคุมเสมอ
 *    (ยอดรวมของขาที่ตั้งไว้ เทียบกับ รวมเงินได้ + เงินสมทบนายจ้าง)
 */
export type PayPostLeg = {
  code: string;
  name: string;
  amountSource: LegAmountSource;
  componentCode?: string;
  /** true = 1 รายการต่อพนักงาน 1 คน · false = ลงเป็นก้อนเดียว */
  splitByEmployee?: boolean;
  /** หมวดรายจ่ายบนรายการบัญชี — พิมพ์เอง ไม่ผูกกับรายการหมวดเดิม */
  category: string;
  /** ว่าง = ใช้บัญชีเงินหลักที่ตั้งไว้ */
  accountName?: string;
  contactName?: string;
  /** วันที่แนะนำ = สิ้นงวด + n วัน (0 = วันจ่ายเงินเดือนของงวด) */
  suggestDay?: number;
  sort?: number;
  active?: boolean;
};

/** ลูกจ้าง 1 คน (เฉพาะฟิลด์ที่มีผลต่อการคำนวณ) */
export type Employee = {
  empId: string;
  name: string;
  groupCode?: string | null;
  wageType: WageType;
  /** เงินเดือน (monthly/monthly_prorate) หรือค่าแรงต่อวัน (daily) */
  baseWage: number;
  ssoExempt?: boolean;
  whtMode: WhtMode;
  whtFixed?: number;
  /** ค่าลดหย่อนภาษีแยกตามปี พ.ศ. — { "2569": { personal: 60000, ... } } */
  taxAllowances?: Record<string, TaxAllowance>;
};

/**
 * ค่าลดหย่อนของลูกจ้าง 1 คนในปีภาษีหนึ่ง (จาก ล.ย.01 ที่ลูกจ้างยื่นให้นายจ้าง)
 * ★ `v: 2` (D242) = กรอกเป็นจำนวนคน · ไม่มี `v` = ข้อมูลเดิมที่เก็บเป็นยอดเงิน (spouse/child/parent/otherIncome)
 *   อ่านผ่าน `normalizeAllowance()` เสมอ ห้ามอ่านช่องดิบเอง
 */
export type TaxAllowance = {
  v?: 2;
  spouseNoIncome?: boolean;
  children?: number;
  childrenPlus?: number;
  parents?: number;
  disabled?: number;
  insHealthParent?: number;
  pension?: number;
  pvd?: number;
  rmf?: number;
  esg?: number;
  homeLoan?: number;
  donation?: number;
  donation2x?: number;
  /** เงินพิเศษที่คาดว่าจะได้ทั้งปี (โบนัส) — เฉลี่ยภาษีไว้ล่วงหน้า · งวดสุดท้ายใช้ยอดจริงแทน */
  expectedBonus?: number;
  /** ยอดที่กิจการนี้จ่ายในปีนี้แต่ไม่อยู่ในระบบ (เริ่มใช้แอปกลางปี) */
  outside?: { income: number; sso: number; wht: number };
  // ── ช่องร่วม / ช่องเดิม ──
  /** ไม่ระบุ = ใช้ค่าลดหย่อนส่วนตัวจาก PayRates */
  personal?: number;
  spouse?: number;
  child?: number;
  parent?: number;
  insLife?: number;
  insHealth?: number;
  /** ค่าลดหย่อนอื่น ๆ รวม */
  other?: number;
  /** เงินได้อื่นทั้งปี (บวกหลังหักค่าใช้จ่าย) */
  otherIncome?: number;
};

/** 1 ขั้นของภาษีเงินได้บุคคลธรรมดา — `upTo` = ขอบบนของเงินได้สุทธิในขั้นนั้น */
export type PitBracket = { upTo: number; rate: number };

/**
 * ชุดอัตราที่มีผลตั้งแต่วันหนึ่ง (1 แถว = ครบทั้งชุด)
 *
 * 🚨 ห้ามฝังเป็นค่าคงที่ในโค้ด — เพดานฐานค่าจ้างประกันสังคมและขั้นบันไดภาษี
 *    ถูกแก้ด้วยกฎกระทรวงเป็นระยะ · ฝังแล้ววันที่กฎเปลี่ยนต้อง deploy ใหม่
 *    และงวดเก่าจะถูกคำนวณด้วยอัตราใหม่ย้อนหลังโดยไม่มีอะไรฟ้อง
 */
export type PayRates = {
  effectiveFrom: string; // yyyy-MM-dd
  /** อัตราเงินสมทบประกันสังคม (5 = 5%) */
  ssoRate: number;
  /** ช่วงฐานค่าจ้างที่ใช้คิดเงินสมทบ */
  ssoWageMin: number;
  ssoWageMax: number;
  pitBrackets: PitBracket[];
  /** ค่าลดหย่อนส่วนตัวปริยาย */
  personalAllowance: number;
  /** อัตราหักค่าใช้จ่ายเงินได้ 40(1) (50 = 50%) */
  expenseRate: number;
  expenseCap: number;
  /** เพดานค่าลดหย่อน (D242) — ช่องที่ไม่ตั้ง = ค่ามาตรฐานใน lib/payroll/allowance */
  allowanceCaps?: Partial<AllowanceCaps>;
};

/** เพดานค่าลดหย่อนตามกฎหมาย (บาท · ช่องที่ลงท้าย Pct เป็น %) */
export type AllowanceCaps = {
  spouse: number;
  child: number;
  childPlus: number;
  parent: number;
  parentMax: number;
  disabled: number;
  insHealth: number;
  insLifeHealth: number;
  insHealthParent: number;
  pensionPct: number;
  pension: number;
  pvdPct: number;
  pvd: number;
  rmfPct: number;
  rmf: number;
  retireGroup: number;
  esgPct: number;
  esg: number;
  homeLoan: number;
  donationPct: number;
};

/** ค่าตั้งระดับบริษัทที่มีผลต่อการคำนวณ */
export type PayrollSettings = {
  /** ชั่วโมงทำงานต่อวัน — ใช้หาอัตราต่อชั่วโมงของ OT */
  hoursPerDay: number;
  /** ปัดเป็นจำนวนเต็มบาท หรือเก็บสตางค์ */
  rounding: "baht" | "satang";
};

/** ค่าที่ผู้ใช้กรอกให้ลูกจ้าง 1 คนในงวดหนึ่ง */
export type PeriodInputs = {
  /** วันมาทำงานจริง (ใช้กับ monthly_prorate / daily) */
  workDays: number;
  /** ค่าจากช่องกรอกที่ลูกค้าสร้างเอง — key = pay_inputs.code */
  values: Record<string, number>;
  /** ยอดของรายการ method='manual' — key = pay_components.code */
  manual?: Record<string, number>;
  /** override ภาษีของงวดนี้ (ชนะทุกอย่าง) — null/undefined = ไม่ override */
  whtOverride?: number | null;
};

/** ข้อมูลระดับงวด */
export type PeriodContext = {
  /** วันทำงานมาตรฐานของงวด — ตัวหารของ monthly_prorate */
  workDaysStd: number;
  /** เดือนที่ 1-12 ของปีภาษี — ใช้ตัดสินว่างวดนี้เป็นเดือนสุดท้ายที่ต้องเก็บเศษภาษี */
  monthOfYear: number;
  /** ปีภาษี พ.ศ. — คีย์ของ employee.taxAllowances */
  yearBE: string;
  /**
   * ยอดสะสมของปี (D242) — มี = คิดภาษีตามสูตร ป.96/2543 · ไม่มี = สูตรเดิม (ใช้เทียบข้อมูลที่ย้ายจากแอปเก่าเท่านั้น)
   * 🚨 ผู้เรียกในแอปต้องประกอบ context ด้วย `periodContext()` ใน lib/payroll/taxYear ที่เดียว
   */
  tax?: TaxYearContext;
};

/** ยอดสะสมก่อนงวดนี้ของปีภาษีเดียวกัน */
export type TaxPrior = { regular: number; special: number; sso: number; wht: number };

export type TaxYearContext = {
  /** จำนวนงวดที่จ่ายในปีนี้ (12 · เข้า/ออกกลางปี = เฉพาะเดือนที่อยู่) */
  periods: number;
  /** งวดสุดท้ายของปี หรืองวดที่พ้นสภาพ */
  isFinal: boolean;
  prior: TaxPrior;
  /** เดือนก่อนหน้าที่ไม่มียอดในระบบ */
  missingMonths: number[];
  /** เดือนก่อนหน้าที่ยังเป็นงวดร่าง (ยอดยังเปลี่ยนได้) */
  draftMonths: number[];
};

/** ที่มาของยอดภาษีงวดนี้ — แช่ลง payroll_items.computed.tax (D242) */
export type TaxDetail = {
  /** monthly = เฉลี่ยตามงวด · final = ปรับให้เท่าภาษีจริงทั้งปี · final_incomplete = ยอดก่อนหน้าไม่ครบ ปรับไม่ได้ */
  mode: "monthly" | "final" | "final_incomplete";
  yearBE: string;
  /** กรอกค่าลดหย่อนของปีนี้แล้วหรือยัง */
  allowanceEntered: boolean;
  ctx: TaxYearContext;
  regular: number;
  special: number;
  sso: number;
  expectedBonus: number;
  /** เงินได้ทั้งปีที่ใช้คิด (monthly = ประมาณการ · final = ยอดจริง) */
  annualIncome: number;
  annualSso: number;
  expense: number;
  allowances: { key: string; label: string; entered: number; used: number }[];
  allowanceTotal: number;
  netTaxable: number;
  annualTax: number;
  regularWht: number;
  specialWht: number;
  /** ยอดที่ระบบคิดได้ (ก่อนพิมพ์ทับ) */
  wht: number;
  /** หักเกินไปแล้วเท่าไรทั้งที่งวดนี้หัก 0 — พนักงานขอคืนตอนยื่นแบบ */
  overWithheld: number;
};

/** 1 บรรทัดของผลคำนวณที่แจกแจงแล้ว */
export type PayLineItem = {
  code: string;
  name: string;
  kind: "earning" | "deduction";
  amount: number;
};

/** ผลคำนวณของลูกจ้าง 1 คนในงวดหนึ่ง */
export type PayrollLine = {
  /** ค่าจ้างฐานหลัง prorate */
  baseAmount: number;
  /** รายการเพิ่ม/หักที่แจกแจงแล้ว (ไม่รวมค่าจ้างฐาน/ประกันสังคม/ภาษี) */
  items: PayLineItem[];
  /** ฐานที่ใช้คิดเงินสมทบประกันสังคม (**บีบพื้น/เพดานแล้ว**) */
  ssoWageBase: number;
  /**
   * ค่าจ้างจริงที่เข้าเกณฑ์ประกันสังคม (**ก่อนบีบพื้น/เพดาน**) = ค่าจ้างฐาน + รายการที่ติดธง `ssoBase`
   * D220 — ช่อง "ค่าจ้าง" ของ สปส.1-10 ใช้ยอดนี้ · แช่ลง computed ไปกับ line
   * (ห้ามไล่อ่านธง ssoBase สดตอนออกเอกสาร — ลูกค้าแก้ธงกลางปีแล้วเอกสารเก่าเปลี่ยนเงียบ ๆ)
   * ★ optional เพราะ computed ของงวดก่อน D220 ไม่มีช่องนี้ (calc ใส่ให้เสมอ)
   */
  ssoWage?: number;
  /** เงินสมทบฝั่งลูกจ้าง */
  sso: number;
  /** ภาษีหัก ณ ที่จ่ายของงวดนี้ */
  wht: number;
  /** รวมเงินได้ (ค่าจ้างฐาน + รายการเพิ่ม) */
  gross: number;
  /**
   * เงินได้พึงประเมินของงวดนี้ = ค่าจ้างฐาน + เฉพาะรายการที่ติดธง `taxable`
   *
   * 🚨 ต้อง **แช่ไว้ใน `payroll_items.computed`** เพราะ ภงด.1 / ภงด.1ก / 50ทวิ ใช้ยอดนี้
   *    ถ้าไปไล่อ่านธง `taxable` สดจาก config ตอนออกเอกสาร → ลูกค้าแก้ธงกลางปีเมื่อไหร่
   *    ตัวเลขที่ยื่นราชการไปแล้วจะเปลี่ยนย้อนหลังเงียบ ๆ (กับดักเดียวกับ D66 ข้อ 2)
   * ★ ไม่เท่ากับ `gross` เมื่อมีรายการที่ไม่ติดธงภาษี (เช่นเงินชดเชยค่าเดินทาง)
   */
  taxableIncome: number;
  /** รวมรายการหักที่ตั้งค่าไว้ (ไม่รวม สปส./ภาษี) */
  deductions: number;
  /** ยอดจ่ายจริง */
  net: number;
  /** ค่าตัวแปรกลางที่คำนวณได้ในงวดนี้ (เก็บไว้ตรวจย้อนหลังว่าอัตราที่ใช้คือเท่าไร) */
  variables: Record<string, number>;
  /** ที่มาของภาษี (D242) — มีเฉพาะคนที่ตั้ง "คำนวณอัตโนมัติ" · งวดที่บันทึกก่อน D242 ไม่มี */
  tax?: TaxDetail;
};

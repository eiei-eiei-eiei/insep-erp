import { can, type Cap, type Role } from "./roles";
import type { PageIconKey } from "./pageIcons";

/**
 * ทะเบียนแท็บย่อยของแต่ละ workspace — **แหล่งเดียว** ที่แถบเมนูด้านบนใช้ทำดร็อปดาวน์
 * และที่ตัว workspace ใช้วาดแถบแท็บของตัวเอง
 *
 * ทำไมต้องมี: เดิมแท็บถูกประกาศไว้ใน App component ของแต่ละโดเมนแบบ `useState` ล้วน
 * → แถบเมนูไม่รู้ว่ามีแท็บอะไรบ้าง และลิงก์ตรงเข้าแท็บไม่ได้เลย (กด refresh ก็เด้งกลับแท็บแรก)
 *
 * ★ `slug` เป็น ASCII เสมอ เพราะมันไปโผล่ใน URL (`?tab=distill`)
 *   — ใช้ label ไทยเป็น slug จะโดน percent-encode ยาวเหยียดจนก๊อปลิงก์ส่งกันไม่ไหว
 * ★ `label` ยังเป็นข้อความไทยตัวเดิมเป๊ะ เพราะ App component ใช้ label เป็น key ของ state
 *   (`show("กลั่น")`) — เปลี่ยน label เมื่อไหร่ต้องไล่แก้ทั้งไฟล์นั้นด้วย
 */
export type SubTab = {
  slug: string;
  label: string;
  /** D246 — ชื่อสั้นใต้ไอคอนบนแถบล่างของมือถือ (จอ 320 · 5 ช่อง = ช่องละ 64px) */
  short: string;
  icon: PageIconKey;
  /**
   * ความสามารถที่ต้องมีถึงจะเห็นแท็บนี้ (ไม่ระบุ = ใครเข้า workspace นี้ได้ก็เห็น)
   * ★ ใช้กับแท็บที่ทำอะไรได้มากกว่าคนอื่น — โดยเฉพาะ **แท็บตั้งค่าของแต่ละโดเมน**
   */
  cap?: Cap;
  /**
   * D78 — แท็บนี้เกี่ยวกับ "ประเภทสุรา" ไหน (ไม่ระบุ = เห็นเสมอ)
   * โรงที่ทำแต่สุรากลั่นไม่ต้องเห็นแท็บของสุราแช่ และกลับกัน
   * ★ ตัดสินจาก **สินค้าจริงใน products** ไม่ใช่ธงแพ็กเกจ (หลักเดียวกับ D51)
   */
  process?: string;
};

/** ผลิต — ลำดับตรงกับแถบแท็บใน ProductionApp */
export const PRODUCTION_TABS: SubTab[] = [
  { slug: "board", label: "กระดาน batch", short: "กระดาน", icon: "board" },
  { slug: "material", label: "วัตถุดิบ", short: "วัตถุดิบ", icon: "leaf" },
  { slug: "ferment", label: "ลงหมัก", short: "ลงหมัก", icon: "pot" },
  { slug: "monitor", label: "ติดตามหมัก", short: "ติดตาม", icon: "thermo" },
  { slug: "distill", label: "กลั่น", short: "กลั่น", icon: "still", process: "สุรากลั่น" },
  // D94 — โรงที่กลั่นรอบเดียวไม่ต้องใช้ แต่ **ไม่ซ่อน** เพราะไม่มีธงไหนบอกได้ว่าโรงนี้กลั่นซ้ำไหม
  //   (การซ่อนก็คือการเดา — หลักเดียวกับ liquor_type ว่างใน D78/D80)
  { slug: "redistill", label: "กลั่นซ้ำ", short: "กลั่นซ้ำ", icon: "redo", process: "สุรากลั่น" },
  { slug: "dilute", label: "ปรุง/ปรับดีกรี", short: "ปรุง", icon: "drop", process: "สุรากลั่น" },
  { slug: "draw", label: "รินน้ำสุราแช่", short: "ริน", icon: "pour", process: "สุราแช่" },
  { slug: "pack", label: "บรรจุ/จ่าย", short: "บรรจุ", icon: "bottle" },
  { slug: "history", label: "ประวัติ/เทียบ", short: "ประวัติ", icon: "compare" },
  { slug: "stock", label: "สต็อก", short: "สต็อก", icon: "box" },
  { slug: "excise", label: "รายงานสรรพสามิต", short: "รายงาน", icon: "doc" },
  { slug: "master", label: "จัดการข้อมูล", short: "ข้อมูล", icon: "gear", cap: "prod.write" },
];

/** บัญชี — ลำดับตรงกับแถบแท็บใน AccountingApp */
export const ACCOUNTING_TABS: SubTab[] = [
  { slug: "entry", label: "บันทึก", short: "บันทึก", icon: "pen" },
  { slug: "dashboard", label: "แดชบอร์ด", short: "แดชบอร์ด", icon: "chart" },
  { slug: "accounts", label: "บัญชี & เงินสด", short: "บัญชีเงิน", icon: "wallet" },
  { slug: "apar", label: "ลูกหนี้-เจ้าหนี้", short: "ลูก-เจ้าหนี้", icon: "swap" },
  { slug: "bills", label: "ค้นบิล", short: "ค้นบิล", icon: "receipt" },
  { slug: "installments", label: "แบ่งงวด", short: "แบ่งงวด", icon: "calendar" },
  { slug: "price-history", label: "ประวัติราคา", short: "ราคา", icon: "tag" },
  // D218 — "เช็คราคา" (price-check) ยุบเข้าหน้าบันทึกเป็นประเภทหนึ่ง · ลิงก์เก่า AccountingApp พามาหน้าบันทึก
  { slug: "tax-docs", label: "เอกสารสรรพากร", short: "สรรพากร", icon: "doc" },
  { slug: "settings", label: "ตั้งค่า", short: "ตั้งค่า", icon: "gear", cap: "acct.config" },
];

/**
 * ขาย — ที่นี่ slug = key เดิมของ SalesApp อยู่แล้ว (`create`/`orders`/…)
 * role คุมว่าเห็นแท็บไหน (เดิมอยู่ในฟังก์ชัน tabsForRole ของ SalesApp)
 */
export const SALES_TABS: SubTab[] = [
  { slug: "create", label: "＋ สร้างใบเสนอราคา", short: "เสนอราคา", icon: "pen", cap: "sales.write" },
  // D86 — ขายหน้าร้าน (POS) · 🪤 ห้ามย้ายไปเป็นตัวแรก: SalesApp ใช้ allowed[0]
  //       เป็นแท็บปริยาย → วางแรกเมื่อไหร่ หน้าแรกของทุกคนเปลี่ยนทันที
  { slug: "pos", label: "ขายหน้าร้าน", short: "หน้าร้าน", icon: "cart", cap: "sales.write" },
  { slug: "orders", label: "จัดการออเดอร์", short: "ออเดอร์", icon: "receipt" },
  { slug: "warehouse", label: "คลังจัดส่ง", short: "คลัง", icon: "truck", cap: "sales.write" },
  { slug: "sync", label: "ประวัติเชื่อมระบบ", short: "ประวัติ", icon: "swap", cap: "sales.write" },
  { slug: "manage", label: "จัดการข้อมูล", short: "ข้อมูล", icon: "gear", cap: "sales.config" },
];

/** เงินเดือน — เข้าได้ต้องมี `pay.read` อยู่แล้ว · แท็บตั้งค่าการคำนวณต้อง `pay.config` เพิ่ม */
export const PAYROLL_TABS: SubTab[] = [
  { slug: "period", label: "งวดจ่าย", short: "งวดจ่าย", icon: "calendar" },
  { slug: "report", label: "รายงาน", short: "รายงาน", icon: "chart" },
  { slug: "filing", label: "เอกสารยื่น", short: "เอกสาร", icon: "doc" },
  { slug: "employees", label: "พนักงาน", short: "พนักงาน", icon: "people" },
  { slug: "config", label: "ตั้งค่าการคำนวณ", short: "ตั้งค่า", icon: "gear", cap: "pay.config" },
];

/**
 * บาร์/POS (D96)
 *
 * ★ ตอนนี้มี 2 แท็บ — แท็บที่เหลือ (สต็อก · เมนู&สูตร · ลูกค้า · ประวัติบิล · แดชบอร์ด)
 *   มาในเฟสถัดไป · **จงใจยังไม่ลงทะเบียนแท็บที่ยังไม่มีหน้าจอ** ไม่งั้นกดแล้วว่างเปล่า
 *
 * 🚨 `settings` ต้องมาพร้อม `pos` ตั้งแต่เฟสแรก — ไม่มีหน้าตั้งค่า =
 *    ตั้งเลขพร้อมเพย์ไม่ได้ = ปุ่ม QR ปิดตายตลอดกาล และเทสกับแอปธนาคารจริงไม่ได้เลย
 */
export const BAR_TABS: SubTab[] = [
  { slug: "pos", label: "ขาย", short: "ขาย", icon: "glass", cap: "bar.write" },
  { slug: "stock", label: "สต็อก", short: "สต็อก", icon: "box" },
  { slug: "menu", label: "เมนู & สูตร", short: "เมนู", icon: "book" },
  // D129 — ลองชงสูตรใหม่/ทำคอนเทนต์ ตัดสต็อก → ต้องเขียนได้ (ตัวเลขทุนซ่อนจากคนที่ไม่มี bar.config ที่ชั้น data)
  { slug: "lab", label: "ห้องทดลอง", short: "ทดลอง", icon: "flask", cap: "bar.write" },
  { slug: "history", label: "ประวัติบิล", short: "ประวัติ", icon: "receipt" },
  { slug: "customer", label: "ลูกค้า", short: "ลูกค้า", icon: "people" },
  // 🚨 แดชบอร์ดโชว์ **ต้นทุนและกำไร** → ต้อง `bar.config` · พนักงานบาร์ต้องไม่เห็น
  { slug: "dashboard", label: "แดชบอร์ด", short: "แดชบอร์ด", icon: "chart", cap: "bar.config" },
  { slug: "settings", label: "ตั้งค่าบาร์", short: "ตั้งค่า", icon: "gear", cap: "bar.config" },
];

export const WORKSPACE_TABS: Record<string, SubTab[]> = {
  production: PRODUCTION_TABS,
  accounting: ACCOUNTING_TABS,
  bar: BAR_TABS,
  sales: SALES_TABS,
  payroll: PAYROLL_TABS,
};

/**
 * แท็บของหน้าตั้งค่ากลาง — เป็น **route จริง** ไม่ใช่ ?tab=
 * (แต่ละแท็บดึงข้อมูลคนละชุด แยกหน้าจึงโหลดเฉพาะที่ใช้ · ผู้ใช้ทั้งหมดต้องเป็น role main)
 */
export const SETTINGS_TABS: { slug: string; label: string; short: string; icon: PageIconKey; href: string }[] = [
  { slug: "company", label: "กิจการ", short: "กิจการ", icon: "home", href: "/settings/company" },
  { slug: "numbering", label: "เลขเอกสาร", short: "เลขที่", icon: "hash", href: "/settings/numbering" },
  // D205 — เดิม "แบรนด์" (/settings/branding → redirect) · หน้าตาแอป + รูปแบบวันที่ · โลโก้ย้ายไป "กิจการ"
  { slug: "app", label: "แอป", short: "แอป", icon: "sliders", href: "/settings/app" },
  { slug: "notify", label: "แจ้งเตือน", short: "แจ้งเตือน", icon: "bell", href: "/settings/notify" },
  { slug: "users", label: "ผู้ใช้", short: "ผู้ใช้", icon: "people", href: "/settings/users" },
  // D194 — ทาง Y เฟส 7: คัดลอกของตั้งต้น (บาร์ทั้งชุด · กติกาเงินเดือน) จากอีกกิจการเข้ากิจการบนแถบบน
  { slug: "import", label: "นำเข้าจากอีกกิจการ", short: "นำเข้า", icon: "inbox", href: "/settings/import" },
  { slug: "history", label: "ประวัติการแก้ไข", short: "ประวัติ", icon: "clock", href: "/settings/history" },
  { slug: "data", label: "สำรองข้อมูล", short: "สำรอง", icon: "save", href: "/settings/data" },
];

/**
 * แท็บที่ role นี้เห็น (workspace ที่ไม่กรอง role = เห็นครบ)
 * processes = ประเภทสุราที่มีสินค้าจริงในระบบ (D78)
 *   · ไม่ส่งมา หรือส่งมาเป็นเซ็ตว่าง → **เห็นครบ** (ระบบเปล่าที่ยังไม่มีสินค้าต้องไม่หายทั้งแท็บ)
 */
export function tabsFor(workspaceKey: string, role: Role, processes?: string[]): SubTab[] {
  const set = processes && processes.length > 0 ? new Set(processes) : null;
  return (WORKSPACE_TABS[workspaceKey] ?? []).filter(
    (t) => (!t.cap || can(role, t.cap)) && (!set || !t.process || set.has(t.process)),
  );
}

/** slug → label · ไม่รู้จัก = null ให้ผู้เรียกใช้ค่าปริยายของตัวเอง (URL แปลก ๆ ต้องไม่ทำให้หน้าว่าง) */
export function labelFromSlug(workspaceKey: string, slug: string | null | undefined): string | null {
  if (!slug) return null;
  return (WORKSPACE_TABS[workspaceKey] ?? []).find((t) => t.slug === slug)?.label ?? null;
}

/** label → slug · ไม่รู้จัก = สตริงว่าง (ผู้เรียกจะได้ไม่เขียน ?tab= ที่ไม่มีความหมายลง URL) */
export function slugFromLabel(workspaceKey: string, label: string): string {
  return (WORKSPACE_TABS[workspaceKey] ?? []).find((t) => t.label === label)?.slug ?? "";
}

/**
 * รายการในดร็อปดาวน์ของแถบเมนู — คืน href พร้อมใช้
 * · workspace ปกติ → `/production?tab=excise`
 * · ตั้งค่า → route จริง `/settings/company`
 */
export function navSubItems(workspaceKey: string, role: Role, processes?: string[]): { label: string; href: string }[] {
  if (workspaceKey === "settings") {
    return SETTINGS_TABS.map((t) => ({ label: t.label, href: t.href }));
  }
  return tabsFor(workspaceKey, role, processes).map((t) => ({
    label: t.label,
    href: `/${workspaceKey}?tab=${t.slug}`,
  }));
}

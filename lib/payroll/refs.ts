import type { PayComponent, PayMethod, PayPostLeg, PayVariable } from "./types";

/**
 * lib/payroll/refs — ใครอ้างช่องกรอก / ตัวแปร / รายการ ตัวนี้อยู่บ้าง (D245)
 *
 * 🚨 ลบของที่ยังถูกอ้าง = สูตรที่อ้างคิดได้ **0 เงียบ ๆ** (`calc.ts` หา key ไม่เจอถือเป็น 0 · `legs.ts` ก็เช่นกัน)
 *    ⇒ ห้ามลบจนกว่าจะเอาออกจากสูตรก่อน · จอและ server ใช้ไฟล์นี้ร่วมกัน (จอบอกทันที · server เป็นด่านจริง)
 * ★ นับเฉพาะที่**วิธีคิดนั้นใช้จริง** — รายการที่เปลี่ยนเป็น "จำนวนเงินคงที่" แล้วอาจยังมีรหัสช่องเก่าค้างในแถว
 *   ช่องเลือกถูกซ่อนไปแล้ว ถ้านับด้วยผู้ใช้จะลบไม่ได้โดยไม่มีทางแก้
 * ★ ของที่ปิดใช้อยู่ (active = false) นับด้วย — เปิดกลับมาแล้วจะคิดได้ 0
 */
const INPUT_METHODS: readonly PayMethod[] = ["per_unit", "variable", "tier_table"];

/** วิธีคิดนี้เอาค่าจากช่องกรอกไปใช้ไหม */
export const methodUsesInputs = (m: PayMethod) => INPUT_METHODS.includes(m);

const off = (x: { active?: boolean }) => (x.active === false ? " (ปิดอยู่)" : "");

/** ช่องกรอกนี้ถูกใช้ที่ไหนบ้าง — รายการเพิ่ม/หัก · ตัวแปร · สูตรวันทำงาน */
export function inputUsers(
  code: string,
  cfg: { components: PayComponent[]; variables: PayVariable[]; workDayRules: PayVariable[] },
): string[] {
  const inVar = (v: PayVariable) =>
    (v.source === "input" && v.inputKey === code) ||
    (v.steps ?? v.divisors ?? []).some((s) => s.kind === "input" && s.inputKey === code);
  return [
    ...cfg.components
      .filter((c) => methodUsesInputs(c.method) && (c.inputKeys ?? []).includes(code))
      .map((c) => `รายการ "${c.name}"${off(c)}`),
    ...cfg.variables.filter(inVar).map((v) => `ตัวแปร "${v.name}"${off(v)}`),
    ...cfg.workDayRules.filter(inVar).map((v) => `สูตร${v.name}`),
  ];
}

/** ตัวแปรนี้ถูกใช้ในรายการไหนบ้าง */
export function variableUsers(code: string, cfg: { components: PayComponent[] }): string[] {
  return cfg.components
    .filter((c) => c.method === "variable" && c.variableCode === code)
    .map((c) => `รายการ "${c.name}"${off(c)}`);
}

/** รายการเพิ่ม/หักนี้ถูกใช้เป็นยอดของขาลงบัญชีไหนบ้าง */
export function componentUsers(code: string, cfg: { legs: PayPostLeg[] }): string[] {
  return cfg.legs
    .filter((l) => l.amountSource === "component" && l.componentCode === code)
    .map((l) => `ขาลงบัญชี "${l.name}"${off(l)}`);
}

const SHOW = 4;

/** ประโยคบอกว่าลบไม่ได้เพราะอะไร + ต้องทำอะไรก่อน — null = ลบได้ */
export function deleteBlockedText(users: string[]): string | null {
  if (users.length === 0) return null;
  const more = users.length > SHOW ? ` และอีก ${users.length - SHOW} ที่` : "";
  return `ลบไม่ได้ — ยังใช้อยู่ใน ${users.slice(0, SHOW).join(" · ")}${more} · เอาออกจากตรงนั้นก่อน ไม่งั้นยอดจะคิดเป็น 0`;
}

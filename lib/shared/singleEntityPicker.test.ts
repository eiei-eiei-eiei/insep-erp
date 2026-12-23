import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { DOC_GROUPS } from "./docNumbering";

/**
 * D204 — หน้าตั้งค่า "กิจการ" และ "เลขเอกสาร" เลือกกิจการที่แถบบนที่เดียว (ต่อจาก D203 หน้าบัญชี)
 * + ล้างฟอร์มบันทึกบัญชีไม่ถามยืนยัน
 * 🪤 อ่านซอร์สหลังตัดคอมเมนต์ — ตรวจโค้ดจริง ไม่ใช่คำในคอมเมนต์ (D92/D95)
 */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const stripTs = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const code = (p: string) => stripTs(read(p));

const fnBody = (src: string, name: string) => {
  const i = src.indexOf(`export async function ${name}`);
  expect(i, `ไม่พบ ${name}`).toBeGreaterThanOrEqual(0);
  const j = src.indexOf("\nexport ", i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};

describe("D204 ตั้งค่า → กิจการ: ข้อมูลกิจการ = กิจการบนแถบบน", () => {
  const card = code("app/(app)/settings/_components/CompanyCard.tsx");
  const page = code("app/(app)/settings/company/page.tsx");
  const actions = code("app/(app)/settings/actions.ts");

  it("ไม่มีตัวเลือก 'กิจการที่กำลังแก้' ของการ์ดเองแล้ว · กิจการ = current.entityId · มีป้ายกิจการ", () => {
    expect(card).not.toMatch(/pickEntity/);
    expect(card).not.toMatch(/setEntityId/);
    expect(card).not.toMatch(/entities\.map\(\(en\) => \(\s*<option/);
    expect(card).toMatch(/const entityId = current\.entityId;/);
    expect(card).toMatch(/<ScreenEntityBadge entity=\{current\} \/>/);
  });
  it("page ใส่ key ตามแถบบน (สลับแล้วฟอร์มไม่ค้างค่ากิจการเก่า · D189)", () => {
    expect(page).toMatch(/key=\{current\.entityId\}/);
  });
  it("บันทึกข้อมูลกิจการผ่านด่านกิจการของจอก่อน update (RLS entities_upd เปิดทุกกิจการให้ admin)", () => {
    const fn = fnBody(actions, "saveEntityInfoAction");
    const guard = fn.indexOf('guardScreenEntity(supabase, entityId, "admin")');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(fn.indexOf('.from("entities")'));
  });
});

describe("D204 ตั้งค่า → เลขเอกสาร: ทุกกลุ่มเป็นของกิจการบนแถบบน", () => {
  const data = code("app/(app)/settings/settings-data.ts");
  const page = code("app/(app)/settings/numbering/page.tsx");
  const card = code("app/(app)/settings/_components/DocNumberingCard.tsx");
  const actions = code("app/(app)/settings/actions.ts");

  it("ตัวอ่านไม่รับกิจการจาก URL แล้ว · อ่านของกิจการบนแถบบน (readScreenEntity) ครั้งเดียว", () => {
    const fn = fnBody(data, "getDocNumberingSettings");
    expect(fn).toMatch(/getDocNumberingSettings\(\): Promise/);
    expect(fn).not.toMatch(/entityOf/);
    expect(fn).not.toMatch(/params\./);
    expect(fn).toMatch(/readScreenEntity\(supabase\)/);
    expect(fn).toMatch(/fn_doc_numbering_list", \{ p_entity: current\.entityId \}/);
    expect(page).not.toMatch(/searchParams/);
    expect(page).toMatch(/key=\{current\.entityId\}/);
  });
  it("การ์ดไม่มีตัวเลือกกิจการต่อกลุ่ม · ไม่ router.push ไป ?bar=&wht= · มีป้ายกิจการ", () => {
    expect(card).not.toMatch(/pickEntity/);
    expect(card).not.toMatch(/entityOf/);
    expect(card).not.toMatch(/\/settings\/numbering\?/);
    expect(card).toMatch(/<ScreenEntityBadge entity=\{current\} \/>/);
  });
  it("ข้อความกลุ่มไม่บอกให้ 'เลือกกิจการด้านล่าง' อีก (ไม่มีช่องให้เลือกแล้ว)", () => {
    for (const g of DOC_GROUPS) expect(g.note ?? "", g.title).not.toContain("เลือกกิจการด้านล่าง");
  });
  it("บันทึก/คืนค่ารูปแบบเลข ผ่านด่านกิจการของจอก่อนเรียก RPC", () => {
    for (const [name, rpc] of [["saveDocNumberAction", "fn_doc_numbering_save"], ["resetDocNumberAction", "fn_doc_numbering_reset"]]) {
      const fn = fnBody(actions, name);
      const guard = fn.indexOf("guardNumberingEntity(supabase, input.entityId)");
      expect(guard, name).toBeGreaterThan(0);
      expect(guard, name).toBeLessThan(fn.indexOf(rpc));
    }
    expect(actions).toMatch(/async function guardNumberingEntity[\s\S]*?guardScreenEntity\(supabase, entityId, "admin"\)/);
  });
});

describe("D204 บัญชี → บันทึก: ล้างฟอร์มกดแล้วล้างทันที", () => {
  const entry = code("app/(app)/accounting/_components/EntryTab.tsx");
  it("ปุ่มล้างฟอร์มเรียก clearForm ตรง ๆ ไม่ถามยืนยัน", () => {
    // D229 — ปุ่มตัวหนังสือย้ายไป TextBtn ตัวกลาง (จอสัมผัส 44px)
    expect(entry).toMatch(/<TextBtn type="button" onClick=\{clearForm\}[^>]*>[\s\S]{0,80}ล้างฟอร์ม<\/TextBtn>/);
    expect(entry).not.toContain("ล้างฟอร์มทั้งหมด?");
  });
});

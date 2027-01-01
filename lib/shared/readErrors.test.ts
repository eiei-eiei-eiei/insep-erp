import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { voidInvoiceConfirm } from "@/lib/sales/installments";
import { reopenConfirm } from "@/lib/production/monthClose";

/**
 * D245 — **อ่านไม่ได้ ≠ ไม่มีข้อมูล** (D89) ทั้ง repo: ห้ามอ่านจาก Supabase แล้วรับแค่ `data` ทิ้ง `error`
 * ที่ผ่านมาแก้ทีละจุดที่เจอ แล้วจุดใหม่ก็เกิดซ้ำ ⇒ สแกนทุกไฟล์แทน
 *
 * เจอแดง: ตัวอ่านใช้ `mustRead(res, "ชื่อข้อมูล")` · ปุ่มบันทึกใช้ `const { data, error }` แล้ว `return fail(…)` **ก่อนเขียน**
 */
const ROOT = path.resolve(__dirname, "../..");
const strip = (s: string) => s.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const files: { rel: string; code: string }[] = [];
function walk(dir: string) {
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$|\.generated\.ts$/.test(e.name)) {
      files.push({ rel, code: strip(readFileSync(path.join(ROOT, rel), "utf8")) });
    }
  }
}
walk("app");
walk("lib");
const src = (f: string) => files.find((x) => x.rel === f)!.code;

/**
 * จุดที่รับแค่ data ได้ (จำนวนต่อไฟล์) — อ่านพลาดแล้ว**ไม่มีข้อมูลผิดถูกบันทึก/พิมพ์**
 * · ผู้ใช้/บทบาท (auth · profiles): อ่านไม่ได้ = ถือว่าไม่มีสิทธิ์ (fail closed)
 * · เมนู/แบรนด์/ชื่อผู้กดปิดเดือน: แค่การแสดงผล · แพ็กเกจ: ไม่รู้ = โชว์ครบ (D53 ตั้งใจ)
 * · ค่างวด/slug ใน /platform: อ่านไม่ได้ = หยุด ไม่เขียนต่อ (หรือ unique ใน DB กัน)
 */
const OK: Record<string, number> = {
  "app/(app)/accounting/data.ts": 2,
  "app/(app)/bar/actions.ts": 1,
  "app/(app)/bar/data.ts": 2,
  "app/(app)/layout.tsx": 6,
  "app/(app)/production/excise-actions.ts": 1,
  "app/(app)/sales/actions.ts": 2,
  "app/(app)/sales/data.ts": 2,
  "app/(app)/settings/data/actions.ts": 1,
  "app/(app)/settings/layout.tsx": 1,
  "app/(app)/settings/users/actions.ts": 2,
  "app/(auth)/change-password/actions.ts": 1,
  "app/(auth)/login/page.tsx": 1,
  "app/(auth)/oauth/consent/page.tsx": 1,
  "app/(platform)/platform/actions.ts": 1,
  "lib/line.ts": 1,
  "lib/platform/auth.ts": 3,
  "lib/platform/billing-db.ts": 3,
  "lib/platform/provision.ts": 3,
  "lib/shared/guard.ts": 1,
  "lib/shared/logoStorage.ts": 2,
  "lib/shared/tenant-plan.ts": 1,
};

/** `const { data } = await …` และ `{ data: x }` ใน `const [ … ] = await Promise.all(…)` ที่ไม่ได้รับ error มาด้วย */
function droppedErrors(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/const\s+(\[[^\]]*\]|\{ data[^}=]*\})\s*=\s*\(?await\b/g)) {
    for (const d of m[1].matchAll(/\{ data(?:\s*:\s*(\w+))?\s*\}/g)) out.push(d[1] ?? "data");
  }
  return out;
}

describe("D245 — อ่านจาก Supabase แล้วทิ้ง error", () => {
  it("ตัวสแกนจับได้จริง (positive control)", () => {
    expect(droppedErrors(`const { data } = await db.from("x").select()`)).toEqual(["data"]);
    expect(droppedErrors(`const { data: rows } = await db.from("x")`)).toEqual(["rows"]);
    expect(droppedErrors(`const [{ data: a }, { data: b, error: e }, c] =\n    await Promise.all([])`)).toEqual(["a"]);
    expect(droppedErrors(`const { data, error } = await db.from("x")`)).toEqual([]);
    expect(files.length).toBeGreaterThan(300);
  });

  it("🚨 ไม่มีจุดใหม่ที่รับแค่ data (เดิม: คิดเงินเดือนโดยไม่มีรายการเพิ่ม/หัก · รหัสซ้ำทับของเดิม · 50ทวิ หัวว่าง)", () => {
    const found: Record<string, number> = {};
    for (const f of files) {
      const n = droppedErrors(f.code).length;
      if (n) found[f.rel] = n;
    }
    expect(found).toEqual(OK);
  });

  it("🚨 ผลใน Promise.all ที่ใช้ `x.data ?? []` ต้องตรวจ x.error หรือผ่าน mustRead ในไฟล์เดียวกัน", () => {
    const bad: string[] = [];
    let seen = 0;
    for (const f of files) {
      for (const m of f.code.matchAll(/\((\w+)\.data \?\? (?:\[\]|\{\})\)/g)) {
        seen++;
        const v = m[1];
        const checked = new RegExp(`\\b${v}\\.error\\b|mustRead(?:<[^(]*>)?\\(\\s*${v}\\b|for \\(const \\w+ of \\[[^\\]]*\\b${v}\\b[^\\]]*\\]\\)[^\\n]*\\.error`).test(f.code);
        if (!checked) bad.push(`${f.rel}: ${v}`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect([...new Set(bad)].sort()).toEqual([
      // คำแนะนำในช่องพิมพ์ (หมวด/ชื่อคู่ค้า) ของขาลงบัญชีเงินเดือน — พิมพ์เองได้ ไม่ควรทำให้เปิดหน้าไม่ได้
      "app/(app)/payroll/data.ts: cats",
      "app/(app)/payroll/data.ts: contacts",
      // ชื่อกิจการ/สินค้าในข้อความ LINE — อ่านไม่ได้ส่งเป็นรหัสแทน (คำเตือนสำคัญกว่าชื่อสวย · D225)
      "app/api/cron/stock-recompute/route.ts: entRes",
      "app/api/cron/stock-recompute/route.ts: prodRes",
    ]);
  });

  it("จอไม่แสดงประโยคอังกฤษของ Next.js: catch ในหน้าจอใช้ thrownText() ไม่ใช่ e.message ตรง ๆ", () => {
    const raw = files.filter((f) => f.rel.startsWith("app/") && f.rel.endsWith(".tsx") && /e instanceof Error \? e\.message/.test(f.code)).map((f) => f.rel);
    expect(raw.sort()).toEqual([]);
  });
});

describe("D245 — จอที่โหลดเองต้องรับกรณีอ่านไม่ได้", () => {
  it("แก้ใบเสนอราคา: ล้างตะกร้าก่อนโหลดรายการ (เดิมของใบก่อนหน้าค้าง → บันทึกทับออเดอร์ผิดใบ)", () => {
    const q = src("app/(app)/sales/_components/useQuotation.tsx"); // D251 — สมองย้ายจาก QuotationTab
    // รายการ + แผนงวดอ่านคู่กัน: อันใดอันหนึ่งอ่านไม่ได้ = ตะกร้าว่าง บันทึกไม่ได้ (เดิมแผนมาช้า/อ่านไม่ได้แล้วบันทึก = แผนงวดหาย)
    expect(q).toMatch(/setItems\(\[\]\);[\s\S]{0,700}Promise\.all\(\[getOrderItemsAction\(editOrder\.quNo\), getOrderPlanAction\(editOrder\.quNo\)\]\)[\s\S]{0,700}setItems\(its\.map[\s\S]{0,60}\.catch\(/);
    expect(q).toMatch(/if \(!customer \|\| items\.length === 0/);
  });

  it("🚨 ไม่มี xxxAction().then(set…) ที่ไม่มี .catch — อ่านไม่ได้แล้วจอค้างค่าเดิมเงียบ ๆ", () => {
    const bad = files.filter((f) => f.rel.endsWith(".tsx")).flatMap((f) =>
      [...f.code.matchAll(/\b((?:get|list|next|search)\w+Action)\([^;\n]*\)\.then\([^\n]*\)(?:;[^\n]*|\s*\.catch\([^\n]*)?$/gm)].filter((m) => !m[0].includes(".catch(")).map((m) => `${f.rel.split("/").pop()}: ${m[1]}`));
    // รายการแนะนำในดรอปดาวน์ (หมวด/งานของสินค้า) — พิมพ์เองได้ ไม่มีค่าผิดถูกบันทึก
    expect(bad.sort()).toEqual(["BillsTab.tsx: getItemHistoryAction", "useEntry.tsx: getItemHistoryAction"]);
  });
});

describe("D245 — เช็กลิสต์ฟอร์ม ภส.: อ่านไม่ได้ ≠ ยังไม่ได้สร้าง", () => {
  const tab = src("app/(app)/production/_components/ExciseTab.tsx");
  it("ข้อมูลพ่วงเดือนที่อ่าน + อ่านไม่ได้ขึ้นแถบแดงมีปุ่มลองใหม่ + ไม่เดาว่ายังไม่ครบ", () => {
    expect(tab).toMatch(/runsRead\.data\?\.month === month \? runsRead\.data\.runs : null/);
    expect(tab).toMatch(/<LoadError err=\{runsRead\.err\} onRetry=\{runsRead\.reload\}/);
    expect(tab).toMatch(/\{runs && <ReportChecklist/);
    expect(tab).toMatch(/doneRuns !== null && closeWarnText/);
  });
});

describe("D245 — ถามก่อนทำรายการที่ย้อนไม่ได้", () => {
  it("ยกเลิกใบแจ้งหนี้งวด: บอกงวด + เลขใบ · ปุ่มปิดเขียน 'กลับ' ไม่ใช่ 'ยกเลิก' ซ้อนกัน", () => {
    const c = voidInvoiceConfirm({ seq: 2, invNo: "INV-69-0012" });
    expect(c.title).toContain("งวดที่ 2");
    expect(c.detail).toContain("INV-69-0012");
    expect(c).toMatchObject({ danger: true, cancelText: "กลับ", confirmText: "ยกเลิกใบแจ้งหนี้" });
  });

  it("ถอนปิดเดือน: บอกเดือน + ผลต่อฟอร์มที่ยื่นไปแล้ว", () => {
    const c = reopenConfirm("พ.ย. 2569");
    expect(c.title).toContain("พ.ย. 2569");
    expect(c.detail).toMatch(/ยื่นงบเดือนไปแล้ว.*ไม่ตรง/);
    expect(c).toMatchObject({ danger: true, cancelText: "กลับ" });
  });

  it("🚨 ถามก่อนยิงเสมอ — ask() อยู่ก่อน action และตอบ 'กลับ' = return", () => {
    const plan = src("app/(app)/sales/_components/PlanPanel.tsx");
    expect(plan).toMatch(/if \(!\(await ask\(voidInvoiceConfirm\(i\)\)\)\) return;\s*voidSaver\.run\(\(\) => voidInstallmentInvoiceAction\(/);
    expect(plan.match(/voidInstallmentInvoiceAction\(/g)).toHaveLength(1);
    const tab = src("app/(app)/production/_components/ExciseTab.tsx");
    expect(tab).toMatch(/if \(!\(await ask\(reopenConfirm\([^\n]*\)\)\)\) return;\s*void runClose\(\(\) => reopenExciseMonthAction\(/);
    expect(tab.match(/reopenExciseMonthAction\(/g)).toHaveLength(1);
  });
});

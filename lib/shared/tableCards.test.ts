import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * D244 — ตารางทุกตัวในแอปต้องพอดีจอมือถือ (ไม่ต้องเลื่อนขวาถึงเห็นครบ)
 * ตารางหนึ่งตัวต้องเข้าข้อใดข้อหนึ่ง:
 *   1. `tbl tbl-cards`  — แถวกลายเป็นการ์ดด้วย CSS
 *   2. `max-md:block`   — จัดการ์ดเองด้วยคลาส
 *   3. อยู่ในทางของจอคอม — `!phone && <…>` / `phone ? การ์ด : (…)` / กรอบ `hidden … md:block`
 *   4. อยู่ใน FITS — 2-3 ช่องสั้น ๆ ที่วัดบนจอ 320 แล้วพอดี
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p.replace(/\\/g, "/"));
  }
  return out;
}
/** ตารางที่ไม่เป็นการ์ดบนมือถือในซอร์สหนึ่งไฟล์ — คืนเลขบรรทัด */
export function wideTables(src: string): number[] {
  const bad: number[] = [];
  for (const m of src.matchAll(/<table\b[^>]*>/g)) {
    if (/\btbl-cards\b|max-md:block/.test(m[0])) continue;
    // ดูเฉพาะช่วงหลังตารางตัวก่อนหน้า (กันเอาเงื่อนไขของตารางอื่นมานับ)
    const before = src.slice(Math.max(src.lastIndexOf("</table>", m.index), 0), m.index);
    if (/!phone && |hidden overflow-x-auto md:block/.test(before)) continue;
    if (/\bphone \? /.test(before) && /:\s*\(?\s*(<>\s*)?<div className="[^"]*overflow-x-auto[^"]*">\s*$/.test(before)) continue;
    bad.push(src.slice(0, m.index).split("\n").length);
  }
  return bad;
}
/** วัดบนจอ 320 แล้วพอดี */
const FITS: Record<string, number> = {
  "app/(app)/sales/_components/WarehouseTab.tsx": 1, // รายการในใบรอจัดส่ง (ชื่อ · จำนวน)
  "app/(app)/sales/_components/CreditNoteDialog.tsx": 2, // คืนสินค้า (ชื่อ · คืนได้อีก · ช่องกรอก) + สรุปยอด
  "app/(app)/sales/_components/CancelOrderDialog.tsx": 1, // สรุปยอดใบลดหนี้
  "app/(app)/bar/_components/CreditNoteDialog.tsx": 1, // สรุปยอดใบลดหนี้
  "app/(app)/bar/_components/LabTab.tsx": 1, // สรุปทุน (ชื่อ · ทุน)
  "app/(app)/payroll/_components/ReportTab.tsx": 1, // สรุปทั้งบริษัท (รายการ · รวมทั้งปี)
  "app/(app)/payroll/_components/TaxDetailModal.tsx": 1, // ที่มาของภาษี
  "app/(app)/settings/data/_components/data-manager.tsx": 1, // ข้อมูลในไฟล์ (ชื่อ · จำนวนแถว)
};

describe("🚨 ตารางทุกหน้าพอดีจอมือถือ (D244)", () => {
  it("ตารางใหม่ต้องเป็นการ์ดบนมือถือ (tbl-cards หรือ ListCard + usePhone)", () => {
    const found: Record<string, number[]> = {};
    const files = walk("app").concat(walk("lib"));
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) {
      const rows = wideTables(readFileSync(f, "utf8").replace(/\r\n/g, "\n").replace(/^\s*\*.*$/gm, ""));
      if (rows.length && rows.length !== FITS[f]) found[f] = rows;
      if (FITS[f] !== undefined && !rows.length) found[f] = [-1]; // ลิสต์ยกเว้นค้าง — เอาออก
    }
    expect(found).toEqual({});
  });
  it("ตัวตรวจจับได้จริงทั้งสองทาง", () => {
    expect(wideTables(`<div className="overflow-x-auto"><table className="tbl">`)).toEqual([1]);
    expect(wideTables(`<table className="tbl tbl-cards">`)).toEqual([]);
    expect(wideTables(`{!phone && <div className="overflow-x-auto">\n<table className="tbl">`)).toEqual([]);
    expect(wideTables(`phone ? (<ListCard/>) : (\n<div className="overflow-x-auto">\n<table className="tbl">`)).toEqual([]);
    // เงื่อนไขของตารางก่อนหน้าไม่ครอบตัวถัดไป
    expect(wideTables(`{!phone && <table className="tbl"></table>}\n<div><table className="tbl">`)).toEqual([2]);
    // `cond ? ว่าง : ตาราง` ที่ไม่เกี่ยวกับมือถือ ไม่นับว่าผ่าน
    expect(wideTables(`rows.length === 0 ? (<p/>) : (\n<div className="overflow-x-auto">\n<table className="tbl">`)).toEqual([3]);
  });
  it("🪤 minWidth ของ TableWrap มีผลเฉพาะจอกว้าง — ไม่งั้นการ์ดบนมือถือยังล้นจอ", () => {
    const ui = readFileSync("lib/shared/ui.tsx", "utf8");
    expect(ui).toContain('minWidth ? "md:min-w-(--tbl-min)" : undefined');
    expect(ui).not.toMatch(/style=\{minWidth \? \{ minWidth \}/);
  });
});

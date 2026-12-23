/**
 * D230 — สคริปต์ตรวจบิลขาย/เงินเดือน/ภาษี ก่อนลงล็อก 0135 ต้อง "อ่านอย่างเดียว" (คำตัดสินข้อ 2 ของเจ้าของ: รายงาน ไม่ซ่อม)
 * อ่านซอร์สจริง (ตัดคอมเมนต์ทิ้งก่อน — คำในคอมเมนต์ห้ามทำให้เทสผ่าน/แดง · D92/D95)
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SRC = readFileSync(fileURLToPath(new URL("./system-tx-audit.ts", import.meta.url)), "utf8");
/** ตัดคอมเมนต์ทั้งแบบบล็อกและบรรทัด (ไม่แตะ // ในสตริง URL เพราะสคริปต์ไม่มี) */
const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("system-tx-audit อ่านอย่างเดียว", () => {
  it("ไม่มีคำสั่งเขียนผ่าน supabase-js สักตัว", () => {
    for (const w of [".insert(", ".update(", ".upsert(", ".delete(", ".rpc("]) {
      expect(CODE.includes(w), `พบ ${w} ในสคริปต์ตรวจ`).toBe(false);
    }
  });
  it("ไม่มี SQL เขียนแฝงในสตริง", () => {
    expect(/\b(insert\s+into|update\s+\w+\s+set|delete\s+from|truncate)\b/i.test(CODE)).toBe(false);
  });
  it("อ่านแบบวนครบทุกหน้า (D212) และข้าม tenant ทดสอบ", () => {
    expect(CODE).toMatch(/\.range\(from, from \+ PAGE - 1\)/);
    expect(CODE).toMatch(/startsWith\("zz-test-"\)/);
  });
  it("ครอบทั้ง 3 source ที่ 0135 ล็อก", async () => {
    const m = await import("./system-tx-audit");
    expect([...m.AUDIT_SOURCES]).toEqual(["sales", "payroll", "tax"]);
  });
});

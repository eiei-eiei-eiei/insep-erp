import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  DB_LOCKED_SOURCES, BAR_LOCK_SOURCES, SYSTEM_LOCK_SOURCES, LOCKED_META_FIELDS, LOCK_FREE_FIELDS, LOCK_SETTLE_FIELDS,
  LOCKED_META_BUTTON, LOCKED_META_ACCOUNT_OPEN, LOCK_FIX, SALES_CN_FIX, TX_SOURCES,
  lockedMetaPatch, systemTxLock, apArVoidLock,
} from "./txLock";
import { sourceFixText } from "./entityMove";

/**
 * D224 (Q11 ทาง ก) / D230 — ปุ่มแก้ไข/ยกเลิกของบิลที่ DB ล็อก ต้องเทา + บอกเหตุผลบนจอ
 * 🚨 จอบอกว่า "ล็อก" ได้เฉพาะ source ที่มี trigger รองรับจริง — ไม่งั้นจอโกหก (ทางอื่นยังแก้ได้)
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const SQL_0132 = read("supabase/migrations/20261222000132_bar_tax_invoice.sql");
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

describe("systemTxLock", () => {
  it("แถวสรุปยอดขายบาร์ → เหตุผล + ไปแก้ที่ไหน (ข้อความ SOURCE_FIX.bar เดิม)", () => {
    const t = systemTxLock({ source: "bar" });
    expect(t).toContain("แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้");
    expect(t).toContain(sourceFixText("bar"));
    expect(t).toContain("บาร์ → แดชบอร์ด");
  });

  it("D230 — ขาย/เงินเดือน/ภาษี ล็อก + บอกหน้าต้นทาง", () => {
    expect(systemTxLock({ source: "sales", type: "รายรับ" })).toContain("ขาย → จัดการออเดอร์");
    expect(systemTxLock({ source: "payroll", type: "รายจ่าย" })).toContain("เงินเดือน → งวดจ่าย");
    expect(systemTxLock({ source: "tax", type: "รายจ่าย" })).toContain("บัญชี → เอกสารสรรพากร");
  });

  it("D230 Q2 — ใบลดหนี้ขาย: ไม่ชี้ไปหน้าที่ยกเลิกไม่ได้ · บอกทางชำระ", () => {
    const t = systemTxLock({ source: "sales", type: "ลดหนี้ขาย" });
    expect(t).toContain(SALES_CN_FIX);
    expect(t).not.toContain("ขาย → จัดการออเดอร์");
  });

  it("แถวที่คีย์เอง/ย้ายข้อมูล/สำรองจ่าย → ไม่ล็อกด้วยตัวนี้ (กติกาเดิมของจอ)", () => {
    for (const s of ["ui", "claude", "migration", "advance", null, undefined, ""]) {
      expect(systemTxLock({ source: s }), String(s)).toBeNull();
    }
  });

  it("ทุก source ที่ล็อก มีประโยคไปแก้ที่ไหน (Record — TS คุม แต่กันค่าว่าง)", () => {
    for (const s of DB_LOCKED_SOURCES) expect(LOCK_FIX[s].length, s).toBeGreaterThan(10);
  });

  it("TX_SOURCES ↔ DB_LOCKED_SOURCES ตรงกัน (ล็อกด้วย bar/system guard = อยู่ในลิสต์ล็อก)", () => {
    const fromMap = Object.entries(TX_SOURCES)
      .filter(([, g]) => g === "trg_bar_tx_guard" || g === "trg_system_tx_guard")
      .map(([s]) => s).sort();
    expect(fromMap).toEqual([...DB_LOCKED_SOURCES].sort());
  });

  it("🚨 ฝาแฝด SQL: source ของ bar guard = เงื่อนไข WHEN ของ trg_bar_tx_guard (0132)", () => {
    const m = SQL_0132.match(/create trigger trg_bar_tx_guard[\s\S]*?when \(old\.source = '([a-z]+)'\)/);
    expect(m?.[1]).toBeDefined();
    expect([...BAR_LOCK_SOURCES]).toEqual([m![1]]);
  });

  it("จอค้นบิลใช้ตัวตัดสินนี้ (อ่านซอร์ส) — ปุ่มเทา ไม่ซ่อน + เหตุผลบนจอ", () => {
    const src = read("app/(app)/accounting/_components/BillsTab.tsx");
    expect(src).toContain("systemTxLock(r as BillRow)");
    expect(src).toMatch(/disabled=\{pending \|\| Boolean\(lock\)\}[^\n]*>แก้ไข</);
    expect(src).toMatch(/disabled=\{pending \|\| Boolean\(lock\)\}[^\n]*>ยกเลิก</);
    expect(src).toMatch(/lock && <span[^>]*>\{lock\}<\/span>/);
  });
});

/**
 * 🚨 ฝาแฝด SQL ของ 0135 (`trg_system_tx_guard`) — ไฟล์ 0135 ยังไม่มีจนกว่า 0134 (D228) เข้า main
 *   (ผู้คุมสั่ง: ยก fn_* จากนิยามล่าสุดหลัง 0134) ⇒ ชุดนี้ข้ามไว้จนไฟล์มา · มาแล้วต้องผ่าน
 */
const MIG_DIR = "supabase/migrations";
const sysGuardFile = readdirSync(join(process.cwd(), MIG_DIR))
  .filter((f) => f.endsWith(".sql")).sort().reverse()
  .find((f) => /create\s+trigger\s+trg_system_tx_guard\b/i.test(stripSql(read(`${MIG_DIR}/${f}`))));
describe.skipIf(!sysGuardFile)("🚨 ฝาแฝด SQL 0135 (รอไฟล์ migration — D230 P2 ส่วน DB)", () => {
  const sql = sysGuardFile ? stripSql(read(`${MIG_DIR}/${sysGuardFile}`)) : "";
  it("WHEN ของ trg_system_tx_guard = SYSTEM_LOCK_SOURCES", () => {
    const m = sql.match(/create\s+trigger\s+trg_system_tx_guard[\s\S]*?when\s*\(\s*old\.source\s+in\s*\(([^)]*)\)\s*\)/i);
    const srcs = (m?.[1] ?? "").split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean).sort();
    expect(srcs).toEqual([...SYSTEM_LOCK_SOURCES].sort());
  });
  it("ช่องที่ปล่อย (v_free) = LOCK_FREE_FIELDS · ช่องเคลีย = LOCK_SETTLE_FIELDS", () => {
    const fn = sql.match(/function\s+(?:public\.)?trg_system_tx_guard\s*\(\)[\s\S]*?\$fn\$;/i)?.[0] ?? "";
    for (const f of [...LOCK_FREE_FIELDS, ...LOCK_SETTLE_FIELDS]) expect(fn, f).toContain(`'${f}'`);
  });
  it("ประโยคใน SQL (fn_system_tx_lock_text) = LOCK_FIX ของจอ", () => {
    for (const s of SYSTEM_LOCK_SOURCES) expect(sql, s).toContain(LOCK_FIX[s]);
  });
});

describe("F2-5 / D230 Q3 — แถวที่ล็อกยังแก้หมวด/รายละเอียด/บัญชีเงินได้", () => {
  it("ข้อความล็อกบอกทางแก้หมวด", () => {
    expect(systemTxLock({ source: "bar" })).toContain(`หมวดหมู่/รายละเอียด/บัญชีเงินแก้ได้ที่ปุ่ม ${LOCKED_META_BUTTON}`);
  });
  it("patch มีแค่ category/description (ไม่ส่งบัญชี = คงเดิม) · หมวดว่าง = ไม่บันทึก", () => {
    expect(lockedMetaPatch({ category: "  รายได้บาร์ ", description: " x " })).toEqual({
      ok: true, patch: { category: "รายได้บาร์", description: "x" },
    });
    expect(lockedMetaPatch({ category: " ", description: "x" })).toEqual({ ok: false, error: "เลือกหมวดหมู่" });
  });
  it("ส่งบัญชีมา → patch มี account_name · บิลยังค้าง = ปฏิเสธ · บัญชีว่าง = ปฏิเสธ", () => {
    const r = lockedMetaPatch({ category: "a", description: null, accountName: " กสิกร " });
    expect(r).toEqual({ ok: true, patch: { category: "a", description: "", account_name: "กสิกร" } });
    expect(r.ok && Object.keys(r.patch).sort()).toEqual([...LOCKED_META_FIELDS].sort());
    expect(lockedMetaPatch({ category: "a", accountName: "กสิกร", apArOpen: true })).toEqual({ ok: false, error: LOCKED_META_ACCOUNT_OPEN });
    expect(lockedMetaPatch({ category: "a", accountName: " " })).toEqual({ ok: false, error: "เลือกบัญชีเงิน" });
  });
  it("ช่องที่ปุ่มนี้เขียน ⊂ ช่องที่ 0135 ปล่อย (ไม่งั้นปุ่มนี้ล้มบนแถวขาย/เงินเดือน/ภาษี)", () => {
    for (const f of LOCKED_META_FIELDS) expect(LOCK_FREE_FIELDS as readonly string[], f).toContain(f);
  });
  it("🚨 ฝาแฝด SQL: ช่องที่ปล่อยแก้ ไม่อยู่ในรายชื่อด่าน IS DISTINCT FROM ของ 0132", () => {
    const fn = SQL_0132.match(/function trg_bar_tx_guard\(\)[\s\S]*?end \$fn\$;/)?.[0] ?? "";
    expect(fn).toContain("is distinct from");
    for (const f of LOCKED_META_FIELDS) expect(fn, f).not.toMatch(new RegExp(`new\\.${f}\\b`));
    for (const f of ["net_amount", "vat_amount", "transaction_date", "status"]) expect(fn, f).toMatch(new RegExp(`new\\.${f}\\b`));
  });
  it("action เขียนด้วย patch จาก lockedMetaPatch เท่านั้น · สถานะค้างอ่านจาก DB · จอมีปุ่มบนแถวที่ล็อก (อ่านซอร์ส)", () => {
    const act = read("app/(app)/accounting/actions.ts");
    const body = act.match(/export async function updateLockedTxMetaAction[\s\S]*?\n}\n/)?.[0] ?? "";
    expect(body).toContain("lockedMetaPatch({ ...input, apArOpen })");
    expect(body).toMatch(/select\("ap_ar_status"\)/);
    expect(body).toContain(".update(v.patch)");
    const src = read("app/(app)/accounting/_components/BillsTab.tsx");
    expect(src).toMatch(/!readOnly && lock && <Button size="sm" onClick=\{\(\) => setMetaRow\(r\)\}/);
    expect(src).toContain("updateLockedTxMetaAction(row.tx_id, { category, description, ...(account !== origAcc ? { accountName: account } : {}) })");
    // บิลค้าง: ไม่โชว์ตัวเลือกบัญชี + บอกเหตุผล (D83)
    expect(src).toMatch(/apArOpen\s*\?\s*<p[^>]*>\{LOCKED_META_ACCOUNT_OPEN\}<\/p>/);
  });
});

describe("D230 — แท็บลูกหนี้-เจ้าหนี้: ยกเลิกเทา · ชำระยังทำได้", () => {
  it("apArVoidLock ตาม source + ใบลดหนี้ขายมีประโยคของตัวเอง", () => {
    expect(apArVoidLock({ source: "ui" })).toBeNull();
    expect(apArVoidLock({ source: "migration" })).toBeNull();
    expect(apArVoidLock({ source: "payroll", type: "รายจ่าย" })).toContain(LOCK_FIX.payroll);
    expect(apArVoidLock({ source: "sales", type: "ลดหนี้ขาย" })).toContain(SALES_CN_FIX);
  });
  it("จอใช้ตัวตัดสินนี้ · ปุ่มยกเลิก disabled + เหตุผลบนจอ · ปุ่มชำระไม่ผูกกับ lock (อ่านซอร์ส)", () => {
    const src = read("app/(app)/accounting/_components/ApArTab.tsx");
    expect(src).toContain("const voidLock = apArVoidLock(r)");
    expect(src).toMatch(/tone="danger" disabled=\{Boolean\(voidLock\)\}[^\n]*>ยกเลิก</);
    expect(src).toMatch(/voidLock && <p[^>]*>\{voidLock\}<\/p>/);
    expect(src).not.toMatch(/disabled=\{[^}]*voidLock[^}]*\}[^\n]*>ชำระ</);
    const data = read("app/(app)/accounting/data.ts");
    expect(data).toMatch(/source: \(r as unknown as \{ source\?: string \| null \}\)\.source \?\? ""/);
  });
});

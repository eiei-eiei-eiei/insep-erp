import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  DB_LOCKED_SOURCES, BAR_LOCK_SOURCES, SYSTEM_LOCK_SOURCES, LOCKED_META_FIELDS, LOCK_FREE_FIELDS, LOCK_SETTLE_FIELDS,
  LOCKED_META_BUTTON, LOCKED_META_ACCOUNT_OPEN, LOCK_FIX, SALES_CN_FIX, BAR_CN_FIX, TX_SOURCES,
  lockedMetaPatch, systemTxLock, apArVoidLock, lockFixOf,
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

  it("D232 — ใบลดหนี้ขาย: ชี้ไปปุ่มใบลดหนี้ที่จัดการออเดอร์ (ยกเลิก/ออกใบใหม่แทน) · บอกทางชำระ · ไม่บอกให้แจ้งผู้ดูแล", () => {
    // D230 Q2 เคยห้ามชี้ไปจัดการออเดอร์ (ตอนนั้นยังไม่มีปุ่มยกเลิกใบลดหนี้) — D232 ทำปุ่มแล้ว
    const t = systemTxLock({ source: "sales", type: "ลดหนี้ขาย" });
    expect(t).toContain(SALES_CN_FIX);
    expect(t).toContain("ขาย → จัดการออเดอร์ → ใบลดหนี้");
    expect(t).toContain("กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้");
    expect(t).not.toContain("แจ้งผู้ดูแลระบบ");
  });

  it("D228 → D230 (NEXT_STEPS 0.-45) — ใบลดหนี้บาร์: ชี้ไปยกเลิกใบลดหนี้ที่ประวัติบาร์ ไม่ใช่ถอนวัน", () => {
    const t = systemTxLock({ source: "bar", type: "ลดหนี้ขาย" });
    expect(t).toContain(BAR_CN_FIX);
    expect(t).not.toContain("บาร์ → แดชบอร์ด");
    expect(apArVoidLock({ source: "bar", type: "ลดหนี้ขาย" })).toContain(BAR_CN_FIX);
    // แถวรายรับบาร์ปกติยังชี้ไปถอนวันเหมือนเดิม
    expect(lockFixOf("bar", "รายรับ")).toBe(LOCK_FIX.bar);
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
    // D244 — ล็อก + สิทธิ์ ตัดสินที่ billRowActions ที่เดียว (พฤติกรรมเทสใน rowActions.test.ts) · จอวาดตามลิสต์
    expect(src).toContain("billRowActions(r as BillRow, !readOnly)");
    expect(src).toMatch(/disabled=\{a\.disabled \|\| Boolean\(a\.reason\)\}[^\n]*>\{a\.label\}</);
    expect(src).toMatch(/lock && <span[^>]*>\{lock\}<\/span>/);
  });
});

/**
 * 🚨 ฝาแฝด SQL ของ 0135 (`trg_system_tx_guard` · `trg_system_tx_items_guard` · `fn_system_tx_lock_text`)
 *   หาไฟล์ migration ล่าสุดที่สร้าง trigger นี้ — ไม่มี = แดง (0135 มาแล้ว ห้ามข้าม)
 */
const MIG_DIR = "supabase/migrations";
const sysGuardFile = readdirSync(join(process.cwd(), MIG_DIR))
  .filter((f) => f.endsWith(".sql")).sort().reverse()
  .find((f) => /create\s+trigger\s+trg_system_tx_guard\b/i.test(stripSql(read(`${MIG_DIR}/${f}`))));
/** นิยามล่าสุดของ fn_system_tx_lock_text (ไฟล์ท้ายสุดที่สร้าง) — ตัดคอมเมนต์แล้ว */
function latestLockText(): string {
  let last = "";
  for (const f of readdirSync(join(process.cwd(), MIG_DIR)).filter((x) => x.endsWith(".sql")).sort()) {
    const m = stripSql(read(`${MIG_DIR}/${f}`)).match(/function\s+(?:public\.)?fn_system_tx_lock_text\s*\([^)]*\)[\s\S]*?\$fn\$;/i);
    if (m) last = m[0];
  }
  return last;
}
describe("🚨 ฝาแฝด SQL 0135", () => {
  const sql = sysGuardFile ? stripSql(read(`${MIG_DIR}/${sysGuardFile}`)) : "";
  const fnOf = (name: string) =>
    sql.match(new RegExp(`function\\s+(?:public\\.)?${name}\\s*\\([^)]*\\)[\\s\\S]*?\\$fn\\$;`, "i"))?.[0] ?? "";
  it("มีไฟล์ migration ที่สร้าง trg_system_tx_guard", () => {
    expect(sysGuardFile).toBeDefined();
  });
  it("WHEN ของ trg_system_tx_guard = SYSTEM_LOCK_SOURCES", () => {
    const m = sql.match(/create\s+trigger\s+trg_system_tx_guard[\s\S]*?when\s*\(\s*old\.source\s+in\s*\(([^)]*)\)\s*\)/i);
    const srcs = (m?.[1] ?? "").split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean).sort();
    expect(srcs).toEqual([...SYSTEM_LOCK_SOURCES].sort());
  });
  it("ช่องที่ปล่อย (v_free) = LOCK_FREE_FIELDS ตามลำดับ · ช่องเคลีย = LOCK_SETTLE_FIELDS", () => {
    const fn = fnOf("trg_system_tx_guard");
    const free = fn.match(/v_free\s+text\[\]\s*:=\s*array\[([^\]]*)\]/i)?.[1] ?? "";
    expect(free.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...LOCK_FREE_FIELDS]);
    const settle = fn.match(/v_free\s*:=\s*v_free\s*\|\|\s*array\[([^\]]*)\]/i)?.[1] ?? "";
    expect(settle.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...LOCK_SETTLE_FIELDS]);
    // ปล่อยช่องเคลียเฉพาะ "ค้าง → เคลียแล้ว"
    expect(fn).toMatch(/old\.ap_ar_status is not null and new\.ap_ar_status is null/);
  });
  it("ทุก trigger ปล่อย role ที่ไม่ใช่ authenticated/anon (definer ของต้นทาง) และตัวเองไม่ใช่ definer", () => {
    for (const name of ["trg_system_tx_guard", "trg_system_tx_items_guard"]) {
      const fn = fnOf(name);
      expect(fn, name).toMatch(/if current_user not in \('authenticated', 'anon'\) then\s+return coalesce\(new, old\);/);
      expect(fn, name).not.toMatch(/security\s+definer/i);
    }
  });
  it("ด่านรายการสินค้า (Q4) ครอบทุก source ที่ล็อก รวมบาร์", () => {
    const fn = fnOf("trg_system_tx_items_guard");
    const lists = [...fn.matchAll(/v_src in \(([^)]*)\)/g)].map((m) => m[1].split(",").map((s) => s.trim().replace(/'/g, "")).sort());
    expect(lists.length).toBe(2);
    for (const l of lists) expect(l).toEqual([...DB_LOCKED_SOURCES].sort());
    expect(sql).toMatch(/create trigger trg_system_tx_items_guard before insert or update or delete on transaction_items/);
  });
  it("ประโยคใน SQL (fn_system_tx_lock_text) = lockFixOf ของจอ ทุกตัวอักษร", () => {
    // D232 (0137) ยก fn_system_tx_lock_text มาเปลี่ยนประโยคใบลดหนี้ขาย → อ่านนิยามล่าสุด ไม่ใช่ไฟล์ที่สร้าง trigger
    const fn = latestLockText();
    expect(fn).toContain("'แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้ — '");
    for (const s of DB_LOCKED_SOURCES) expect(fn, s).toContain(`'${LOCK_FIX[s]}'`);
    expect(fn).toContain(`'${SALES_CN_FIX}'`);
    expect(fn).toContain(`'${BAR_CN_FIX}'`);
    expect(lockFixOf("sales", "ลดหนี้ขาย")).toBe(SALES_CN_FIX);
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
    expect(src).toMatch(/meta: \(\) => setMetaRow\(r\)/); // ปุ่มนี้โผล่เฉพาะบิลที่ล็อก + มีสิทธิ์ (rowActions.test.ts)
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
    // D244 — apArRowActions เป็นคนตัดสิน (ยกเลิก = reason · ชำระไม่มี reason — เทสใน rowActions.test.ts)
    expect(src).toContain("apArRowActions(r, canWrite)");
    expect(src).toMatch(/disabled=\{a\.disabled \|\| Boolean\(a\.reason\)\}[^\n]*>\{a\.label\}</);
    expect(src).toMatch(/lock && <p[^>]*>\{lock\}<\/p>/);
    const data = read("app/(app)/accounting/data.ts");
    expect(data).toMatch(/source: \(r as unknown as \{ source\?: string \| null \}\)\.source \?\? ""/);
  });
});

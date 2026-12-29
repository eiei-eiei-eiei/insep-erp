import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import { accountRowActions, apArRowActions, billAmount, billCardStatus, billRowActions, voidConfirm, type BillActionRow } from "./rowActions";
import { LOCKED_META_BUTTON, systemTxLock } from "./txLock";

/** D244 — ปุ่มต่อบิล: ตัดสินที่เดียว ใช้ทั้งตารางจอคอม · ปัด · ⋮ */
const bill = (p: Partial<BillActionRow> = {}): BillActionRow => ({ type: "รายจ่าย", status: "ปกติ", source: "ui", ...p });
const keys = (r: BillActionRow, w = true) => billRowActions(r, w).map((a) => a.key);

describe("สิทธิ์ของคนที่ล็อกอิน — ไล่ครบทุกบทบาท", () => {
  it.each([...ROLES])("%s: เห็นปุ่มเขียนก็ต่อเมื่อมีสิทธิ์ acct.write", (role) => {
    const w = can(role, "acct.write");
    expect(billRowActions(bill(), w).length > 0).toBe(w);
    expect(billRowActions(bill({ source: "sales" }), w).length > 0).toBe(w);
    expect(apArRowActions({ source: "ui" }, w).length > 0).toBe(w);
    expect(accountRowActions({ canWrite: w, entityId: "EID01", usable: true }).length > 0).toBe(w);
  });
  it("มีทั้งบทบาทที่เขียนได้และเขียนไม่ได้จริง (เทสข้างบนไม่ผ่านลอย ๆ) · ผู้ดูอย่างเดียวเขียนไม่ได้", () => {
    expect(can("main", "acct.write")).toBe(true);
    expect(can("viewer", "acct.write")).toBe(false);
  });
});

describe("ค้นบิล", () => {
  it("บิลปกติ = แก้ไข + ยกเลิก กดได้ทั้งคู่", () => {
    const a = billRowActions(bill(), true);
    expect(a.map((x) => x.key)).toEqual(["edit", "void"]);
    expect(a.every((x) => !x.reason)).toBe(true);
    expect(a[1].tone).toBe("danger");
  });
  it("ใบเช็คราคาแก้ได้ (D218) · บิลที่ยกเลิกแล้วไม่มีปุ่ม", () => {
    expect(keys(bill({ type: "เช็คราคา" }))).toContain("edit");
    expect(keys(bill({ status: "ยกเลิก" }))).toEqual([]);
  });
  it("แบ่งงวด/โอนเงิน แก้ทีละใบไม่ได้ แต่ยกเลิกได้", () => {
    expect(keys(bill({ po_group_id: "PO1" }))).toEqual(["void"]);
    expect(keys(bill({ type: "โอนออก", transfer_id: "T1" }))).toEqual(["void"]);
  });
  it.each(["sales", "payroll", "tax", "bar"])("บิลจาก %s: แก้ไข/ยกเลิก = เทา + เหตุผลเดียวกับ systemTxLock · แก้หมวด/บัญชีได้", (source) => {
    const r = bill({ source, type: "รายรับ" });
    const a = billRowActions(r, true);
    expect(a.map((x) => x.key)).toEqual(["edit", "meta", "void"]);
    const lock = systemTxLock(r);
    expect(lock).toBeTruthy();
    expect(a[0].reason).toBe(lock);
    expect(a[2].reason).toBe(lock);
    expect(a[1]).toMatchObject({ label: LOCKED_META_BUTTON });
    expect(a[1].reason).toBeFalsy();
  });
  it("บิลที่เกิดจากการเคลียสำรองจ่าย ยกเลิกทีละใบไม่ได้", () => {
    expect(keys(bill({ advance_clear_id: "C1" }))).not.toContain("void");
  });
});

describe("ลูกหนี้-เจ้าหนี้ / บัญชีเงิน", () => {
  it("D230 — บิลที่ล็อก: ยกเลิกเทา + เหตุผล · ชำระยังกดได้", () => {
    const [settle, v] = apArRowActions({ source: "payroll", type: "รายจ่าย" }, true);
    expect(settle.reason).toBeFalsy();
    expect(v.reason).toBeTruthy();
    expect(apArRowActions({ source: "ui" }, true)[1].reason).toBeFalsy();
  });
  it("โอนเงิน: ดูทุกกิจการ / บัญชีใช้ไม่ได้ = เทา + เหตุผล", () => {
    expect(accountRowActions({ canWrite: true, entityId: "ALL", usable: true })[0].reason).toContain("ทุกกิจการ");
    expect(accountRowActions({ canWrite: true, entityId: "EID01", usable: false })[0].reason).toBeTruthy();
    expect(accountRowActions({ canWrite: true, entityId: "EID01", usable: true })[0].reason).toBeFalsy();
  });
});

describe("voidConfirm — ต้องบอกว่าโดนทั้งกลุ่ม", () => {
  it("แบ่งงวด / โอน / บิลเดี่ยว คนละประโยค", () => {
    expect(voidConfirm({ group: "PO1" }).title).toContain("ทุกงวด");
    expect(voidConfirm({ transfer: "T1" }).detail).toContain("ขาออกและขาเข้า");
    expect(voidConfirm({ group: "", transfer: null }).title).toBe("ยกเลิกบิลนี้?");
  });
  it("🚨 ฝาแฝด SQL: fn_void_transaction ยกเลิกทั้ง po_group_id และ transfer_id จริง · จอทั้ง 2 ที่ใช้ประโยคนี้", () => {
    const dir = "supabase/migrations";
    const f = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort().reverse()
      .find((x) => /create or replace function (public\.)?fn_void_transaction\b/i.test(readFileSync(`${dir}/${x}`, "utf8")))!;
    const sql = readFileSync(`${dir}/${f}`, "utf8");
    const body = sql.slice(sql.search(/function (public\.)?fn_void_transaction\b/i)).slice(0, 1500);
    expect(body).toMatch(/where po_group_id = v_group/);
    expect(body).toMatch(/where transfer_id = v_transfer/);
    for (const t of ["BillsTab.tsx", "ApArTab.tsx"]) {
      expect(readFileSync(`app/(app)/accounting/_components/${t}`, "utf8")).toContain("ask(voidConfirm(");
    }
  });
});

describe("billAmount — เครื่องหมายบนการ์ด", () => {
  const m = (n: number) => n.toFixed(2);
  it("รับ + · จ่าย − · ยอดติดลบกลับข้าง ไม่ขึ้นเครื่องหมายซ้อน", () => {
    expect(billAmount({ type: "รายรับ", net_amount: 5 }, m)).toEqual({ text: "+5.00", dir: "in" });
    expect(billAmount({ type: "รายจ่าย", net_amount: "5" }, m)).toEqual({ text: "−5.00", dir: "out" });
    expect(billAmount({ type: "รายจ่าย", net_amount: -5 }, m)).toEqual({ text: "+5.00", dir: "in" });
  });
  it("โอน/เช็คราคา/ยกเลิก/ศูนย์ = ไม่ใส่เครื่องหมาย ไม่ใส่สี", () => {
    for (const r of [{ type: "โอนออก", net_amount: 5 }, { type: "เช็คราคา", net_amount: 0 }, { type: "รายรับ", status: "ยกเลิก", net_amount: 5 }]) {
      expect(billAmount(r, m).dir).toBeNull();
    }
  });
});

it("billCardStatus — ปกติไม่ต้องบอก · ค้าง/ยกเลิกต้องบอก", () => {
  expect(billCardStatus({ status: "ปกติ" })).toBe("");
  expect(billCardStatus({ status: "ปกติ", ap_ar_status: "AP" })).toBe("ค้างจ่าย");
  expect(billCardStatus({ status: "ปกติ", ap_ar_status: "AR" })).toBe("ค้างรับ");
  expect(billCardStatus({ status: "ยกเลิก", ap_ar_status: "AP" })).toBe("ยกเลิก");
});

describe("จอบัญชี (อ่านซอร์ส)", () => {
  const DIR = "app/(app)/accounting/_components";
  const src = (f: string) => readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n");
  it("ปุ่มเขียนนอกลิสต์ก็ต้องเช็คสิทธิ์: โอนเงิน · ยกเลิกกลุ่มงวด · ลบสรุป ภพ.30 · ออก/แก้ 50ทวิ", () => {
    expect(src("AccountsTab.tsx")).toMatch(/\{canWrite && <div ref=\{transferBox\}[^\n]*<Card title="โอนเงินระหว่างบัญชี">/);
    expect(src("InstallmentsTab.tsx")).toMatch(/\{canWrite && <div[^\n]*ยกเลิกทั้งกลุ่ม/);
    expect(src("AccountingApp.tsx")).toContain("<InstallmentsTab canWrite={!readOnly} />");
    const t = src("TaxDocsTab.tsx");
    expect(t).toMatch(/\{canWrite && <Button onClick=\{toggleForm\}/);
    expect(t).toMatch(/\{canWrite && <IconBtn aria-label=\{`แก้ไขใบ 50ทวิ/);
    expect(t.match(/<td className="c-x">\{canWrite && <IconBtn/g)).toHaveLength(1);
  });
  /** ตารางที่ไม่ใช่การ์ด ต้องอยู่ในทางของจอคอม (`phone ? การ์ด : ตาราง`) — จำนวนต่อไฟล์ · EntryTab มีการ์ดของตัวเอง (`md:hidden`) */
  const DESKTOP_ONLY: Record<string, number> = { "BillsTab.tsx": 1, "AccountsTab.tsx": 2, "ApArTab.tsx": 1, "EntryTab.tsx": 1 };
  it("🪤 ตารางใหม่ในหน้าบัญชีต้องเป็นการ์ดบนมือถือ (tbl-cards หรือ ListCard)", () => {
    const plain: Record<string, number> = {};
    for (const f of readdirSync(DIR).filter((x) => x.endsWith(".tsx"))) {
      const n = (src(f).match(/<table className=("|\{`)tbl(?! tbl-cards)/g) ?? []).length;
      if (n) plain[f] = n;
    }
    for (const f of Object.keys(DESKTOP_ONLY)) expect(src(f), f).toMatch(/usePhone\(\)|className="hidden overflow-x-auto md:block"/);
    expect(plain).toEqual(DESKTOP_ONLY);
  });
});

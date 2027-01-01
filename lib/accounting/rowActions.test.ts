import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import { AGAIN_LOCKED, TAX_UNDO_CONFIG_ONLY, UNCLEAR_CONFIG_ONLY, taxRowActions, whtCertActions, accountRowActions, advanceRowActions, apArRowActions, clearedRowActions, billAgainAction, billAmount, billCardStatus, billRowActions, voidConfirm, type BillActionRow } from "./rowActions";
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

describe("ทำบิลแบบนี้อีก (D251)", () => {
  it("มีเฉพาะชนิดที่ลงจากหน้าบันทึก · คนที่เขียนบัญชีไม่ได้ไม่เห็น (ไล่ทุกบทบาท)", () => {
    for (const t of ["รายรับ", "รายจ่าย", "สำรองจ่าย", "เช็คราคา"]) {
      for (const role of ROLES) expect(!!billAgainAction(bill({ type: t }), can(role, "acct.write")), `${t} ${role}`).toBe(can(role, "acct.write"));
    }
    for (const t of ["โอนระหว่างบัญชี", "รับคืนสำรองจ่าย", "ลดหนี้ขาย", "บันทึกภาษี"]) expect(billAgainAction(bill({ type: t }), true), t).toBeNull();
  });
  it("🚨 บิลที่แอปอื่นลงให้ = ปุ่มเทา + เหตุผล (ทำซ้ำ = ยอดซ้ำ) · บิลที่ยกเลิกแล้วทำใหม่ได้", () => {
    for (const source of ["sales", "bar", "payroll", "tax"]) expect(billAgainAction(bill({ source, type: "รายรับ" }), true)?.reason, source).toBe(AGAIN_LOCKED);
    expect(billAgainAction(bill(), true)?.reason).toBeNull();
    expect(billAgainAction(bill({ status: "ยกเลิก" }), true)?.reason).toBeNull();
  });
});

describe("สรรพากรบนมือถือ (D251)", () => {
  const keys = (r: Parameters<typeof taxRowActions>[0], p = { canWrite: true, canConfig: true }) => taxRowActions(r, p).map((x) => (x.reason ? `${x.key}!` : x.key)).join();
  it("ยื่นกับจ่ายเป็นคนละเรื่อง: ยื่นได้แม้จ่ายไม่ได้ · จ่ายแล้วไม่มีปุ่มจ่ายซ้ำ", () => {
    expect(keys({ submitted: false, paid: false, blocked: "ไม่มียอด" })).toBe("file,pay!");
    expect(keys({ submitted: true, paid: false, blocked: null })).toBe("pay,unfile");
    expect(keys({ submitted: true, paid: true, blocked: "จ่ายแล้ว" })).toBe("unfile,unpay");
    expect(keys({ submitted: false, paid: true, blocked: "จ่ายแล้ว" })).toBe("file,unpay");
  });
  it("ผู้ดูไม่มีปุ่ม · พนักงานบัญชีถอนไม่ได้ (เทา + เหตุผล ไม่ใช่ซ่อน)", () => {
    for (const role of ROLES) {
      const p = { canWrite: can(role, "acct.write"), canConfig: can(role, "acct.config") };
      const a = taxRowActions({ submitted: true, paid: true, blocked: null }, p);
      expect(a.length, role).toBe(p.canWrite ? 2 : 0);
      for (const x of a) expect(x.reason, role).toBe(p.canConfig ? null : TAX_UNDO_CONFIG_ONLY);
    }
  });
  it("ใบ 50ทวิ: ผู้ดูพิมพ์ซ้ำได้อย่างเดียว · ใบที่ยกเลิกไม่มีปุ่ม", () => {
    expect(whtCertActions({ cancelled: false }, true).map((x) => x.key)).toEqual(["print", "edit", "cancel"]);
    expect(whtCertActions({ cancelled: false }, false).map((x) => x.key)).toEqual(["print"]);
    expect(whtCertActions({ cancelled: true }, true)).toEqual([]);
  });
});

describe("สำรองจ่าย (D251 — ปุ่มบนการ์ดมือถือ)", () => {
  it("ผู้ดูไม่มีปุ่ม · คนบันทึกตัดเป็นส่วนตัวได้ · ถอนการเคลียต้องเป็นหัวหน้าบัญชี (เทา + เหตุผล ไม่ใช่ซ่อน)", () => {
    for (const role of ROLES) {
      const canWrite = can(role, "acct.write"), canUnclear = can(role, "acct.config");
      expect(advanceRowActions(canWrite).length, role).toBe(canWrite ? 1 : 0);
      const u = clearedRowActions({ canWrite, canUnclear });
      expect(u.length, role).toBe(canWrite ? 1 : 0);
      if (canWrite) expect(u[0].reason, role).toBe(canUnclear ? null : UNCLEAR_CONFIG_ONLY);
    }
    expect(ROLES.some((r) => can(r, "acct.write") && !can(r, "acct.config"))).toBe(true);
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
    expect(src("AccountsTab.tsx")).toMatch(/\{canWrite && <div[^\n]*<Card title="โอนเงินระหว่างบัญชี">/);
    expect(src("AccountsPhone.tsx")).toMatch(/\{p\.canWrite && [^\n]*โอนระหว่างบัญชี/); // มือถือ (D251)
    expect(src("InstallmentsTab.tsx")).toMatch(/\{canWrite && <div[^\n]*ยกเลิกทั้งกลุ่ม/);
    expect(src("AccountingApp.tsx")).toContain("<InstallmentsTab canWrite={!readOnly} ");
    expect(src("InstallmentsPhone.tsx")).toMatch(/footer=\{p\.canWrite && g \? [^\n]*ยกเลิกทั้งกลุ่ม/); // มือถือ (D251)
    const t = src("TaxDocsTab.tsx");
    expect(t).toMatch(/\{canWrite && <Button onClick=\{toggleForm\}/);
    expect(t).toMatch(/\{canWrite && <IconBtn aria-label=\{`แก้ไขใบ 50ทวิ/);
    expect(t.match(/<td className="c-x">\{canWrite && <IconBtn/g)).toHaveLength(1);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import { menuRemoveState, MENU_USED_REASON } from "./menuRemove";
import {
  BAR_MANAGER_ONLY, barCustomerRowActions, barMenuRowActions, billedLineActions, labUseRowActions, lineKeys, prepRowActions,
  saleRowActions, saleSwipeKeys, soakingRowActions, trayRowActions, voidLineConfirm,
} from "./rowActions";

/** D244 รอบ 2 — ปุ่มต่อรายการของบาร์: ตัดสินที่เดียว ใช้ทั้งตารางจอคอม · ปัด · ⋮ */
const SALE = { status: "ปกติ", rcptNo: null };
const ctx = (p: Partial<Parameters<typeof saleRowActions>[1]> = {}) => ({ canWrite: true, canConfig: true, hasLiveInvoice: false, issueWhy: null, lockWhy: null, ...p });

describe("สิทธิ์ของคนที่ล็อกอิน — ไล่ครบทุกบทบาท", () => {
  it.each([...ROLES])("%s", (role) => {
    const w = can(role, "bar.write");
    const m = can(role, "bar.config");
    expect(trayRowActions({}, w).length > 0).toBe(w);
    expect(billedLineActions({}, w).length > 0).toBe(w);
    expect(soakingRowActions(w).length > 0).toBe(w);
    expect(barCustomerRowActions(w).length > 0).toBe(w);
    expect(prepRowActions({ canWrite: w, batches: 0, historyOpen: false }).some((a) => a.key !== "history")).toBe(w);
    const menu = barMenuRowActions(menuRemoveState({ name: "x", active: true, used: false, canWrite: w, canConfig: m }), w).map((a) => a.key);
    expect(menu).toEqual([...(w ? ["edit", "toggle"] : []), ...(m ? ["delete"] : [])]);
    // บิลในประวัติ: ดูอย่างเดียว = พิมพ์ซ้ำอย่างเดียว · พนักงาน = ปุ่มหัวหน้าเทา + เหตุผล
    const sale = saleRowActions(SALE, ctx({ canWrite: w, canConfig: m }));
    if (!w) expect(sale.map((a) => a.key)).toEqual(["reprint"]);
    else for (const k of ["edit", "void"]) expect(sale.find((a) => a.key === k)!.reason, k).toBe(m ? null : BAR_MANAGER_ONLY);
  });
  it("มีครบทั้ง 3 ระดับจริง (เทสข้างบนไม่ผ่านลอย ๆ)", () => {
    expect(new Set(ROLES.map((r) => `${can(r, "bar.write")}/${can(r, "bar.config")}`))).toEqual(new Set(["true/true", "true/false", "false/false"]));
    expect(can("viewer", "bar.write")).toBe(false);
  });
});

describe("ถาด / รายการในบิล", () => {
  it("มีส่วนลดเป็นปุ่มแรกทั้งสองที่ · เอาออก/ยกเลิกเป็นปุ่มอันตรายอยู่ท้าย", () => {
    expect(trayRowActions({}, true).map((a) => a.label)).toEqual(["ส่วนลด", "แถม", "เอาออก"]);
    expect(billedLineActions({}, true).map((a) => a.label)).toEqual(["ส่วนลด", "แถม", "ยกเลิก"]);
    expect(trayRowActions({ isComp: true }, true)[1].label).toBe("เลิกแถม");
    for (const l of [trayRowActions({}, true), billedLineActions({}, true)]) expect(l.map((a) => a.tone)).toEqual([undefined, undefined, "danger"]);
  });
  it("key ของแถวในถาดผูกกับเมนู: เอาแถวบนออก แถวล่าง key เดิม · แก้ส่วนลด/จำนวน key ไม่เปลี่ยน", () => {
    const a = { menuId: "M1", menuName: "ก" }, b = { menuId: "M2", menuName: "ข" };
    expect(lineKeys([a, b])).toEqual(["M1#0", "M2#0"]);
    expect(lineKeys([b])).toEqual(["M2#0"]);
    expect(new Set(lineKeys([a, a, { menuId: null, menuName: "ก" }])).size).toBe(3);
  });
  it("ถามก่อนยกเลิกรายการ: บอกยอดที่ลด + คืนสต็อก · รายการแถมยอดไม่เปลี่ยน · บิลปิดแล้วกู้กลับไม่ได้", () => {
    const p = { qty: 2, name: "โซดา", saleLabel: "โต๊ะ 3", amountText: "80.00" };
    const open = voidLineConfirm({ ...p, isComp: false, closed: false });
    expect(open.title).toBe("ยกเลิก 2× โซดา ในบิล โต๊ะ 3?");
    expect(open.detail).toBe("ยอดบิลลดลง 80.00 บาท · สต็อกที่ตัดไปจะถูกคืน");
    expect(voidLineConfirm({ ...p, isComp: true, closed: false }).detail).toContain("ยอดบิลไม่เปลี่ยน");
    expect(voidLineConfirm({ ...p, isComp: false, closed: true }).detail).toContain("กู้กลับไม่ได้");
  });
});

describe("บิลในประวัติ", () => {
  const keys = (s: Parameters<typeof saleRowActions>[0], p = {}) => saleRowActions(s, ctx(p)).map((a) => a.key);
  it("ตามสถานะ", () => {
    expect(keys(SALE)).toEqual(["reprint", "taxInvoice", "receipt", "edit", "void"]);
    expect(keys({ status: "เปิดอยู่", rcptNo: null })).toEqual(["reprint", "void"]);
    expect(keys({ status: "ยกเลิก", rcptNo: null }, { issueWhy: "บิลยกเลิกแล้ว" })).toEqual(["reprint", "taxInvoice"]);
    expect(saleRowActions({ status: "ปกติ", rcptNo: "R1" }, ctx()).find((a) => a.key === "receipt")!.label).toBe("พิมพ์ใบเสร็จซ้ำ");
  });
  it("D224 — ออกใบเต็มรูปไม่ได้ = เทา + เหตุผลเดิม · มีใบแล้ว = ไม่มีปุ่มออก + ยกเลิกทั้งบิลเทา + ประโยคล็อก", () => {
    expect(saleRowActions(SALE, ctx({ issueWhy: "กิจการไม่จด VAT" })).find((a) => a.key === "taxInvoice")!.reason).toBe("กิจการไม่จด VAT");
    const l = saleRowActions(SALE, ctx({ hasLiveInvoice: true, lockWhy: "มีใบเต็มรูป" }));
    expect(l.some((a) => a.key === "taxInvoice")).toBe(false);
    expect(l.find((a) => a.key === "void")!.reason).toBe("มีใบเต็มรูป");
    expect(saleRowActions(SALE, ctx({ hasLiveInvoice: true })).find((a) => a.key === "void")!.reason).toBeTruthy();
  });
  it("ปัด: หัวหน้า = พิมพ์ซ้ำ · แก้ไขบิล · ยกเลิก · พนักงานไม่มีปุ่มที่กดไม่ได้", () => {
    expect(saleSwipeKeys(saleRowActions(SALE, ctx()))).toEqual(["reprint", "edit", "void"]);
    expect(saleSwipeKeys(saleRowActions(SALE, ctx({ canConfig: false })))).toEqual(["reprint", "receipt", "taxInvoice"]);
    expect(saleSwipeKeys(saleRowActions(SALE, ctx({ canWrite: false, canConfig: false })))).toEqual(["reprint"]);
  });
});

describe("เมนู · ของทำเอง · ห้องทดลอง", () => {
  it("เมนูที่เคยขาย: ลบเทา + เหตุผลเต็ม · ปิดใช้ยังกดได้", () => {
    const a = barMenuRowActions(menuRemoveState({ name: "x", active: true, used: true, canWrite: true, canConfig: true }), true);
    expect(a.map((x) => [x.label, x.reason ?? null])).toEqual([["แก้", null], ["ปิดใช้", null], ["ลบ", MENU_USED_REASON]]);
  });
  it("ของทำเอง: ลบได้เฉพาะที่ยังไม่เคยทำล็อต", () => {
    expect(prepRowActions({ canWrite: true, batches: 0, historyOpen: false }).map((a) => a.key)).toEqual(["make", "edit", "history", "delete"]);
    expect(prepRowActions({ canWrite: true, batches: 2, historyOpen: true }).map((a) => a.label)).toEqual(["ทำล็อต", "แก้สูตร", "ซ่อนประวัติล็อต"]);
  });
  it("ห้องทดลอง: ลบไม่ได้ = เทา + เหตุผล", () => {
    expect(labUseRowActions(null)[0].reason).toBeFalsy();
    expect(labUseRowActions("คนอื่นบันทึก")[0].reason).toBe("ลบไม่ได้ — คนอื่นบันทึก");
  });
});

describe("จอบาร์ (อ่านซอร์ส)", () => {
  const DIR = "app/(app)/bar/_components";
  const src = (f: string) => readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n");
  it("ยกเลิกรายการในบิลถามก่อนเสมอ ทั้งบิลที่เปิดอยู่และในประวัติ (ปัดแล้วพลาดง่ายกว่ากดปุ่ม)", () => {
    for (const f of ["PosTab.tsx", "HistoryTab.tsx"]) {
      const s = src(f);
      const at = s.indexOf("voidLineAction(entityId");
      expect(at, f).toBeGreaterThan(0);
      expect(s.slice(at - 500, at), f).toMatch(/await ask\(voidLineConfirm\([\s\S]*if \(ok\)/);
    }
  });
  it("เอาออกจากถาดมีปุ่มเลิกทำ · key ของแถวไม่ใช่ลำดับ", () => {
    const s = src("PosTab.tsx");
    expect(s).toMatch(/onClick=\{undoDrop\}[^>]*>เลิกทำ</);
    expect(s).toMatch(/key=\{trayKeys\[i\]\}/);
  });
  it("แผ่นรายละเอียดบิลอยู่ก่อนป๊อปอัพอื่นใน DOM (ไม่งั้นป๊อปอัพถัดไปจมข้างใต้) · ปิดเมื่อออกจากแท็บ", () => {
    const s = src("HistoryTab.tsx");
    expect(s.indexOf("{viewed && (")).toBeLessThan(s.indexOf("{confirmNode}"));
    expect(s).toMatch(/const viewed = phone && active \?/);
  });
  /** ตารางจอคอมอย่างเดียว (`phone ? การ์ด : ตาราง`) */
  const DESKTOP_ONLY: Record<string, number> = { "HistoryTab.tsx": 1, "MenuTab.tsx": 1, "StockTab.tsx": 1 };
  /** ตาราง 2-3 ช่องสั้น ๆ ที่พอดีจอ 320 อยู่แล้ว */
  const FITS: Record<string, number> = { "CreditNoteDialog.tsx": 1, "LabTab.tsx": 1 };
  it("🪤 ตารางใหม่ในหน้าบาร์ต้องเป็นการ์ดบนมือถือ (tbl-cards หรือ ListCard)", () => {
    const plain: Record<string, number> = {};
    for (const f of readdirSync(DIR).filter((x) => x.endsWith(".tsx"))) {
      const n = (src(f).match(/<table(?![^>]*tbl-cards)/g) ?? []).length;
      if (n) plain[f] = n;
    }
    for (const f of Object.keys(DESKTOP_ONLY)) expect(src(f), f).toMatch(/usePhone\(\)/);
    expect(plain).toEqual({ ...DESKTOP_ONLY, ...FITS });
  });
});

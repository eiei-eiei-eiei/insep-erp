import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import { menuRemoveState, MENU_USED_REASON } from "./menuRemove";
import {
  BAR_MANAGER_ONLY, barCustomerRowActions, barDayActions, barMenuRowActions, billedLineActions, labRecipeActions, labUseRowActions, lineKeys, prepRowActions,
  CUSTOMER_LEAD, LAB_LEAD, LAB_SWIPE, MENU_LEAD, MENU_SWIPE, NO_REVENUE_ACCOUNT, SALE_LEAD, STOCK_LEAD, STOCK_SWIPE, saleRowActions, saleSwipeKeys, soakingRowActions, stockItemActions, trayRowActions, voidLineConfirm,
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
    expect(labRecipeActions({ status: "กำลังลอง", rounds: 1 }, w).length > 0).toBe(w);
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
  it("ปัดซ้าย: หัวหน้า = แก้ไขบิล · ใบเสร็จ · ยกเลิก · พนักงานไม่มีปุ่มที่กดไม่ได้ · ปัดขวา = พิมพ์ซ้ำ (D248)", () => {
    expect(saleSwipeKeys(saleRowActions(SALE, ctx()))).toEqual(["edit", "receipt", "void"]);
    expect(saleSwipeKeys(saleRowActions(SALE, ctx({ canConfig: false })))).toEqual(["receipt", "taxInvoice"]);
    expect(saleSwipeKeys(saleRowActions(SALE, ctx({ canWrite: false, canConfig: false })))).toEqual([]);
    expect(SALE_LEAD).toBe("reprint");
  });
});

describe("วัตถุดิบในหน้าสต็อก (D248)", () => {
  const why = (i: Parameters<typeof stockItemActions>[0], k: string) => stockItemActions(i, true).find((a) => a.key === k)!.reason;
  it("ปัดขวา = รับของเข้า · ปัดซ้าย = ของเสีย/ประวัติ · ดูอย่างเดียว = ประวัติอย่างเดียว", () => {
    expect(stockItemActions({ qty: 5 }, true).map((a) => a.key)).toEqual(["receive", "waste", "history", "place"]);
    expect(stockItemActions({ qty: 5 }, false).map((a) => a.key)).toEqual(["history"]);
    expect([STOCK_LEAD, ...STOCK_SWIPE]).toEqual(["receive", "waste", "history"]);
    expect([why({ qty: 5 }, "receive"), why({ qty: 5 }, "waste")]).toEqual([null, null]);
  });
  it("เลิกใช้แล้ว = รับเข้าไม่ได้ แต่ตัดยอดค้างได้ · ไม่มียอด = ไม่มีของให้เสีย", () => {
    expect(why({ qty: 5, active: false }, "receive")).toMatch(/เลิกใช้/);
    expect(why({ qty: 5, active: false }, "waste")).toBeNull();
    expect(why({ qty: 0 }, "waste")).toMatch(/ไม่มียอด/);
    expect(why({ qty: -2 }, "waste")).toBeTruthy();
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

describe("หน้าบาร์ที่เหลือบนมือถือ (D249)", () => {
  const lab = (status: "กำลังลอง" | "ขึ้นเมนูแล้ว" | "เลิกลอง", rounds = 2) => labRecipeActions({ status, rounds }, true);
  it("สูตรทดลองตามสถานะ: กำลังลอง · ขึ้นเมนูแล้ว · เลิกลอง (ลองต่อไม่ได้จนกว่าจะกดกลับมา)", () => {
    expect(lab("กำลังลอง").map((a) => a.label)).toEqual(["ลองรอบใหม่", "ส่งขึ้นเมนูขาย (รอบล่าสุด)", "เลิกลองสูตรนี้", "เปลี่ยนชื่อ"]);
    expect(lab("ขึ้นเมนูแล้ว").map((a) => a.label)).toEqual(["ลองรอบใหม่", "ส่งขึ้นเมนูอีกตัว", "เปลี่ยนชื่อ"]);
    expect(lab("เลิกลอง").map((a) => a.key)).toEqual(["retry", "resume", "rename"]);
    expect(lab("เลิกลอง")[0].reason).toContain("กลับมาลองต่อ");
    expect(lab("กำลังลอง")[0].reason).toBeNull();
  });
  it("ยังไม่มีรอบ (ลบไปหมด) = ลองรอบใหม่เทา และส่งขึ้นเมนูไม่ได้", () => {
    const a = lab("กำลังลอง", 0);
    expect(a[0].reason).toBeTruthy();
    expect(a.some((x) => x.key === "promote")).toBe(false);
  });
  it("ปัดขวา = แค่เปิดฟอร์ม · ปัดซ้ายไม่ซ้ำกับปัดขวา", () => {
    expect([MENU_LEAD, CUSTOMER_LEAD, LAB_LEAD]).toEqual(["edit", "edit", "retry"]);
    expect(MENU_SWIPE).not.toContain(MENU_LEAD);
    expect(LAB_SWIPE).not.toContain(LAB_LEAD);
  });
  it("วันขาย: ยังไม่ลง = ลงบัญชี · ลงแล้ว = ถอน · ทำไม่ได้ = เทาพร้อมเหตุผล", () => {
    const day = (state: "posted" | "unposted" | "selling", c = { canPost: true, unpostBlock: null as string | null }) => barDayActions({ state }, c)[0];
    expect(day("unposted")).toMatchObject({ key: "post", tone: "primary", reason: null });
    expect(day("selling")).toMatchObject({ key: "post", tone: undefined, reason: null });
    expect(day("unposted", { canPost: false, unpostBlock: null }).reason).toBe(NO_REVENUE_ACCOUNT);
    expect(day("posted")).toMatchObject({ key: "unpost", tone: "danger", reason: null });
    // ยื่น ภพ.30 แล้ว / มีใบลดหนี้ — ถอนไม่ได้ · ไม่ได้ตั้งบัญชีไม่ทำให้ถอนไม่ได้
    expect(day("posted", { canPost: false, unpostBlock: "ยื่นแล้ว" }).reason).toBe("ยื่นแล้ว");
    expect(day("posted", { canPost: false, unpostBlock: null }).reason).toBeNull();
  });
  it("🚨 วันขายบนแดชบอร์ดไม่มีงานปัดขวา — ลงบัญชี/ถอนเขียนบัญชีจริง ไม่ใช่แค่เปิดฟอร์ม", () => {
    expect(readFileSync("app/(app)/bar/_components/DashPhone.tsx", "utf8")).not.toMatch(/\slead=/);
  });
  it("ไฟล์หน้าตามือถือไม่เรียก action เอง (สมองเดียวอยู่ในแท็บ)", () => {
    for (const f of ["MenuPhone", "CustomerPhone", "LabPhone", "DashPhone", "PhoneBits"]) {
      expect(readFileSync(`app/(app)/bar/_components/${f}.tsx`, "utf8"), f).not.toMatch(/from "\.\.\/actions"/);
    }
  });
});

describe("จอบาร์ (อ่านซอร์ส)", () => {
  const DIR = "app/(app)/bar/_components";
  const src = (f: string) => readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n");
  it("ยกเลิกรายการในบิลถามก่อนเสมอ ทั้งบิลที่เปิดอยู่และในประวัติ (ปัดแล้วพลาดง่ายกว่ากดปุ่ม)", () => {
    for (const f of ["usePos.tsx", "HistoryTab.tsx"]) {
      const s = src(f);
      const at = s.indexOf("voidLineAction(entityId");
      expect(at, f).toBeGreaterThan(0);
      expect(s.slice(at - 500, at), f).toMatch(/await ask\(voidLineConfirm\([\s\S]*if \(ok\)/);
    }
  });
  it("เอาออกจากถาดมีปุ่มเลิกทำ · key ของแถวไม่ใช่ลำดับ", () => {
    // จอคอม + แผ่นบิลบนมือถือ (D247)
    for (const f of ["PosTab.tsx", "PosSheets.tsx"]) {
      expect(src(f), f).toMatch(/onClick=\{(?:p\.)?undoDrop\}[^>]*>เลิกทำ</);
      expect(src(f), f).toMatch(/key=\{(?:p\.)?trayKeys\[i\]\}/);
    }
  });
  it("แผ่นรายละเอียดบิลอยู่ก่อนป๊อปอัพอื่นใน DOM (ไม่งั้นป๊อปอัพถัดไปจมข้างใต้) · ปิดเมื่อออกจากแท็บ", () => {
    const s = src("HistoryTab.tsx");
    expect(s.indexOf("{viewed && (")).toBeLessThan(s.indexOf("{confirmNode}"));
    expect(s).toMatch(/const viewed = phone && active \?/);
  });
});

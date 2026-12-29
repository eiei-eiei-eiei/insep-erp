/**
 * D247 — หน้าขายบาร์มีสองหน้าตา (จอคอม · มือถือ) แต่ต้องมีสมองเดียว (อ่านซอร์ส)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = "app/(app)/bar/_components";
/** ตัดคอมเมนต์ก่อนเสมอ — คำในคอมเมนต์ทำให้ผ่านด้วยเหตุผลผิด (D92/D95) */
const src = (f: string) =>
  readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n").replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").replace(/^\s*\/\/.*$/gm, "");
const VIEWS = ["PosTab.tsx", "PosPhone.tsx", "PosSheets.tsx", "PosDialogs.tsx", "PosNotes.tsx", "PosParts.tsx"];

describe("หน้าขายบาร์: หน้าตาสองแบบ สมองเดียว", () => {
  it("🚨 ไฟล์หน้าตาห้ามเรียก action เอง — ถาด/ส่ง/รับเงินอยู่ที่ usePos ที่เดียว", () => {
    for (const f of VIEWS) expect(src(f), f).not.toMatch(/^import (?!type )[^;]*from "\.\.\/actions"/m); // import type ได้
    expect(src("usePos.tsx").match(/addLinesAction\(entityId/g)).toHaveLength(1);
    expect(src("usePos.tsx").match(/closeSaleAction\(entityId/g)).toHaveLength(1);
  });

  it("🚨 ส่งเข้าบิล: ส่งของที่ผ่าน resolveLines · บิลเดียวมีชุดที่ยังไม่รู้ผลได้ชุดเดียว", () => {
    const s = src("usePos.tsx");
    expect(s).toMatch(/addLinesAction\(entityId, \{ saleNo: b\.saleNo, lines: resolveLines\(b\.lines\) \}\)/);
    expect(s).toMatch(/const canSend = canWrite && Boolean\(sale\) && !flying\.some\(\(b\) => b\.state !== "sent"\);/);
    expect(s).toMatch(/if \(booth \|\| !sale \|\| rawTray\.length === 0 \|\| !canSend\) return;/);
  });

  it("🚨 รับเงินไม่ได้ตราบใดที่ยังมีของรอส่ง/กำลังส่ง — ทั้งปุ่มและตัวคำสั่ง", () => {
    const s = src("usePos.tsx");
    expect(s).toMatch(/const stuck = !booth && \(tray\.length > 0 \|\| flying\.length > 0\);/);
    expect(s).toMatch(/if \(!sale \|\| stuck\) return;/);
    const pay = src("PosParts.tsx");
    const confirm = pay.slice(pay.indexOf("onConfirm(method"), pay.indexOf("ยืนยันรับเงินแล้ว"));
    expect(pay).toMatch(/disabled=\{busy \|\| stuck/);
    expect(confirm.length).toBeGreaterThan(0);
  });

  it("🚨 บูธ: เน็ตหลุดตอนรับเงินแล้วกดซ้ำต้องถามก่อน (ไม่มีเลขบิลให้ระบบกันซ้ำ)", () => {
    const s = src("usePos.tsx");
    const f = s.slice(s.indexOf("async function confirmPay"), s.indexOf("quickSaleAction(entityId"));
    expect(f).toMatch(/if \(last === what\) \{\s*const again = await ask\([\s\S]*if \(!again\) return;\s*\}\s*store\(lsPay, what\);/);
    expect(s).toMatch(/if \(!noAnswer\.current\) store\(lsPay, ""\);/);
  });

  it("บิลข้ามวัน: มือถือถามวันใต้ยอดเงิน (ก่อน QR/เงินทอน) · จอคอมอยู่ท้ายจอเหมือนเดิม", () => {
    const s = src("PosParts.tsx");
    const top = s.indexOf("{phone && dayRow && ");
    expect(top).toBeGreaterThan(s.indexOf("ยอดที่ต้องเก็บ"));
    expect(top).toBeLessThan(s.indexOf("{wantQr && ("));
    expect(s.indexOf("{!phone && dayRow}")).toBeGreaterThan(s.indexOf("พิมพ์ใบแจ้งรายการ"));
  });

  it("ยอดบนปุ่มเก็บเงิน = ในบิล + กำลังส่ง + รอส่ง (บั๊กเก็บเงิน 0.00)", () => {
    expect(src("usePos.tsx")).toMatch(/const allLines = \[\.\.\.billLines, \.\.\.flyingLines, \.\.\.tray\];/);
  });

  it("ของที่ปัด/กดค้างได้บนมือถือมีปุ่มให้แตะด้วย", () => {
    const s = src("PosPhone.tsx");
    expect(s).toMatch(/aria-label=\{`ตัวเลือกของ \$\{menu\.name\}`\} onClick=\{onMore\}/); // กดค้าง → ⋯
    expect(s).toMatch(/onClick=\{\(\) => p\.setCat\(c\.categoryId\)\}/); // ปัดเปลี่ยนหมวด → แตะหมวด
    expect(s).toMatch(/onClick=\{see\}/); // ปัดแถบล่างขึ้น → แตะแถบ
  });

  it("คำถามยืนยันอยู่ท้ายสุดของหน้า (ไม่งั้นจมใต้แผ่นบิลบนมือถือ)", () => {
    const s = src("PosTab.tsx");
    expect(s.indexOf("<PosPhone p={p} />")).toBeLessThan(s.indexOf("<PosDialogs p={p} />"));
    expect(s.indexOf("<PosDialogs p={p} />")).toBeLessThan(s.indexOf("{p.confirmNode}"));
  });

  it("โหลดหน้าจอใหม่ไม่ได้ ≠ บันทึกไม่สำเร็จ — ตัวโหลดไม่โยน error แต่ขึ้นแถบเตือน", () => {
    const hook = readFileSync(`${DIR}/useBarData.ts`, "utf8");
    expect(hook).toMatch(/catch \(e\) \{\s*return thrownText\(e/);
    expect(src("BarApp.tsx")).toMatch(/\{stale && \(/);
  });
});

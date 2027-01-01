import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * D212 — ตัวอ่านข้อมูลหน้าจอฝั่งผลิต (`app/(app)/production/data.ts`) ต้อง
 *   (1) อ่านครบทุกแถว — PostgREST ตัดที่ 1,000 แถวเงียบ ๆ (`log_distill_run` 1 แถวต่อค่าที่อ่าน 1 ครั้ง
 *       ⇒ กระดาน batch นับหม้อผิด · หน้าประวัติรายชื่อ batch หาย · คงเหลือรอปรุงผิด)
 *   (2) อ่านพลาดต้องฟ้อง — ห้ามทิ้ง error แล้วโชว์ "ไม่มีข้อมูล" (D89)
 *       (แท็บกลั่นอ่านค่าหม้อไม่ได้แล้วนึกว่ายังไม่เริ่ม = เปิดหม้อซ้ำ)
 * เทสอ่านซอร์ส — ตรวจโค้ดจริงหลังตัดคอมเมนต์ (D92/D95)
 */
const ROOT = path.resolve(__dirname, "../..");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\/\/[^\n"'`]*$/gm, "");
const read = (p: string) => strip(readFileSync(path.join(ROOT, p), "utf8"));
const data = read("app/(app)/production/data.ts");

describe("production/data.ts อ่านครบ + ฟ้องเมื่ออ่านไม่ได้", () => {
  it("ไม่มีการอ่านที่ทิ้ง error (`.data ?? []` / `const { data } = await`) นอกตัวช่วย", () => {
    // ตัวช่วย topRows / readAll ห่อผลเป็น { data: r.data ?? [], error } เอง — ส่งต่อ error ครบ
    const outsideHelpers = data
      .split("\n")
      .filter((l) => !/return \{ data: r\.data \?\? \[\], error/.test(l));
    const bad = outsideHelpers.filter((l) => /\.data \?\? \[\]|const \{ data \} = await/.test(l));
    expect(bad).toEqual([]);
  });

  it("ทุก readAll(...) มี .order(...) (แบ่งหน้าแล้วแถวไม่ซ้ำ/ไม่หล่น) และ .range(f, t)", () => {
    const calls = data.match(/readAll\("[^"]+",\s*\(f, t\) => [\s\S]*?\.range\(f, t\)\)/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(20);
    const noOrder = calls.filter((c) => !c.includes(".order("));
    expect(noOrder).toEqual([]);
  });

  it("readAll ใช้ fetchAllRows (วนอ่านจนหมด + ตรวจจำนวน) และแปลง error เป็นข้อความไทย", () => {
    const fn = data.slice(data.indexOf("async function readAll"), data.indexOf("async function readAll") + 600);
    expect(fn).toContain("fetchAllRows");
    expect(fn).toContain("mapDbError(r.error)");
  });

  it("ตัวอ่านที่เคยทิ้ง error ใช้ readAll ครบ", () => {
    for (const name of [
      "getProductionMasters", "getPendingBatches", "getRemainingDistillVol", "getRemainingFermentedVol",
      "getProductStock", "getFermentMonitor", "getBatchBoard", "getHistoryBatches",
      "getFermentMulti", "getDistillMulti", "getDistillRun",
    ]) {
      const start = data.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      const next = data.indexOf("\nexport ", start + 10);
      const body = data.slice(start, next < 0 ? undefined : next);
      expect(body, name).toContain("readAll(");
    }
  });
});

describe("จอที่เรียกตัวอ่านพวกนี้ต้องรับ error (ไม่ค้าง 'กำลังโหลด' / ไม่โชว์ว่าง)", () => {
  const C = "app/(app)/production/_components/";
  it("กระดาน batch · ประวัติ/เทียบ · ติดตามหมัก มี LoadError", () => {
    const board = read(C + "BoardTab.tsx");
    expect(board).toMatch(/getBatchBoardAction\(lim\)[\s\S]*?\.catch\(/);
    expect(board).toContain("<LoadError");

    const hist = read(C + "HistoryTab.tsx");
    expect(hist).toMatch(/getHistoryBatchesAction\(\)\.then\(setLists\)\.catch\(/);
    expect(hist).toMatch(/getFermentMultiAction\(sel\)[\s\S]*?\.catch\(/);
    expect(hist).toMatch(/getDistillMultiAction\(sel, redistill\)[\s\S]*?\.catch\(/);
    expect((hist.match(/<LoadError/g) ?? []).length).toBe(3);

    // D251 — ตัวอ่านย้ายไป hook · ทั้งตารางจอคอมและแผ่น batch บนมือถือต้องฟ้อง
    expect(read(C + "useMonitor.tsx")).toMatch(/try \{\s*setHistory\(\(await getFermentMonitorAction\(b\)\)[\s\S]*?catch \{\s*setHistory\(\[\]\);\s*setHistErr\(true\);/);
    for (const f of ["MonitorTab.tsx", "BatchSheet.tsx"]) expect(read(C + f), f).toMatch(/<LoadError err=\{(m\.)?histErr\}/);
    for (const f of ["MonitorPhone.tsx", "BoardPhone.tsx"]) expect(read(C + f), f).toContain("<LoadError err={");
  });

  it("🚨 แท็บกลั่น/กลั่นซ้ำ: อ่านค่าหม้อไม่ได้ = ปิดปุ่มเริ่มหม้อ + บอกเหตุผลบนจอ (กันเปิดหม้อซ้ำ)", () => {
    for (const f of ["DistillTab.tsx", "RedistillTab.tsx"]) {
      const src = read(C + f);
      expect(src, f).toMatch(/try \{\s*rows = \(await getDistillRunsAction\(/);
      expect(src, f).toMatch(/onClick=\{startPot\} disabled=\{runsErr\}/);
      expect(src, f).toContain("ปุ่มเริ่มหม้อใหม่ปิดไว้ก่อน");
    }
  });
});

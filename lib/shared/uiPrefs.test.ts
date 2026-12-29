import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NAV_KEYS } from "./navBar";
import { NO_PREFS, isPrefKey, latestWins, parseUiPrefs, prefOf, withPref } from "./uiPrefs";

const SQL = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261229000144_ui_prefs.sql"), "utf8");

describe("ค่าหน้าจอของผู้ใช้", () => {
  it("ค่าแปลก/อ่านไม่ได้ = ค่าเริ่มต้น · ตัวที่ดีในก้อนเดียวกันยังใช้ได้", () => {
    for (const bad of [null, undefined, "x", 3]) expect(parseUiPrefs(bad)).toEqual(NO_PREFS);
    expect(parseUiPrefs({ "nav.bar": { size: "1x5", order: ["pos"] }, "nav.sales": "พัง", home: ["bar", 1] })).toEqual({
      nav: { bar: { size: "1x5", order: ["pos"] } }, home: ["bar"],
    });
  });

  it("แก้แอปเดียว แอปอื่นไม่ขยับ · null = คืนค่าเริ่มต้นของแอปนั้น", () => {
    const a = parseUiPrefs({ "nav.bar": { size: "1x5", order: [] }, "nav.sales": { size: "2x4", order: [] }, home: ["bar"] });
    const b = withPref(a, "nav.bar", null);
    expect(b.nav).toEqual({ sales: { size: "2x4", order: [] } });
    expect(b.home).toEqual(["bar"]);
    expect(a.nav.bar?.size).toBe("1x5"); // ไม่แก้ของเดิมในที่ — จอย้อนกลับได้เมื่อบันทึกล้ม
    expect(withPref(a, "home", ["sales", "bar"]).home).toEqual(["sales", "bar"]);
  });

  it("★ รายชื่อ key ใน SQL ตรงกับโค้ด — แอปใหม่ที่ลืมเติม = จัดแถบแล้วบันทึกไม่ได้", () => {
    const m = /'\^\(nav\\\.\(([a-z|]+)\)\|home\)\$'/.exec(SQL);
    expect(m?.[1].split("|").sort()).toEqual([...NAV_KEYS].sort());
    for (const k of NAV_KEYS) expect(isPrefKey(`nav.${k}`)).toBe(true);
    expect(isPrefKey("home")).toBe(true);
    for (const bad of ["", "nav.", "nav.platform", "role", null, 1]) expect(isPrefKey(bad)).toBe(false);
  });
});

describe("prefOf — ย้อนกลับเมื่อบันทึกไม่ได้", () => {
  it("ใส่ค่าใหม่แล้วใส่ค่าเดิมกลับ = เหมือนไม่เคยแก้ (ทั้งที่เคยจัดและไม่เคยจัด)", () => {
    const had = parseUiPrefs({ home: ["bar", "sales"], "nav.bar": { size: "2x4", order: ["pos"] } });
    const cases = [
      [had, "home", ["sales", "bar"]],
      [had, "nav.bar", { size: "1x4", order: [] }],
      [had, "nav.sales", { size: "1x5", order: ["orders"] }],
      [NO_PREFS, "home", ["bar"]],
    ] as const;
    for (const [prefs, key, next] of cases) {
      const changed = withPref(prefs, key, next);
      expect(prefOf(changed, key)).not.toEqual(prefOf(prefs, key));
      expect(prefOf(withPref(changed, key, prefOf(prefs, key)), key)).toEqual(prefOf(prefs, key));
    }
  });
});

describe("latestWins — บันทึกทีละครั้ง ค่าล่าสุดชนะ", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("ระหว่างที่คำขอแรกวิ่งอยู่ ส่งต่ออีกแค่ค่าล่าสุด (ตัวกลางไม่ต้องส่ง)", async () => {
    const sent: number[] = [];
    const saved: number[] = [];
    let release = () => {};
    const save = latestWins<number>(
      (v) => { sent.push(v); return new Promise<void>((r) => { release = r; }); },
      (v) => saved.push(v),
      () => { throw new Error("ไม่ควรล้ม"); },
    );
    save(1); save(2); save(3);
    expect(sent).toEqual([1]);
    release(); await tick();
    expect(sent).toEqual([1, 3]);
    release(); await tick();
    expect(saved).toEqual([1, 3]);
    save(4);
    expect(sent).toEqual([1, 3, 4]);
  });

  it("ล้มแล้วทิ้งคิว และบันทึกครั้งต่อไปยังทำได้", async () => {
    const saved: number[] = [];
    const failed: string[] = [];
    let bad = true;
    const save = latestWins<number>(
      async () => { await tick(); if (bad) throw new Error("เน็ตหลุด"); },
      (v) => saved.push(v),
      (e) => failed.push((e as Error).message),
    );
    save(1); save(2);
    await tick(); await tick(); await tick();
    expect(failed).toEqual(["เน็ตหลุด"]);
    bad = false;
    save(3);
    await tick(); await tick();
    expect(saved).toEqual([3]);
  });
});

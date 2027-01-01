/** D251 — เลขแดงบนแถบล่าง + ช่องค้นในแผ่นเลือก */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { badgeText, moreBadge, readBadges } from "./navBadges";
import { DEFAULT_ORDER } from "./navBar";
import { findOptions } from "./phoneBits";

describe("เลขแดง", () => {
  it("ไม่มีงาน / อ่านไม่ได้ / ไม่รู้ = ไม่ขึ้นอะไร", () => {
    for (const n of [0, null, undefined, -1]) expect(badgeText(n)).toBeNull();
    expect([badgeText(1), badgeText(99), badgeText(100)]).toEqual(["1", "99", "99+"]);
  });
  it("ปุ่มเพิ่มเติม = ผลรวมเฉพาะหน้าที่อยู่ในนั้น · หน้าที่อ่านไม่ได้ไม่ทำให้รวมพัง", () => {
    const b = { apar: 2, "tax-docs": 3, bills: 9, settings: null };
    expect(moreBadge([{ id: "apar" }, { id: "tax-docs" }, { id: "settings" }, { id: "dashboard" }], b)).toBe(5);
    expect(moreBadge([], b)).toBe(0);
  });
  it("🚨 งานหนึ่งอ่านไม่ได้ = null ของงานนั้น (ไม่ใช่ 0) งานอื่นยังได้เลข", async () => {
    const failed: string[] = [];
    const out = await readBadges({ a: async () => 4, b: async () => { throw new Error("x"); } }, (p) => failed.push(p));
    expect(out).toEqual({ a: 4, b: null });
    expect(failed).toEqual(["b"]);
  });
  it("🚨 ตัวอ่านของแต่ละแอปใช้ id หน้าที่มีจริง — สะกดผิด = เลขไม่ขึ้นเงียบ ๆ", () => {
    for (const app of ["accounting", "sales", "production", "payroll"] as const) {
      const src = readFileSync(`lib/${app}/navBadges.ts`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      const jobs = src.slice(src.indexOf("readBadges("));
      const ids = [...jobs.matchAll(/^\s*"?([a-z][a-z-]*)"?:\s*(?:async\b|\(\)|[a-zA-Z]+\s*,)/gm)].map((m) => m[1]);
      for (const id of ids) expect(DEFAULT_ORDER[app], `${app}: ${id}`).toContain(id);
    }
  });
  it("route ตรวจสิทธิ์เข้าแอปก่อนอ่าน และไม่มีเลข 0 ปลอมตอนพลาด", () => {
    const src = readFileSync("app/api/nav-badges/route.ts", "utf8");
    expect(src.indexOf("workspacesFor(role, plan.modules).some")).toBeGreaterThan(0);
    expect(src.indexOf("workspacesFor(role, plan.modules).some")).toBeLessThan(src.indexOf("await read(db"));
    expect(src).toMatch(/status: 500/);
  });
});

describe("แผ่นเลือก (PickSheet)", () => {
  const list = [
    { value: "1", label: "ร้านขวดแก้ว สาขา 2", find: "0105500000001" },
    { value: "2", label: "โรงน้ำตาลเหนือ" },
  ];
  it("ค้นได้ทั้งชื่อและคำค้นเพิ่ม · ทุกคำต้องเจอ · ว่าง = ครบทุกตัว", () => {
    expect(findOptions(list, " ").map((o) => o.value)).toEqual(["1", "2"]);
    expect(findOptions(list, "ขวด สาขา").map((o) => o.value)).toEqual(["1"]);
    expect(findOptions(list, "01055").map((o) => o.value)).toEqual(["1"]);
    expect(findOptions(list, "ขวด เหนือ")).toEqual([]);
  });
});

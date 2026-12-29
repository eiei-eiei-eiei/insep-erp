import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BAR_SIZES, DEFAULT_ORDER, NAV_KEYS, barLayout, barRoom, currentPage, litId, moveTo, navPages, orderPages, parseBarPref, sizeTooBig, swapIds,
  type NavKey,
} from "./navBar";
import { ROLES } from "./roles";
import { SETTINGS_TABS, WORKSPACE_TABS, tabsFor } from "./tabs";

const ids = (key: NavKey, role: Parameters<typeof navPages>[1] = "main", proc?: string[]) => navPages(key, role, proc).map((p) => p.id);

describe("navPages — หน้าของแต่ละแอป", () => {
  it("★ ลำดับเริ่มต้นรู้จักทุกหน้าของทุกแอป — เพิ่มแท็บใหม่แล้วลืมเติม = แดง (ไม่ใช่ไปโผล่ท้ายสุดเงียบ ๆ)", () => {
    for (const key of NAV_KEYS) expect([...DEFAULT_ORDER[key]].sort(), key).toEqual(ids(key).sort());
  });

  it("🚨 สิทธิ์เท่ากับแถบแท็บเดิมเป๊ะ ทุกบทบาท — แถบล่างห้ามพาไปหน้าที่ไม่มีสิทธิ์ และห้ามทำหน้าหาย", () => {
    for (const role of ROLES) {
      for (const key of Object.keys(WORKSPACE_TABS) as (keyof typeof WORKSPACE_TABS & NavKey)[]) {
        const tabs = new Set(navPages(key, role).map((p) => p.tab));
        expect([...tabs].sort(), `${key} · ${role}`).toEqual(tabsFor(key, role).map((t) => t.slug).sort());
      }
    }
    expect(ids("settings").sort()).toEqual(SETTINGS_TABS.map((t) => t.slug).sort());
  });

  it("หัวข้อย่อยของสต็อกบาร์เป็นหน้าของตัวเอง เฉพาะคนที่เขียนได้", () => {
    expect(ids("bar")).toEqual(expect.arrayContaining(["stock", "stock-receive", "stock-count", "stock-prep"]));
    const view = navPages("bar", "viewer");
    expect(view.map((p) => p.id)).toContain("stock");
    expect(view.filter((p) => p.id.startsWith("stock-"))).toEqual([]);
    expect(view.find((p) => p.id === "stock")!.href).toBe("/bar?tab=stock");
  });

  it("★ ปุ่มสต็อกระบุหัวข้อแรกเอง — ไม่งั้นกดแล้วค้างที่ 'นับสต็อก' ที่เปิดไว้ล่าสุด", () => {
    const by = Object.fromEntries(navPages("bar", "main").map((p) => [p.id, p.href]));
    expect(by.stock).toBe("/bar?tab=stock&view=items");
    expect(by["stock-count"]).toBe("/bar?tab=stock&view=count");
  });

  it("โรงที่ทำแต่สุรากลั่นไม่เห็นหน้าสุราแช่ (กติกาเดียวกับแถบแท็บ · D78)", () => {
    expect(ids("production", "main", ["สุรากลั่น"])).not.toContain("draw");
    expect(ids("production", "main", [])).toContain("draw");
  });

  it("ชื่อใต้ไอคอนสั้นพอสำหรับช่อง 64px (จอ 320 · 5 ช่อง) และไม่มีเครื่องหมาย ＋ ติดมา", () => {
    const wide = (s: string) => s.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, "").length; // สระ/วรรณยุกต์บน-ล่างไม่กินความกว้าง
    for (const key of NAV_KEYS) for (const p of navPages(key, "main")) {
      expect(wide(p.short), `${key} ${p.short}`).toBeLessThanOrEqual(10);
      expect(p.label).not.toContain("＋");
    }
  });
});

describe("ขนาดแถบ", () => {
  it("ช่องสุดท้ายเป็นเพิ่มเติมเสมอ", () => {
    expect(BAR_SIZES.map(barRoom)).toEqual([3, 4, 7, 9]);
  });

  it("ใหญ่เกินจำนวนหน้า = เลือกไม่ได้ · พอดี = ยังเลือกได้", () => {
    // เงินเดือน 5 หน้า: 1×5 วางได้ 4 ⇒ 2×4 ยังมีประโยชน์ · 2×5 ไม่มีแล้ว
    expect(BAR_SIZES.map((s) => sizeTooBig(s, 5))).toEqual([false, false, false, true]);
    expect(BAR_SIZES.map((s) => sizeTooBig(s, 13))).toEqual([false, false, false, false]);
    expect(BAR_SIZES.map((s) => sizeTooBig(s, 1))).toEqual([false, true, true, true]);
  });

  it("🚨 ทุกแอป × ทุกบทบาท × ทุกขนาด: หน้าอยู่บนแถบ + ในเพิ่มเติม = ครบ ไม่ซ้ำ ไม่หาย · ช่องพอวาด", () => {
    for (const role of ROLES) for (const key of NAV_KEYS) for (const size of BAR_SIZES) {
      const pages = navPages(key, role);
      const l = barLayout(pages, { size, order: [] });
      const where = `${key} ${role} ${size}`;
      expect([...l.onBar, ...l.inMore].map((p) => p.id).sort(), where).toEqual(pages.map((p) => p.id).sort());
      expect(l.rows * l.cols, where).toBeGreaterThanOrEqual(l.onBar.length + 1);
      expect(l.cols, where).toBeLessThanOrEqual(5);
    }
  });

  it("2 แถวแบ่งครึ่งเต็มทั้งคู่ — 5 หน้า + เพิ่มเติม = 3 คอลัมน์ ไม่ใช่แถวบน 4 แถวล่าง 2", () => {
    const l = barLayout(navPages("payroll", "main"), { size: "2x4", order: [] });
    expect([l.rows, l.cols, l.onBar.length, l.inMore.length]).toEqual([2, 3, 5, 0]);
  });

  it("หน้าน้อยลงจนขนาดเดิมใหญ่เกิน (ถูกลดสิทธิ์) ⇒ ย่อให้เอง", () => {
    expect(barLayout(navPages("sales", "viewer"), { size: "2x5", order: [] }).size).toBe("1x4");
  });

  it("ไม่เคยจัด = 1×4 หน้าแรก = หน้าที่เปิดแอปมาเจอ", () => {
    const l = barLayout(navPages("bar", "main"), null);
    expect(l.size).toBe("1x4");
    expect(l.onBar.map((p) => p.id)).toEqual(["pos", "history", "stock"]);
  });
});

describe("ลำดับที่บันทึกไว้", () => {
  it("หน้าที่ไม่มีสิทธิ์แล้วหลุดเอง · หน้าใหม่ต่อท้าย (ไม่หายเพราะเคยจัดไว้ก่อน)", () => {
    const pages = [{ id: "a" }, { id: "b" }, { id: "ใหม่" }];
    expect(orderPages(pages, ["b", "ถูกถอด", "b", "a"]).map((p) => p.id)).toEqual(["b", "a", "ใหม่"]);
  });

  it("ค่าแปลกจากฐานข้อมูล = ใช้ค่าเริ่มต้น ไม่ใช่แถบหาย", () => {
    for (const bad of [null, undefined, "x", 1, [], {}, { size: "9x9", order: [] }, { size: "1x4" }, { size: "1x4", order: "pos" }]) {
      expect(parseBarPref(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseBarPref({ size: "2x4", order: ["pos", 3, null, "stock"] })).toEqual({ size: "2x4", order: ["pos", "stock"] });
  });

  it("แถบล่าง = สลับสองตัว · หน้ารวมแอป = แทรกแล้วตัวอื่นขยับ", () => {
    expect(swapIds(["a", "b", "c", "d"], "a", "c")).toEqual(["c", "b", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", "a")).toEqual(["d", "a", "b", "c"]);
    for (const f of [swapIds, moveTo]) {
      expect(f(["a", "b"], "a", "a")).toEqual(["a", "b"]);
      expect(f(["a", "b"], "a", "ไม่มี")).toEqual(["a", "b"]);
    }
  });
});

describe("currentPage — ปุ่มไหนติดสว่าง", () => {
  const bar = navPages("bar", "main");
  it("แท็บ + หัวข้อย่อยต้องตรงกัน", () => {
    expect(currentPage(bar, "/bar", "stock", "count")?.id).toBe("stock-count");
    expect(currentPage(bar, "/bar", "stock", "items")?.id).toBe("stock");
    expect(currentPage(bar, "/bar", "stock", null)?.id).toBe("stock");
    expect(currentPage(bar, "/bar", "history", null)?.id).toBe("history");
  });
  it("?view= ของแท็บอื่นที่ไม่ใช่หัวข้อแยกหน้า ⇒ ยังรู้ว่าอยู่แท็บไหน", () => {
    expect(currentPage(bar, "/bar", "menu", "อะไรก็ได้")?.id).toBe("menu");
  });
  it("ตั้งค่าดูจาก path · ไม่รู้ = ไม่เน้นปุ่มไหน", () => {
    const st = navPages("settings", "main");
    expect(currentPage(st, "/settings/users", null, null)?.id).toBe("users");
    expect(currentPage(st, "/settings", null, null)).toBeNull();
    expect(currentPage(bar, "/bar", null, null)).toBeNull();
    expect(currentPage(bar, "/bar", "ไม่มีจริง", null)).toBeNull();
  });
});

describe("litId — หัวข้อย่อยที่ไม่ได้อยู่บนแถบ (D248)", () => {
  const all = navPages("bar", "main");
  const at = (id: string) => all.find((p) => p.id === id)!;
  it("แท็บแม่อยู่บนแถบ = สว่างที่แท็บแม่ · อยู่บนแถบเอง = ตัวเอง", () => {
    expect(litId([at("pos"), at("stock")], at("stock-count"))).toBe("stock");
    expect(litId([at("stock"), at("stock-count")], at("stock-count"))).toBe("stock-count");
  });
  it("ไม่มีทั้งคู่ = ตัวเอง (ปุ่มเพิ่มเติมสว่าง) · ไม่รู้หน้า = ไม่เน้น", () => {
    expect(litId([at("pos")], at("stock-count"))).toBe("stock-count");
    expect(litId([at("pos")], at("menu"))).toBe("menu");
    expect(litId([at("pos")], null)).toBeNull();
    const st = navPages("settings", "main");
    expect(litId([st[0]], st[1])).toBe(st[1].id);
  });
});

describe("โครงมือถือ — ของที่ลอยอยู่ขอบล่าง", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (e.name.endsWith(".tsx")) files.push(`${d}/${e.name}`);
    }
  };
  walk("app");
  walk("lib");

  it("🚨 ต้องวางบน --tabbar ไม่ใช่ตัวเลขตายตัว — แถบล่างสูงตามที่ผู้ใช้เลือก (1 หรือ 2 แถว) ตัวเลขตายตัว = โดนแถบบัง", () => {
    const at = files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/fixed inset-x-0 [^"`]*?\bbottom-(\S+)/g)].map((m) => ({ f, v: m[1] })));
    expect(at.length).toBeGreaterThanOrEqual(4); // สแกนเจอของจริง
    expect(at.filter((x) => !x.v.includes("--tabbar") && !x.f.endsWith("/BottomBar.tsx"))).toEqual([]);
  });

  it("แถบล่าง + เนื้อหา ใช้ความสูงตัวเดียวกัน · จอคอม = 0", () => {
    const css = readFileSync("app/globals.css", "utf8").replace(/\r\n/g, "\n");
    expect(css).toMatch(/:root \{\n\s*--tabbar: 0px;/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{\n\s*:root:has\(\[data-bottombar="1"\]\)/);
    expect(readFileSync("app/(app)/_components/BottomBar.tsx", "utf8")).toMatch(/h-\(--tabbar\)[^"]*md:hidden/);
    expect(readFileSync("app/(app)/layout.tsx", "utf8")).toContain("pb-[calc(var(--tabbar)+1.5rem)]");
  });
});

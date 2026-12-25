import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  APP_MODULE_HEADER, ENTITY_MODULE_HEADER, ENTITY_SHARED_HEADER, MODULE_ENTITY_KIND, entityRequestHeaders, messageAffects,
  moduleDefaultsFromSettings, moduleOfPath, offDefaultNotice, parseOverrides, planModuleVisit, resolveModuleEntity,
  serializeOverrides, switchScope, usableDefault,
} from "./moduleEntity";
import { ENTITY_HEADER } from "./entityWorkspace";
import { MODULES, WORKSPACES } from "./workspaces";
import { connectorDefault, connectorEntityOf, entityDbFor } from "../connector/entityDb";
vi.mock("server-only", () => ({}));

/** D240 — กิจการเริ่มต้นของแต่ละแอป · DB จริงพิสูจน์ที่ tests/tenant/module-entity.test.ts */
const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const stripTs = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const ents = [{ entity_id: "EID01", name: "โรงกลั่น" }, { entity_id: "EID02", name: "บาร์" }];
const defaults = { bar: "EID02", accounting: "EID01" } as const;

describe("แอปของ URL", () => {
  it("ทุกแอป + หน้าย่อย · หน้าแรก/ตั้งค่า/ชื่อคล้าย = ไม่ใช่แอป", () => {
    for (const w of WORKSPACES) {
      expect(moduleOfPath(w.href)).toBe(w.key);
      expect(moduleOfPath(w.href + "/x")).toBe(w.key);
    }
    for (const p of ["/", "/settings/app", "/barista", "/api/mcp", null]) expect(moduleOfPath(p)).toBeNull();
  });
});

describe("ค่าที่เก็บ", () => {
  it("cookie ไป-กลับได้ค่าเดิม · ค่าขยะถูกทิ้ง", () => {
    expect(parseOverrides(serializeOverrides({ bar: "EID01", sales: "EID02" }))).toEqual({ bar: "EID01", sales: "EID02" });
    expect(parseOverrides("bar:|hack:EID01|sales:EID 02|bar:EID02")).toEqual({ bar: "EID02" });
    expect(parseOverrides(undefined)).toEqual({});
  });
  it("อ่านค่าตั้งเฉพาะ kind ของตัวเอง", () => {
    expect(moduleDefaultsFromSettings([{ kind: MODULE_ENTITY_KIND, value: "bar:EID02" }, { kind: "brand_name", value: "sales:EID01" }])).toEqual({ bar: "EID02" });
  });
});

describe("header ถึง DB", () => {
  it("นอกแอป = แบบเดิมเป๊ะ (x-entity-id จากกิจการกลาง)", () => {
    expect(entityRequestHeaders("EID01", "bar:EID02", null)).toEqual({ [ENTITY_HEADER]: "EID01" });
  });
  it("ในแอป: ไม่ได้เลือกเอง ⇒ ห้ามส่ง x-entity-id (จะชนะค่าเริ่มต้นของแอป) · ส่งแอป + กิจการกลาง", () => {
    expect(entityRequestHeaders("EID01", "", "bar")).toEqual({ [ENTITY_MODULE_HEADER]: "bar", [ENTITY_SHARED_HEADER]: "EID01" });
  });
  it("เลือกเองในบาร์ มีผลเฉพาะบาร์", () => {
    expect(entityRequestHeaders("EID01", "bar:EID01", "bar")[ENTITY_HEADER]).toBe("EID01");
    expect(entityRequestHeaders("EID01", "bar:EID02", "accounting")).not.toHaveProperty(ENTITY_HEADER);
  });
});

describe("ลำดับ: เลือกเอง → ค่าเริ่มต้นของแอป → กิจการกลาง", () => {
  const at = (module: "bar" | "accounting" | "sales" | null, overrides = {}, list = ents) =>
    resolveModuleEntity(list, { module, overrides, defaults, shared: "EID01" });
  it("บาร์ EID02 บัญชี EID01 พร้อมกัน · ขายไม่ได้ตั้ง = กลาง", () => {
    expect([at("bar"), at("accounting"), at("sales"), at(null)]).toEqual(["EID02", "EID01", "EID01", "EID01"]);
  });
  it("สลับบาร์เอง ไม่ขยับบัญชี", () => {
    expect(at("bar", { bar: "EID01" })).toBe("EID01");
    expect(at("accounting", { bar: "EID02" })).toBe("EID01");
  });
  it("ไม่มีสิทธิ์ในกิจการที่ตั้งไว้ = ข้าม ไม่มีแถบเตือน ไม่มีขอบเขตของแอป", () => {
    const one = [ents[0]];
    expect(at("bar", {}, one)).toBe("EID01");
    expect(usableDefault(one, defaults, "bar")).toBeNull();
    expect(offDefaultNotice(one, { module: "bar", defaults, current: "EID01" })).toBeNull();
    expect(switchScope(one, defaults, "bar")).toBeNull();
  });
  it("สลับในแอปที่ตั้งไว้ = เฉพาะแอปนั้น · แอปที่ไม่ได้ตั้ง/หน้าแรก = กลาง", () => {
    expect(switchScope(ents, defaults, "bar")).toBe("bar");
    expect(switchScope(ents, defaults, "sales")).toBeNull();
    expect(switchScope(ents, defaults, null)).toBeNull();
  });
  it("แถบ 'ปกติใช้…' ขึ้นเฉพาะตอนอยู่นอกค่าเริ่มต้น", () => {
    expect(offDefaultNotice(ents, { module: "accounting", defaults, current: "EID01" })).toBeNull();
    const n = offDefaultNotice(ents, { module: "accounting", defaults, current: "EID02" })!;
    expect(n.text).toContain("ปกติแอปบัญชีใช้กิจการ EID01 · โรงกลั่น");
    expect(n.back).toBe("EID01");
    expect(offDefaultNotice(ents, { module: "sales", defaults, current: "EID02" })).toBeNull();
  });
});

describe("แบบ ก — เข้าใหม่ = ค่าเริ่มต้น · รีเฟรชไม่เด้ง", () => {
  const o = { accounting: "EID02" };
  it("รีเฟรช/สลับแท็บย่อยในแอปเดิม = ไม่ล้าง", () => expect(planModuleVisit("accounting", "accounting", o)).toEqual([]));
  it("ออกไปแอปอื่น/หน้าแรก = ล้างของแอปที่ออก", () => {
    expect(planModuleVisit("accounting", "bar", o)).toEqual(["accounting"]);
    expect(planModuleVisit("accounting", null, o)).toEqual(["accounting"]);
  });
  it("เปิดแท็บใหม่เข้าแอปนั้นตรง ๆ = ล้าง · เข้าแอปอื่นในแท็บใหม่ = ไม่ยุ่งกับแท็บที่ยังเปิดบัญชีอยู่", () => {
    expect(planModuleVisit(null, "accounting", o)).toEqual(["accounting"]);
    expect(planModuleVisit(null, "bar", o)).toEqual([]);
  });
});

describe("ข้อความระหว่างแท็บ", () => {
  it("บาร์สลับ เตือนเฉพาะแท็บบาร์ · กิจการกลางสลับ เตือนเฉพาะแอปที่ใช้กิจการกลาง", () => {
    const bar = { module: "bar" as const, hasDefault: true, hasOverride: false };
    const acc = { module: "accounting" as const, hasDefault: true, hasOverride: false };
    const sales = { module: "sales" as const, hasDefault: false, hasOverride: false };
    expect([messageAffects("bar", bar), messageAffects("bar", acc)]).toEqual([true, false]);
    expect([messageAffects(null, acc), messageAffects(null, sales)]).toEqual([false, true]);
  });
});

describe("Claude connector ใช้ค่าเริ่มต้นของแอป", () => {
  const me = { entities: ents.map((e) => ({ ...e, is_vat: true })), currentEntity: "EID01", moduleDefaults: { bar: "EID02" } };
  const db = (id: string) => ({ id, rpc: async () => ({ data: id, error: null }) });
  const ctx = { me, db: db("EID01"), entityDb: db } as unknown as Parameters<typeof entityDbFor>[0];
  it("บาร์ = EID02 แม้แอปเลือก EID01 ล่าสุด · ขายไม่ได้ตั้ง = ล่าสุด · สั่งกิจการเอง = ชนะ", async () => {
    expect([connectorEntityOf(me, "bar"), connectorEntityOf(me, "sales"), connectorDefault(me, "sales")]).toEqual(["EID02", "EID01", null]);
    expect(await entityDbFor(ctx, undefined, "bar")).toMatchObject({ entity: { id: "EID02" } });
    expect(await entityDbFor(ctx, undefined, "sales")).toMatchObject({ entity: { id: "EID01" } });
    expect(await entityDbFor(ctx, "EID01", "bar")).toMatchObject({ entity: { id: "EID01" } });
  });
});

describe("ฝาแฝด SQL 0142 + ท่อ (อ่านซอร์ส)", () => {
  const sql = read("supabase/migrations/20261225000142_module_default_entity.sql").replace(/--[^\n]*/g, " ");
  const body = sql.match(/function my_current_entity\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)![1];
  it("ลำดับชั้นตรงกับ TS และทุกชั้นเลือกจาก ok (tenant + สิทธิ์)", () => {
    const order = [`'${ENTITY_HEADER}'`, `'${ENTITY_MODULE_HEADER}'`, `'${ENTITY_SHARED_HEADER}'`, "last_entity_id", "is_default limit 1"].map((k) => body.indexOf(k));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const tiers = body.slice(body.indexOf("coalesce("));
    expect((tiers.match(/\(select ok\.entity_id from ok/g) ?? []).length).toBe(6);
    expect(body).toMatch(/my_entities\(\) is null or e\.entity_id = any\(my_entities\(\)\)/);
    expect(body).toMatch(/s\.tenant_id = my_tenant\(\) and s\.kind = 'module_entity'/);
  });
  it("รายชื่อแอปใน CHECK = MODULES", () => {
    const m = sql.match(/value ~ '\^\(([a-z|]+)\):/)!;
    expect(m[1].split("|").sort()).toEqual([...MODULES].sort());
  });
  it("🚨 middleware เขียนทับ header แอปทุกคำขอ (ค่าที่เบราว์เซอร์ส่งมาใช้ไม่ได้)", () => {
    const mw = stripTs(read("lib/supabase/middleware.ts"));
    expect(APP_MODULE_HEADER).toBe("x-insep-module");
    expect(mw).toMatch(/h\.set\(APP_MODULE_HEADER, moduleOfPath\(request\.nextUrl\.pathname\) \?\? ""\)/);
  });
  it("สลับในแอปที่ตั้งไว้ต้องไม่จด last_entity_id (Claude ใช้ค่านั้น) · แอปมาจาก header ไม่ใช่จากจอ · ออกจากระบบล้างด้วย", () => {
    const act = stripTs(read("app/(app)/actions.ts"));
    const fn = act.slice(act.indexOf("export async function switchEntityAction"));
    const own = fn.indexOf("scope: appModule }"), rpc = fn.indexOf('rpc("fn_set_last_entity"');
    expect(own).toBeGreaterThan(0);
    expect(rpc).toBeGreaterThan(own);
    expect(fn).toMatch(/toModuleKey\(\(await headers\(\)\)\.get\(APP_MODULE_HEADER\)\)/);
    expect(act).toContain("store.delete(MODULE_ENTITY_COOKIE)");
  });
  it("layout ถามกิจการกลางแบบไม่ผูกแอป (layout ไม่ render ใหม่ตอนเปลี่ยนแอป)", () => {
    expect(stripTs(read("app/(app)/layout.tsx"))).toMatch(/createClient\(\{ module: null \}\)\)\.rpc\("my_current_entity"\)/);
  });
});

describe("แถบบนไม่ค้างกิจการเก่าเมื่อเปลี่ยนแอปเร็ว ๆ (เจอบนจอ 2026-12-25)", () => {
  const src = (f: string) => stripTs(read(`app/(app)/_components/${f}`));

  it("ล้างค่าที่เลือกเองแล้วบอกแถบบนทันที ไม่รอ router.refresh() (Next ทิ้งได้ถ้าเปลี่ยนหน้าต่อ)", () => {
    const s = src("useModuleVisit.ts");
    const write = s.indexOf("writeOverrides(rest)");
    const tell = s.indexOf("onCleared(rest)");
    expect(write).toBeGreaterThan(0);
    expect(tell).toBeGreaterThan(write);
    expect(s.indexOf("router.refresh()")).toBeGreaterThan(tell);
  });

  it("Nav เก็บค่าที่เลือกเองเป็น state และส่งตัวแก้ให้ตัวสลับ — ไม่อ่านจาก layout ตรง ๆ", () => {
    const s = src("nav.tsx");
    expect(s).toContain("overrides={overrides}");
    expect(s).toContain("onOverrides={setOverrides}");
    expect(s).not.toContain("overrides={entityNav.overrides}");
  });
});

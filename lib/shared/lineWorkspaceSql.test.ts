import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ENTITY_OPTIONAL_SETTING_KINDS, ENTITY_SETTING_KINDS } from "./entitySettings";
import { LINE_KINDS, lineStatusText, lineTargetFor, lineTargetKey, withEntityHeader, type LineRow } from "./lineTarget";

/**
 * D193 — ทาง Y เฟส 6 (บัญชี + Claude connector + LINE · migration 0122) · เทสตรรกะล้วน + อ่านซอร์ส
 *
 *   1. ปลายทาง LINE: ของกิจการชนะ ไม่มี ⇒ ค่ากลาง **ทีละ kind** (กติกาเดียวกับ settings_for) · ข้อความขึ้นต้นชื่อกิจการเมื่อ ≥ 2 กิจการ
 *   2. CHECK 0122: ชุด "ต้องมีกิจการ" = ENTITY_SETTING_KINDS เดิมครบ · ชุด "ได้ทั้ง 2 ระดับ" = ENTITY_OPTIONAL_SETTING_KINDS · ไม่ย้ายข้อมูล
 *   3. lib/line: tenant จาก session/แถว tenants · ห้าม env · ทุกผู้เรียกส่งกิจการ
 *   4. หน้าตั้งค่า LINE: ลบ/เขียนกรองระดับของตัวเอง (กลาง = entity_id is null) · ของกิจการผ่านด่านกิจการของจอ
 *   5. บัญชี (Q3): ตั้งต้นตามแถบบน · key ตามแถบบน · บิลหมวดรับวัตถุดิบต้องเป็นกิจการบนแถบบน
 *   6. connector (Q14): กิจการล่าสุดในแอป · สั่งกิจการอื่นในแชทได้ (ตรวจสิทธิ์ + ตรวจว่า DB ได้กิจการนั้นจริง) · การ์ดบอกกิจการตัวใหญ่
 */

const MIG = path.join(process.cwd(), "supabase", "migrations");
const F0122 = "20261203000122_entity_workspace_line.sql";
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
/** ตัดคอมเมนต์ SQL + ยุบช่องว่าง (ให้ regex ไม่ไปจับคำในคอมเมนต์ · D92/D95) */
const stripSql = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");
/** ตัดคอมเมนต์ TS (// และ /* *\/) */
const stripTs = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

const R = (kind: string, value: string, entity_id: string | null): LineRow => ({ kind, value, entity_id });

describe("① ปลายทาง LINE (lineTargetFor)", () => {
  const central = [R("line_channel_token", "TOK-C", null), R("line_group_id", "GRP-C", null)];

  it("ไม่ตั้งแยก ⇒ ทุกกิจการ + ข้อความไม่ผูกกิจการ ไปกลุ่มกลาง (ลูกค้าเดิมไม่เห็นอะไรเปลี่ยน)", () => {
    expect(lineTargetFor(central, "EID02")).toMatchObject({ token: "TOK-C", groupId: "GRP-C", from: { token: "central", group: "central" } });
    expect(lineTargetFor(central, null)).toMatchObject({ token: "TOK-C", groupId: "GRP-C" });
  });

  it("ตั้งแค่ Group ID ของกิจการ ⇒ กลุ่มของกิจการ + โทเคนกลาง (บอทตัวเดียวอยู่หลายกลุ่ม) · กิจการอื่นยังไปกลุ่มกลาง", () => {
    const rows = [...central, R("line_group_id", "GRP-B", "EID02")];
    expect(lineTargetFor(rows, "EID02")).toMatchObject({ token: "TOK-C", groupId: "GRP-B", from: { token: "central", group: "entity" } });
    expect(lineTargetFor(rows, "EID01")).toMatchObject({ groupId: "GRP-C" });
    expect(lineTargetFor(rows, null)).toMatchObject({ groupId: "GRP-C" });
  });

  it("กิจการตั้งครบทั้งคู่ ⇒ ใช้ของกิจการทั้งชุด", () => {
    const rows = [...central, R("line_group_id", "GRP-B", "EID02"), R("line_channel_token", "TOK-B", "EID02")];
    expect(lineTargetFor(rows, "EID02")).toMatchObject({ token: "TOK-B", groupId: "GRP-B" });
  });

  it("🚨 ไม่มีค่ากลาง + กิจการไม่ได้ตั้ง ⇒ ไม่ส่ง (ห้ามเดา · ห้าม env) · ค่าว่าง/ช่องว่างไม่นับ", () => {
    expect(lineTargetFor([], "EID01")).toBeNull();
    expect(lineTargetFor([R("line_group_id", "GRP-B", "EID02")], "EID02")).toBeNull();
    expect(lineTargetFor([R("line_channel_token", "  ", null), R("line_group_id", "GRP-C", null)], null)).toBeNull();
    // ค่าของกิจการเป็นช่องว่าง ⇒ ตกไปค่ากลาง ไม่ใช่ส่งด้วยค่าว่าง
    expect(lineTargetFor([...central, R("line_group_id", " ", "EID02")], "EID02")).toMatchObject({ groupId: "GRP-C" });
  });

  it("กิจการ A ไม่ได้ค่าของกิจการ B", () => {
    const rows = [R("line_channel_token", "TOK-B", "EID02"), R("line_group_id", "GRP-B", "EID02")];
    expect(lineTargetFor(rows, "EID01")).toBeNull();
  });

  it("คีย์จัดกลุ่ม: ปลายทางเดียวกัน = คีย์เดียวกัน", () => {
    const a = lineTargetFor(central, "EID01")!;
    const b = lineTargetFor(central, "EID02")!;
    const c = lineTargetFor([...central, R("line_group_id", "GRP-B", "EID02")], "EID02")!;
    expect(lineTargetKey(a)).toBe(lineTargetKey(b));
    expect(lineTargetKey(a)).not.toBe(lineTargetKey(c));
  });

  it("Q10 ข้อความขึ้นต้นชื่อกิจการเมื่อ tenant มี ≥ 2 กิจการ · กิจการเดียว/ไม่ผูก = ข้อความเดิมเป๊ะ", () => {
    const e = { entity_id: "EID02", name: "โรงสอง" };
    expect(withEntityHeader("🛒 ออเดอร์ใหม่", e, 2)).toBe("🏢 โรงสอง\n🛒 ออเดอร์ใหม่");
    expect(withEntityHeader("🛒 ออเดอร์ใหม่", e, 1)).toBe("🛒 ออเดอร์ใหม่");
    expect(withEntityHeader("🛒 ออเดอร์ใหม่", null, 3)).toBe("🛒 ออเดอร์ใหม่");
    expect(withEntityHeader("x", { entity_id: "EID03", name: "" }, 3)).toBe("🏢 EID03\nx");
  });

  it("สถานะบนหน้าตั้งค่า (ตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ · D84)", () => {
    expect(lineStatusText([], null)).toContain("ยังไม่ได้ตั้ง");
    expect(lineStatusText([R("line_group_id", "G", null)], null)).toContain("ไม่ครบ");
    expect(lineStatusText(central, null)).toBe("ส่งเข้ากลุ่มกลาง");
    expect(lineStatusText(central, "EID02")).toContain("ส่งเข้ากลุ่มกลาง");
    expect(lineStatusText([...central, R("line_group_id", "GRP-B", "EID02")], "EID02")).toBe("ส่งเข้ากลุ่มของกิจการนี้ · ใช้โทเคนกลาง");
  });
});

describe("② CHECK app_settings_entity_scope_check ของ 0122 (ฝาแฝด TS)", () => {
  const sql = stripSql(read(`supabase/migrations/${F0122}`));
  const m = sql.match(/add constraint app_settings_entity_scope_check check \( \(kind in \(([^)]*)\)\) = \(entity_id is not null\) or kind in \(([^)]*)\) \);/);

  it("รูปแบบ: (kind in ต้องมีกิจการ) = (entity_id is not null) or kind in (ได้ทั้ง 2 ระดับ)", () => {
    expect(m, "หา CHECK ไม่เจอ").not.toBeNull();
  });
  it("ชุด 'ต้องมีกิจการ' = ENTITY_SETTING_KINDS ครบทุกตัว (ไม่ตก ขาย/บาร์/เงินเดือน สักตัว)", () => {
    const forced = [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    expect(forced.length, "positive control").toBe(21);
    expect(forced.sort()).toEqual([...ENTITY_SETTING_KINDS].sort());
  });
  it("ชุด 'ได้ทั้ง 2 ระดับ' = ENTITY_OPTIONAL_SETTING_KINDS = LINE_KINDS · ไม่ซ้ำกับชุดบังคับ", () => {
    const opt = [...m![2].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    expect(opt.sort()).toEqual([...ENTITY_OPTIONAL_SETTING_KINDS].sort());
    expect([...LINE_KINDS].sort()).toEqual([...ENTITY_OPTIONAL_SETTING_KINDS].sort());
    for (const k of opt) expect(ENTITY_SETTING_KINDS as readonly string[]).not.toContain(k);
  });
  it("CHECK ฉบับล่าสุดอยู่ใน 0122 (ไม่มีไฟล์หลังจากนี้ใส่ทับแบบเก่า)", () => {
    let last = "";
    for (const f of FILES) if (/add constraint app_settings_entity_scope_check/.test(stripSql(read(`supabase/migrations/${f}`)))) last = f;
    expect(last).toBe(F0122);
  });
  it("ไม่ย้าย/ไม่แตะข้อมูล (CHECK หลวมขึ้นอย่างเดียว ⇒ ไม่มีกับดัก D191/D192) · ปลดก่อนใส่", () => {
    expect(sql).not.toMatch(/\b(update|insert into|delete from)\b/);
    expect(sql.indexOf("drop constraint if exists app_settings_entity_scope_check")).toBeLessThan(
      sql.indexOf("add constraint app_settings_entity_scope_check"),
    );
  });
});

describe("③ lib/line — tenant จาก session · ห้าม env · ทุกผู้เรียกส่งกิจการ", () => {
  const line = stripTs(read("lib/line.ts"));

  it("🚨 ไม่มี fallback ไป env (กติกา 0033 — fallback คือตัวบั๊กเอง)", () => {
    expect(line).not.toMatch(/process\.env/);
  });
  it("service role อ่านค่าตั้ง/กิจการ กรอง tenant ทุกคำสั่ง", () => {
    const all = (line.match(/\.from\("(app_settings|entities)"\)/g) ?? []).length;
    const scoped = (line.match(/\.from\("(app_settings|entities)"\)\.select\("[^"]*"\)\.eq\("tenant_id", tenantId\)/g) ?? []).length;
    expect(all, "positive control").toBe(2);
    expect(scoped).toBe(all);
  });
  it("sendLine รับกิจการ · กิจการนอก tenant = กลุ่มกลาง (หาในรายชื่อกิจการของ tenant ก่อนใช้)", () => {
    expect(line).toMatch(/export async function sendLine\(supabase: SupabaseClient, entityId: string \| null, text: string\)/);
    expect(line).toMatch(/cfg\.entities\.find\(\(e\) => e\.entity_id === entityId\)/);
  });
  it("แอปขาย: ทุกจุดที่ส่ง LINE ส่งกิจการของจอ", () => {
    const sales = stripTs(read("app/(app)/sales/actions.ts"));
    const calls = sales.match(/sendLine\([^,]+,[^,]+/g) ?? [];
    expect(calls.length, "positive control").toBe(5);
    for (const c of calls) expect(c).toMatch(/sendLine\(supabase, entityId/);
  });
  it("cron: ทุกการส่งระบุกิจการ + จัดกลุ่มตามปลายทาง (กิจการที่ตั้งกลุ่มแยกได้ข้อความของตัวเอง)", () => {
    const cron = stripTs(read("app/api/cron/tax-reminder/route.ts"));
    const calls = cron.match(/sendLineToTenant\([^)]*\)/g) ?? [];
    expect(calls.length, "positive control").toBe(2);
    for (const c of calls) expect(c.split(",").length, c).toBeGreaterThanOrEqual(3);
    expect(cron).toMatch(/lineTargetsOfTenant\(o\.tenant\.id\)/);
    expect(cron).toMatch(/lineTargetKey\(/);
    // 🚨 คีย์ปลายทางมีโทเคน — ห้ามลง report/log
    expect(cron).not.toMatch(/report\.push\([^)]*destKey/);
  });
});

describe("④ หน้าตั้งค่า LINE — 2 ระดับไม่ลบทับกัน", () => {
  const act = stripTs(read("app/(app)/settings/actions.ts"));
  const lineBlock = act.slice(act.indexOf("export async function saveLineAction"), act.indexOf("export async function previewDocNumberAction"));

  it("🚨 ทุกคำสั่งลบค่า LINE ผ่านตัวกรองระดับ (เดิมลบตาม kind อย่างเดียว ⇒ บันทึกกลุ่มกลางแล้วกลุ่มของกิจการหาย)", () => {
    const dels = lineBlock.match(/\.delete\(\)[^;]*/g) ?? [];
    expect(dels.length, "positive control").toBe(3);
    for (const d of dels) expect(lineBlock).toContain(`scope.only(supabase.from("app_settings")${d}`);
    expect(lineBlock).toMatch(/q\.is\("entity_id", null\)/);
    expect(lineBlock).toMatch(/q\.eq\("entity_id", id\)/);
  });
  it("insert ใส่ระดับเสมอ · ของกิจการผ่าน guardScreenEntity ก่อน", () => {
    const ins = lineBlock.match(/\.insert\(\{[^}]*\}/g) ?? [];
    expect(ins.length, "positive control").toBe(2);
    for (const i of ins) expect(i).toMatch(/entity_id: scope\.entityId/);
    expect(lineBlock).toMatch(/guardScreenEntity\(supabase, id, "admin"\)/);
  });
  it("ตัวอ่านแยกค่ากลางกับของกิจการด้วย entity_id (ไม่หยิบแถวแรกของ kind)", () => {
    const data = stripTs(read("app/(app)/settings/settings-data.ts"));
    const fn = data.slice(data.indexOf("export async function getLineSettings"));
    expect(fn).toMatch(/r\.entity_id === entityId/);
    expect(fn).toMatch(/mustRead\(st, "ค่าตั้ง LINE"\)/);
  });
});

describe("⑤ บัญชี (Q3) — ตั้งต้นตามแถบบน", () => {
  it("page อ่านกิจการบนแถบบน + key ตามแถบบน (สลับแล้วไม่ค้างกิจการเก่า · D189)", () => {
    const page = stripTs(read("app/(app)/accounting/page.tsx"));
    expect(page).toMatch(/readScreenEntity\(/);
    expect(page).toMatch(/key=\{screen\?\.entityId/);
    expect(page).toMatch(/screenEntity=\{screen\}/);
  });
  it("AccountingApp ใช้กิจการบนแถบบน (ไม่ใช่ entities[0]) · 'ทุกกิจการ' บันทึกเข้ากิจการบนแถบบน", () => {
    const app = stripTs(read("app/(app)/accounting/_components/AccountingApp.tsx"));
    expect(app).toMatch(/const entityId = viewAll \? ALL_ENTITIES : accountingDefaultEntity\(boot\.entities, topEntity\)/);
    expect(app).not.toMatch(/useState\(boot\.entities\[0\]/);
    expect(app).toMatch(/accountingEntryEntity\(entityId, boot\.entities, topEntity\)/);
    expect(app).toMatch(/screenEntityId=\{topEntity\}/);
  });
  it("D203 — เลือกกิจการที่เดียว: ไม่มีดร็อปดาวน์กิจการของบัญชีแล้ว · เหลือ ป้ายกิจการ + เฉพาะกิจการนี้/ทุกกิจการ", () => {
    const app = stripTs(read("app/(app)/accounting/_components/AccountingApp.tsx"));
    // ดร็อปดาวน์เดิม = แถบบน EID01 แต่บิลเข้า EID02 ได้ (ห้ามกลับมา)
    expect(app).not.toMatch(/setEntityId/);
    expect(app).not.toMatch(/boot\.entities\.map\(\(en\) => \(<option/);
    expect(app).not.toMatch(/<option value=\{ALL_ENTITIES\}/);
    expect(app).toMatch(/<ScreenEntityBadge entity=\{screenEntity\} \/>/);
    // D229 — ชิปย้ายไป SegmentedToggle ตัวกลาง (จอสัมผัส 44px) · ความหมายเดิม: one = เฉพาะกิจการนี้ · all = ทุกกิจการ
    expect(app).toMatch(/onChange=\{\(v\) => setViewAll\(v === "all"\)\}/);
    expect(app).toMatch(/\{ value: "one", label: "เฉพาะกิจการนี้" \}/);
    expect(app).toMatch(/\{ value: "all", label: "ทุกกิจการ" \}/);
    // "ทุกกิจการ" เท่านั้นที่ฟอร์มให้เลือกกิจการเอง (ตั้งต้นที่แถบบน)
    expect(app).toMatch(/ambiguous=\{entityId === ALL_ENTITIES\}/);
  });
  it("ฟอร์มบันทึกกันบิลหมวดรับวัตถุดิบที่ไม่ใช่กิจการบนแถบบน (บอกบนจอ + validate)", () => {
    const entry = stripTs(read("app/(app)/accounting/_components/EntryTab.tsx"));
    // D251 — สมองของฟอร์มแยกไป useEntry (จอคอม + มือถือใช้ร่วม)
    const hook = stripTs(read("app/(app)/accounting/_components/useEntry.tsx"));
    expect(hook).toMatch(/forwardEntityError\(isCost, effEntity, screenEntityId\)/);
    expect(hook).toMatch(/if \(forwardErr\) return \{ text: forwardErr/);
    expect(entry).toMatch(/\{forwardErr && <span/);
  });
});

describe("⑥ Claude connector (Q14)", () => {
  const ed = stripTs(read("lib/connector/entityDb.ts"));
  const sales = stripTs(read("lib/connector/salesTools.ts"));
  const tools = stripTs(read("lib/connector/tools.ts"));

  it("สั่งกิจการอื่น: ต้องอยู่ในรายชื่อกิจการที่ RLS ให้เห็น + DB ต้องได้กิจการที่ขอเป๊ะ (header นอกสิทธิ์ถูกข้ามเงียบ ๆ)", () => {
    expect(ed).toMatch(/ctx\.me\.entities\.some\(\(e\) => e\.entity_id === id\)/);
    expect(ed).toMatch(/rpc\("my_current_entity"\)/);
    expect(ed).toMatch(/if \(raw && id !== raw\) return unknownEntityText/);
  });
  it("client แนบ header กิจการผ่าน token ของผู้ใช้ (ไม่มี service role) · route ส่ง entityDb ลงเครื่องมือ", () => {
    const sess = stripTs(read("lib/connector/session.ts"));
    expect(sess).toMatch(/\[ENTITY_HEADER\]: ent/);
    expect(sess).toMatch(/entityDb: \(entityId: string\) => tokenClient\(token, entityId\)/);
    expect(sess).not.toMatch(/SERVICE_ROLE|createAdminClient/);
    expect(stripTs(read("app/api/mcp/route.ts"))).toMatch(/entityDb: auth\.entityDb/);
  });
  it("ทุกเครื่องมือขายรับ entity_id และตอบกิจการกลับทุกครั้ง", () => {
    const n = (sales.match(/entityDbFor\(ctx, a\.entity_id, "sales"\)/g) ?? []).length;
    expect(n, "find_customer · sales_menu · stock_levels · search_orders · get_order · receivables").toBe(6);
    expect((sales.match(/entity: e\.entity/g) ?? []).length).toBe(6);
    expect(sales).toMatch(/entity_id: z\.string\(\)\.optional\(\)\.describe\(ENTITY_ARG\)/);
  });
  it("การ์ดขายผูกกิจการที่เปิด: pos_sell สร้างการ์ดใหม่ด้วย entity_id ของการ์ด แล้วขายผ่าน db ของกิจการนั้น", () => {
    expect(sales).toMatch(/posContext\(ctx, a\.entity_id\)/);
    expect(sales).toMatch(/const \{ card, db \} = built;/);
    expect(sales).toMatch(/posSaleCore\(\s*db,\s*card\.entity_id,/);
  });
  it("who_am_i บอกกิจการเริ่มต้นของบิล + ของทุกแอป (D240) · คำสั่งบอก Claude ให้ใช้เป็นค่าเริ่มต้น", () => {
    expect(tools).toMatch(/current_entity: current,/);
    expect(tools).toMatch(/default_entities: Object\.fromEntries\(apps\.map\(\(m\) => \[m, connectorEntityOf\(me, m\)\]\)\)/);
    expect(read("lib/connector/salesTools.ts")).toMatch(/who_am_i\.default_entities\.sales/);
    expect(read("lib/connector/tools.ts")).toMatch(/who_am_i\.current_entity/);
  });
  it("บิลหมวดรับวัตถุดิบบันทึกผ่าน client ของกิจการบิล (fn_receive_material รับเฉพาะกิจการที่เลือกอยู่)", () => {
    expect(tools).toMatch(/if \(payload\.p\.forward_material\) \{\s*const ed = await entityDbFor\(ctx, d\.entity_id\)/);
    expect(tools).toMatch(/saveDb\.rpc\("fn_save_transaction"/);
  });
  it("การ์ดบิล/การ์ดขาย บอกกิจการตัวใหญ่", () => {
    const card = stripTs(read("lib/connector/card/billCard.ts"));
    expect(card).toMatch(/class="ent">ลงกิจการ/);
    expect(card).toMatch(/class="ent">ขายในนามกิจการ/);
    expect(read("lib/connector/card/billCard.css")).toMatch(/^\.ent\{/m);
    // การ์ดที่ฝังจริงสร้างจากไฟล์ข้างบน — ลืม gen = ผู้ใช้ไม่เห็นอะไรเปลี่ยน
    //   (ไฟล์ที่ฝังเก็บภาษาไทยเป็น \\uXXXX — เทียบด้วยรูปที่ escape แล้ว)
    const esc = (t: string) => [...t].map((ch) => "\\\\u" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")).join("");
    expect(read("lib/connector/card/billCard.generated.ts")).toContain(esc("ขายในนามกิจการ"));
  });
});

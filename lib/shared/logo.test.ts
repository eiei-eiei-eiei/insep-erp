import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LOGO_MAX_BYTES,
  LOGO_PURPOSE_CAP,
  LOGO_TYPES,
  entityLogoOf,
  logoFileError,
  logoFileName,
  logoFilesToRemove,
  logoFolder,
  logoUrlError,
  logoUrlHint,
  sniffLogoType,
} from "./logo";

const src = (f: string) =>
  fs.readFileSync(path.join(process.cwd(), f), "utf8")
    .split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");

describe("D205 sniffLogoType — ดูชนิดจากไบต์จริง ไม่เชื่อนามสกุล", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  it("รู้จัก PNG · JPG · WebP", () => {
    expect(sniffLogoType(png)).toBe("image/png");
    expect(sniffLogoType(jpg)).toBe("image/jpeg");
    expect(sniffLogoType(webp)).toBe("image/webp");
  });
  it("🚨 HTML/SVG ที่เปลี่ยนชื่อเป็น .png = ไม่ผ่าน", () => {
    expect(sniffLogoType(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
  });
  it("ไฟล์สั้นกว่าหัวไฟล์ = ไม่ผ่าน (ไม่อ่านเลยขอบ)", () => {
    expect(sniffLogoType(new Uint8Array([0x89, 0x50]))).toBeNull();
    expect(sniffLogoType(new Uint8Array([]))).toBeNull();
  });
  it("ชนิดที่รับ ไม่มี SVG", () => {
    expect(Object.keys(LOGO_TYPES)).not.toContain("image/svg+xml");
  });
});

describe("D205 logoFileError", () => {
  it("ผ่านเมื่อเป็นรูปและไม่เกิน 1 MB", () => {
    expect(logoFileError(LOGO_MAX_BYTES, "image/png")).toBeNull();
  });
  it("เกิน 1 MB · ว่าง · ไม่ใช่รูป = มีข้อความบอก", () => {
    expect(logoFileError(LOGO_MAX_BYTES + 1, "image/png")).toMatch(/เกิน 1 MB/);
    expect(logoFileError(0, "image/png")).toMatch(/ว่างเปล่า/);
    expect(logoFileError(100, null)).toMatch(/PNG/);
  });
});

describe("D205 ชื่อไฟล์/โฟลเดอร์ + เก็บกวาด", () => {
  it("โฟลเดอร์ = tenant/entity · ชื่อ = ช่อง-id.นามสกุล", () => {
    expect(logoFolder("t1", "EID02")).toBe("t1/EID02");
    expect(logoFileName("entity", "abc", "image/jpeg")).toBe("entity-abc.jpg");
    expect(logoFileName("bar", "x", "image/webp")).toBe("bar-x.webp");
  });
  const files = ["entity-a.png", "entity-b.png", "bar-c.png", "bar-d.png"];
  const base = "https://p.supabase.co/storage/v1/object/public/branding/t1/EID01/";
  it("ลบไฟล์ของช่องเดียวกันที่ไม่ได้ใช้ · ไม่แตะช่องอื่น", () => {
    expect(logoFilesToRemove(files, "entity", base + "entity-b.png")).toEqual(["entity-a.png"]);
    expect(logoFilesToRemove(files, "bar", base + "bar-c.png")).toEqual(["bar-d.png"]);
  });
  it("ลิงก์ที่บันทึกมี ?query ก็ยังรู้ว่าเป็นไฟล์ไหน", () => {
    expect(logoFilesToRemove(files, "entity", base + "entity-b.png?v=1")).toEqual(["entity-a.png"]);
  });
  it("บันทึกเป็นค่าว่าง/ลิงก์ภายนอก = ไฟล์ของช่องนั้นไม่มีใครใช้ ลบหมด", () => {
    expect(logoFilesToRemove(files, "entity", "")).toEqual(["entity-a.png", "entity-b.png"]);
    expect(logoFilesToRemove(files, "entity", "https://cdn.example.com/logo.png")).toEqual(["entity-a.png", "entity-b.png"]);
  });
  it("🪤 ชื่อที่เป็นส่วนท้ายของชื่ออื่นไม่ถูกเก็บไว้ผิดตัว", () => {
    expect(logoFilesToRemove(["entity-a.png", "entity-xa.png"], "entity", base + "entity-xa.png")).toEqual(["entity-a.png"]);
  });
});

describe("D205 ลิงก์โลโก้", () => {
  it("ว่างได้ · ต้องเป็น http(s) · ไม่เกิน 2000 (ตรงกับ CHECK ใน 0127)", () => {
    expect(logoUrlError("")).toBeNull();
    expect(logoUrlError("https://x/logo.png")).toBeNull();
    expect(logoUrlError("javascript:alert(1)")).toMatch(/https/);
    expect(logoUrlError("/logo.png")).toMatch(/https/);
    expect(logoUrlError("https://x/" + "a".repeat(2000))).toMatch(/ยาว/);
  });
  it("ลิงก์ Google Drive ได้คำเตือน (ผู้ใช้ถามเอง — ลิงก์แชร์เป็นหน้าเว็บ)", () => {
    expect(logoUrlHint("https://drive.google.com/file/d/abc/view?usp=sharing")).toMatch(/Google Drive/);
    expect(logoUrlHint("https://p.supabase.co/storage/v1/object/public/branding/a.png")).toBeNull();
  });
});

describe("D205 entityLogoOf — แถบเมนูใช้โลโก้ของกิจการที่เลือก", () => {
  const ents = [
    { entity_id: "EID01", logo_url: "https://x/1.png" },
    { entity_id: "EID02", logo_url: null },
  ];
  it("ใช้ของกิจการที่เลือก", () => {
    expect(entityLogoOf(ents, "EID01")).toBe("https://x/1.png");
  });
  it("🚨 กิจการที่เลือกไม่มีโลโก้ → null (ห้ามยืมของกิจการอื่น)", () => {
    expect(entityLogoOf(ents, "EID02")).toBeNull();
  });
  it("ไม่รู้กิจการที่เลือก → กิจการแรก · ไม่มีกิจการเลย → null", () => {
    expect(entityLogoOf(ents, null)).toBe("https://x/1.png");
    expect(entityLogoOf([], "EID01")).toBeNull();
  });
});

describe("D205 ด่านฝั่ง server (อ่านซอร์ส)", () => {
  const storage = src("lib/shared/logoStorage.ts");
  it("ไฟล์ที่ใช้ service role ต้องเป็น server-only", () => {
    expect(fs.readFileSync(path.join(process.cwd(), "lib/shared/logoStorage.ts"), "utf8")).toMatch(/^import "server-only";/);
  });
  it("🚨 อัปโหลด: ด่านกิจการ+สิทธิ์ของช่อง ก่อนแตะ service role · tenant จาก profiles · ตรวจไบต์จริง", () => {
    const up = storage.slice(storage.indexOf("export async function uploadLogoFile"), storage.indexOf("export async function cleanupLogoFiles"));
    const guard = up.indexOf("guardScreenEntity(db, input.entityId, LOGO_PURPOSE_CAP[input.purpose])");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(up.indexOf("createAdminClient()"));
    expect(up.indexOf("callerTenant(db)")).toBeLessThan(up.indexOf("createAdminClient()"));
    expect(up.indexOf("sniffLogoType(bytes)")).toBeLessThan(up.indexOf("createAdminClient()"));
    expect(up).toMatch(/upsert: false/);
  });
  it("สิทธิ์ของช่อง = สิทธิ์ของปุ่มบันทึกของช่องนั้น", () => {
    expect(LOGO_PURPOSE_CAP).toEqual({ entity: "admin", bar: "bar.config" });
    expect(src("app/(app)/bar/actions.ts")).toMatch(/writer\(entityId, "bar\.config"\)/);
  });
  it("action ไม่รับ path/ชื่อไฟล์จาก client (รับแค่ purpose · entityId · file)", () => {
    const a = src("app/(app)/actions.ts");
    const fn = a.slice(a.indexOf("export async function uploadLogoAction"));
    expect((fn.match(/fd\.get\("([a-zA-Z]+)"\)/g) ?? []).sort()).toEqual(['fd.get("entityId")', 'fd.get("file")', 'fd.get("purpose")']);
  });
  it("เก็บกวาดหลังบันทึกสำเร็จเท่านั้น (บันทึกล้ม = ไฟล์เดิมยังอยู่)", () => {
    const s = src("app/(app)/settings/actions.ts");
    const fn = s.slice(s.indexOf("export async function saveEntityLogoAction"));
    expect(fn.indexOf("if (error) return fail")).toBeLessThan(fn.indexOf("cleanupLogoFiles("));
    expect(fn.indexOf('guardScreenEntity(supabase, input.entityId, "admin")')).toBeLessThan(fn.indexOf('.from("entities")'));
  });
  it("migration 0127: bucket จำกัดขนาด/ชนิดตรงกับโค้ด · ไม่มี policy บน storage.objects", () => {
    const m = fs.readFileSync(path.join(process.cwd(), "supabase/migrations/20261204000127_entity_logo.sql"), "utf8");
    expect(m).toContain(`'branding', 'branding', true, ${LOGO_MAX_BYTES}`);
    for (const t of Object.keys(LOGO_TYPES)) expect(m).toContain(`'${t}'`);
    expect(m).not.toMatch(/create policy[^;]*storage\.objects/i);
    expect(m).not.toMatch(/on storage\.objects/i);
  });
  it("แถบเมนูไม่อ่านโลโก้จาก app_settings แล้ว (แหล่งเดียว = entities)", () => {
    const l = src("app/(app)/layout.tsx");
    expect(l).not.toMatch(/"logo_url"/);
    // 🔁 D240 — เลือกโลโก้ที่ Nav (layout ไม่ render ใหม่ตอนเปลี่ยนแอป แต่กิจการเปลี่ยนตามแอปได้)
    expect(l).toMatch(/select\("entity_id, name, logo_url"\)/);
    expect(src("app/(app)/_components/nav.tsx")).toMatch(/entityLogoOf\(entityNav\.entities, resolveModuleEntity\(/);
  });
});

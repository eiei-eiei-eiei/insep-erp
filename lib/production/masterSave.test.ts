import { describe, expect, it } from "vitest";
import { dupCodeText, dupNameText, MASTER_TABLES, saveMasterRow, type MasterTable } from "./masterSave";

type Row = Record<string, unknown>;
/** ฐานข้อมูลปลอม: insert ชนคีย์ (กิจการ+รหัส) = 23505 · upsert ทับ · วัตถุดิบห้ามชื่อซ้ำ */
function fake(rows: Row[], o: { readFails?: boolean; fail?: { code: string; message: string } } = {}) {
  const calls: string[] = [];
  const clash = (t: MasterTable, r: Row, skip?: Row) => rows.find((x) => x !== skip && x.entity_id === r.entity_id
    && (x[MASTER_TABLES[t].pk] === r[MASTER_TABLES[t].pk] || (t === "materials" && x.name === r.name)));
  const db = {
    from(t: MasterTable) {
      const dup = { error: { code: "23505", message: "duplicate key" } };
      return {
        insert: async (r: Row) => { calls.push("insert"); if (o.fail) return { error: o.fail }; if (clash(t, r)) return dup; rows.push(r); return { error: null }; },
        upsert: async (r: Row) => {
          calls.push("upsert"); if (o.fail) return { error: o.fail };
          const pk = MASTER_TABLES[t].pk, old = rows.find((x) => x.entity_id === r.entity_id && x[pk] === r[pk]);
          if (clash(t, r, old)) return dup;
          if (old) Object.assign(old, r); else rows.push(r);
          return { error: null };
        },
        select: () => {
          const w: [string, unknown][] = [];
          const q = {
            eq: (c: string, v: unknown) => { w.push([c, v]); return q; },
            limit: async () => o.readFails ? { data: null, error: { message: "x" } } : { data: rows.filter((r) => w.every(([c, v]) => r[c] === v)), error: null },
          };
          return q;
        },
      };
    },
  };
  return { db: db as never, rows, calls };
}

describe("saveMasterRow — ทะเบียนผลิต (D251)", () => {
  const rice = () => ({ entity_id: "EID01", material_id: "M-001", name: "ข้าวเหนียว", unit: "กก." });

  it("เพิ่มรหัสที่มีอยู่แล้ว = ไม่บันทึก + บอกว่ารหัสนั้นเป็นของอะไร · ของเดิมไม่ขยับ", async () => {
    const f = fake([rice()]);
    const e = await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { material_id: "M-001", name: "น้ำตาล", unit: "กก." }, isNew: true });
    expect(e).toBe(dupCodeText("M-001", "ข้าวเหนียว"));
    expect(e).toContain("ข้าวเหนียว");
    expect(f.rows).toEqual([rice()]);
    expect(f.calls, "ของใหม่ห้าม upsert").toEqual(["insert"]);
  });

  it("เพิ่มรหัสใหม่ได้ · รหัสเดียวกันของอีกกิจการไม่ชน", async () => {
    const f = fake([rice()]);
    expect(await saveMasterRow(f.db, { entity: "EID02", table: "materials", row: { material_id: "M-001", name: "ข้าวเหนียว" }, isNew: true })).toBeNull();
    expect(await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { material_id: "M-002", name: "น้ำตาล" }, isNew: true })).toBeNull();
    expect(f.rows).toHaveLength(3);
  });

  it("แก้ของเดิมยังทำได้ · กิจการของจอทับค่าที่มากับแถวเสมอ", async () => {
    const f = fake([rice()]);
    expect(await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { entity_id: "EID09", material_id: "M-001", name: "ข้าวเจ้า" }, isNew: false })).toBeNull();
    expect(f.rows).toEqual([{ ...rice(), name: "ข้าวเจ้า" }]);
  });

  it("ชื่อวัตถุดิบซ้ำ (รหัสไม่ซ้ำ) บอกว่าซ้ำกับรหัสไหน — ทั้งเพิ่มและแก้", async () => {
    const f = fake([rice(), { entity_id: "EID01", material_id: "M-002", name: "น้ำตาล" }]);
    expect(await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { material_id: "M-003", name: "ข้าวเหนียว" }, isNew: true })).toBe(dupNameText("ข้าวเหนียว", "M-001"));
    expect(await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { material_id: "M-002", name: "ข้าวเหนียว" }, isNew: false })).toBe(dupNameText("ข้าวเหนียว", "M-001"));
  });

  it("อ่านของเดิมไม่ได้ = ยังบอกว่าซ้ำ ไม่ใช่ขึ้นสำเร็จ · error อื่นเป็นภาษาไทย · ไม่มีรหัส = ไม่ยิง", async () => {
    const f = fake([rice()], { readFails: true });
    expect(await saveMasterRow(f.db, { entity: "EID01", table: "materials", row: { material_id: "M-001", name: "ก" }, isNew: true })).toMatch(/มีข้อมูลนี้อยู่แล้ว/);
    const g = fake([], { fail: { code: "42501", message: "permission denied" } });
    expect(await saveMasterRow(g.db, { entity: "EID01", table: "products", row: { product_id: "P-1", name: "ก" }, isNew: true })).toMatch(/สิทธิ์ไม่พอ/);
    const h = fake([]);
    expect(await saveMasterRow(h.db, { entity: "EID01", table: "products", row: { product_id: " ", name: "ก" }, isNew: true })).toBe("ต้องระบุรหัส");
    expect(h.calls).toEqual([]);
  });
});

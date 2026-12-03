/**
 * lib/shared/lineTarget — ปลายทาง LINE ของกิจการ (ทาง Y เฟส 6 · Q10 · D193)
 *
 * ค่าตั้ง `line_channel_token` / `line_group_id` มีได้ 2 ระดับ (migration 0122 — CHECK ยอมทั้งคู่):
 *   · ค่ากลางของ tenant (entity_id null) = "กลุ่มกลาง" เหมือนวันก่อนทาง Y
 *   · ของกิจการ (entity_id = กิจการ) = กลุ่ม/บอทแยกของโรงนั้น · ไม่ตั้ง ⇒ ใช้ค่ากลาง
 *
 * ★ เลือก **ทีละ kind** — กติกาเดียวกับ SQL `settings_for()` (0118): kind ไหนกิจการมีแถว ⇒ ใช้ของกิจการ · ไม่มี ⇒ ค่ากลาง
 *   ⇒ ตั้งแค่ Group ID ของกิจการ (บอทตัวเดียวกันอยู่หลายกลุ่ม) ก็ใช้โทเคนกลางต่อได้ — เป็นแบบที่ลูกค้าจะตั้งบ่อยที่สุด
 * 🚨 ไฟล์นี้เป็นตรรกะล้วน (ไม่มี IO) — คนอ่าน DB คือ lib/line.ts (service role) ซึ่ง **กรอง tenant จาก session/แถว tenants เสมอ**
 *    ห้าม fallback ไป env (กติกา 0033 · D51): ไม่มีค่า = เงียบ ถูกต้องแล้ว
 */

export const LINE_TOKEN_KIND = "line_channel_token";
export const LINE_GROUP_KIND = "line_group_id";
export const LINE_KINDS = [LINE_TOKEN_KIND, LINE_GROUP_KIND] as const;

export type LineRow = { kind: string; value: string | null; entity_id: string | null };
export type LineSource = "entity" | "central";
export type LineTarget = {
  token: string;
  groupId: string;
  /** แต่ละค่ามาจากไหน — ใช้บอกบนหน้าตั้งค่า ("ใช้โทเคนกลาง · กลุ่มของกิจการนี้") */
  from: { token: LineSource; group: LineSource };
};

/** ค่าของ kind หนึ่ง: ของกิจการชนะ → ไม่มี ⇒ ค่ากลาง · ค่าว่าง/ช่องว่างไม่นับ */
export function lineValueOf(
  rows: readonly LineRow[],
  kind: string,
  entityId: string | null,
): { value: string; from: LineSource } | null {
  const clean = (r: LineRow | undefined) => (r?.value ?? "").trim();
  if (entityId) {
    const own = clean(rows.find((r) => r.kind === kind && r.entity_id === entityId));
    if (own) return { value: own, from: "entity" };
  }
  const central = clean(rows.find((r) => r.kind === kind && r.entity_id === null));
  return central ? { value: central, from: "central" } : null;
}

/**
 * ปลายทางที่ใช้ส่งจริงของกิจการ (null = ไม่ส่ง)
 * @param entityId null = ข้อความที่ไม่ผูกกิจการ ⇒ ค่ากลางเท่านั้น
 */
export function lineTargetFor(rows: readonly LineRow[], entityId: string | null): LineTarget | null {
  const t = lineValueOf(rows, LINE_TOKEN_KIND, entityId);
  const g = lineValueOf(rows, LINE_GROUP_KIND, entityId);
  if (!t || !g) return null;
  return { token: t.value, groupId: g.value, from: { token: t.from, group: g.from } };
}

/** คีย์จัดกลุ่มข้อความที่ไปปลายทางเดียวกัน (ใช้ภายในเท่านั้น — 🚨 ห้าม log · มีโทเคน) */
export function lineTargetKey(t: LineTarget): string {
  return `${t.token}\u0000${t.groupId}`;
}

/**
 * Q10 — ข้อความที่ผูกกิจการขึ้นต้นด้วยชื่อกิจการเมื่อ tenant มี ≥ 2 กิจการ
 * (กลุ่มกลางรับข้อความของหลายโรง — ไม่บอก = ไม่รู้ว่าออเดอร์/ส่งของนี้ของโรงไหน)
 * กิจการเดียว / ไม่ผูกกิจการ ⇒ ข้อความเดิมเป๊ะ (ลูกค้าเดิมไม่เห็นอะไรเปลี่ยน)
 */
export function withEntityHeader(
  text: string,
  entity: { entity_id: string; name: string | null } | null,
  entityCount: number,
): string {
  if (!entity || entityCount < 2) return text;
  const name = (entity.name ?? "").trim() || entity.entity_id;
  return `🏢 ${name}\n${text}`;
}

/** สถานะที่หน้าตั้งค่าบอกบนจอ (ไม่มีค่าลับ) — ตัดสินที่นี่ที่เดียว (D84/D91) */
export function lineStatusText(rows: readonly LineRow[], entityId: string | null): string {
  const t = lineTargetFor(rows, entityId);
  if (!t) {
    const hasAny = lineValueOf(rows, LINE_TOKEN_KIND, entityId) || lineValueOf(rows, LINE_GROUP_KIND, entityId);
    return hasAny ? "ตั้งไว้ไม่ครบ (ต้องมีทั้งโทเคนและ Group ID) — ตอนนี้ไม่ส่งอะไรเลย" : "ยังไม่ได้ตั้ง — ตอนนี้ไม่ส่งอะไรเลย";
  }
  if (!entityId) return "ส่งเข้ากลุ่มกลาง";
  const LABEL: Record<LineSource, string> = { entity: "ของกิจการนี้", central: "กลาง" };
  if (t.from.group === "central" && t.from.token === "central") return "ไม่ได้ตั้งแยก — ส่งเข้ากลุ่มกลาง";
  return `ส่งเข้ากลุ่ม${LABEL[t.from.group]} · ใช้โทเคน${LABEL[t.from.token]}`;
}

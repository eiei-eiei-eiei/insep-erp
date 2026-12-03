import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { LINE_KINDS, lineTargetFor, withEntityHeader, type LineRow, type LineTarget } from "@/lib/shared/lineTarget";

/**
 * lib/line — LINE Messaging API push (ฝั่ง server) · port จาก sales/Config.gs
 *   sendLine — silent fail เสมอ (ห้าม throw ทับ business logic — กติกาเดิมตั้งแต่ Phase 4)
 *
 * 🚨 ค่าตั้งค่ามาจาก `app_settings` **ต่อ tenant** ไม่ใช่ env (0033)
 *    ของเดิมอ่าน LINE_CHANNEL_TOKEN/LINE_GROUP_ID จาก env ของ Vercel project
 *    → ลูกค้าทุกเจ้าใน deployment เดียวกันยิงเข้ากลุ่มเดียวกันหมด = เห็นออเดอร์กัน
 *
 * 🚨 **ห้ามใส่ fallback ไป env กลับเข้ามาเด็ดขาด** — fallback คือตัวบั๊กเอง:
 *    tenant ที่ยังไม่ได้ตั้งค่าจะไปยิงเข้ากลุ่มของ env ซึ่งเป็นของอีกเจ้า
 *    ไม่มีค่า = เงียบ ถูกต้องแล้ว
 *
 * ★ D193 (ทาง Y เฟส 6 · Q10): กลุ่มกลาง + แยกต่อกิจการได้ — ค่าของกิจการ (app_settings.entity_id) ชนะ ไม่มี ⇒ ค่ากลาง
 *   (เลือกทีละ kind · `lib/shared/lineTarget.ts`) · ข้อความที่ผูกกิจการขึ้นต้นด้วยชื่อกิจการเมื่อ tenant มี ≥ 2 กิจการ
 *   🚨 กิจการที่ส่งมาใช้ "เลือกกลุ่ม" ภายใน tenant ของ session เท่านั้น — ไม่ได้อยู่ใน tenant นี้ = ใช้กลุ่มกลาง ไม่ได้ข้ามไป tenant อื่น
 */

/** อ่านค่าตั้ง LINE ทุกระดับ (กลาง + ทุกกิจการ) + รายชื่อกิจการ ของ tenant เดียว — service role จึงต้อง eq tenant ทุกคำสั่ง */
async function loadTenantLine(tenantId: string): Promise<{ rows: LineRow[]; entities: { entity_id: string; name: string | null }[] } | null> {
  const admin = createAdminClient();
  const [st, en] = await Promise.all([
    admin.from("app_settings").select("kind, value, entity_id").eq("tenant_id", tenantId).in("kind", [...LINE_KINDS]),
    admin.from("entities").select("entity_id, name").eq("tenant_id", tenantId).order("entity_id"),
  ]);
  // อ่านไม่ได้ = ไม่ส่ง (silent) — ห้ามเดาปลายทาง
  if (st.error || en.error) {
    console.error("[LINE] อ่านค่าตั้งไม่สำเร็จ");
    return null;
  }
  return {
    rows: (st.data ?? []) as LineRow[],
    entities: (en.data ?? []) as { entity_id: string; name: string | null }[],
  };
}

/** ยิงข้อความเข้าปลายทาง — คืน true เมื่อ LINE ตอบสำเร็จ · 🚨 ห้าม log token/groupId */
async function pushLine(target: LineTarget, text: string): Promise<boolean> {
  const res = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: "Bearer " + target.token },
    body: JSON.stringify({ to: target.groupId, messages: [{ type: "text", text }] }),
  });
  if (!res.ok) {
    // ห้าม log token/groupId — ขึ้น log ของ Vercel ที่คนอื่นในทีมเห็นได้
    console.error(`[LINE] ส่งไม่สำเร็จ status=${res.status}`);
    return false;
  }
  return true;
}

/** ส่งของ tenant + กิจการ (ใช้ร่วมกันทั้ง 2 ทาง) */
async function sendForTenant(tenantId: string, entityId: string | null, text: string, withHeader = true): Promise<boolean> {
  const cfg = await loadTenantLine(tenantId);
  if (!cfg) return false;
  // 🚨 กิจการต้องอยู่ใน tenant นี้ — ไม่อยู่ = ถือว่าไม่ผูกกิจการ (กลุ่มกลาง · ไม่ขึ้นชื่อ)
  const ent = entityId ? cfg.entities.find((e) => e.entity_id === entityId) ?? null : null;
  const target = lineTargetFor(cfg.rows, ent?.entity_id ?? null);
  if (!target) return false; // ยังไม่ตั้งค่า → ข้ามเงียบ ๆ (ห้าม fallback ไป env)
  return pushLine(target, withHeader ? withEntityHeader(text, ent, cfg.entities.length) : text);
}

/**
 * ส่งข้อความเข้ากลุ่ม LINE ของ tenant ที่ผู้เรียกล็อกอินอยู่
 *
 * @param supabase client ของ session ปัจจุบัน — ใช้หา "ว่าใครเป็นคนทำ" เท่านั้น
 * @param entityId กิจการของจอที่ทำรายการ (D193) — เลือกกลุ่มของกิจการ + ขึ้นต้นชื่อกิจการ · null = กลุ่มกลาง
 *
 * ★ tenant มาจาก session เสมอ ไม่รับเป็นพารามิเตอร์ — กันบั๊กชนิดเดียวกับที่ 0033 กำลังแก้
 *   (ผู้เรียกส่ง tenant ผิด = ยิงเข้ากลุ่มลูกค้าคนอื่น)
 * ★ ต้องอ่านค่าด้วย admin client เพราะ role sale/warehouse ก็ทำให้เกิดแจ้งเตือนได้
 *   แต่ policy ใหม่ห้ามคนกลุ่มนั้นอ่าน kind ลับ
 */
export async function sendLine(supabase: SupabaseClient, entityId: string | null, text: string): Promise<void> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    const { data: profile } = await createAdminClient()
      .from("profiles")
      .select("tenant_id")
      .eq("id", user.id)
      .maybeSingle();
    const tenantId = profile?.tenant_id as string | undefined;
    if (!tenantId) return;

    await sendForTenant(tenantId, entityId, text);
  } catch (err) {
    // Silent fail — ไม่ throw
    console.error("[LINE] exception:", err);
  }
}

/**
 * ส่งเข้ากลุ่ม LINE ของ tenant ที่ระบุ — **สำหรับงานเบื้องหลังที่ไม่มี session เท่านั้น**
 * (ตอนนี้มีผู้เรียกรายเดียว: cron เตือนกำหนดยื่นภาษี · D88)
 *
 * 🚨 ข้อห้ามของ `sendLine` ที่ว่า "tenant ต้องมาจาก session เสมอ" ยังอยู่ครบสำหรับทุก
 *    เส้นทางที่มีผู้ใช้ล็อกอิน — ตัวนี้เป็นข้อยกเว้นเดียวเพราะ cron ไม่มีใครล็อกอินให้ถาม
 *    ★ ผู้เรียก **ต้องส่ง tenantId ที่ไล่มาจากแถวในตาราง `tenants` เอง**
 *      ห้ามเอามาจาก query string / body / header ของคำขอที่ยิงเข้ามาเด็ดขาด
 *      (หลุดเมื่อไหร่ = คนนอกสั่งยิงข้อความเข้ากลุ่ม LINE ของลูกค้ารายไหนก็ได้)
 * @param entityId กิจการที่ข้อความเป็นเรื่องของ (D193) — เลือกกลุ่มของกิจการ · null = กลุ่มกลาง
 *   ★ cron ส่ง "ข้อความรวมหลายกิจการ" เฉพาะกิจการที่ปลายทางเดียวกัน (`lineTargetFor` + `lineTargetKey`)
 *     ผู้เรียกจึงส่งกิจการไหนในกลุ่มนั้นก็ได้ผลเดียวกัน · ข้อความรวมไม่ขึ้นต้นชื่อกิจการ (ใช้ `withHeader: false`
 *     เพราะในข้อความมีหัวข้อ [ชื่อกิจการ] ต่อบล็อกอยู่แล้ว)
 *
 * คืน true เมื่อส่งสำเร็จจริง · false เมื่อยังไม่ตั้งค่า LINE หรือส่งไม่ผ่าน
 * (ผู้เรียกใช้ค่านี้ตัดสินว่าจะบันทึกว่า "เตือนแล้ว" หรือยัง — ไม่งั้นเตือนหายเงียบ ๆ)
 */
export async function sendLineToTenant(
  tenantId: string,
  entityId: string | null,
  text: string,
  opts: { withHeader?: boolean } = {},
): Promise<boolean> {
  try {
    if (!tenantId) return false;
    return await sendForTenant(tenantId, entityId, text, opts.withHeader !== false);
  } catch (err) {
    console.error("[LINE] exception:", err);
    return false;
  }
}

/**
 * ตัวช่วยของ cron: ปลายทางของทุกกิจการใน tenant (อ่านครั้งเดียว) — ใช้จัดกลุ่มข้อความที่ไปที่เดียวกัน
 * 🚨 tenantId ต้องมาจากแถวในตาราง tenants (กติกาเดียวกับ sendLineToTenant) · ผลลัพธ์มีโทเคน — ห้าม log/ส่งออก
 */
export async function lineTargetsOfTenant(tenantId: string): Promise<((entityId: string | null) => LineTarget | null) | null> {
  try {
    const cfg = await loadTenantLine(tenantId);
    if (!cfg) return null;
    return (entityId) => lineTargetFor(cfg.rows, entityId && cfg.entities.some((e) => e.entity_id === entityId) ? entityId : null);
  } catch (err) {
    console.error("[LINE] exception:", err);
    return null;
  }
}

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ContentSlot } from "@/lib/shared/contentSlot";
import { ToastHost } from "@/lib/shared/toast";
import { TouchTitles } from "@/lib/shared/touchTitle";
import { PageGuards } from "@/lib/shared/pageGuardHost";
import { createClient } from "@/lib/supabase/server";
import { workspacesFor } from "@/lib/shared/workspaces";
import { ENTITY_SCOPED_MODULES, showEntitySwitcher, type EntityOption } from "@/lib/shared/entityWorkspace";
import { MODULE_ENTITY_COOKIE, MODULE_ENTITY_KIND, moduleDefaultsFromSettings, parseOverrides } from "@/lib/shared/moduleEntity";
import { can, toRole } from "@/lib/shared/roles";
import { brandingFromSettings } from "@/lib/shared/branding";

import { bangkokDateISO } from "@/lib/shared/datetime";
import { processesOf } from "@/lib/production/calc";
import { DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND, dateFormatsFromSettings } from "@/lib/shared/dateFormat";
import { DateFormatProvider } from "@/lib/shared/dateFormatContext";
import { Nav } from "./_components/nav";
import { BillingNotice } from "./_components/billing-notice";

/**
 * Layout ของทุกหน้าหลัง login — guard auth + โหลด profile (role/ชื่อ) + แบรนด์ของกิจการ
 *
 * data-brand อยู่ที่ div นี้ (ไม่ใช่ <html>) เพราะกว่าจะรู้แบรนด์ต้อง login ก่อน
 * — token สีคาสเคดลงลูกทั้งหมด · โหมดสว่าง/มืดอยู่ที่ <html> (อ่านจาก cookie ใน root layout)
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [{ data: profile }, { data: settings }, { data: tenant }, { data: prodTypes }] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name, username, role, must_change_password")
      .eq("id", user.id)
      .single(),
    // ★ D161: รูปแบบวันที่มาในคิวรีเดียวกัน (ทุกบทบาทอ่านได้ — policy ปิดเฉพาะโทเคน LINE)
    supabase
      .from("app_settings")
      .select("kind, value")
      .in("kind", ["brand_name", "brand_color", "default_mode", DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND, MODULE_ENTITY_KIND]),
    // โมดูลที่ลูกค้าซื้อ (4.5) + สถานะการใช้งาน/ค่างวด (0037)
    // RLS กรองเหลือแถวของ tenant ตัวเองอยู่แล้ว — ต่อคอลัมน์ในคิวรีเดิม ไม่เพิ่ม query ใหม่
    supabase
      .from("tenants")
      .select("modules_enabled, is_active, is_platform, billing_due_on, billing_notice")
      .maybeSingle(),
    // D78: ประเภทสุราที่มีสินค้าจริง → ซ่อนแท็บของเส้นทางที่โรงนี้ไม่ได้ทำ ในดร็อปดาวน์แถบเมนู
    //   ไม่ทำที่นี่ = ดร็อปดาวน์ลิงก์ไปแท็บที่ ProductionApp ซ่อนไว้ (กดแล้วเด้งกลับแท็บแรก)
    //   ตาราง products หลักสิบแถว + RLS กรองเหลือ tenant ตัวเองอยู่แล้ว
    supabase.from("products").select("liquor_type"),
  ]);

  // ── ระงับการใช้งาน (0037) ──────────────────────────────────────────────────
  //
  // 🚨 **ต้องเช็คก่อน `must_change_password` เสมอ** — สลับลำดับเมื่อไหร่ ลูกค้าที่ถูก
  //    ระงับเพราะค้างค่างวดและเพิ่งถูกรีเซ็ตรหัส จะถูกบังคับให้คิดรหัสใหม่ กรอก 2 ช่อง
  //    กดบันทึก **แล้วค่อยรู้ว่าเข้าใช้งานไม่ได้อยู่ดี** = ให้ผู้ใช้ทำงานฟรีก่อนบอกความจริง
  //    (เจ้าของกิจการชี้เองตอนเทส 2026-09-06: เส้นทางจริงคือ ล็อกอิน → เห็นว่าถูกระงับ →
  //     ติดต่อผู้ดูแล → จ่ายเงิน → ปลดล็อก · ไม่มีจังหวะไหนที่ต้องตั้งรหัสใหม่เลย)
  //    ★ ลำดับนี้มีเทสล็อกไว้ที่ `lib/shared/suspendOrder.test.ts`
  //
  // 🚨 เทียบ `=== false` เท่านั้น — อ่านค่าไม่ได้/เป็น null **ห้ามถือว่าถูกระงับ**
  //    ไม่งั้นเน็ตสะดุดทีเดียว ลูกค้าที่จ่ายเงินแล้วหลุดออกทั้งระบบ (fail-open เหมือน D53)
  // 🚨 ข้ามเมื่อเป็น tenant ของแอดมินแพลตฟอร์ม — แถวนั้นตั้ง is_active = false ไว้ตั้งแต่ 0035
  //    โดยตั้งใจ (กันโผล่ใน tenant_branding) ไม่ได้แปลว่าถูกระงับ
  if (tenant?.is_active === false && !tenant?.is_platform) redirect("/suspended");

  // ยังใช้รหัสที่คนอื่นตั้งให้ → ต้องเปลี่ยนก่อนเข้าใช้งาน (0031)
  // เช็คตรงนี้เพราะ query profiles อยู่แล้ว — ไม่เพิ่มภาระต่อ request
  // (ทำใน middleware จะต้องยิง DB ทุก request รวมถึงไฟล์ static)
  if (profile?.must_change_password) redirect("/change-password");

  // 🚨 ต้องผ่าน toRole() ไม่ใช่ cast ดิบ — ช่วงที่โค้ดขึ้นแล้วแต่ migration 0051 ยังไม่ลง
  //    ค่าใน DB ยังเป็น sale/warehouse → cast ดิบจะทำให้ can() คืน false ทุกข้อ = เมนูหายเกลี้ยง
  const role = toRole(profile?.role as string | null);
  const displayName = profile?.display_name ?? profile?.username ?? user.email ?? "ผู้ใช้";
  const dateFormats = dateFormatsFromSettings(settings);

  // ── D187 ตัวสลับกิจการ (ทาง Y) + D205 โลโก้ของกิจการที่เลือก ─────────────────
  // entities (RLS กรองตามสิทธิ์ D120 ให้แล้ว) + กิจการกลาง (my_current_entity() แบบไม่ผูกแอป)
  // ★ D240: layout ไม่ render ใหม่ตอนเปลี่ยนหน้า ⇒ ห้ามถามกิจการ "ของหน้านี้" ที่นี่ — ส่งข้อมูลครบทุกแอปให้ Nav เลือกตาม URL
  // ★ D205: อ่านทุกครั้ง (เดิมอ่านเฉพาะเมื่อมีโมดูลทำตามกิจการ) — โลโก้แถบเมนูเป็นของกิจการที่เลือกอยู่
  // 🚨 อ่านไม่สำเร็จ = ไม่แสดงตัวสลับ + ไม่มีโลโก้ (ไม่ล็อกผู้ใช้ออกจากแอปเพราะของแต่งหน้า) — กิจการที่ใช้จริงตัดสินใน DB อยู่ดี
  const [{ data: ents }, { data: sharedEntity }] = await Promise.all([
    supabase.from("entities").select("entity_id, name, logo_url").order("entity_id"),
    (await createClient({ module: null })).rpc("my_current_entity"),
  ]);
  const entRows = (ents ?? []) as (EntityOption & { logo_url: string | null })[];
  const branding = brandingFromSettings(settings);
  const entityNav = {
    entities: entRows,
    shared: (sharedEntity as string | null) ?? null,
    defaults: moduleDefaultsFromSettings(settings),
    overrides: parseOverrides((await cookies()).get(MODULE_ENTITY_COOKIE)?.value),
    scoped: ENTITY_SCOPED_MODULES,
    show: ENTITY_SCOPED_MODULES.length > 0 && showEntitySwitcher(entRows),
  };

  // แจ้งเตือนค่าบริการ — เฉพาะเจ้าของกิจการ และเฉพาะรายที่ยังเปิดการเตือนไว้
  // (พนักงานขาย/คลังเห็นแล้วทำอะไรไม่ได้ · เป็นเรื่องน่าอายของเจ้าของด้วย)
  const billingDueOn =
    can(role, "admin") && tenant?.billing_notice !== false
      ? ((tenant?.billing_due_on as string | null) ?? null)
      : null;

  return (
    <DateFormatProvider value={dateFormats}>
      <div data-brand={branding.color} className="min-h-screen bg-page text-ink">
        <BillingNotice dueOn={billingDueOn} todayISO={bangkokDateISO()} />
        <Nav
          workspaces={workspacesFor(role, tenant?.modules_enabled as string[] | null)}
          displayName={displayName}
          role={role}
          branding={branding}
          processes={processesOf((prodTypes ?? []).map((p) => p.liquor_type as string | null))}
          entityNav={entityNav}
        />
        {/* pb ล่างบนมือถือ กันเนื้อหาโดน bottom-tab บัง */}
        <main className="mx-auto max-w-6xl px-4 py-6 pb-24 md:pb-6"><ContentSlot>{children}</ContentSlot></main>
        {/* D134 — ป้ายแจ้งผลลอยบนกลางจอ (ทุกหน้าที่ใช้ useSaver/showToast) */}
        <ToastHost />
        {/* D173 — จอสัมผัส: แตะของที่มี title (ไม่ใช่ปุ่ม) แล้วเห็นข้อความ */}
        <TouchTitles />
        <PageGuards />
      </div>
    </DateFormatProvider>
  );
}

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/platform/auth";
import { AppGrid } from "./_components/AppGrid";

/**
 * หน้าแรก — แอปทั้งหมดแบบวิดเจ็ต (D246 · ตัวเดียวกับป๊อปอัพ "แอปทั้งหมด" บนมือถือ)
 *
 * ★ D133 — โชว์เฉพาะโมดูลที่ซื้อไว้: รายการมาจาก layout ชุดเดียวกับแถบเมนู ไม่กรองเองซ้ำที่นี่
 *   ★ ด่านจริงอยู่ที่ requireModule() ใน page.tsx ของแต่ละโดเมน ไม่ใช่การ์ดใบนี้
 * ★ D240 — กดแล้วจะเข้ากิจการไหน บอกบนวิดเจ็ต (เข้าแอปใหม่ = ค่าเริ่มต้นเสมอ จึงไม่ดูค่าที่เคยสลับเอง)
 */
export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // แอดมินแพลตฟอร์มล็อกอินแล้วต้องไปโผล่ที่หน้าจัดการหลังบ้าน ไม่ใช่แอปลูกค้าที่ว่างเปล่า
  // ★ บน deployment ของลูกค้า (ไม่ได้ตั้ง PLATFORM_ADMIN) ฟังก์ชันนี้คืน false ทันทีโดยไม่ยิง DB
  if (user && (await isPlatformAdmin(user.id))) redirect("/platform");

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-4 text-2xl font-bold text-ink">แอปทั้งหมด</h1>
      <AppGrid />
    </div>
  );
}

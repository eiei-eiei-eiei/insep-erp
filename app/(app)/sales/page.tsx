import { getSalesBootstrap } from "./data";
import { SalesApp } from "./_components/SalesApp";
import type { SalesBoot } from "./_components/types";
import { requireModule } from "@/lib/shared/tenant-plan";
import { requireCap } from "@/lib/shared/guard";
import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";

export default async function SalesPage() {
  // 4.5 — กันเข้าโดเมนที่ลูกค้าไม่ได้ซื้อผ่าน URL ตรง (เมนูซ่อนอย่างเดียวไม่พอ)
  await requireModule("sales");
  // ชั้นสิทธิ์ผู้ใช้ (คนละเรื่องกับชั้นแพ็กเกจข้างบน) — ตัวจริงคือ RLS ของ 0051
  await requireCap("sales.read");
  // ทาง Y เฟส 3 (D190) — "กิจการของจอ" = กิจการที่เลือกอยู่ตอน render · ทุกปุ่มบันทึกส่งค่านี้กลับไป
  //   (แท็บค้างจอกิจการเก่า → DB บล็อกพร้อมบอกให้รีเฟรช) · ออเดอร์/เมนู/คลังกรองตามนี้ด้วย RLS (0118)
  const entity = await readScreenEntity(await createClient());
  if (!entity) {
    return (
      <p className="rounded-lg border border-line bg-card p-4 text-sm text-ink">
        บัญชีของคุณยังไม่มีสิทธิ์เข้ากิจการใดเลย — ให้ผู้ดูแล (main) เปิดสิทธิ์กิจการที่ ตั้งค่า → ผู้ใช้
      </p>
    );
  }
  const boot = (await getSalesBootstrap(entity.entityId)) as SalesBoot;
  return (
    <SalesApp
      // 🪤 D189: ตัวสลับเรียก router.refresh() ซึ่งไม่ remount คอมโพเนนต์ฝั่ง client
      //    ⇒ ออเดอร์/ตะกร้า/รายการที่แต่ละแท็บโหลดเองจะค้างเป็นของกิจการเก่า · key ตามกิจการ = เริ่มหน้าใหม่ทั้งหน้า
      key={entity.entityId}
      entity={entity}
      boot={boot}
    />
  );
}

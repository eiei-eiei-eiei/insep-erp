import { getBarBootstrap } from "./data";
import { BarApp } from "./_components/BarApp";
import { requireModule } from "@/lib/shared/tenant-plan";
import { requireCap } from "@/lib/shared/guard";
import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";

export default async function BarPage() {
  // กันเข้าโดเมนที่ลูกค้าไม่ได้ซื้อผ่าน URL ตรง (ซ่อนเมนูอย่างเดียวไม่พอ)
  await requireModule("bar");
  // ชั้นสิทธิ์ผู้ใช้ (คนละเรื่องกับชั้นแพ็กเกจข้างบน) — ตัวจริงคือ RLS ของ 0064/0120
  await requireCap("bar.read");
  // ทาง Y เฟส 4 (D191) — "กิจการของจอ" = กิจการที่เลือกอยู่ตอน render · ทุกปุ่มบันทึกส่งค่านี้กลับไป
  //   (แท็บค้างจอกิจการเก่า → DB บล็อกพร้อมบอกให้รีเฟรช) · ตารางบาร์ทุกตัวกรองตามนี้ด้วย RLS (0120)
  //   เลิกค่าตั้ง "กิจการของบาร์" (bar_entity · Q9)
  const entity = await readScreenEntity(await createClient());
  if (!entity) {
    return (
      <p className="rounded-lg border border-line bg-card p-4 text-sm text-ink">
        บัญชีของคุณยังไม่มีสิทธิ์เข้ากิจการใดเลย — ให้ผู้ดูแล (main) เปิดสิทธิ์กิจการที่ ตั้งค่า → ผู้ใช้
      </p>
    );
  }
  const boot = await getBarBootstrap(entity.entityId);
  return (
    <BarApp
      // 🪤 D189: ตัวสลับเรียก router.refresh() ซึ่งไม่ remount คอมโพเนนต์ฝั่ง client
      //    ⇒ บิลที่เปิด/ตะกร้า/ข้อมูลที่แต่ละแท็บโหลดเองจะค้างเป็นของกิจการเก่า · key ตามกิจการ = เริ่มหน้าใหม่ทั้งหน้า
      key={entity.entityId}
      entity={entity}
      boot={boot}
    />
  );
}

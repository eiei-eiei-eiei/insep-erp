import { getBootstrap } from "./data";
import { AccountingApp } from "./_components/AccountingApp";
import type { Bootstrap } from "./_components/types";
import { requireModule } from "@/lib/shared/tenant-plan";
import { requireCap } from "@/lib/shared/guard";
import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";

export default async function AccountingPage() {
  // 4.5 — กันเข้าโดเมนที่ลูกค้าไม่ได้ซื้อผ่าน URL ตรง (เมนูซ่อนอย่างเดียวไม่พอ)
  await requireModule("accounting");
  // ชั้นสิทธิ์ผู้ใช้ (คนละเรื่องกับชั้นแพ็กเกจข้างบน) — ตัวจริงคือ RLS ของ 0051
  await requireCap("acct.read");
  // ทาง Y เฟส 6 (D193 · Q3) — บัญชีดู "ทุกกิจการ" ได้เหมือนเดิม (RLS my_entities · D120) แต่ตัวเลือกกิจการ
  //   **ตั้งต้นตามแถบบน** · ไม่มีสิทธิ์กิจการใดเลย (null) = ใช้กิจการแรกในลิสต์แบบเดิม
  const [boot, screen] = await Promise.all([getBootstrap() as Promise<Bootstrap>, readScreenEntity(await createClient())]);
  return (
    <AccountingApp
      // 🪤 D189: สลับแถบบน = router.refresh() ซึ่งไม่ remount ⇒ ตัวเลือกจะค้างกิจการเก่า + รายชื่อวัตถุดิบ (ของกิจการบนแถบบน)
      //    เปลี่ยนใต้ฟอร์มที่กรอกค้าง · key ตามแถบบน = เริ่มหน้าใหม่ที่กิจการใหม่ (ตั้งต้นตามแถบบน — Q3)
      key={screen?.entityId ?? "-"}
      boot={boot}
      screenEntity={screen}
    />
  );
}

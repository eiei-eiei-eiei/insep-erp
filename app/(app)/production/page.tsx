import {
  getProductionMasters,
  getPendingBatches,
  getProductStock,
  getLastStockCheck,
} from "./data";
import { ProductionApp } from "./_components/ProductionApp";
import type { Container, Material, Product, StockRow } from "./_components/types";
import { requireModule } from "@/lib/shared/tenant-plan";
import { requireCap } from "@/lib/shared/guard";
import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";

export default async function ProductionPage() {
  // 4.5 — กันเข้าโดเมนที่ลูกค้าไม่ได้ซื้อผ่าน URL ตรง (เมนูซ่อนอย่างเดียวไม่พอ)
  await requireModule("production");
  // ชั้นสิทธิ์ผู้ใช้ (คนละเรื่องกับชั้นแพ็กเกจข้างบน) — ตัวจริงคือ RLS ของ 0051
  const role = await requireCap("prod.read");
  // ทาง Y เฟส 2 (D189) — "กิจการของจอ" = กิจการที่เลือกอยู่ตอน render · ทุกปุ่มบันทึกส่งค่านี้กลับไป
  //   (แท็บค้างจอกิจการเก่า → DB บล็อกพร้อมบอกให้รีเฟรช) · ข้อมูลทุกตารางผลิตกรองตามนี้ด้วย RLS
  const supabase = await createClient();
  const [masters, pending, stock, entity, stockCheck] = await Promise.all([
    getProductionMasters(),
    getPendingBatches(),
    getProductStock(),
    readScreenEntity(supabase),
    getLastStockCheck(), // D225 — บรรทัด "ตรวจอัตโนมัติล่าสุด" ในแท็บสต็อก
  ]);
  if (!entity) {
    return (
      <p className="rounded-lg border border-line bg-card p-4 text-sm text-ink">
        บัญชีของคุณยังไม่มีสิทธิ์เข้ากิจการใดเลย — ให้ผู้ดูแล (main) เปิดสิทธิ์กิจการที่ ตั้งค่า → ผู้ใช้
      </p>
    );
  }

  return (
    <ProductionApp
      // 🪤 D189 (เจอตอนเทสเบราว์เซอร์): ตัวสลับเรียก router.refresh() — ไม่ remount คอมโพเนนต์ฝั่ง client
      //    ⇒ รายการที่แต่ละแท็บโหลดเอง (รายการล่าสุด/batch ที่เลือก/ค่าที่กรอกค้าง) ยังเป็นของกิจการเก่า
      //    ทั้งที่ป้ายบนหัวเปลี่ยนแล้ว · key ตามกิจการ = สลับเมื่อไหร่ เริ่มหน้าใหม่ทั้งหน้า
      key={entity.entityId}
      entity={entity}
      materials={masters.materials as Material[]}
      containers={masters.containers as Container[]}
      products={masters.products as Product[]}
      pending={pending}
      stock={stock as unknown as StockRow[]}
      stockCheck={stockCheck}
      role={role}
    />
  );
}

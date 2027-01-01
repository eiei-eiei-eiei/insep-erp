import { requireModule } from "@/lib/shared/tenant-plan";
import { requireCap } from "@/lib/shared/guard";
import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";
import { getPayrollConfig, getEmployees, getPeriods, getDocFilings, getFilingMethod, getPayrollElsewhere } from "./data";
import { PayrollApp } from "./_components/PayrollApp";

export default async function PayrollPage() {
  // กันเข้าโมดูลที่ลูกค้าไม่ได้ซื้อผ่าน URL ตรง (เมนูซ่อนอย่างเดียวไม่พอ)
  // ★ ชั้นสิทธิ์จริงอยู่ที่ RLS (0051 · 0121) — นี่เป็นชั้นแพ็กเกจ
  await requireModule("payroll");
  // ชั้นสิทธิ์ผู้ใช้ (คนละเรื่องกับชั้นแพ็กเกจข้างบน) — ตัวจริงคือ RLS ของ 0051/0121
  const role = await requireCap("pay.read");
  // ทาง Y เฟส 5 (D192) — "กิจการของจอ" = กิจการที่เลือกอยู่ตอน render · ทุกปุ่มบันทึกส่งค่านี้กลับไป
  //   (แท็บค้างจอกิจการเก่า → DB บล็อกพร้อมบอกให้รีเฟรช) · ตารางเงินเดือนทุกตัวกรองตามนี้ด้วย RLS (0121)
  //   เลิกค่าตั้ง "กิจการของเงินเดือน" (payroll_entity · Q9) — งวด/กติกา/ค่าตั้ง เป็นของกิจการนี้
  const entity = await readScreenEntity(await createClient());
  if (!entity) {
    return (
      <p className="rounded-lg border border-line bg-card p-4 text-sm text-ink">
        บัญชีของคุณยังไม่มีสิทธิ์เข้ากิจการใดเลย — ให้ผู้ดูแล (main) เปิดสิทธิ์กิจการที่ ตั้งค่า → ผู้ใช้
      </p>
    );
  }
  const [config, employees, periods, filings, filingMethod, elsewhere] = await Promise.all([
    getPayrollConfig(entity.entityId),
    getEmployees(entity.entityId),
    getPeriods(entity.entityId),
    getDocFilings(entity.entityId),
    getFilingMethod(entity.entityId),
    getPayrollElsewhere(entity.entityId),
  ]);
  return (
    <PayrollApp
      // 🪤 D189: ตัวสลับเรียก router.refresh() ซึ่งไม่ remount คอมโพเนนต์ฝั่ง client
      //    ⇒ งวดที่เปิด/ตัวเลขที่กรอกค้าง/ข้อมูลที่แต่ละแท็บโหลดเองจะค้างเป็นของกิจการเก่า · key ตามกิจการ = เริ่มหน้าใหม่ทั้งหน้า
      key={entity.entityId}
      entity={entity}
      config={config}
      employees={employees}
      periods={periods}
      filings={filings}
      filingMethod={filingMethod}
      elsewhere={elsewhere}
      role={role}
    />
  );
}

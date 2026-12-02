-- ============================================================================
-- ตรวจก่อนลง migration 0116 (ทาง Y เฟส 2 ผลิต · D189) — **อ่านอย่างเดียว ไม่แก้อะไร**
--
-- วิธีใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run  (ทำทั้ง 2 DB: ของเจ้าของ + ของลูกค้า)
-- ควรเห็น: ทุกแถวในผลลัพธ์ช่อง `ต้องเป็น_0` = 0
--   ถ้ามีแถวไหนไม่เป็น 0 → **หยุด ห้ามลง 0116** แล้วส่งผลให้ Claude ดู
--   (0116 ผูก log/สต็อก/เมนู กับทะเบียน "กิจการเดียวกัน" — แถวที่ชี้ข้ามกิจการทำให้ทั้งไฟล์ล้ม)
-- ============================================================================

select 'log_material ชี้วัตถุดิบที่ไม่อยู่กิจการเดียวกัน' as ตรวจ, count(*) as ต้องเป็น_0
  from log_material l
 where not exists (select 1 from materials m
                    where m.tenant_id = l.tenant_id and m.entity_id = l.entity_id and m.material_id = l.material_id)
union all
select 'log_ferment ชี้ภาชนะที่ไม่อยู่กิจการเดียวกัน', count(*)
  from log_ferment l
 where l.container_id is not null
   and not exists (select 1 from containers c
                    where c.tenant_id = l.tenant_id and c.entity_id = l.entity_id and c.container_id = l.container_id)
union all
select 'log_product ชี้สินค้าที่ไม่อยู่กิจการเดียวกัน', count(*)
  from log_product l
 where not exists (select 1 from products p
                    where p.tenant_id = l.tenant_id and p.entity_id = l.entity_id and p.product_id = l.product_id)
union all
select 'stock_product ชี้สินค้าที่ไม่อยู่กิจการเดียวกัน', count(*)
  from stock_product s
 where not exists (select 1 from products p
                    where p.tenant_id = s.tenant_id and p.entity_id = s.entity_id and p.product_id = s.product_id)
union all
select 'sale_menu ชี้สินค้าที่ไม่อยู่กิจการเดียวกัน', count(*)
  from sale_menu s
 where s.product_id is not null
   and not exists (select 1 from products p
                    where p.tenant_id = s.tenant_id and p.entity_id = s.entity_id and p.product_id = s.product_id)
union all
select 'รอบกลั่นซ้ำอยู่คนละกิจการกับล็อต', count(*)
  from log_redistill_round r
 where not exists (select 1 from log_redistill l
                    where l.tenant_id = r.tenant_id and l.entity_id = r.entity_id and l.lot_no = r.lot_no)
union all
select 'log_ferment_draw ชี้กิจการที่ไม่มีอยู่', count(*)
  from log_ferment_draw d
 where not exists (select 1 from entities e where e.tenant_id = d.tenant_id and e.entity_id = d.entity_id)
union all
-- ข้อมูลประกอบ (ไม่ใช่ข้อห้าม): แถวผลิตที่อยู่นอกกิจการหลัก — สเปกส่วนที่ 11 นับไว้ = 0
--   ถ้า > 0 ไม่ทำให้ 0116 ล้ม แต่ต้องรู้ว่าหลังลงแล้วแถวพวกนี้จะเห็นเฉพาะตอนเลือกกิจการนั้นบนแถบบน
select 'ข้อมูลประกอบ: แถวผลิตนอกกิจการหลัก (ไม่ใช่ข้อห้าม)', count(*)
  from (
    select tenant_id, entity_id from log_material union all
    select tenant_id, entity_id from log_ferment union all
    select tenant_id, entity_id from log_distill union all
    select tenant_id, entity_id from log_dilute union all
    select tenant_id, entity_id from log_product union all
    select tenant_id, entity_id from log_ferment_draw union all
    select tenant_id, entity_id from log_redistill union all
    select tenant_id, entity_id from materials union all
    select tenant_id, entity_id from containers union all
    select tenant_id, entity_id from products
  ) x
 where not exists (select 1 from entities e
                    where e.tenant_id = x.tenant_id and e.entity_id = x.entity_id and e.is_default);

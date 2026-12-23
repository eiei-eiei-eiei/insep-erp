-- ============================================================================
-- seed_d227.sql — ของเทส D227 (TESTING ส่วนที่ 170) · ลบสินค้าที่ติดแถวสต็อก 0 + ปุ่มคำนวณสต็อกใหม่บอกผล
--   marker: สินค้า 'T-D227-01' / 'T-D227-02' ชื่อขึ้นต้น "สุราทดสอบ D227" · ลบด้วย cleanup_d227.sql
--   ⚠️ วิธีใช้: Supabase → SQL Editor → **แก้ค่า v_slug บรรทัดล่าง** → วางทั้งไฟล์ → Run · รันซ้ำได้
--   🚨 ต้องลง migration 0133 แล้ว (ไม่งั้นปุ่มลบสินค้าเรียก fn_delete_product ไม่เจอ)
--
-- 🎯 ผลลัพธ์:
--   T-D227-01 — รับ 10 แล้วลบประวัติ ⇒ แถวสต็อกยอด 0 ค้าง (สภาพที่เดิมลบสินค้าไม่ได้) → ข้อ 170.2 ต้องลบได้
--   T-D227-02 — มีประวัติ รับ 12 · จ่าย 2 ⇒ ยอดที่ถูก 10 · แต่แก้ stock_product ตรง ๆ เป็น 15 (เพี้ยน)
--               → ข้อ 170.3 ลบต้องไม่ได้ · ข้อ 170.4 ปุ่มคำนวณสต็อกใหม่ต้องบอก "เจอไม่ตรง 1 รายการ" แล้วได้ 10
--
-- ★ ใช้ EID99 ถ้ามี ไม่งั้นใช้กิจการหลักของ tenant (ไม่สร้างกิจการใหม่)
-- 🪤 SQL Editor ไม่มี JWT ⇒ my_tenant() = null — ระบุ tenant_id/entity_id เองทุกแถว + กรอง tenant ทุกคำสั่ง (D94/D136)
-- ============================================================================

do $$
declare
  -- 🔧 แก้ตรงนี้ให้ตรงกับกิจการที่จะเทส (ดูรายชื่อ: select slug, name from tenants)
  v_slug   text := 'siamdist';
  v_tenant uuid;
  v_entity text;
  v_id     bigint;
begin
  select id into v_tenant from tenants where slug = v_slug;
  if v_tenant is null then
    raise exception 'ไม่พบ tenant slug = %  (ดูรายชื่อ: select slug, name from tenants)', v_slug;
  end if;

  select entity_id into v_entity from entities where tenant_id = v_tenant and entity_id = 'EID99';
  if v_entity is null then
    select entity_id into v_entity from entities where tenant_id = v_tenant
      order by is_default desc nulls last, entity_id limit 1;
  end if;
  if v_entity is null then
    raise exception 'tenant % ยังไม่มีกิจการ — สร้างกิจการก่อน', v_slug;
  end if;

  -- ── ล้างของรอบก่อน (เฉพาะ marker) — ลบ log ก่อน: trigger ปรับสต็อกให้ แล้วค่อยลบแถวสต็อก ──
  delete from log_product   where tenant_id = v_tenant and product_id in ('T-D227-01', 'T-D227-02');
  delete from stock_product where tenant_id = v_tenant and product_id in ('T-D227-01', 'T-D227-02');

  insert into products (tenant_id, entity_id, product_id, name, degree, bottle_size_l) values
    (v_tenant, v_entity, 'T-D227-01', 'สุราทดสอบ D227 ลบได้', 40, 0.7),
    (v_tenant, v_entity, 'T-D227-02', 'สุราทดสอบ D227 มีประวัติ', 40, 0.7)
  on conflict (tenant_id, entity_id, product_id) do nothing;

  -- T-D227-01: รับ 10 แล้วลบ ⇒ trigger ทิ้งแถวสต็อกยอด 0 ไว้
  insert into log_product (tenant_id, entity_id, doc_date, trans_type, product_id, amount, note)
  values (v_tenant, v_entity, (now() at time zone 'Asia/Bangkok')::date, 'รับ', 'T-D227-01', 10, 'ทดสอบ D227')
  returning id into v_id;
  delete from log_product where tenant_id = v_tenant and id = v_id;

  -- T-D227-02: ประวัติจริง ⇒ 10 · แล้วแก้ยอดตรง ๆ เป็น 15
  insert into log_product (tenant_id, entity_id, doc_date, trans_type, product_id, amount, note) values
    (v_tenant, v_entity, (now() at time zone 'Asia/Bangkok')::date, 'รับ',  'T-D227-02', 12, 'ทดสอบ D227'),
    (v_tenant, v_entity, (now() at time zone 'Asia/Bangkok')::date, 'จ่าย', 'T-D227-02',  2, 'ทดสอบ D227');
  update stock_product set balance = 15
   where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-D227-02';

  raise notice 'พร้อมเทส: tenant % · กิจการ % · T-D227-01 แถวสต็อก 0 · T-D227-02 ในระบบ 15 (ที่ถูก 10)', v_slug, v_entity;
end $$;

-- ตรวจผล (ควรเห็น 2 แถว: T-D227-01 = 0 · T-D227-02 = 15)
select s.entity_id, s.product_id, s.balance, s.last_updated
  from stock_product s join tenants t on t.id = s.tenant_id
 where t.slug = 'siamdist' and s.product_id like 'T-D227-%'
 order by s.product_id;

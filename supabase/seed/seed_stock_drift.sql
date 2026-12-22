-- ============================================================================
-- seed_stock_drift.sql — ทำ "สต็อกเพี้ยน" 1 รายการ ให้เทสตรวจ+ซ่อมสต็อกอัตโนมัติ (D225 · TESTING ส่วนที่ 168)
--   marker: สินค้า 'T-SD-01' ชื่อ "สุราทดสอบ D225" · ลบด้วย cleanup_stock_drift.sql
--   ⚠️ วิธีใช้: Supabase → SQL Editor → **แก้ค่า v_slug บรรทัดล่าง** → วางทั้งไฟล์ → Run · รันซ้ำได้
--
-- 🎯 ผลลัพธ์: ประวัติ รับ 100 · จ่าย 30 ⇒ ยอดที่ถูก = 70 · แต่แก้ stock_product ตรง ๆ เป็น 85 (เพี้ยน +15)
--    เหมือนมีคนแก้ยอดใน SQL editor โดยไม่ผ่าน log — ตัวตรวจต้องเจอ แล้วซ่อมกลับเป็น 70
--
-- ★ ใช้ EID99 ถ้ามี ไม่งั้นใช้กิจการหลักของ tenant (แบบ seed_bar — ไม่สร้างกิจการใหม่ ไม่กินโควตา max_entities)
-- 🪤 SQL Editor ไม่มี JWT ⇒ my_tenant() = null — ระบุ tenant_id/entity_id เองทุกแถว + กรอง tenant ทุกคำสั่ง (D94/D136)
-- ============================================================================

do $$
declare
  -- 🔧 แก้ตรงนี้ให้ตรงกับกิจการที่จะเทส (ดูรายชื่อ: select slug, name from tenants)
  v_slug   text := 'siamdist';
  v_tenant uuid;
  v_entity text;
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
  delete from log_product   where tenant_id = v_tenant and product_id = 'T-SD-01';
  delete from stock_product where tenant_id = v_tenant and product_id = 'T-SD-01';

  insert into products (tenant_id, entity_id, product_id, name, degree, bottle_size_l)
  values (v_tenant, v_entity, 'T-SD-01', 'สุราทดสอบ D225', 40, 0.7)
  on conflict (tenant_id, entity_id, product_id) do nothing;

  -- ประวัติผ่าน trigger ตามปกติ ⇒ stock_product = 70
  insert into log_product (tenant_id, entity_id, doc_date, trans_type, product_id, amount, note) values
    (v_tenant, v_entity, (now() at time zone 'Asia/Bangkok')::date, 'รับ',  'T-SD-01', 100, 'ทดสอบ D225'),
    (v_tenant, v_entity, (now() at time zone 'Asia/Bangkok')::date, 'จ่าย', 'T-SD-01',  30, 'ทดสอบ D225');

  -- ทำให้เพี้ยน: แก้ยอดตรง ๆ ไม่ผ่าน log
  update stock_product set balance = 85
   where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-SD-01';

  raise notice 'พร้อมเทส: tenant % · กิจการ % · T-SD-01 ในระบบ 85 (ที่ถูก 70)', v_slug, v_entity;
end $$;

-- ตรวจผล (ควรเห็น 1 แถว: balance = 85)
select s.entity_id, s.product_id, s.balance
  from stock_product s join tenants t on t.id = s.tenant_id
 where t.slug = 'siamdist' and s.product_id = 'T-SD-01';

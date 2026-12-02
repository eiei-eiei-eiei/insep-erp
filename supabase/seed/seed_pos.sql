-- ============================================================================
-- seed_pos.sql — ชุดข้อมูลทดสอบ "ขายหน้าร้าน (POS)" · D86 · รันซ้ำได้
--   marker ลบทีเดียว: entity EID99 · master id 'T-%' · ชื่อมี 'ทดสอบ'
--   ⚠️ ต้องรัน seed_sales.sql ก่อน (สร้าง EID99 · สินค้า T-PROD01 · เมนูขาย · ค่าตั้งรายรับ)
--   ใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run  (ลบด้วย cleanup_test.sql)
--
-- ไฟล์นี้เติมเฉพาะของที่ POS ต้องใช้เพิ่มจาก seed_sales:
--   ① ลูกค้าทั่วไป (ต้องเป็น contact จริง — ที่อยู่/เลขภาษีบนใบกำกับอ่านจากตารางนี้)
--   ② ค่าตั้ง pos_walkin_contact **ของกิจการ EID99** (D190 — ต่อกิจการ)
--   ③ เมนูที่ **ไม่ได้ผูกรหัสสินค้า** ไว้พิสูจน์ว่าหน้า POS ซ่อนให้จริงและบอกเหตุผล
--   ④ สินค้าสต็อกน้อย ไว้พิสูจน์แถบเตือน "สต็อกไม่พอ" (ต้องเตือนแต่ยังขายได้)
--
-- ★ D190 — เข้า /sales?tab=pos แล้ว **สลับแถบบนเป็น "กิจการทดสอบ (ลบได้)" ก่อน**
-- 🪤 D94/D136: SQL Editor ไม่มี JWT → ระบุ tenant เองทุกแถว · DB ที่มีลูกค้าเกิน 1 เจ้า ต้องกรอก v_slug
-- ============================================================================

do $$
declare
  -- ⚙️ ═══ ตั้งค่าก่อนรัน (ใช้ค่าเดียวกับตอนรัน seed_sales.sql) ════════════════
  v_slug   text := '';
  -- ═════════════════════════════════════════════════════════════════════════
  v_tenant uuid;
  v_entity constant text := 'EID99';
  v_n      int;
  v_list   text;
begin
  v_slug := nullif(trim(v_slug), '');
  if v_slug is null then
    select count(*) into v_n from tenants where coalesce(is_platform, false) = false;
    if v_n > 1 then
      select string_agg(slug, ' · ' order by slug) into v_list
        from tenants where coalesce(is_platform, false) = false;
      raise exception
        'DB นี้มีลูกค้า % เจ้า — ต้องระบุว่าจะลงที่ไหน  ▶ แก้ค่า v_slug ข้างบนเป็นหนึ่งใน: %', v_n, v_list;
    end if;
    select id into v_tenant from tenants where coalesce(is_platform, false) = false limit 1;
  else
    select id into v_tenant from tenants where slug = v_slug;
    if v_tenant is null then raise exception 'ไม่พบลูกค้า slug = %', v_slug; end if;
  end if;
  if not exists (select 1 from entities where tenant_id = v_tenant and entity_id = v_entity) then
    raise exception 'ยังไม่มีกิจการ % — รัน seed_sales.sql ก่อน', v_entity;
  end if;

  -- ① ลูกค้าทั่วไป — ขาจรที่ไม่ขอใบกำกับเต็มรูปใช้รายนี้ซ้ำทุกบิล
  --    ★ tax_id และ branch เป็น**ค่าว่าง** ให้ตรงกับที่ฟอร์ม "ไม่มีเลขประจำตัวผู้เสียภาษี" สร้าง (D86)
  --      สาขาว่าง = เอกสารไม่พิมพ์วงเล็บสาขา (`branchLabel` คืน "") — คนเดินเข้ามาซื้อไม่มีสำนักงานใหญ่/สาขา
  insert into contacts (tenant_id, contact_id, name, tax_id, branch, address, contact_type, phone, credit_term, is_export, roles)
  select v_tenant, 'T-C0199', 'ลูกค้าทั่วไป (ทดสอบ)', '', '', '-', 'ลูกค้า', '', 0, false, array['ลูกค้า']
   where not exists (select 1 from contacts where tenant_id = v_tenant and contact_id = 'T-C0199');

  -- ② ลูกค้าปริยายของหน้าขายหน้าร้าน — ★ D190: ค่าตั้งของกิจการ EID99 เท่านั้น
  delete from app_settings where tenant_id = v_tenant and entity_id = v_entity and kind = 'pos_walkin_contact';
  insert into app_settings (tenant_id, entity_id, kind, value, sort)
  values (v_tenant, v_entity, 'pos_walkin_contact', 'T-C0199', 98);

  -- ③ เมนูที่ยังไม่ผูกรหัสสินค้า — หน้า POS ต้อง **ไม่โชว์** และขึ้นแถบบอกว่าซ่อนไปกี่ตัว
  --    (ถ้าขายผ่านได้ = ขายแล้วสต็อกไม่ถูกตัดโดยไม่มีอะไรฟ้อง)
  delete from sale_menu where tenant_id = v_tenant and entity_id = v_entity
     and menu_name in ('บริการจัดชุดของขวัญทดสอบ', 'สุราทดสอบสต็อกน้อย (ขวด)');
  insert into sale_menu (tenant_id, entity_id, menu_name, price, category, product_id, multiplier)
  values (v_tenant, v_entity, 'บริการจัดชุดของขวัญทดสอบ', 300, 'ทั่วไป', null, 1);

  -- ④ สินค้าสต็อกน้อย (เหลือ 2 ขวด) — ขาย 3 ต้องขึ้นเตือนเหลือง แต่ปุ่มขายยังกดได้
  insert into products (tenant_id, entity_id, product_id, name, degree, bottle_size_l, liquor_type, liquor_kind)
  select v_tenant, v_entity, 'T-PROD09', 'สุราทดสอบสต็อกน้อย 35 ดีกรี', 35, 0.33, 'สุราขาว', 'สุรากลั่นชุมชน'
   where not exists (select 1 from products where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-PROD09');
  insert into stock_product (tenant_id, entity_id, product_id, balance)
  select v_tenant, v_entity, 'T-PROD09', 2
   where not exists (select 1 from stock_product where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-PROD09');
  update stock_product set balance = 2
   where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-PROD09';
  insert into sale_menu (tenant_id, entity_id, menu_name, price, category, product_id, multiplier)
  values (v_tenant, v_entity, 'สุราทดสอบสต็อกน้อย (ขวด)', 214, 'สุรา', 'T-PROD09', 1);

  raise notice 'seed ขายหน้าร้าน (D86) เรียบร้อย — เข้า /sales?tab=pos แล้วสลับแถบบนเป็น "กิจการทดสอบ (ลบได้)"';
end $$;

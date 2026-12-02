-- ============================================================================
-- seed_sales.sql — ชุดข้อมูลทดสอบ Phase 4 (ขาย) · รันซ้ำได้
--   marker ลบทีเดียว: entity EID99 · master id 'T-%' · ชื่อมี 'ทดสอบ'
--   สร้าง: สินค้าสุรา (มีสต็อกผลิต) + สินค้าทั่วไป (warehouse_stock) + ลูกค้า + ค่าตั้งรายรับของกิจการ
--   ใช้: Supabase → SQL Editor → วางทั้งไฟล์ → Run  (ลบด้วย cleanup_test.sql)
--
-- ★ D190 (ทาง Y เฟส 3) — **ขายทำตาม "กิจการที่เลือกอยู่"** บนแถบบน
--   ทุกแถวของไฟล์นี้ลงที่กิจการ EID99 (สร้างให้ถ้ายังไม่มี) → เข้า /sales แล้ว
--   🚨 **ต้องสลับแถบบนเป็น "กิจการทดสอบ (ลบได้)" ก่อน** ไม่งั้นจะไม่เห็นเมนู/ออเดอร์ทดสอบเลย
--   · บัญชีรับรายได้ + บัญชีเงินสด เป็นค่าตั้ง **ต่อกิจการ** (app_settings.entity_id) แล้ว
--   · `sales_doc_entity` / `sales_revenue_entity` เลิกใช้ (ยุบ Q9) — ไฟล์นี้ไม่ตั้งอีก
--   · ⚠️ การสร้าง EID99 กินโควตา `max_entities` ของลูกค้า — DB ของเจ้าของเปิดไว้พอแล้ว
--
-- 🪤 บทเรียน D94/D136: SQL Editor **ไม่มี JWT** → `my_tenant()` เป็น null และ RLS ไม่กรองอะไรเลย
--    ⇒ ระบุ tenant เองทุกแถว + ทุกคำสั่งลบกรอง tenant · DB ที่มีลูกค้าเกิน 1 เจ้า ต้องกรอก v_slug
--    (ไฟล์รุ่นก่อน 0025 ไม่ระบุ tenant เลย → รันไม่ผ่านตั้งแต่ระบบเป็น multi-tenant)
-- ============================================================================

do $$
declare
  -- ⚙️ ═══ ตั้งค่าก่อนรัน ═══════════════════════════════════════════════════
  --    slug ของลูกค้าที่จะเทส (ดูจากหน้า /platform) · เว้นว่างได้เฉพาะ DB ที่มีลูกค้าเจ้าเดียว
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
  if v_tenant is null then raise exception 'ไม่พบลูกค้าใน DB นี้เลย — ต้อง provision tenant ก่อน'; end if;

  -- ── กิจการทดสอบ (เผื่อยังไม่ได้รัน seed อื่น) + หัวเอกสารการค้า (D44) ──────────
  insert into entities (tenant_id, entity_id, name, is_vat, tax_id, branch, excise_id)
  select v_tenant, v_entity, 'กิจการทดสอบ (ลบได้)', true, '9999999999999', 'สำนักงานใหญ่', '12345678901234567'
   where not exists (select 1 from entities where tenant_id = v_tenant and entity_id = v_entity);
  update entities set
    name_eng  = 'TEST ENTITY CO.,LTD.',
    address   = '9/99 ถ.ทดสอบ ต.ทดสอบ อ.เมือง จ.ทดสอบ 99999',
    phone     = '09-9999-9999',
    bank_line = E'ธนาคารทดสอบ เลขที่บัญชี 999-9-99999-9\nชื่อบัญชี กิจการทดสอบ (ลบได้)'
  where tenant_id = v_tenant and entity_id = v_entity;

  -- ── ล้างของเก่า (กันซ้ำ) — ลูกก่อนแม่ · กรอง tenant ทุกคำสั่ง ─────────────────
  --    (การรับเงิน/งวด/ใบลดหนี้ ลบตามออเดอร์เอง: FK on delete cascade · 0118)
  delete from sales_order_items where tenant_id = v_tenant and qu_no in (
    select qu_no from sales_orders where tenant_id = v_tenant and (customer_id like 'T-%' or customer_name like '%ทดสอบ%'));
  delete from sales_orders    where tenant_id = v_tenant and (customer_id like 'T-%' or customer_name like '%ทดสอบ%');
  delete from stock_moves     where tenant_id = v_tenant and item_code like 'T-%';
  delete from warehouse_stock where tenant_id = v_tenant and item_code like 'T-%';
  delete from sale_menu       where tenant_id = v_tenant and (product_id like 'T-%' or menu_name like '%ทดสอบ%');
  delete from stock_product   where tenant_id = v_tenant and entity_id = v_entity and product_id in ('T-PROD01');
  delete from products        where tenant_id = v_tenant and entity_id = v_entity and product_id in ('T-PROD01')
    and not exists (select 1 from log_product lp
                     where lp.tenant_id = v_tenant and lp.entity_id = v_entity and lp.product_id = 'T-PROD01');

  -- ── สินค้าสุราทดสอบ + สต็อกผลิต (240 ขวด = 20 ลัง × 12) ─────────────────────
  insert into products (tenant_id, entity_id, product_id, name, degree, bottle_size_l, liquor_type, liquor_kind)
  select v_tenant, v_entity, 'T-PROD01', 'สุราทดสอบ 40 ดีกรี', 40, 0.7, 'สุราขาว', 'สุรากลั่นชุมชน'
   where not exists (select 1 from products where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-PROD01');
  insert into stock_product (tenant_id, entity_id, product_id, balance)
  select v_tenant, v_entity, 'T-PROD01', 240
   where not exists (select 1 from stock_product where tenant_id = v_tenant and entity_id = v_entity and product_id = 'T-PROD01');

  -- ── เมนูขาย: สุรา (ตัดสต็อกผลิต) + ทั่วไป (ตัด warehouse_stock) ───────────────
  --    ⚠️ ราคา = รวม VAT แล้ว (D27) · 3210 รวม VAT = ก่อน VAT 3000 + VAT 210
  insert into sale_menu (tenant_id, entity_id, menu_name, price, category, product_id, multiplier) values
    (v_tenant, v_entity, 'สุราทดสอบ (ลัง 12 ขวด)', 3210, 'สุรา',   'T-PROD01', 12),
    (v_tenant, v_entity, 'กล่องของขวัญทดสอบ',      150,  'ทั่วไป', 'T-WH01',   1);

  -- ── สต็อกสินค้าทั่วไป (curstock เดิม) ───────────────────────────────────────
  insert into warehouse_stock (tenant_id, entity_id, item_code, item_name, unit, qty)
  values (v_tenant, v_entity, 'T-WH01', 'กล่องของขวัญทดสอบ', 'กล่อง', 100);

  -- ── ลูกค้าทดสอบ (รายชื่อคู่ค้าใช้ร่วมทุกกิจการ) ──────────────────────────────
  --    ในประเทศ · เครดิต 30 วัน
  insert into contacts (tenant_id, contact_id, name, tax_id, branch, address, contact_type, phone, credit_term, is_export, roles)
  select v_tenant, 'T-C0100', 'บริษัท ลูกค้าทดสอบ จำกัด', '0105512345671', 'สำนักงานใหญ่',
         '99 ถ.ทดสอบ กรุงเทพฯ 10110', 'ลูกค้า', '021234567', 30, false, array['ลูกค้า']
   where not exists (select 1 from contacts where tenant_id = v_tenant and contact_id = 'T-C0100');
  --    ส่งออก (transType → 'จำหน่ายต่างประเทศ' ตอนตัดสต็อกผลิต)
  insert into contacts (tenant_id, contact_id, name, tax_id, branch, address, contact_type, phone, credit_term, is_export, roles)
  select v_tenant, 'T-C0101', 'Export Customer Test Ltd. (ทดสอบ)', '', 'สำนักงานใหญ่',
         '1 Test Rd, Singapore', 'ลูกค้า', '', 0, true, array['ลูกค้า']
   where not exists (select 1 from contacts where tenant_id = v_tenant and contact_id = 'T-C0101');

  -- ── ค่าตั้งรายรับขาย **ของกิจการ EID99** (D190 — ต่อกิจการ) ──────────────────
  --    ชี้บัญชีทดสอบจาก seed_accounting.sql (ยังไม่มีบัญชีนี้ = กดรับเงินแล้วบิลไม่มีบัญชีให้ลง → รัน seed_accounting ก่อน)
  delete from app_settings
   where tenant_id = v_tenant and entity_id = v_entity and kind = 'sales_revenue_account';
  insert into app_settings (tenant_id, entity_id, kind, value, sort)
  values (v_tenant, v_entity, 'sales_revenue_account', 'กสิกร ทดสอบ', 96);

  raise notice 'seed ขาย (Phase 4) เรียบร้อย — เข้า /sales แล้วสลับแถบบนเป็น "กิจการทดสอบ (ลบได้)"';
end $$;

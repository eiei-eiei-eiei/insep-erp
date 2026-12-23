-- ============================================================================
-- cleanup_d227.sql — ลบของเทส D227 (TESTING ส่วนที่ 170) · คู่กับ seed_d227.sql
--   ⚠️ วิธีใช้: Supabase → SQL Editor → **แก้ v_slug** → วางทั้งไฟล์ → Run · รันซ้ำได้
--
-- ลบ: สินค้า T-D227-* (log → stock → products) · แถว edit_log ของสินค้าพวกนั้น (ปุ่มลบสินค้าจดไว้)
-- ไม่ลบ: กิจการ EID99 (ของ seed ตัวอื่น) · ปุ่มคำนวณสต็อกใหม่ไม่จด integration_log (ผู้คุมตัดสิน) จึงไม่มีอะไรต้องล้างตรงนั้น
-- 🪤 กรอง tenant ทุกคำสั่ง (SQL Editor ไม่มี JWT · D136)
-- ============================================================================

do $$
declare
  v_slug   text := 'siamdist';
  v_tenant uuid;
  v_n int;
begin
  select id into v_tenant from tenants where slug = v_slug;
  if v_tenant is null then
    raise exception 'ไม่พบ tenant slug = %', v_slug;
  end if;

  delete from log_product   where tenant_id = v_tenant and product_id like 'T-D227-%';
  delete from stock_product where tenant_id = v_tenant and product_id like 'T-D227-%';
  delete from products      where tenant_id = v_tenant and product_id like 'T-D227-%';
  get diagnostics v_n = row_count;
  raise notice 'ลบสินค้า T-D227-* % รายการ', v_n;

  delete from edit_log
   where tenant_id = v_tenant and table_name in ('products', 'log_product')
     and coalesce(before ->> 'product_id', after ->> 'product_id') like 'T-D227-%';
  get diagnostics v_n = row_count;
  raise notice 'ลบ edit_log % แถว', v_n;
end $$;

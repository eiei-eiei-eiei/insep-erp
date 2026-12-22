-- ============================================================================
-- cleanup_stock_drift.sql — ลบของเทส D225 (TESTING ส่วนที่ 168) · คู่กับ seed_stock_drift.sql
--   ⚠️ วิธีใช้: Supabase → SQL Editor → **แก้ v_slug + v_date** → วางทั้งไฟล์ → Run · รันซ้ำได้
--
-- ลบ: สินค้า T-SD-01 (log → stock → products) · แถว integration_log ของรอบตรวจที่ยิงตอนเทส
--   (STOCK_CHECK ของวันที่เทส + STOCK_DRIFT ที่ผูกกับรอบนั้น) — 🚨 ค้างไว้ = ยิง cron วันเดียวกันอีกจะถูกข้าม
--   "วันนี้ตรวจไปแล้ว" เงียบ ๆ (D195) และบรรทัดในแท็บสต็อกจะโชว์ผลของรอบเทส
-- ไม่ลบ: กิจการ EID99 (ของ seed ตัวอื่น · ลบด้วย cleanup_test.sql)
-- 🪤 กรอง tenant ทุกคำสั่ง (SQL Editor ไม่มี JWT · D136)
-- ============================================================================

do $$
declare
  v_slug   text := 'siamdist';
  -- 🔧 วันที่ไทยที่ยิง cron ตอนเทส (ตามที่ JSON ของ route ตอบมาในช่อง "date")
  v_date   text := to_char((now() at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD');
  v_tenant uuid;
  v_n int;
begin
  select id into v_tenant from tenants where slug = v_slug;
  if v_tenant is null then
    raise exception 'ไม่พบ tenant slug = %', v_slug;
  end if;

  delete from integration_log
   where tenant_id = v_tenant and action = 'STOCK_DRIFT'
     and idempotency_key in (
       select 'STOCK_DRIFT:' || id from integration_log
        where tenant_id = v_tenant and action = 'STOCK_CHECK' and idempotency_key = 'STOCK_CHECK:' || v_date);
  get diagnostics v_n = row_count;
  raise notice 'ลบ STOCK_DRIFT % แถว', v_n;

  delete from integration_log
   where tenant_id = v_tenant and action = 'STOCK_CHECK' and idempotency_key = 'STOCK_CHECK:' || v_date;
  get diagnostics v_n = row_count;
  raise notice 'ลบ STOCK_CHECK % แถว (วันที่ %)', v_n, v_date;

  delete from log_product   where tenant_id = v_tenant and product_id = 'T-SD-01';
  delete from stock_product where tenant_id = v_tenant and product_id = 'T-SD-01';
  delete from products      where tenant_id = v_tenant and product_id = 'T-SD-01';
  raise notice 'ลบสินค้า T-SD-01 แล้ว';
end $$;

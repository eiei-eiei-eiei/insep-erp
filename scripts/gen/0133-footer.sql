-- ── 2. fn_delete_product — ลบสินค้าจากทะเบียน (D227) ─────────────────────────────
-- ★ ของใหม่ทั้งตัว (ไม่ได้ยกของเดิม) · ด่าน entity_guard: tenant จาก my_tenant() (ไม่รับจากพารามิเตอร์)
--   · ต้องมี prod.write · p_entity ต้อง = กิจการที่เลือกอยู่ (แท็บค้างกิจการเก่า = บล็อกให้รีเฟรช)
-- ★ ลำดับตรวจ = ของที่ผู้ใช้แก้เองได้ก่อน (ประวัติ → เมนูขาย → สต็อกค้าง)
-- ★ products มี audit_products (0047) → edit_log จดการลบให้เองแม้ลบผ่าน definer
create or replace function fn_delete_product(p_entity text, p_product_id text) returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_t uuid := entity_guard(p_entity, 'prod.write');
  v_name text;
  v_logs integer;
  v_menus integer;
  v_bal numeric;
begin
  select name into v_name
  from products
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id
  for update;
  if not found then
    raise exception 'ไม่พบสินค้า % ในกิจการ % (อาจถูกลบไปแล้ว — รีเฟรชหน้านี้)', p_product_id, p_entity;
  end if;

  select count(*) into v_logs
  from log_product
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id;
  if v_logs > 0 then
    raise exception 'ลบสินค้า % ไม่ได้ — มีประวัติบรรจุ/จ่ายขวด % รายการ · ลบประวัติก่อนที่ ผลิต → บรรจุ/จ่าย → รายการล่าสุด',
      p_product_id, v_logs;
  end if;

  select count(*) into v_menus
  from sale_menu
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id;
  if v_menus > 0 then
    raise exception 'ลบสินค้า % ไม่ได้ — ผูกกับเมนูขาย % รายการ · เลิกผูกหรือลบเมนูก่อนที่ ขาย → จัดการข้อมูล → เมนูขาย',
      p_product_id, v_menus;
  end if;

  select balance into v_bal
  from stock_product
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id
  for update;
  if found and v_bal <> 0 then
    raise exception 'ลบสินค้า % ไม่ได้ — สต็อกค้าง % ขวด ทั้งที่ไม่มีประวัติ · กด "คำนวณสต็อกใหม่" ที่ ผลิต → สต็อก ก่อน',
      p_product_id, v_bal;
  end if;

  delete from stock_product
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id;
  -- FK อื่นที่ยังไม่รู้จัก = ล้มดังทั้งก้อน (แถวสต็อกที่ลบไปย้อนกลับด้วย)
  delete from products
  where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id;
end $fn$;

comment on function fn_delete_product(text, text) is
  'D227 — ลบสินค้าจากทะเบียน + แถวสต็อกยอด 0 · ด่าน entity_guard(prod.write) · มีประวัติ/ผูกเมนูขาย/สต็อกค้าง = ปฏิเสธพร้อมบอกที่แก้';

-- ผู้ใช้ปุ่มลบคือ authenticated (มีด่าน entity_guard) · anon ไม่มีเหตุให้เรียก (D99: ครอบ 3 role ก่อนแจกคืน)
revoke execute on function fn_delete_product(text, text) from public, anon, authenticated;
grant  execute on function fn_delete_product(text, text) to authenticated, service_role;

notify pgrst, 'reload schema';

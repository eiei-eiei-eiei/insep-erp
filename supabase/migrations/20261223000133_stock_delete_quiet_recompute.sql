-- ============================================================================
-- 0133 · D227 — ลบสินค้าที่ติดแถวสต็อก 0 ได้ · recompute แตะเฉพาะแถวที่ยอดเปลี่ยน · ปุ่มบอกจำนวนไม่ตรง
-- แผน: docs/plans/STOCK_D227_PLAN.md (ผู้คุมอนุมัติ 2026-12-23)
--
--   1. recompute_stock_product — ยกจาก 0074 ด้วย scripts/gen/gen-0133.mjs (assert diff)
--      · ด่าน D99 คงเดิมทุกบรรทัด · นิพจน์สูตร P2 คงตัวอักษรเดิม (stockFormulaTwin.test.ts)
--      · เลิก "รีเซ็ตทุกแถวเป็น 0 แล้วค่อยเติม" (เขียน last_updated ทับทุกสินค้า)
--        → เขียนเฉพาะแถวที่ยอดไม่ตรง = ชุดเดียวกับที่ fn_stock_drift รายงานพอดี
--      · เลิกสร้างแถว 0 ให้สินค้าที่ไม่เคยมีประวัติ (ต้นเหตุที่ลบสินค้าไม่ได้)
--        แถว 0 เก่าไม่ลบรวดเดียว — fn_delete_product จัดการตอนลบ (ผู้คุมตัดสิน)
--      · คืน jsonb {before, fixed, after, by_entity} แทน void (ปุ่มบอกก่อน/หลัง)
--        เปลี่ยนชนิดค่าที่คืน ⇒ drop ก่อน (D69) ⇒ สิทธิ์หาย ⇒ revoke/grant ใหม่ในไฟล์นี้ (D99)
--      ★ ผู้เรียกเดิมไม่ต้องแก้: cron D225 ไม่อ่าน data · fn_mig_recompute_stock ใช้ perform
--
--   2. fn_delete_product(p_entity, p_product_id) — ทางลบสินค้าของปุ่มในทะเบียน
--      stock_product ไม่มี policy เขียน (0116) ⇒ ลบแถว 0 ผ่าน definer ที่ด่าน entity_guard
--      ติดอะไร = ปฏิเสธพร้อมบอกว่าติดอะไร/ไปแก้ที่ไหน (D83) · สต็อกค้าง ≠ 0 = ไม่ลบ (หลักฐานเพี้ยนห้ามหาย)
--
--   🚨 ไม่แตะ trg_update_stock_product / apply_stock_delta (กติกาเหล็ก P2)
-- ============================================================================

-- ── 1. recompute_stock_product ─────────────────────────────────────────────────
-- ยกจาก 20260928000074_definer_guards.sql · สลับเฉพาะ หัว (void → jsonb) · declare · ท่อนคำนวณ (ดู gen-0133.mjs)
-- เปลี่ยนชนิดค่าที่คืน ⇒ create or replace ไม่ได้ ต้อง drop ก่อน (D69)
drop function if exists recompute_stock_product(uuid);

create or replace function recompute_stock_product(p_tenant uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_t uuid := coalesce(p_tenant, my_tenant());
  v_by_entity jsonb := '{}'::jsonb;
  v_before integer := 0;
  v_fixed integer := 0;
  v_n integer;
  v_after integer;
begin
  /*
   * 🔐 ด่าน (D99 · 0074) — ผู้เรียกที่เชื่อได้ = service_role หรือ **ไม่มี JWT เลย**
   *    (postgres / SQL editor / pg_cron) → ทำตามเดิมทุกกรณี
   *    (fn_mig_recompute_stock ของ restore:tenant/import เรียกผ่าน service role)
   *    นอกนั้น (authenticated/anon) ต้องมี tenant · มี prod.write · ซ่อมได้เฉพาะของตัวเอง
   * 🪤 ห้ามใช้ "my_tenant() เป็น null" เป็นเงื่อนไขยกเว้น — anon กับผู้ใช้ที่ไม่มี profile
   *    ก็ได้ null แล้ว v_t = null แปลว่า **ซ่อมทุก tenant**
   */
  if auth.role() is not null and auth.role() <> 'service_role' then
    if my_tenant() is null then
      raise exception 'คำนวณสต็อกใหม่ไม่ได้: ไม่รู้ว่าผู้ใช้นี้อยู่กิจการไหน';
    end if;
    if not has_cap('prod.write') then
      raise exception 'ไม่มีสิทธิ์คำนวณสต็อกใหม่ (ต้องมีสิทธิ์บันทึกงานผลิต)';
    end if;
    if p_tenant is not null and p_tenant <> my_tenant() then
      raise exception 'คำนวณสต็อกของกิจการอื่นไม่ได้';
    end if;
  end if;

  /*
   * D227 (0133) — เขียนเฉพาะแถวที่ยอดไม่ตรง (ชุดเดียวกับที่ fn_stock_drift รายงาน)
   *   เดิม: รีเซ็ตทุกแถวเป็น 0 แล้วเติม ⇒ last_updated ของทุกสินค้าขยับ + สร้างแถว 0
   *   ให้สินค้าที่ไม่เคยมีประวัติ (ลบสินค้าไม่ได้เพราะ FK)
   *   v_t null (ไม่มี JWT · ทั้งฐาน) = ซ่อมเหมือนกันแต่ไม่นับ (fn_stock_drift ต้องมี tenant)
   */
  if v_t is not null then
    select coalesce(jsonb_object_agg(d.entity_id, d.n), '{}'::jsonb), coalesce(sum(d.n), 0)
      into v_by_entity, v_before
    from (select entity_id, count(*)::integer as n from fn_stock_drift(v_t) group by entity_id) d;
  end if;

  /* (ก) ยอดจาก log: ยอดตรงอยู่แล้ว = ไม่เขียน · ไม่มีแถว + ยอด 0 = ไม่สร้าง */
  insert into stock_product (tenant_id, entity_id, product_id, balance, last_updated)
  select agg.tenant_id, agg.entity_id, agg.product_id, agg.bal, now()
  from (
    select tenant_id, entity_id, product_id,
           sum(case when trans_type = 'รับ' then amount else -amount end) as bal
    from log_product
    where (v_t is null or tenant_id = v_t)
    group by tenant_id, entity_id, product_id
  ) agg
  where agg.bal <> 0
     or exists (select 1 from stock_product s
                where s.tenant_id = agg.tenant_id
                  and s.entity_id = agg.entity_id
                  and s.product_id = agg.product_id)
  on conflict (tenant_id, entity_id, product_id)
    do update set balance = excluded.balance, last_updated = now()
    where stock_product.balance is distinct from excluded.balance;
  get diagnostics v_n = row_count;
  v_fixed := v_n;

  /* (ข) แถวที่ไม่มีประวัติเหลือแล้วแต่ยอด ≠ 0 → 0 (แถวยอด 0 อยู่แล้วไม่แตะ) */
  update stock_product s
    set balance = 0, last_updated = now()
  where (v_t is null or s.tenant_id = v_t)
    and s.balance <> 0
    and not exists (select 1 from log_product l
                    where l.tenant_id = s.tenant_id
                      and l.entity_id = s.entity_id
                      and l.product_id = s.product_id);
  get diagnostics v_n = row_count;
  v_fixed := v_fixed + v_n;

  if v_t is null then
    return null;
  end if;
  select count(*)::integer into v_after from fn_stock_drift(v_t);
  return jsonb_build_object('before', v_before, 'fixed', v_fixed, 'after', v_after, 'by_entity', v_by_entity);
end $$;


comment on function recompute_stock_product(uuid) is
  'ซ่อมสต็อกขวดจาก log_product · D227: เขียนเฉพาะแถวที่ยอดไม่ตรง · คืน {before, fixed, after, by_entity} (null เมื่อซ่อมทั้งฐาน)';

-- drop แล้วสิทธิ์กลับเป็นค่าปริยาย ⇒ ครอบ 3 role ก่อน แล้วแจกคืนเท่าเดิม (ปุ่ม = authenticated · cron/restore = service_role · D99)
revoke execute on function recompute_stock_product(uuid) from public, anon, authenticated;
grant  execute on function recompute_stock_product(uuid) to authenticated, service_role;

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

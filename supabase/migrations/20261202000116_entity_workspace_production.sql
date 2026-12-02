-- ============================================================================
-- 0116 ทาง Y เฟส 2 — ผลิตทำตาม "กิจการที่เลือกอยู่" (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 3 · 4 · 5 · D189)
--
-- 🔧 ไฟล์นี้สร้างด้วย `node scripts/gen-0116.mjs` (ส่วน E ยกฟังก์ชันด้วยสคริปต์ + diff · D79/D85)
--    ส่วน A-D (DDL) อยู่ที่ scripts/gen/0116-header.sql — แก้ที่นั่นแล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ:
--   A. ทะเบียน materials / containers / products → PK (tenant, entity, รหัส) · ชื่อวัตถุดิบ unique ต่อกิจการ (Q1)
--      + FK ของ log_material / log_ferment / log_product / stock_product / sale_menu เป็น 3 คอลัมน์
--      ⇒ DB การันตีว่า log/สต็อก/เมนู ชี้ทะเบียนของ **กิจการเดียวกัน** เท่านั้น
--   B. ล็อตกลั่นซ้ำ log_redistill / log_redistill_round → คีย์ (tenant, entity, lot_no) (Q5)
--      + log_ferment_draw ได้ FK กิจการ (0045 ลืมไว้)
--   C. ตารางผลิตทุกตัว **drop default** ของ entity_id (D187: ไม่ใช้ default my_current_entity()
--      เพราะแท็บที่ค้างจอกิจการ A จะบันทึกลง B เงียบ ๆ) ⇒ ลืมส่ง = not null ล้มดัง ๆ
--   D. RLS ใหม่ทั้งชุด: `entity_id = (select my_current_entity())` (drop policy เดิมทุกตัวก่อน · D85)
--   E. invoker/definer ผลิต + สรรพสามิต เรียก entity_guard(กิจการของจอ, cap) และค้นด้วยคีย์ที่พ่วงกิจการ
--      + เลข batch/ล็อตนับต่อกิจการ (fn_doc_entity_for เลิกบังคับ prod_* เป็นกิจการหลัก)
--
-- ⚠️ ข้อมูลเดิม: ผลิตทุกแถวทั้ง 2 DB อยู่กิจการหลัก (ผู้ใช้นับยืนยัน · สเปกส่วนที่ 11) ⇒ ไม่ต้องย้ายข้อมูล
--    ถ้ามีแถวไหนชี้ทะเบียนคนละกิจการ FK ข้อ A จะล้ม **ทั้งไฟล์** (ไม่ลงครึ่งทาง) — ตรวจก่อนด้วย
--    supabase/checks/2026-12-02_entity_phase2_precheck.sql
-- 🚫 ไม่แตะสูตรใด ๆ (ดีกรี/ภส./สต็อก) — เปลี่ยนแค่ "แถวไหนเข้า" · trigger สต็อกใช้ entity ของแถวอยู่แล้ว
-- 🚫 ไม่แตะฝั่งขาย (เฟส 3): sale_menu เปลี่ยนแค่ FK สินค้า (เมนูต้องชี้สินค้าของกิจการเดียวกัน)
-- ★ ไม่มีตารางใหม่ (D118 ไม่เกี่ยว)
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- A. ทะเบียนผลิตแยกต่อกิจการ (Q1)
-- ════════════════════════════════════════════════════════════════════════════

-- A1. ปลด FK ที่ชี้ PK เดิม (ต้องปลดก่อน ไม่งั้น drop PK ไม่ได้)
alter table log_material  drop constraint if exists log_material_material_id_fkey;
alter table log_ferment   drop constraint if exists log_ferment_container_id_fkey;
alter table log_product   drop constraint if exists log_product_product_id_fkey;
alter table stock_product drop constraint if exists stock_product_product_id_fkey;
alter table sale_menu     drop constraint if exists sale_menu_product_id_fkey;

-- A2. PK / unique พ่วงกิจการ
alter table materials  drop constraint materials_pkey,
                       add primary key (tenant_id, entity_id, material_id);
alter table materials  drop constraint materials_name_key,
                       add constraint materials_name_key unique (tenant_id, entity_id, name);
alter table containers drop constraint containers_pkey,
                       add primary key (tenant_id, entity_id, container_id);
alter table products   drop constraint products_pkey,
                       add primary key (tenant_id, entity_id, product_id);

-- A3. FK 3 คอลัมน์ — log/สต็อก/เมนู ต้องชี้ทะเบียนของกิจการเดียวกัน
--   (container_id / sale_menu.product_id ว่างได้ → MATCH SIMPLE ไม่ตรวจแถวที่ว่าง = เหมือนเดิม)
--   🪤 D137: ไม่มี on delete set null — ลบทะเบียนที่ยังมีคนอ้าง = ล้มดัง ๆ เหมือนเดิม
alter table log_material add constraint log_material_material_id_fkey
  foreign key (tenant_id, entity_id, material_id) references materials (tenant_id, entity_id, material_id);
alter table log_ferment add constraint log_ferment_container_id_fkey
  foreign key (tenant_id, entity_id, container_id) references containers (tenant_id, entity_id, container_id);
alter table log_product add constraint log_product_product_id_fkey
  foreign key (tenant_id, entity_id, product_id) references products (tenant_id, entity_id, product_id);
alter table stock_product add constraint stock_product_product_id_fkey
  foreign key (tenant_id, entity_id, product_id) references products (tenant_id, entity_id, product_id);
alter table sale_menu add constraint sale_menu_product_id_fkey
  foreign key (tenant_id, entity_id, product_id) references products (tenant_id, entity_id, product_id);

-- ════════════════════════════════════════════════════════════════════════════
-- B. ล็อตกลั่นซ้ำนับต่อกิจการ (Q5) + FK กิจการที่ขาด
-- ════════════════════════════════════════════════════════════════════════════
-- 🔁 0061 จงใจไม่พ่วง entity ("2 โรงมี S1/69 ได้พร้อมกัน → select into หยิบแถวแรก = แก้ล็อตผิดโรงเงียบ ๆ")
--    เหตุผลนั้นหมดไปแล้ว: RPC ทุกตัว (ส่วน E) ค้นด้วย (entity, lot_no) + RLS เห็นแค่กิจการที่เลือก
alter table log_redistill_round drop constraint lrr_lot_fk;
alter table log_redistill_round drop constraint lrr_round_key,
  add constraint lrr_round_key unique (tenant_id, entity_id, lot_no, round_no);
alter table log_redistill drop constraint lr_lot_key,
  add constraint lr_lot_key unique (tenant_id, entity_id, lot_no);
-- รอบต้องอยู่กิจการเดียวกับล็อต (DB การันตี ไม่ต้องพึ่ง RLS แบบ exists)
alter table log_redistill_round add constraint lrr_lot_fk
  foreign key (tenant_id, entity_id, lot_no) references log_redistill (tenant_id, entity_id, lot_no)
  on delete cascade;
-- index เดิม (tenant, lot, round) ซ้ำซ้อนกับ unique ใหม่
drop index if exists lrr_lot;

-- log_ferment_draw (0045) ไม่เคยมี FK กิจการ — ตารางผลิตตัวเดียวที่ขาด
alter table log_ferment_draw drop constraint if exists log_ferment_draw_entity_fk;
alter table log_ferment_draw add constraint log_ferment_draw_entity_fk
  foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id);

-- ════════════════════════════════════════════════════════════════════════════
-- C. เลิกค่าปริยายของ entity_id (D187) — ลืมส่ง = not null ล้มดัง ๆ ไม่ตกกิจการหลักเงียบ ๆ
-- ════════════════════════════════════════════════════════════════════════════
alter table materials           alter column entity_id drop default;
alter table containers          alter column entity_id drop default;
alter table products            alter column entity_id drop default;
alter table log_material        alter column entity_id drop default;
alter table log_ferment         alter column entity_id drop default;
alter table log_distill         alter column entity_id drop default;
alter table log_distill_run     alter column entity_id drop default;
alter table log_ferment_monitor alter column entity_id drop default;
alter table log_dilute          alter column entity_id drop default;
alter table log_product         alter column entity_id drop default;
alter table log_ferment_draw    alter column entity_id drop default;
alter table log_redistill       alter column entity_id drop default;
alter table log_redistill_round alter column entity_id drop default;
alter table stock_product       alter column entity_id drop default;
alter table excise_month_close  alter column entity_id drop default;

-- ════════════════════════════════════════════════════════════════════════════
-- D. RLS ระดับกิจการ (สเปกส่วนที่ 3) — ล้าง policy เดิมทุกตัวของตารางชุดนี้ แล้วเขียนใหม่
-- ════════════════════════════════════════════════════════════════════════════
-- 🪤 D85: policy ถูก OR กัน + `for all` ครอบ SELECT ⇒ เพิ่ม policy ใหม่ข้าง ๆ ของเดิม = ของเดิมยังเปิดอยู่
--    จึงไล่ drop จาก pg_policies (ไม่ใช่เดาชื่อ) แล้วสร้างใหม่ทั้งชุด
-- ★ ห่อ (select …) ตามคำแนะนำ Supabase (คิดครั้งเดียวต่อคำสั่ง ไม่ใช่ต่อแถว)
-- ★ my_current_entity() อยู่ใน tenant + ในสิทธิ์ (my_entities · D120) เสมอ ⇒ ไม่ต้องเช็ค my_entities ซ้ำ
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'materials','containers','products','stock_product',
      'log_material','log_ferment','log_distill','log_distill_run','log_ferment_monitor',
      'log_dilute','log_product','log_ferment_draw','log_redistill','log_redistill_round',
      'excise_month_close')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ทะเบียนสินค้า + ยอดคงเหลือ = แคตตาล็อกที่หน้าขายใช้ด้วย (0051) → prod.read หรือ sales.read
create policy products_sel on products for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('prod.read') or has_cap('sales.read')));
create policy products_w on products for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('prod.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('prod.write'));

create policy stock_product_sel on stock_product for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('prod.read') or has_cap('sales.read')));
-- ไม่มี write policy โดยตั้งใจ — เขียนผ่าน trigger (apply_stock_delta) / recompute เท่านั้น (0051)

-- รายชื่อวัตถุดิบ: ฝั่งบัญชีอ่านได้ (ดร็อปดาวน์รับวัตถุดิบจากบิล · D79)
create policy materials_sel on materials for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('prod.read') or has_cap('acct.read')));
create policy materials_w on materials for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('prod.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('prod.write'));

-- ที่เหลือ = สูตร/ค่าดีกรี/ยอดกลั่น → เฉพาะคนที่เข้าหน้าผลิตได้ (ชุดเดียวกับ 0051 + 0061)
do $$
declare
  t text;
  tables text[] := array[
    'containers',
    'log_material','log_ferment','log_distill','log_distill_run',
    'log_ferment_monitor','log_dilute','log_ferment_draw','log_product',
    'log_redistill','log_redistill_round'
  ];
begin
  foreach t in array tables loop
    execute format(
      'create policy %I on %I for select
         using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
                and has_cap(''prod.read''))',
      t || '_sel', t);
    execute format(
      'create policy %I on %I for all
         using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
                and has_cap(''prod.write''))
         with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
                and has_cap(''prod.write''))',
      t || '_w', t);
  end loop;
end $$;

-- ปิดเดือนสรรพสามิต: อ่านอย่างเดียว · เขียนผ่าน RPC (definer) เท่านั้น (0058 — ไม่มี write policy โดยตั้งใจ)
create policy excise_close_sel on excise_month_close for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and has_cap('prod.read'));

-- ════════════════════════════════════════════════════════════════════════════
-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0116.mjs — ห้ามแก้มือ)
-- ════════════════════════════════════════════════════════════════════════════

-- ── ลงหมัก + เบิกวัตถุดิบ (P10)
--    ยกจาก 20260720000010_production_rpc.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_save_ferment(date, text, text, text, numeric, jsonb);
create or replace function fn_save_ferment(
  p_entity text,
  p_date date,
  p_product_name text,
  p_batch text,
  p_container_id text,
  p_container_qty numeric,
  p_materials jsonb              -- [{"material_id":"M001","amount":100}, ...] · ตัวแรก = วัตถุดิบหลัก
) returns jsonb
language plpgsql set search_path = public as $$
declare
  mat_ids text;
  mat_amounts text;
  it jsonb;
begin
  -- ★ 0116: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดโรงเงียบ ๆ)
  perform entity_guard(p_entity, 'prod.write');

  -- comma string ตามเดิม (fidelity P4: ค่าแรกของ list = ฐานคิดส่า) — คงลำดับด้วย ordinality
  select string_agg(x->>'material_id', ', ' order by ord),
         string_agg(x->>'amount', ', ' order by ord)
    into mat_ids, mat_amounts
  from jsonb_array_elements(p_materials) with ordinality as t(x, ord);

  insert into log_ferment(entity_id, ferment_date, product_name, batch, container_id, container_qty,
                          material_ids, material_amounts)
  values (p_entity, p_date, p_product_name, p_batch, p_container_id, p_container_qty, mat_ids, mat_amounts);

  -- เบิกวัตถุดิบไปหมัก (log_material 'จ่าย') ต่อวัตถุดิบ — note/doc_ref ตามเดิมเป๊ะ
  for it in select value from jsonb_array_elements(p_materials) loop
    if (it->>'material_id') is not null and (it->>'amount') is not null then
      insert into log_material(entity_id, doc_date, trans_type, material_id, amount, doc_ref, note)
      values (p_entity, p_date, 'จ่าย', it->>'material_id', (it->>'amount')::numeric,
              p_batch, 'เบิกไปหมัก (อัตโนมัติ)');
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'batch', p_batch);
end $$;
revoke execute on function fn_save_ferment(text, date, text, text, text, numeric, jsonb) from public, anon;
grant execute on function fn_save_ferment(text, date, text, text, text, numeric, jsonb) to authenticated, service_role;

-- ── ปิด batch = log_distill 1 แถว (P3 · unique ต่อกิจการ)
--    ยกจาก 20260720000010_production_rpc.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_close_batch(date, text, text, numeric, numeric);
create or replace function fn_close_batch(
  p_entity text,
  p_date date, p_product_name text, p_batch text, p_vol numeric, p_abv numeric
) returns jsonb
language plpgsql set search_path = public as $$
begin
  perform entity_guard(p_entity, 'prod.write');
  insert into log_distill(entity_id, distill_date, product_name, batch, vol, abv)
  values (p_entity, p_date, p_product_name, p_batch, p_vol, p_abv);
  return jsonb_build_object('ok', true, 'batch', p_batch);
exception when unique_violation then
  return jsonb_build_object('ok', false,
    'error', 'batch "'||p_batch||'" ปิดไปแล้ว (1 batch = 1 แถว ตามกฎ ภส.)');
end $$;
revoke execute on function fn_close_batch(text, date, text, text, numeric, numeric) from public, anon;
grant execute on function fn_close_batch(text, date, text, text, numeric, numeric) to authenticated, service_role;

-- ── ถอนการปิด batch (0060) — ค้น batch พ่วงกิจการ
--    ยกจาก 20260906000060_reopen_distill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_reopen_distill_batch(text);
create or replace function fn_reopen_distill_batch(p_entity text, p_batch text) returns jsonb
language plpgsql set search_path = public as $$
declare r record; n int;
begin
  if coalesce(p_batch, '') = '' then
    return jsonb_build_object('ok', false, 'error', 'ไม่ระบุ batch');
  end if;

  if not has_cap('prod.config') then
    return jsonb_build_object('ok', false,
      'error', 'ถอนการปิด batch ต้องใช้สิทธิ์หัวหน้าฝ่ายผลิต (ตัวเลขนี้ใช้ยื่นสรรพสามิต)');
  end if;

  perform entity_guard(p_entity, 'prod.config');

  select * into r from log_distill where entity_id = p_entity and batch = p_batch;
  if not found then
    return jsonb_build_object('ok', false,
      'error', 'ไม่พบ batch "' || p_batch || '" ที่ปิดไว้');
  end if;

  -- ค่าเดิมถูกเก็บโดย trigger audit_log_distill (0005) ก่อนหายไป
  delete from log_distill where entity_id = p_entity and batch = p_batch;
  get diagnostics n = row_count;
  if n = 0 then
    -- RLS ปัดตก (ไม่ใช่ tenant นี้ / ไม่มีสิทธิ์ลบ) — ห้ามตอบ ok
    return jsonb_build_object('ok', false, 'error', 'ลบไม่สำเร็จ — สิทธิ์ไม่พอหรือไม่ใช่ข้อมูลของกิจการนี้');
  end if;

  return jsonb_build_object('ok', true, 'batch', p_batch,
    'vol', r.vol, 'abv', r.abv, 'date', r.distill_date);
end $$;
revoke execute on function fn_reopen_distill_batch(text, text) from public, anon;
grant execute on function fn_reopen_distill_batch(text, text) to authenticated, service_role;

-- ── ลบ batch หมัก + คืนวัตถุดิบ — ค้น batch พ่วงกิจการ
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_delete_ferment_batch(text);
create or replace function fn_delete_ferment_batch(p_entity text, p_batch text) returns jsonb
language plpgsql set search_path = public as $$
declare n_ferment int; n_mat int; n_mon int;
begin
  if coalesce(p_batch, '') = '' then
    return jsonb_build_object('ok', false, 'error', 'ไม่ระบุ batch');
  end if;

  perform entity_guard(p_entity, 'prod.write');

  -- guard: กลั่นไปแล้ว = มีข้อมูลกลั่น/ปิด batch (ภส.) → ห้ามลบ กันข้อมูลราชการหาย
  if exists (select 1 from log_distill_run where entity_id = p_entity and batch = p_batch)
     or exists (select 1 from log_distill where entity_id = p_entity and batch = p_batch) then
    return jsonb_build_object('ok', false,
      'error', 'batch "' || p_batch || '" กลั่นไปแล้ว ลบไม่ได้ (มีข้อมูลกลั่น/ภส.) — ถ้าต้องแก้จริงให้ลบค่ากลั่นในแท็บกลั่นก่อน');
  end if;

  -- ★ 0114 R5: ฝั่งสุราแช่ (D78) batch จบที่ "ริน" ไม่ใช่ "กลั่น" — เดิมไม่กัน ⇒ ลบผ่าน
  --   แล้ว log_ferment_draw ลอยค้าง: ฟอร์ม ภส.๐๗-๐๒/๑(๑) ฉบับสุราแช่หักน้ำหมักของ batch ที่ไม่มีบันทึกหมัก
  --   และ ๐๗-๐๑/๑ เสียแถวจ่ายวัตถุดิบ (สองข้างไม่สมมาตรแบบ D80-C2) · ข้อความบนจอคู่กัน: FermentTab.tsx
  if exists (select 1 from log_ferment_draw where entity_id = p_entity and batch = p_batch) then
    return jsonb_build_object('ok', false,
      'error', 'batch "' || p_batch || '" รินสุราแช่ไปแล้ว ลบไม่ได้ (มีข้อมูล ภส.) — ถ้าต้องแก้จริงให้ลบรายการรินในแท็บ "รินน้ำสุราแช่" ก่อน');
  end if;

  -- คืนวัตถุดิบ: ลบแถวเบิกอัตโนมัติของ batch นี้ (สต็อกวัตถุดิบคิดตอนอ่าน → คืนเอง)
  delete from log_material where entity_id = p_entity and doc_ref = p_batch and note = 'เบิกไปหมัก (อัตโนมัติ)';
  get diagnostics n_mat = row_count;

  -- ลบค่าติดตามหมักของ batch (ถ้ามี)
  delete from log_ferment_monitor where entity_id = p_entity and batch = p_batch;
  get diagnostics n_mon = row_count;

  -- ลบ batch หมัก (ครอบทุกถัง)
  delete from log_ferment where entity_id = p_entity and batch = p_batch;
  get diagnostics n_ferment = row_count;

  if n_ferment = 0 then
    return jsonb_build_object('ok', false, 'error', 'ไม่พบ batch ' || p_batch);
  end if;
  return jsonb_build_object('ok', true, 'ferment', n_ferment, 'material', n_mat, 'monitor', n_mon);
end $$;
revoke execute on function fn_delete_ferment_batch(text, text) from public, anon;
grant execute on function fn_delete_ferment_batch(text, text) to authenticated, service_role;

-- ── รินน้ำสุราแช่ (D78 · unique ต่อกิจการ)
--    ยกจาก 20260824000045_fermented_liquor.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_draw_fermented(date, text, text, numeric, numeric, date, numeric, numeric, numeric, text);
create or replace function fn_draw_fermented(
  p_entity text,
  p_date date, p_product_name text, p_batch text, p_vol numeric, p_abv numeric,
  p_adjust_date date default null, p_water numeric default null,
  p_final_vol numeric default null, p_final_abv numeric default null,
  p_note text default null
) returns jsonb
language plpgsql set search_path = public as $$
begin
  perform entity_guard(p_entity, 'prod.write');
  insert into log_ferment_draw(entity_id, draw_date, product_name, batch, vol, abv,
                               adjust_date, water, final_vol, final_abv, note)
  values (p_entity, p_date, p_product_name, p_batch, p_vol, p_abv,
          p_adjust_date, p_water, p_final_vol, p_final_abv, p_note);
  return jsonb_build_object('ok', true, 'batch', p_batch);
exception when unique_violation then
  return jsonb_build_object('ok', false,
    'error', 'ครั้งที่หมัก "'||p_batch||'" รินไปแล้ว (1 batch = 1 แถว ตามกฎ ภส.)');
end $$;
revoke execute on function fn_draw_fermented(text, date, text, text, numeric, numeric, date, numeric, numeric, numeric, text) from public, anon;
grant execute on function fn_draw_fermented(text, date, text, text, numeric, numeric, date, numeric, numeric, numeric, text) to authenticated, service_role;

-- ── สุรากลั่นคงเหลือ (เปิดล็อตกลั่นซ้ำ) — นับเฉพาะกิจการเดียว
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_raw_spirit_remaining(text);
create or replace function fn_raw_spirit_remaining(p_entity text, p_product_name text)
returns numeric
language sql stable set search_path = public as $fn$
  select greatest(
    coalesce((select sum(vol) from log_distill where entity_id = p_entity and product_name = p_product_name), 0)
  - coalesce((select sum(start_vol) from log_dilute where entity_id = p_entity and product_name = p_product_name), 0)
  , 0);
$fn$;
revoke execute on function fn_raw_spirit_remaining(text, text) from public, anon;
grant execute on function fn_raw_spirit_remaining(text, text) to authenticated, service_role;

-- ── เปิดล็อตกลั่นซ้ำ (D94) — เลขล็อตต่อกิจการ (Q5)
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_open_redistill_lot(text, text, date, numeric, numeric, text, text);
create or replace function fn_open_redistill_lot(
  p_entity text,
  p_lot_no text, p_product_name text, p_draw_date date,
  p_draw_vol numeric, p_draw_abv numeric,
  p_leg_note text default null,          -- ข้อความหมายเหตุที่ lotNoteText() สร้างมา
  p_note text default null
) returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_remaining numeric;
begin
  perform entity_guard(p_entity, 'prod.write');
  if coalesce(p_draw_vol, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'ปริมาณที่ยกออกต้องมากกว่า 0');
  end if;

  v_remaining := fn_raw_spirit_remaining(p_entity, p_product_name);
  -- 1e-6 กันเศษทศนิยมลอยตัว ไม่ใช่การผ่อนกฎ (240.00 ต้องยกได้เมื่อเหลือ 240.00 พอดี)
  if p_draw_vol > v_remaining + 0.000001 then
    return jsonb_build_object('ok', false, 'error',
      'ยกออกได้ไม่เกินสุรากลั่นคงเหลือของ "'||p_product_name||'" ('||
      to_char(v_remaining, 'FM999999990.00')||' ลิตร)');
  end if;

  insert into log_redistill(entity_id, lot_no, product_name, draw_date, draw_vol, draw_abv, note)
  values (p_entity, p_lot_no, p_product_name, p_draw_date, p_draw_vol, p_draw_abv, p_note);

  -- แถวที่ไปโผล่บนฟอร์ม ภส.๐๗-๐๒/๑(๑) คอลัมน์ "ปริมาณที่นำไปปรุง"
  insert into log_dilute(entity_id, dilute_date, product_name, start_vol, start_abv,
                         redistill_lot, redistill_leg, note)
  values (p_entity, p_draw_date, p_product_name, p_draw_vol, p_draw_abv,
          p_lot_no, 'ยกไปปรุง', p_leg_note);

  return jsonb_build_object('ok', true, 'lot_no', p_lot_no, 'remaining_before', v_remaining);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error',
    'เลขล็อต "'||p_lot_no||'" ถูกใช้ไปแล้ว');
end $fn$;
revoke execute on function fn_open_redistill_lot(text, text, text, date, numeric, numeric, text, text) from public, anon;
grant execute on function fn_open_redistill_lot(text, text, text, date, numeric, numeric, text, text) to authenticated, service_role;

-- ── ปิดล็อตกลั่นซ้ำ — ค้นล็อตพ่วงกิจการ
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_close_redistill_lot(text, date, numeric, numeric, numeric, text, text);
create or replace function fn_close_redistill_lot(
  p_entity text,
  p_lot_no text, p_dilute_date date, p_water numeric,
  p_final_vol numeric, p_final_abv numeric,
  p_draw_note text default null,          -- หมายเหตุท่อนแรก (เขียนทับให้เล่าครบหลังปิด)
  p_final_note text default null
) returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_lot log_redistill%rowtype;
  v_rounds int;
begin
  perform entity_guard(p_entity, 'prod.write');
  select * into v_lot from log_redistill where entity_id = p_entity and lot_no = p_lot_no;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ไม่พบล็อต "'||p_lot_no||'"');
  end if;
  if v_lot.dilute_date is not null then
    return jsonb_build_object('ok', false, 'error', 'ล็อต "'||p_lot_no||'" ปิดไปแล้ว');
  end if;
  if coalesce(p_final_vol, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'ปริมาณที่ได้ต้องมากกว่า 0');
  end if;

  -- ★ ปิดล็อตที่ไม่มีรอบกลั่นเลย = ไม่มีการกลั่นซ้ำเกิดขึ้น ควรใช้แท็บปรุงธรรมดา
  select count(*) into v_rounds
    from log_redistill_round where entity_id = p_entity and lot_no = p_lot_no and end_vol is not null;
  if v_rounds = 0 then
    return jsonb_build_object('ok', false, 'error',
      'ยังไม่มีรอบกลั่นซ้ำที่บันทึกผลไว้ — ปิดล็อตไม่ได้');
  end if;

  update log_redistill
     set dilute_date = p_dilute_date, water = p_water,
         final_vol = p_final_vol, final_abv = p_final_abv
   where entity_id = p_entity and lot_no = p_lot_no;

  insert into log_dilute(entity_id, dilute_date, product_name, water, final_vol, final_abv,
                         redistill_lot, redistill_leg, note)
  values (p_entity, p_dilute_date, v_lot.product_name, p_water, p_final_vol, p_final_abv,
          p_lot_no, 'ปรุงเสร็จ', p_final_note);

  if p_draw_note is not null then
    update log_dilute set note = p_draw_note
      where entity_id = p_entity and redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';
  end if;

  return jsonb_build_object('ok', true, 'lot_no', p_lot_no, 'rounds', v_rounds,
    'month_closed', fn_excise_month_closed(v_lot.entity_id, to_char(p_dilute_date, 'YYYY-MM')));
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error',
    'ล็อต "'||p_lot_no||'" ถูกปิดไปแล้วจากอีกหน้าจอหนึ่ง');
end $fn$;
revoke execute on function fn_close_redistill_lot(text, text, date, numeric, numeric, numeric, text, text) from public, anon;
grant execute on function fn_close_redistill_lot(text, text, date, numeric, numeric, numeric, text, text) to authenticated, service_role;

-- ── ถอนปิดล็อตกลั่นซ้ำ — ค้นล็อตพ่วงกิจการ
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_reopen_redistill_lot(text, text);
create or replace function fn_reopen_redistill_lot(p_entity text, p_lot_no text, p_draw_note text default null)
returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_n int;
begin
  perform entity_guard(p_entity, 'prod.write');
  delete from log_dilute where entity_id = p_entity and redistill_lot = p_lot_no and redistill_leg = 'ปรุงเสร็จ';
  get diagnostics v_n = row_count;
  -- 🚨 D93 — ไม่มีอะไรให้ถอนต้องตอบ error ไทย ไม่ใช่ ok เงียบ ๆ
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error',
      'ล็อต "'||p_lot_no||'" ยังไม่ได้ปิด จึงไม่มีอะไรให้ถอน');
  end if;

  update log_redistill
     set dilute_date = null, water = null, final_vol = null, final_abv = null
   where entity_id = p_entity and lot_no = p_lot_no;

  if p_draw_note is not null then
    update log_dilute set note = p_draw_note
      where entity_id = p_entity and redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';
  end if;

  return jsonb_build_object('ok', true, 'lot_no', p_lot_no);
end $fn$;
revoke execute on function fn_reopen_redistill_lot(text, text, text) from public, anon;
grant execute on function fn_reopen_redistill_lot(text, text, text) to authenticated, service_role;

-- ── ลบล็อตกลั่นซ้ำทั้งก้อน — ค้นล็อตพ่วงกิจการ
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_delete_redistill_lot(text);
create or replace function fn_delete_redistill_lot(p_entity text, p_lot_no text)
returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_mats int; v_runs int; v_dilu int; v_lot int;
begin
  perform entity_guard(p_entity, 'prod.write');
  delete from log_material
   where entity_id = p_entity and trans_type = 'จ่าย'
     and doc_ref in (select p_lot_no || ' รอบ ' || round_no
                       from log_redistill_round where entity_id = p_entity and lot_no = p_lot_no);
  get diagnostics v_mats = row_count;

  delete from log_distill_run where entity_id = p_entity and batch = p_lot_no and is_redistill;
  get diagnostics v_runs = row_count;

  delete from log_dilute where entity_id = p_entity and redistill_lot = p_lot_no;
  get diagnostics v_dilu = row_count;

  delete from log_redistill where entity_id = p_entity and lot_no = p_lot_no;   -- รอบถูกลบตาม (on delete cascade)
  get diagnostics v_lot = row_count;
  if v_lot = 0 then
    return jsonb_build_object('ok', false, 'error', 'ไม่พบล็อต "'||p_lot_no||'"');
  end if;

  return jsonb_build_object('ok', true, 'materials', v_mats,
                            'runs', v_runs, 'dilutes', v_dilu);
end $fn$;
revoke execute on function fn_delete_redistill_lot(text, text) from public, anon;
grant execute on function fn_delete_redistill_lot(text, text) to authenticated, service_role;

-- ── บันทึกรอบกลั่นซ้ำ — คีย์รอบ (tenant, entity, lot, round)
--    ยกจาก 20260907000062_redistill_note_sync.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_save_redistill_round(text, int, text, date, date, numeric, numeric, numeric, numeric, text, jsonb, text);
create or replace function fn_save_redistill_round(
  p_entity text,
  p_lot_no text, p_round_no int, p_doc_ref text,
  p_soak_date date, p_distill_date date,
  p_start_vol numeric, p_start_abv numeric,
  p_end_vol numeric, p_end_abv numeric,
  p_note text default null,
  p_materials jsonb default '[]'::jsonb,
  p_draw_note text default null            -- ★ D94/0062 — หมายเหตุแถว "ยกไปปรุง" ที่คิดใหม่แล้ว
) returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_lot log_redistill%rowtype;
  it jsonb;
  v_mats int := 0;
begin
  perform entity_guard(p_entity, 'prod.write');
  select * into v_lot from log_redistill where entity_id = p_entity and lot_no = p_lot_no;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ไม่พบล็อต "'||p_lot_no||'"');
  end if;
  if v_lot.dilute_date is not null then
    return jsonb_build_object('ok', false, 'error',
      'ล็อต "'||p_lot_no||'" ปิดไปแล้ว — กดถอนการปิดล็อตก่อนถึงจะแก้รอบได้');
  end if;
  if p_doc_ref is distinct from (p_lot_no || ' รอบ ' || p_round_no) then
    return jsonb_build_object('ok', false, 'error', 'เลขอ้างอิงวัตถุดิบไม่ถูกต้อง');
  end if;
  if jsonb_array_length(p_materials) > 0 and p_soak_date is null then
    return jsonb_build_object('ok', false, 'error',
      'ใส่สมุนไพรแล้วต้องระบุวันเริ่มแช่ (วันที่ตัดวัตถุดิบเข้าบัญชี ภส.๐๗-๐๑/๑)');
  end if;

  insert into log_redistill_round(entity_id, lot_no, round_no, soak_date, distill_date,
                                  start_vol, start_abv, end_vol, end_abv, note)
  values (p_entity, p_lot_no, p_round_no, p_soak_date, p_distill_date,
          p_start_vol, p_start_abv, p_end_vol, p_end_abv, p_note)
  on conflict (tenant_id, entity_id, lot_no, round_no) do update
    set soak_date = excluded.soak_date, distill_date = excluded.distill_date,
        start_vol = excluded.start_vol, start_abv = excluded.start_abv,
        end_vol   = excluded.end_vol,   end_abv   = excluded.end_abv,
        note      = excluded.note;

  -- เขียนทับรายการสมุนไพรของรอบนี้ทั้งชุด (ลบแล้วใส่ใหม่ = แก้รายการแล้วไม่มีเศษค้าง)
  delete from log_material where entity_id = p_entity and doc_ref = p_doc_ref and trans_type = 'จ่าย';
  for it in select value from jsonb_array_elements(p_materials) loop
    if (it->>'material_id') is not null and (it->>'amount') is not null then
      insert into log_material(entity_id, doc_date, trans_type, material_id, amount, doc_ref, note)
      values (p_entity, p_soak_date, 'จ่าย', it->>'material_id', (it->>'amount')::numeric,
              p_doc_ref, 'แช่เพื่อกลั่นซ้ำ (อัตโนมัติ)');
      v_mats := v_mats + 1;
    end if;
  end loop;

  -- ★ หมายเหตุบนฟอร์มต้องตามทันทันที (แช่แล้วต้องขึ้นว่าแช่)
  if p_draw_note is not null then
    update log_dilute set note = p_draw_note
      where entity_id = p_entity and redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';
  end if;

  return jsonb_build_object('ok', true, 'lot_no', p_lot_no,
                            'round_no', p_round_no, 'materials', v_mats);
end $fn$;
revoke execute on function fn_save_redistill_round(text, text, int, text, date, date, numeric, numeric, numeric, numeric, text, jsonb, text) from public, anon;
grant execute on function fn_save_redistill_round(text, text, int, text, date, date, numeric, numeric, numeric, numeric, text, jsonb, text) to authenticated, service_role;

-- ── ลบรอบกลั่นซ้ำ — ค้นพ่วงกิจการ
--    ยกจาก 20260907000062_redistill_note_sync.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_delete_redistill_round(text, int, text, text);
create or replace function fn_delete_redistill_round(
  p_entity text,
  p_lot_no text, p_round_no int, p_doc_ref text, p_draw_note text default null
) returns jsonb
language plpgsql set search_path = public as $fn$
declare
  v_lot log_redistill%rowtype;
  v_n int;
begin
  perform entity_guard(p_entity, 'prod.write');
  select * into v_lot from log_redistill where entity_id = p_entity and lot_no = p_lot_no;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ไม่พบล็อต "'||p_lot_no||'"');
  end if;
  if v_lot.dilute_date is not null then
    return jsonb_build_object('ok', false, 'error',
      'ล็อต "'||p_lot_no||'" ปิดไปแล้ว — กดถอนการปิดล็อตก่อน');
  end if;
  if p_doc_ref is distinct from (p_lot_no || ' รอบ ' || p_round_no) then
    return jsonb_build_object('ok', false, 'error', 'เลขอ้างอิงวัตถุดิบไม่ถูกต้อง');
  end if;

  delete from log_material where entity_id = p_entity and doc_ref = p_doc_ref and trans_type = 'จ่าย';
  delete from log_redistill_round where entity_id = p_entity and lot_no = p_lot_no and round_no = p_round_no;
  get diagnostics v_n = row_count;
  -- 🚨 D93 — ลบไม่โดนอะไรเลยต้องตอบ error ไม่ใช่ ok (ผู้ใช้จะนึกว่าลบสำเร็จ)
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error',
      'ไม่พบรอบที่ '||p_round_no||' ของล็อต "'||p_lot_no||'"');
  end if;

  -- ★ ลบรอบที่แช่อยู่รอบเดียวออก = ล็อตนี้ไม่มีการแช่แล้ว หมายเหตุต้องกลับด้วย
  if p_draw_note is not null then
    update log_dilute set note = p_draw_note
      where entity_id = p_entity and redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';
  end if;

  return jsonb_build_object('ok', true);
end $fn$;
revoke execute on function fn_delete_redistill_round(text, text, int, text, text) from public, anon;
grant execute on function fn_delete_redistill_round(text, text, int, text, text) to authenticated, service_role;

-- ── รับวัตถุดิบจากบิลบัญชี — คลังของกิจการเดียวกับบิล + ต้องเป็นกิจการที่เลือกอยู่
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_receive_material(
  p_idempotency_key text, p_date date, p_doc_ref text, p_note text, p_items jsonb,
  -- ★ 0116: กิจการของบิล — ต้องระบุ (เลิกตกไปกิจการหลัก) และต้องตรงกับกิจการที่เลือกอยู่บนแถบบน
  p_entity text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  it jsonb;
  mid text;
  n int := 0;
  v_tenant uuid := my_tenant();
  v_entity text := nullif(trim(coalesce(p_entity, '')), '');
  v_name text;
begin
  if not has_cap('acct.write') then
    raise exception 'ไม่มีสิทธิ์บันทึกรับวัตถุดิบ';
  end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if v_entity is null then raise exception 'ไม่รู้ว่าจะรับวัตถุดิบเข้ากิจการไหน'; end if;
  -- ★ 0116 (ทาง Y เฟส 2): คลังวัตถุดิบแยกต่อกิจการ — บิลกิจการ A เข้าคลังของ A เท่านั้น
  --   และต้องเป็นกิจการที่เลือกอยู่ (ข้อความเฉพาะเรื่องก่อนด่านกลาง: ผู้ใช้อยู่หน้าบัญชี ไม่ใช่แท็บค้าง)
  --   fn_save_transaction จับ error นี้เป็นคำเตือน — บิลยังบันทึกได้ แค่ไม่รับวัตถุดิบ
  if v_entity is distinct from my_current_entity() then
    raise exception 'บิลลงกิจการ % แต่แถบบนเลือกกิจการ % อยู่ — วัตถุดิบเข้าคลังของกิจการเดียวกับบิลเท่านั้น: สลับแถบบนเป็น % แล้วบันทึกรับวัตถุดิบในแอปผลิต',
      v_entity, coalesce(my_current_entity(), '(ไม่มี)'), v_entity;
  end if;
  perform entity_guard(v_entity, 'acct.write');

  begin
    insert into integration_log(tenant_id, action, idempotency_key, status, payload)
    values (v_tenant, 'RECEIVE_MATERIAL', p_idempotency_key, 'ok', p_items);
  exception when unique_violation then
    return jsonb_build_object('duplicate', true);
  end;

  for it in select value from jsonb_array_elements(p_items) loop
    v_name := nullif(trim(coalesce(it ->> 'material_name', '')), '');
    if v_name is not null and (it ->> 'amount') is not null then
      -- match ด้วยชื่อเป๊ะ (trim) เหมือนเดิม — ห้าม fuzzy · จำกัดใน tenant + กิจการของบิล
      select material_id into mid from materials
        where tenant_id = v_tenant and entity_id = v_entity and trim(name) = v_name
        limit 1;
      if mid is null then
        -- อยู่คนละกิจการ = คนละเรื่องกับสะกดผิด ต้องบอกให้ต่างกัน ไม่งั้นผู้ใช้ไล่หาผิดทาง
        if exists (select 1 from materials where tenant_id = v_tenant and trim(name) = v_name) then
          raise exception 'วัตถุดิบ ''%'' มีอยู่ แต่คนละกิจการกับบิล (บิลลงกิจการ %)', v_name, v_entity;
        end if;
        raise exception 'ไม่พบชื่อวัตถุดิบ ''%'' กรุณาตรวจการสะกด', v_name;
      end if;
      insert into log_material(tenant_id, entity_id, doc_date, trans_type, material_id, amount, doc_ref, note)
      values (v_tenant, v_entity, coalesce(p_date, (now() at time zone 'Asia/Bangkok')::date), 'รับ', mid,   -- ★ 0114 R3
              (it ->> 'amount')::numeric, p_doc_ref, coalesce(p_note, 'รับจากระบบจัดซื้อ'));
      n := n + 1;
    end if;
  end loop;

  return jsonb_build_object('duplicate', false, 'count', n);
end $$;

-- ── ตัดสต็อกขาย (API เดิม) — ต้องระบุกิจการ
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
drop function if exists fn_sell_product(text, date, text, text, jsonb);
create or replace function fn_sell_product(
  p_entity text,
  p_idempotency_key text, p_date date, p_trans_type text, p_note text, p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; v_tenant uuid := my_tenant();
begin
  if not has_cap('sales.write') then
    raise exception 'ไม่มีสิทธิ์ตัดสต็อกขาย';
  end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  perform entity_guard(p_entity, 'sales.write');

  begin
    insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
    values (v_tenant, 'SELL_PRODUCT', p_idempotency_key, 'ok', 'ตัดสต็อกขาย', p_items);
  exception when unique_violation then
    return jsonb_build_object('duplicate', true,
      'message', 'ข้ามบันทึกซ้ำ: '||coalesce(p_idempotency_key,''));
  end;

  for it in select value from jsonb_array_elements(p_items) loop
    if (it->>'product_id') is not null and (it->>'amount') is not null then
      insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note)
      values (v_tenant, p_entity, coalesce(p_date, (now() at time zone 'Asia/Bangkok')::date), coalesce(p_trans_type, 'จ่าย'),   -- ★ 0114 R3
              it->>'product_id', (it->>'amount')::numeric, p_note);
      n := n + 1;
    end if;
  end loop;

  return jsonb_build_object('duplicate', false, 'count', n);
end $$;
revoke execute on function fn_sell_product(text, text, date, text, text, jsonb) from public, anon;
grant execute on function fn_sell_product(text, text, date, text, text, jsonb) to authenticated, service_role;

-- ── ปิดเดือนสรรพสามิต — กิจการที่เลือกอยู่
--    ยกจาก 20260901000058_excise_month_close.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_excise_close_month(p_entity text, p_month text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_id bigint;
begin
  if not has_cap('prod.config') then raise exception 'ไม่มีสิทธิ์ปิดเดือนสรรพสามิต'; end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'รูปแบบเดือนต้องเป็น yyyy-MM'; end if;
  -- ★ 0116: ด่านกลาง (ใน tenant + ในสิทธิ์ + เป็นกิจการที่เลือกอยู่) แทนการเช็คกิจการ/สิทธิ์เองเดิม
  perform entity_guard(p_entity, 'prod.config');

  begin
    insert into excise_month_close(tenant_id, entity_id, month, closed_by, note, totals)
    values (v_tenant, p_entity, p_month, auth.uid(), nullif(p_note, ''),
            fn_excise_month_totals(p_entity, p_month))
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'เดือน ' || p_month || ' ปิดไปแล้ว');
  end;

  return jsonb_build_object('ok', true, 'id', v_id);
end $fn$;

-- ── ถอนปิดเดือนสรรพสามิต — กิจการที่เลือกอยู่
--    ยกจาก 20260901000059_recompute_direction.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_excise_reopen_month(p_entity text, p_month text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_n int; v_rc jsonb;
begin
  if not has_cap('prod.config') then raise exception 'ไม่มีสิทธิ์ถอนปิดเดือนสรรพสามิต'; end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  -- ★ 0116: ด่านกลาง (ใน tenant + ในสิทธิ์ + เป็นกิจการที่เลือกอยู่) แทนการเช็คกิจการ/สิทธิ์เองเดิม
  perform entity_guard(p_entity, 'prod.config');

  update excise_month_close
     set reopened_at = now(), reopened_by = auth.uid(), reopen_note = nullif(p_note, '')
   where tenant_id = v_tenant and entity_id = p_entity
     and month = p_month and reopened_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'เดือน ' || p_month || ' ยังไม่ได้ปิด');
  end if;

  v_rc := fn_excise_recompute_hidden(p_entity, p_month, false);
  return jsonb_build_object('ok', true,
    'changed', (v_rc ->> 'changed')::int,
    'to_hide', (v_rc ->> 'to_hide')::int,
    'to_show', (v_rc ->> 'to_show')::int);
end $fn$;

-- ── ผลรวมข้อมูลขาเข้าฟอร์มรายเดือน — ด่านกิจการ (เดิมรับกิจการใดก็ได้ใน tenant)
--    ยกจาก 20260901000058_excise_month_close.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_excise_month_totals(p_entity text, p_month text)
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_from date; v_to date;
begin
  if not has_cap('prod.read') then raise exception 'ไม่มีสิทธิ์อ่านข้อมูลฝ่ายผลิต'; end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'รูปแบบเดือนต้องเป็น yyyy-MM'; end if;
  perform entity_guard(p_entity, 'prod.read');

  v_from := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_to   := (v_from + interval '1 month')::date;

  return jsonb_build_object(
    'product', (
      select coalesce(jsonb_object_agg(product_id, jsonb_build_object('in', i, 'out', o)), '{}'::jsonb)
      from (
        select product_id,
               sum(case when trans_type = 'รับ' then amount else 0 end) as i,
               sum(case when trans_type <> 'รับ' then amount else 0 end) as o
        from log_product
        where tenant_id = v_tenant and entity_id = p_entity and not excise_hidden
          and doc_date >= v_from and doc_date < v_to
        group by product_id
      ) x
    ),
    'material', (
      select coalesce(jsonb_object_agg(material_id, jsonb_build_object('in', i, 'out', o)), '{}'::jsonb)
      from (
        select material_id,
               sum(case when trans_type = 'รับ' then amount else 0 end) as i,
               sum(case when trans_type <> 'รับ' then amount else 0 end) as o
        from log_material
        where tenant_id = v_tenant and entity_id = p_entity
          and doc_date >= v_from and doc_date < v_to
        group by material_id
      ) x
    ),
    'distill', (
      select coalesce(jsonb_object_agg(product_name, jsonb_build_object('n', n, 'vol', vol)), '{}'::jsonb)
      from (
        select product_name, count(*) as n, sum(coalesce(vol, 0)) as vol
        from log_distill
        where tenant_id = v_tenant and entity_id = p_entity
          and distill_date >= v_from and distill_date < v_to
        group by product_name
      ) x
    ),
    'draw', (
      select coalesce(jsonb_object_agg(product_name, jsonb_build_object('n', n, 'vol', vol)), '{}'::jsonb)
      from (
        select product_name, count(*) as n, sum(coalesce(final_vol, vol, 0)) as vol
        from log_ferment_draw
        where tenant_id = v_tenant and entity_id = p_entity
          and draw_date >= v_from and draw_date < v_to
        group by product_name
      ) x
    )
  );
end $fn$;

-- ── คำนวณการซ่อนคู่ จ่าย/รับ ใหม่ — ด่านกิจการ + แก้เฉพาะแถวของกิจการนั้น
--    ยกจาก 20260901000059_recompute_direction.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_excise_recompute_hidden(p_entity text, p_month text, p_dry boolean)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  r record; v_want boolean; v_changed int := 0; v_n int;
  -- D91b — แยกตามทิศทาง: จะซ่อนเพิ่ม กี่คู่ · จะเอากลับมาแสดง กี่คู่
  v_to_hide int := 0; v_to_show int := 0;
begin
  if p_dry then
    if not has_cap('prod.read') then raise exception 'ไม่มีสิทธิ์อ่านข้อมูลฝ่ายผลิต'; end if;
  else
    if not has_cap('prod.config') then raise exception 'ไม่มีสิทธิ์แก้การซ่อนแถวบนฟอร์ม ภส.'; end if;
  end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'รูปแบบเดือนต้องเป็น yyyy-MM'; end if;
  perform entity_guard(p_entity, case when p_dry then 'prod.read' else 'prod.config' end);

  for r in
    select distinct lp.ref_no as ref
    from log_product lp
    join sales_orders so
      on so.tenant_id = lp.tenant_id
     and coalesce(so.order_no, so.qu_no) = lp.ref_no
    where lp.tenant_id = v_tenant and lp.entity_id = p_entity
      and lp.ref_no is not null
      and to_char(lp.doc_date, 'YYYY-MM') = p_month
      and so.status = 'ยกเลิก'
  loop
    v_want := fn_excise_months_open(v_tenant, p_entity, r.ref);
    if p_dry then
      select count(*) into v_n from log_product
        where tenant_id = v_tenant and entity_id = p_entity and ref_no = r.ref and excise_hidden is distinct from v_want;
    else
      update log_product set excise_hidden = v_want
        where tenant_id = v_tenant and entity_id = p_entity and ref_no = r.ref and excise_hidden is distinct from v_want;
      get diagnostics v_n = row_count;
    end if;
    if v_n > 0 then
      v_changed := v_changed + 1;
      if v_want then v_to_hide := v_to_hide + 1; else v_to_show := v_to_show + 1; end if;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'changed', v_changed,
                            'to_hide', v_to_hide, 'to_show', v_to_show, 'dry', p_dry);
end $fn$;

-- ── เดือนนี้ปิดอยู่ไหม — ด่านกิจการ (ผู้เรียกในแอป: fn_close_redistill_lot ที่ผ่านด่านเดียวกันมาแล้ว)
--    ยกจาก 20260907000061_redistill.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_excise_month_closed(p_entity text, p_month text)
returns boolean
language plpgsql stable security definer set search_path = public as $fn$
begin
  perform entity_guard(p_entity, 'prod.read');
  return exists (
    select 1 from excise_month_close
    where tenant_id = my_tenant() and entity_id = p_entity
      and month = p_month and reopened_at is null
  );
end $fn$;

-- ── กิจการเจ้าของรูปแบบเลข — prod_* ใช้กิจการที่ส่งมา
--    ยกจาก 20260928000077_doc_numbering_phase2.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_doc_entity_for(p_tenant uuid, p_type text, p_entity text)
returns text language sql stable set search_path = public as $$
  select case
    when left(p_type, 6) = 'sales_' then coalesce(
      (select nullif(value, '') from app_settings where tenant_id = p_tenant and kind = 'sales_doc_entity' limit 1),
      (select nullif(value, '') from app_settings where tenant_id = p_tenant and kind = 'sales_revenue_entity' limit 1),
      (select entity_id from entities where tenant_id = p_tenant and is_default limit 1),
      (select entity_id from entities where tenant_id = p_tenant order by entity_id limit 1))
    -- ★ 0116 (ทาง Y Q5): batch/ล็อตนับแยกต่อกิจการ ⇒ prod_* ใช้กิจการที่ส่งมา (ตก else ข้างล่าง)
    --   เดิมบังคับกิจการหลักเสมอ ⇒ รูปแบบ/ตัวนับเดิมอยู่ใต้กิจการหลักอยู่แล้ว เลขของกิจการหลักไม่สะดุด
    else nullif(p_entity, '') end;
$$;

-- ── ด่านออกเลข — prod_* ต้องเป็นกิจการที่เลือกอยู่
--    ยกจาก 20260928000077_doc_numbering_phase2.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_doc_issue_guard(p_type text, p_entity text) returns void
language plpgsql stable set search_path = public as $$
begin
  if fn_doc_default(p_type) is null then
    raise exception 'ไม่รู้จักชนิดเอกสาร %', coalesce(p_type, '(ว่าง)');
  end if;
  if left(p_type, 6) = 'sales_' then
    if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารขาย'; end if;
  elsif left(p_type, 4) = 'bar_' then
    perform bar_guard(p_entity, 'bar.write');   -- ตรวจทั้ง cap และสิทธิ์เข้าถึงกิจการ
  elsif p_type = 'acct_wht' then
    -- ใบคู่ค้า (บัญชี) และใบพนักงาน (เงินเดือน) ใช้เลขชุดเดียวกัน (D69)
    if not (has_cap('acct.write') or has_cap('pay.write')) then
      raise exception 'ไม่มีสิทธิ์ออกเลขหนังสือรับรอง 50 ทวิ';
    end if;
  elsif left(p_type, 5) = 'prod_' then
    if not has_cap('prod.write') then raise exception 'ไม่มีสิทธิ์ออกเลข batch/ล็อต'; end if;
    -- ★ 0116 (ทาง Y Q5): เลขนับต่อกิจการ ⇒ ต้องระบุกิจการของจอ และต้องตรงกับที่เลือกอยู่
    perform entity_guard(p_entity, 'prod.write');
  end if;
end $$;

-- ── เลขที่ใช้ไปแล้ว — batch/ล็อตเฉพาะกิจการเดียว
--    ยกจาก 20261105000106_sales_credit_note.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116
create or replace function fn_doc_nos(p_tenant uuid, p_type text, p_entity text)
returns setof text language sql stable set search_path = public as $$
  select x from (
    select unnest(array[qu_no, order_no, inv_no, dep_inv_no, tax_no1, tax_no2, rcpt_no1, rcpt_no2]) as x
      from sales_orders where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    -- ★ D145 — ใบเสร็จรายงวดเก็บเลขที่แถวการรับเงิน · ใบแจ้งหนี้รายงวดเก็บที่แผนงวด
    select doc_no from sales_payments where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    -- ★ D159 — ใบลดหนี้ (เลขชุดของตัวเอง แต่กันเลขซ้ำร่วมกับเอกสารขายทุกใบเหมือนชุดอื่น)
    select cn_no from sales_credit_notes where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    select inv_no from sales_installments where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    select sale_no from bar_sale where p_type = 'bar_bill' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select rcpt_no from bar_sale where p_type = 'bar_rcpt' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select doc_no from wht_certificates where p_type = 'acct_wht' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_ferment where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_distill where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_ferment_draw where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select lot_no from log_redistill where p_type = 'prod_lot' and tenant_id = p_tenant and entity_id = p_entity
  ) s where x is not null;
$$;

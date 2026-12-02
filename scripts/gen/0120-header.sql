-- ============================================================================
-- 0120 ทาง Y เฟส 4 — บาร์ทำตาม "กิจการที่เลือกอยู่" (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 3 · 4 · 6 · 9 · 11 · D191)
--
-- 🔧 ไฟล์นี้สร้างด้วย `node scripts/gen-0120.mjs` (ส่วน E ยกฟังก์ชันด้วยสคริปต์ + diff · D79/D85)
--    ส่วน 0-D (DDL) อยู่ที่ scripts/gen/0120-header.sql — แก้ที่นั่นแล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ:
--   0. ด่านก่อนลง (ล้มทั้งไฟล์ถ้าข้อมูลเดิมไม่ตรงสมมติฐาน — ไม่ลงครึ่งทาง)
--   A. ค่าตั้ง bar_* 12 ตัวเป็น "ต่อกิจการ" — 🚨 ย้ายค่าเดิม (ค่ากลางของ tenant) ไปผูกกิจการตาม bar_entity เดิม
--      (DB เจ้าของ = EID02 · สเปกส่วนที่ 11) ไม่ทิ้งเป็นค่ากลาง — ไม่งั้นวันที่อีกกิจการเปิดบาร์
--      จะได้พร้อมเพย์/บัญชีรับเงินของบาร์เดิมไปใช้ = เงินเข้าผิดบริษัท
--      ยุบ bar_entity (Q9 — kind คงไว้ใน CHECK · แถวเก่าไม่มีใครอ่าน แบบ sales_doc_entity D190)
--   B. ตารางบาร์ทุกตัว drop default ของ entity_id (ตั้งแต่ 0064 ไม่มีอยู่แล้ว — ประกาศซ้ำให้เทสอ่านซอร์สล็อกได้)
--   C. RLS ใหม่ทั้งชุด `entity_id = (select my_current_entity())` คง cap เดิมของแต่ละ policy ทุกตัว
--      (drop policy เดิมทั้งหมดจาก pg_policies ก่อน · D85)
--   D. fn_bar_data_entities() — ป้าย "บาร์อยู่กิจการอื่น — สลับไป?" (RLS ซ่อนแถวของกิจการอื่น
--      หน้าบาร์จึงรู้เองไม่ได้ว่ากิจการไหนมีบาร์)
--   E. bar_guard เรียก entity_guard (กิจการของจอ = กิจการที่เลือกอยู่) ⇒ definer บาร์ ~30 ตัวได้ด่านใหม่ทั้งหมด
--      โดยไม่เปลี่ยนลายเซ็น (ทุกตัวรับ p_entity อยู่แล้ว — ไม่ต้อง drop+create) ·
--      2 ตัวที่อ่านค่าตั้งบาร์เอง (ปัดเศษ · บัญชีเงินสด) อ่านของกิจการนั้น
--
-- ⚠️ ข้อมูลเดิม: บาร์ทุกแถวของแต่ละ tenant อยู่กิจการเดียว = bar_entity (ตรวจแล้ว 2026-11-27 + ด่านข้อ 0)
--    ⇒ ไม่ย้ายแถวบาร์แม้แต่แถวเดียว · แค่ย้ายค่าตั้ง
-- 🚫 ไม่แตะสูตรเงิน/ต้นทุน/VAT ใด ๆ — เปลี่ยนแค่ "แถวไหนเห็น" + "ค่าตั้งของกิจการไหน"
-- ★ ไม่มีตารางใหม่ (D118 ไม่เกี่ยว) · definer ใหม่ 1 ตัว: revoke public/anon + grant authenticated (D99)
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- 0. ด่านก่อนลง — ข้อมูลเดิมต้องตรงสมมติฐาน ไม่งั้นหยุดทั้งไฟล์พร้อมบอกเหตุ
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare
  r record;
  t text;
  v_n bigint;
  tables text[] := array[
    'bar_category','bar_item','bar_customer','bar_menu','bar_recipe','bar_customer_fav',
    'bar_house_slot','bar_recipe_slot','bar_garnish','bar_recipe_garnish',
    'bar_lab_category','bar_lab_recipe','bar_lab_use','bar_lab_use_line',
    'bar_prep','bar_prep_input','bar_prep_batch','bar_prep_batch_line',
    'bar_receive','bar_sale','bar_sale_item','bar_move','bar_post'];
begin
  -- ★ ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-* · ลบทิ้งทั้งก้อนอยู่แล้ว) — ไม่ให้ขยะขวาง migration จริง
  -- 0.1 bar_entity ที่ตั้งไว้ต้องเป็นกิจการที่มีอยู่จริงใน tenant นั้น (ไม่งั้นย้ายค่าตั้งไปผูกไม่ได้)
  for r in
    select s.tenant_id, s.value from app_settings s
     where s.kind = 'bar_entity' and coalesce(trim(s.value), '') <> ''
       and not exists (select 1 from entities e where e.tenant_id = s.tenant_id and e.entity_id = trim(s.value))
       and not exists (select 1 from tenants tt where tt.id = s.tenant_id and tt.slug like 'zz-test-%')
  loop
    raise exception 'หยุด 0120: tenant % ตั้ง bar_entity = % ซึ่งไม่มีกิจการนี้ — ต้องตรวจก่อน', r.tenant_id, r.value;
  end loop;

  -- 0.2 bar_entity ต้องมีแถวเดียวต่อ tenant (ค่าตั้งแบบค่าเดียว — มี 2 แถว = ไม่รู้จะผูกค่าตั้งกับกิจการไหน)
  for r in
    select tenant_id, count(*) as n from app_settings
     where kind = 'bar_entity' and coalesce(trim(value), '') <> ''
       and not exists (select 1 from tenants tt where tt.id = app_settings.tenant_id and tt.slug like 'zz-test-%')
     group by tenant_id having count(*) > 1
  loop
    raise exception 'หยุด 0120: tenant % มี bar_entity % แถว — ต้องตรวจก่อน', r.tenant_id, r.n;
  end loop;

  -- 0.3 ข้อมูลบาร์ทุกแถวต้องอยู่กิจการ = bar_entity (สเปกส่วนที่ 11) — มีแถวนอก bar_entity
  --     หรือมีแถวบาร์แต่ไม่ได้ตั้ง bar_entity = หลังยุบแล้วจะไม่รู้ว่าบาร์ของ tenant นั้นอยู่ไหน ⇒ ถามผู้ใช้ก่อน
  foreach t in array tables loop
    execute format($f$
      select count(*) from %I x
       where x.entity_id is distinct from (
         select nullif(trim(s.value), '') from app_settings s
          where s.tenant_id = x.tenant_id and s.kind = 'bar_entity' limit 1)
         and not exists (select 1 from tenants tt where tt.id = x.tenant_id and tt.slug like 'zz-test-%%')
    $f$, t) into v_n;
    if v_n > 0 then
      raise exception 'หยุด 0120: % มี % แถวที่ไม่ได้อยู่กิจการตาม bar_entity — บาร์ของ tenant นั้นอยู่หลายกิจการ/ไม่ได้ตั้งกิจการ ต้องตัดสินกับผู้ใช้ก่อน',
        t, v_n;
    end if;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════════
-- A. ค่าตั้งบาร์ต่อกิจการ (สเปกส่วนที่ 6 + 11)
-- ════════════════════════════════════════════════════════════════════════════

-- A0. ปลด CHECK เดิมของ 0118 ก่อน — มันบังคับให้ kind นอกลิสต์ขาย (รวม bar_*) ต้องเป็นค่ากลาง
--     ⇒ ถ้าย้ายค่าตั้งบาร์ไปผูกกิจการก่อนปลด จะล้มทั้งไฟล์ (เจอจริงตอนลงครั้งแรก — 23514)
--     ★ อยู่ในทรานแซกชันเดียวกับ A2 ที่ใส่ CHECK ใหม่ ⇒ ไม่มีช่วงที่ DB ไม่มีด่าน
alter table app_settings drop constraint if exists app_settings_entity_scope_check;

-- A1. 🚨 ค่าตั้ง bar_* เดิม (ค่ากลาง) → ผูกกิจการของบาร์เดิม (bar_entity) · ไม่ได้ตั้ง bar_entity ⇒ กิจการหลัก
--     (tenant ที่ไม่ได้ตั้ง bar_entity ยังไม่เคยมีข้อมูลบาร์ — ด่าน 0.3 ยืนยัน — ค่าตั้งที่เหลือค้างจึงไปอยู่กิจการหลัก)
update app_settings s
   set entity_id = coalesce(
     (select nullif(trim(b.value), '') from app_settings b
       where b.tenant_id = s.tenant_id and b.kind = 'bar_entity' limit 1),
     (select e.entity_id from entities e where e.tenant_id = s.tenant_id and e.is_default limit 1),
     (select e.entity_id from entities e where e.tenant_id = s.tenant_id order by e.entity_id limit 1))
 where s.kind in ('bar_revenue_account', 'bar_cash_account', 'bar_income_cat',
                  'bar_promptpay_type', 'bar_promptpay_id', 'bar_channels',
                  'bar_day_start', 'bar_day_end', 'bar_round_cash', 'bar_block_negative',
                  'bar_receipt_footer', 'bar_receipt_layout')
   and s.entity_id is null;

-- A2. kind ไหนเป็น "ต่อกิจการ" — DB บังคับ (ยกรายชื่อเดิมของ 0118 มาครบ + บาร์ 12 ตัว)
--     ฝาแฝด TS: ENTITY_SETTING_KINDS (lib/shared/entitySettings.ts)
--     🔁 เฟส 5-6 (เงินเดือน · LINE) เพิ่ม kind ของตัวเองที่นี่ (drop แล้ว add ใหม่ ยกรายชื่อเดิมมาครบ)
alter table app_settings add constraint app_settings_entity_scope_check check (
  (kind in ('sales_revenue_account', 'sales_cash_account', 'pos_walkin_contact',
            'bar_revenue_account', 'bar_cash_account', 'bar_income_cat',
            'bar_promptpay_type', 'bar_promptpay_id', 'bar_channels',
            'bar_day_start', 'bar_day_end', 'bar_round_cash', 'bar_block_negative',
            'bar_receipt_footer', 'bar_receipt_layout')) = (entity_id is not null)
);

-- ════════════════════════════════════════════════════════════════════════════
-- B. เลิกค่าปริยายของ entity_id (D187) — ตารางบาร์ไม่มีค่าปริยายมาตั้งแต่ 0064 อยู่แล้ว
--    ประกาศซ้ำทุกตารางเพื่อให้แน่ใจ (กันใครเติมไว้ระหว่างทาง) — ลืมส่ง = not null ล้มดัง
-- ════════════════════════════════════════════════════════════════════════════
alter table bar_category        alter column entity_id drop default;
alter table bar_item            alter column entity_id drop default;
alter table bar_customer        alter column entity_id drop default;
alter table bar_menu            alter column entity_id drop default;
alter table bar_recipe          alter column entity_id drop default;
alter table bar_customer_fav    alter column entity_id drop default;
alter table bar_house_slot      alter column entity_id drop default;
alter table bar_recipe_slot     alter column entity_id drop default;
alter table bar_garnish         alter column entity_id drop default;
alter table bar_recipe_garnish  alter column entity_id drop default;
alter table bar_lab_category    alter column entity_id drop default;
alter table bar_lab_recipe      alter column entity_id drop default;
alter table bar_lab_use         alter column entity_id drop default;
alter table bar_lab_use_line    alter column entity_id drop default;
alter table bar_prep            alter column entity_id drop default;
alter table bar_prep_input      alter column entity_id drop default;
alter table bar_prep_batch      alter column entity_id drop default;
alter table bar_prep_batch_line alter column entity_id drop default;
alter table bar_receive         alter column entity_id drop default;
alter table bar_sale            alter column entity_id drop default;
alter table bar_sale_item       alter column entity_id drop default;
alter table bar_move            alter column entity_id drop default;
alter table bar_post            alter column entity_id drop default;

-- ════════════════════════════════════════════════════════════════════════════
-- C. RLS ระดับกิจการ — ล้าง policy เดิมทุกตัวของตารางบาร์ แล้วเขียนใหม่ (D85)
--    คง cap เดิมของแต่ละตัว (0064 · 0090 · 0091 · 0092 · 0093 · 0096) — เติมแค่เงื่อนไขกิจการ
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'bar_category','bar_item','bar_customer','bar_menu','bar_recipe','bar_customer_fav',
      'bar_house_slot','bar_recipe_slot','bar_garnish','bar_recipe_garnish',
      'bar_lab_category','bar_lab_recipe','bar_lab_use','bar_lab_use_line',
      'bar_prep','bar_prep_input','bar_prep_batch','bar_prep_batch_line',
      'bar_receive','bar_sale','bar_sale_item','bar_move','bar_post')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- C1. ตารางของ 0064 — อ่าน bar.read · เขียนตรงด้วย bar.write (for all)
create policy bar_category_sel on bar_category for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_category_w on bar_category for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_item_sel on bar_item for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_item_w on bar_item for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_customer_sel on bar_customer for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_customer_w on bar_customer for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_recipe_sel on bar_recipe for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_recipe_w on bar_recipe for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_customer_fav_sel on bar_customer_fav for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_customer_fav_w on bar_customer_fav for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_receive_sel on bar_receive for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_receive_w on bar_receive for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_sale_sel on bar_sale for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_sale_w on bar_sale for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_sale_item_sel on bar_sale_item for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_sale_item_w on bar_sale_item for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_move_sel on bar_move for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_move_w on bar_move for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

-- C2. เมนู (0096) — insert/update ด้วย bar.write · **ไม่มี policy delete** (ลบผ่าน fn_bar_delete_menu เท่านั้น)
create policy bar_menu_sel on bar_menu for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_menu_ins on bar_menu for insert
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));
create policy bar_menu_upd on bar_menu for update
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

-- C3. ลงบัญชี (0064) — อ่านอย่างเดียว · เขียนผ่าน RPC definer เท่านั้น
create policy bar_post_sel on bar_post for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));

-- C4. เหล้าประจำบ้าน · ชุดตกแต่ง (0090: bar.config) · สูตรที่อ้างช่อง/ชุดตกแต่ง (0090/0093: bar.write)
create policy bar_house_slot_sel on bar_house_slot for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_house_slot_w on bar_house_slot for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.config'));

create policy bar_garnish_sel on bar_garnish for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_garnish_w on bar_garnish for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.config'));

create policy bar_recipe_slot_sel on bar_recipe_slot for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_recipe_slot_w on bar_recipe_slot for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

create policy bar_recipe_garnish_sel on bar_recipe_garnish for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_recipe_garnish_w on bar_recipe_garnish for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.write'));

-- C5. ห้องทดลอง (0091) · ของทำเอง (0092) — อ่านอย่างเดียว · เขียนผ่าน RPC definer เท่านั้น
create policy bar_lab_category_sel on bar_lab_category for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_lab_recipe_sel on bar_lab_recipe for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_lab_use_sel on bar_lab_use for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_lab_use_line_sel on bar_lab_use_line for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));

create policy bar_prep_sel on bar_prep for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_prep_input_sel on bar_prep_input for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_prep_batch_sel on bar_prep_batch for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));
create policy bar_prep_batch_line_sel on bar_prep_batch_line for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('bar.read'));

-- ════════════════════════════════════════════════════════════════════════════
-- D. ป้าย "บาร์อยู่กิจการอื่น — สลับไป?" (สเปกส่วนที่ 9/11)
--    RLS ใหม่ซ่อนแถวบาร์ของกิจการอื่น ⇒ หน้าบาร์รู้เองไม่ได้ว่ากิจการไหนมีบาร์ → ถามตัวนี้
--    ★ คืนแค่ "รหัสกิจการ" ที่มีข้อมูลบาร์ ในสิทธิ์ของผู้ใช้ (my_entities · null = ทุกกิจการ) — ไม่มีข้อมูลบาร์ใด ๆ หลุด
--    ★ "มีข้อมูลบาร์" = มีเมนู · วัตถุดิบ · บิล หรือค่าตั้งบาร์ อย่างใดอย่างหนึ่ง
-- ════════════════════════════════════════════════════════════════════════════
create or replace function fn_bar_data_entities() returns text[]
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_ents text[] := my_entities();
  v_out text[];
begin
  if v_tenant is null or not has_cap('bar.read') then
    return array[]::text[];
  end if;
  select coalesce(array_agg(e.entity_id order by e.entity_id), array[]::text[]) into v_out
    from entities e
   where e.tenant_id = v_tenant
     and (v_ents is null or e.entity_id = any (v_ents))
     and (exists (select 1 from bar_menu m where m.tenant_id = v_tenant and m.entity_id = e.entity_id)
       or exists (select 1 from bar_item i where i.tenant_id = v_tenant and i.entity_id = e.entity_id)
       or exists (select 1 from bar_sale s where s.tenant_id = v_tenant and s.entity_id = e.entity_id)
       or exists (select 1 from app_settings a where a.tenant_id = v_tenant and a.entity_id = e.entity_id
                    and left(a.kind, 4) = 'bar_'));
  return v_out;
end $fn$;
revoke execute on function fn_bar_data_entities() from public, anon;
grant execute on function fn_bar_data_entities() to authenticated, service_role;
comment on function fn_bar_data_entities() is
  'D191 — รหัสกิจการ (ในสิทธิ์ผู้ใช้) ที่มีข้อมูลบาร์ · ใช้ทำป้าย "บาร์อยู่กิจการอื่น — สลับไป?" · ไม่คืนข้อมูลบาร์';

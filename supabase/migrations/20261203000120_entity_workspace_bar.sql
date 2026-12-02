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

-- ════════════════════════════════════════════════════════════════════════════
-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0120.mjs — ห้ามแก้มือ)
-- ════════════════════════════════════════════════════════════════════════════

-- ── ด่านกลางของบาร์ — เติมด่านกิจการที่เลือกอยู่ (entity_guard)
--    ยกจาก 20260912000065_bar_rpc.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0120
create or replace function bar_guard(p_entity text, p_cap text) returns uuid
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_ents text[] := my_entities();
begin
  if v_tenant is null then
    raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)';
  end if;
  if not has_cap(p_cap) then
    raise exception 'ไม่มีสิทธิ์ทำรายการนี้ในโมดูลบาร์';
  end if;
  if p_entity is null or p_entity = '' then
    -- ★ 0120 (ทาง Y Q9): เลิกค่าตั้ง bar_entity — กิจการของบาร์ = กิจการที่จอแสดงอยู่ (ส่งมาจากจอเสมอ)
    raise exception 'ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก';
  end if;
  if not exists (select 1 from entities where tenant_id = v_tenant and entity_id = p_entity) then
    raise exception 'ไม่พบกิจการ %', p_entity;
  end if;
  if v_ents is not null and array_length(v_ents, 1) > 0 and not (p_entity = any(v_ents)) then
    raise exception 'ไม่มีสิทธิ์เข้าถึงกิจการ %', p_entity;
  end if;
  -- ★ 0120 (ทาง Y เฟส 4): กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, p_cap);
  return v_tenant;
end $fn$;

-- ── ยกเลิกรายการในบิล (D96 · 0114 Y6) — ค่าตั้งปัดเศษของกิจการนี้
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0120
create or replace function fn_bar_void_line(
  p_entity text, p_sale_no text, p_line_no int, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_sale bar_sale%rowtype;
  v_item bar_sale_item%rowtype;
  v_rec record;
  v_sub numeric;
  v_cost numeric;
  -- ★ 0114 Y6
  v_disc numeric; v_after numeric; v_round numeric; v_grand numeric; v_round_cash boolean;
begin
  select * into v_sale from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no for update;
  if not found then raise exception 'ไม่พบบิล %', p_sale_no; end if;
  if v_sale.status = 'ยกเลิก' then raise exception 'บิล % ถูกยกเลิกไปแล้ว', p_sale_no; end if;

  if v_sale.rcpt_no is not null then
    raise exception 'บิลนี้ออกใบเสร็จเลขที่ % ไปแล้ว แก้รายการไม่ได้ — ต้องยกเลิกทั้งบิลแล้วออกใหม่', v_sale.rcpt_no;
  end if;
  if v_sale.business_date is not null and exists (
    select 1 from bar_post
     where tenant_id = v_tenant and entity_id = p_entity
       and post_date = v_sale.business_date and status = 'ปกติ'
  ) then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ต้องถอนบัญชีวันนั้นก่อนจึงจะแก้รายการได้',
                    to_char(v_sale.business_date, 'DD/MM/YYYY');
  end if;

  select * into v_item from bar_sale_item
   where tenant_id = v_tenant and entity_id = p_entity
     and sale_no = p_sale_no and line_no = p_line_no for update;
  if not found then raise exception 'ไม่พบรายการที่ % ในบิล %', p_line_no, p_sale_no; end if;
  if v_item.voided_at is not null then raise exception 'รายการนี้ถูกยกเลิกไปแล้ว'; end if;

  update bar_sale_item set voided_at = now(), void_reason = p_reason
   where tenant_id = v_tenant and entity_id = p_entity
     and sale_no = p_sale_no and line_no = p_line_no;

  -- คืนสต็อก — D127: บรรทัดตั้งแต่ 0090 คืน **ตามที่ตัดไปจริง** (bar_move ของบรรทัดนี้)
  --   ไม่ใช่ตามสูตร/ขวดของช่องปัจจุบัน — เปลี่ยนขวด House Gin แล้วยกเลิกบิลเก่า ต้องคืนเข้าขวดเดิม
  if v_item.moves_linked then
    for v_rec in
      select m.item_id, -sum(m.delta) as amt
        from bar_move m
       where m.tenant_id = v_tenant and m.entity_id = p_entity
         and m.ref_no = p_sale_no and m.ref_line = p_line_no and m.reason = 'ขาย'
       group by m.item_id
    loop
      if v_rec.amt <> 0 then
        perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.amt,
                               'แก้บิล', p_sale_no, p_reason);
      end if;
    end loop;
  else
    -- บรรทัดก่อน 0090 ไม่มีร่องรอยรายบรรทัด → คืนตามสูตรของเมนูนั้นแบบเดิม (พฤติกรรมเดิมไม่ขยับ)
    for v_rec in
      select r.item_id, r.qty from bar_recipe r
       where r.tenant_id = v_tenant and r.entity_id = p_entity and r.menu_id = v_item.menu_id
    loop
      perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.qty * v_item.qty,
                             'แก้บิล', p_sale_no, p_reason);
    end loop;
  end if;

  -- 🚨 ยอดบิลต้องถูกเขียนทับใหม่จากแถวที่ยังอยู่ ไม่ใช่ปล่อยยอดเดิมค้าง
  select coalesce(sum(amount), 0), coalesce(sum(cost), 0) into v_sub, v_cost
    from bar_sale_item
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no
     and voided_at is null;

  -- ★ 0114 Y6 — เดิม: discount = least(เดิม, ยอดใหม่) · grand = … + rounding **เดิม**
  --   ⇒ ส่วนลด 10% ค้างเป็นบาทเดิม (ป้าย 10% ไม่ตรงกับบาท) · ยอดลงท้ายไม่กลมทั้งที่เปิดปัดเศษ
  --   · ยกเลิกหมดทั้งบิลเหลือ grand = rounding (เช่น 0.25)
  --   ใหม่ (ผู้ใช้ตัดสิน 2026-11-26): ลด % → คิดจากยอดใหม่ · ลดเป็นบาท → คงบาทเดิม (ไม่เกินยอด)
  --   ปัดเศษ → คิดใหม่จากค่าตั้ง bar_round_cash ปัจจุบัน (ตัวเดียวกับที่จอขายใช้) — ฝาแฝด TS: barTotals()
  v_disc := case when v_sale.discount_pct is not null
                 then round(v_sub * least(v_sale.discount_pct, 100) / 100, 2)
                 else v_sale.discount end;
  v_disc := least(greatest(coalesce(v_disc, 0), 0), v_sub);
  v_after := greatest(0, v_sub - v_disc);
  select exists (select 1 from app_settings
                  where tenant_id = v_tenant and entity_id = p_entity and kind = 'bar_round_cash' and value = '1')
    into v_round_cash;
  -- 🪤 บิลที่ยังเปิดอยู่ไม่ปัด (ยังไม่ได้ปิดบิล — fn_bar_close_sale คิดทั้งก้อนใหม่ตอนปิดเอง)
  v_round := case when v_round_cash and v_sale.status = 'ปกติ' then round(v_after) - v_after else 0 end;
  v_grand := v_after + v_round;

  update bar_sale s set
    sub_total = v_sub,
    discount = v_disc,
    rounding = v_round,
    grand_total = v_grand,
    cost_total = v_cost
  where s.tenant_id = v_tenant and s.entity_id = p_entity and s.sale_no = p_sale_no;

  -- ★ 0114 Y6: ยอดซื้อสะสมลูกค้าถอยตามส่วนที่หายไป — ไม่งั้นยกเลิกทั้งบิลทีหลัง (fn_bar_void_sale
  --   หักด้วย grand_total ใหม่) จะเหลือยอดค้างเท่ารายการที่ยกเลิกไปก่อนหน้า
  if v_sale.status = 'ปกติ' and v_sale.customer_id is not null then
    update bar_customer set spend_total = greatest(0, spend_total - (v_sale.grand_total - v_grand))
     where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_sale.customer_id;
  end if;

  return jsonb_build_object('ok', true, 'sale_no', p_sale_no, 'sub_total', v_sub);
end $fn$;

-- ── ลงบัญชียอดขายบาร์รายวัน (D116) — บัญชีเงินสดของกิจการนี้
--    ยกจาก 20261018000084_bar_cash_account.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0120
create or replace function fn_bar_post_day(
  p_entity text, p_date date, p_account text, p_category text default 'รายได้บาร์'
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_rec record;
  v_tx text;
  v_ids text[] := '{}';
  v_totals jsonb := '{}'::jsonb;
  v_sum numeric := 0;
  v_is_vat boolean;
  v_base numeric;
  v_vat numeric;
  v_docs text;
  v_cash text;
  v_acc text;
begin
  if p_date is null then raise exception 'ต้องระบุวันที่'; end if;
  if coalesce(trim(p_account), '') = '' then
    raise exception 'ยังไม่ได้ตั้งบัญชีรับเงินของบาร์ — ไปตั้งที่ ตั้งค่าบาร์';
  end if;
  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = p_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว', to_char(p_date, 'DD/MM/YYYY');
  end if;
  if not exists (select 1 from bar_sale
                  where tenant_id = v_tenant and entity_id = p_entity
                    and business_date = p_date and status = 'ปกติ') then
    raise exception 'วันที่ % ไม่มีบิลที่ปิดแล้ว ไม่มีอะไรให้ลงบัญชี', to_char(p_date, 'DD/MM/YYYY');
  end if;

  -- D116 — บัญชีเงินสดแยก (ไม่ตั้ง = ลงบัญชีหลัก p_account เหมือนเดิม)
  select nullif(trim(value), '') into v_cash
    from app_settings where tenant_id = v_tenant and entity_id = p_entity and kind = 'bar_cash_account' limit 1;

  select coalesce(is_vat, false) into v_is_vat
    from entities where tenant_id = v_tenant and entity_id = p_entity;

  for v_rec in
    select coalesce(nullif(trim(method), ''), 'ไม่ระบุ') as m,
           count(*) as bills, sum(grand_total) as total,
           min(rcpt_no) as first_doc, max(rcpt_no) as last_doc
      from bar_sale
     where tenant_id = v_tenant and entity_id = p_entity
       and business_date = p_date and status = 'ปกติ'
     group by 1 order by 1
  loop
    /**
     * ── ช่องภาษี (D96 เฟส F) ────────────────────────────────────────────────
     * 🚨 `taxReport()` ของ ภพ.30 ใช้ **`amount_after_discount` เป็นฐานก่อนภาษี**
     *    แล้วคิด 7% จากผลรวม · และ **ข้ามแถวที่ `vat_amount <= 0` ทิ้ง**
     *    ⇒ เดิมเขียนยอดรวมลงทุกช่องและไม่เซ็ต vat_amount
     *      = **ยอดขายบาร์หายจาก ภพ.30 ทั้งเดือนโดยไม่มีอะไรฟ้อง**
     * ★ ราคาหน้าบาร์รวม VAT อยู่แล้ว จึงต้อง **ถอดออก** ไม่ใช่บวกเข้า
     *   สูตรตรงกับ `lib/bar/vat.ts` (golden B11) และ base คิดด้วยการ **ลบ**
     *   เพื่อการันตี base + vat = ยอดที่รับจริงเป๊ะ
     */
    if (v_is_vat) then
      v_vat  := round(v_rec.total * 7 / 107, 2);
      v_base := round(v_rec.total - v_vat, 2);
    else
      v_vat  := 0;
      v_base := v_rec.total;
    end if;

    -- ช่วงเลขใบกำกับอย่างย่อของวันนั้น — ภพ.30 ต้องอ้างอิงเอกสารได้
    v_docs := case
                when not v_is_vat or v_rec.first_doc is null then null
                when v_rec.first_doc = v_rec.last_doc then v_rec.first_doc
                else v_rec.first_doc || ' ถึง ' || v_rec.last_doc
              end;
    v_acc := case when v_rec.m = 'เงินสด' and v_cash is not null then v_cash else p_account end;
    v_tx := 'TR-' || to_char(p_date, 'YYYYMMDD') || '-' ||
            lpad(next_serial('TR-' || to_char(p_date, 'YYYYMMDD'))::text, 4, '0');

    insert into transactions(tenant_id, tx_id, transaction_date, type, account_name, category,
                             description, base_amount, amount_after_discount, vat_amount, net_amount,
                             tax_invoice_no, tax_invoice_date, entity_id, source)
    values (v_tenant, v_tx, p_date, 'รายรับ', v_acc, p_category,
            'ยอดขายบาร์ ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || v_rec.m ||
            ' (' || v_rec.bills || ' บิล)',
            v_base, v_base, v_vat, v_rec.total,
            v_docs, case when v_docs is null then null else p_date end,
            p_entity, 'bar');

    v_ids := v_ids || v_tx;
    v_totals := v_totals || jsonb_build_object(v_rec.m,
                  jsonb_build_object('bills', v_rec.bills, 'total', v_rec.total, 'tx_id', v_tx, 'account', v_acc,
                                     'base', v_base, 'vat', v_vat, 'docs', v_docs));
    v_sum := v_sum + v_rec.total;
  end loop;

  insert into bar_post(tenant_id, entity_id, post_date, tx_ids, totals, posted_by)
  values (v_tenant, p_entity, p_date, v_ids, v_totals, auth.uid());

  return jsonb_build_object('ok', true, 'post_date', p_date, 'tx_ids', v_ids, 'total', v_sum);
end $fn$;

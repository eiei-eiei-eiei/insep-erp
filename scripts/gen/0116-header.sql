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

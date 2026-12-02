-- ============================================================================
-- 0118 ทาง Y เฟส 3 — ขายทำตาม "กิจการที่เลือกอยู่" (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 3 · 4 · 5 · 6 · D190)
--
-- 🔧 ไฟล์นี้สร้างด้วย `node scripts/gen-0118.mjs` (ส่วน E ยกฟังก์ชันด้วยสคริปต์ + diff · D79/D85)
--    ส่วน 0-D (DDL) อยู่ที่ scripts/gen/0118-header.sql — แก้ที่นั่นแล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ:
--   0. ด่านก่อนลง (ล้มทั้งไฟล์ถ้าข้อมูลเดิมไม่ตรงสมมติฐาน — ไม่ลงครึ่งทาง)
--   A. app_settings.entity_id (null = ค่ากลางทั้ง tenant) + settings_for()/setting_for()
--      ค่าตั้งขาย 3 ตัว (บัญชีรับรายได้ · บัญชีเงินสด · ลูกค้าหน้าร้าน) เป็นต่อกิจการ — ย้ายค่าเดิมไปผูกกิจการหลัก
--      ยุบ sales_doc_entity / sales_revenue_entity (Q9 — kind คงไว้ใน CHECK · แถวเก่าไม่มีใครอ่าน แบบ tax_account D124)
--   B. ตารางลูก sales_order_items / sales_payments / sales_installments เติม entity_id (backfill จากแม่)
--      + FK (tenant, entity, qu_no) ชี้แม่ — sales_credit_notes ด้วย ⇒ DB การันตีว่าลูกอยู่กิจการเดียวกับออเดอร์
--   C. ตารางขายทุกตัว **drop default** ของ entity_id (D187 · ลืมส่ง = not null ล้มดัง)
--   D. RLS ใหม่ทั้งชุด `entity_id = (select my_current_entity())` (drop policy เดิมทั้งหมดก่อน · D85)
--   E. RPC ขายทุกตัวรับ p_entity → entity_guard + ค้นออเดอร์ด้วย (tenant, entity, qu_no) ·
--      เลขขายนับต่อกิจการ + ด่าน "ตัวนำหน้าเลขขายต่อกิจการห้ามซ้ำ" (Q4 · คง PK sales_orders (tenant, qu_no))
--
-- ⚠️ ข้อมูลเดิม: ขายทุกแถวทั้ง 2 DB อยู่กิจการหลัก + sales_doc_entity = sales_revenue_entity = กิจการหลัก
--    (ตรวจแล้ว supabase/checks/2026-12-02_entity_phase3_precheck.sql) ⇒ ไม่ต้องย้ายข้อมูล
--    รูปแบบเลขขายเดิมเก็บใต้กิจการหลักอยู่แล้ว ⇒ เลขของกิจการหลักเดินต่อไม่สะดุด
-- 🚫 ไม่แตะสูตรเงิน/VAT ใด ๆ — เปลี่ยนแค่ "แถวไหนเข้า" + ใครออกเลข
-- ★ ไม่มีตารางใหม่ (D118 ไม่เกี่ยว) · ฟังก์ชันใหม่/ที่ drop+create: revoke public/anon + grant authenticated (D99)
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- 0. ด่านก่อนลง — ข้อมูลเดิมต้องตรงสมมติฐาน ไม่งั้นหยุดทั้งไฟล์พร้อมบอกเหตุ
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare r record;
begin
  -- 0.1 Q9: ยุบ "กิจการของขาย" ได้ก็ต่อเมื่อค่าที่ตั้งไว้ = กิจการหลัก (ไม่งั้นเอกสาร/รายรับเดิมอยู่ผิดกิจการหลังยุบ)
  for r in
    select s.tenant_id, s.kind, s.value
      from app_settings s
     where s.kind in ('sales_doc_entity', 'sales_revenue_entity') and coalesce(s.value, '') <> ''
       and s.value is distinct from coalesce(
         (select e.entity_id from entities e where e.tenant_id = s.tenant_id and e.is_default limit 1),
         (select e.entity_id from entities e where e.tenant_id = s.tenant_id order by e.entity_id limit 1))
  loop
    raise exception 'หยุด 0118: tenant % ตั้ง % = % ซึ่งไม่ใช่กิจการหลัก — ยุบค่านี้แล้วข้อมูลขายจะอยู่ผิดกิจการ ต้องตัดสินกับผู้ใช้ก่อน',
      r.tenant_id, r.kind, r.value;
  end loop;

  -- 0.2 ใบลดหนี้ต้องอยู่กิจการเดียวกับออเดอร์ (FK ข้อ B จะบังคับ — บอกเหตุเป็นภาษาคนก่อน)
  for r in
    select cn.tenant_id, cn.cn_no, cn.entity_id as cn_e, o.entity_id as o_e
      from sales_credit_notes cn
      join sales_orders o on o.tenant_id = cn.tenant_id and o.qu_no = cn.qu_no
     where cn.entity_id is distinct from o.entity_id
  loop
    raise exception 'หยุด 0118: ใบลดหนี้ % (tenant %) อยู่กิจการ % แต่ออเดอร์อยู่ % — ต้องตรวจก่อน',
      r.cn_no, r.tenant_id, r.cn_e, r.o_e;
  end loop;

  -- 0.3 ตัวนำหน้าเลขขายที่ตั้งไว้ต่อกิจการต้องไม่ซ้ำกันข้ามกิจการ (Q4 — แยกนับแล้วเลขจะชนกัน)
  for r in
    select a.tenant_id, a.entity_id as ea, a.doc_type as ta, b.entity_id as eb, b.doc_type as tb, a.prefix
      from doc_numbering a
      join doc_numbering b on b.tenant_id = a.tenant_id and b.entity_id > a.entity_id
                          and upper(b.prefix) = upper(a.prefix)
     where left(a.doc_type, 6) = 'sales_' and left(b.doc_type, 6) = 'sales_'
  loop
    raise exception 'หยุด 0118: tenant % ตัวนำหน้าเลขขาย "%" ซ้ำกันระหว่าง %/% กับ %/% — แก้ให้ต่างกันก่อน',
      r.tenant_id, r.prefix, r.ea, r.ta, r.eb, r.tb;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════════
-- A. ค่าตั้งต่อกิจการ (สเปกส่วนที่ 6)
-- ════════════════════════════════════════════════════════════════════════════
alter table app_settings add column if not exists entity_id text;
-- 🪤 D137: FK composite ที่มี tenant_id ห้าม on delete set null — ลบกิจการที่ยังมีค่าตั้ง = ล้มดัง ๆ
alter table app_settings drop constraint if exists app_settings_entity_fk;
alter table app_settings add constraint app_settings_entity_fk
  foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id);

-- A1. ค่าตั้งขายเดิม (ค่ากลาง) → ผูกกิจการหลัก (สเปกส่วนที่ 11 · ไม่ทิ้งเป็นค่ากลาง
--     ไม่งั้นวันที่กิจการที่ 2 เปิดขาย จะได้บัญชีรับเงินของกิจการหลักไปใช้ = เงินลงบัญชีผิดบริษัท)
update app_settings s
   set entity_id = coalesce(
     (select e.entity_id from entities e where e.tenant_id = s.tenant_id and e.is_default limit 1),
     (select e.entity_id from entities e where e.tenant_id = s.tenant_id order by e.entity_id limit 1))
 where s.kind in ('sales_revenue_account', 'sales_cash_account', 'pos_walkin_contact')
   and s.entity_id is null;

-- A2. kind ไหนเป็น "ต่อกิจการ" — DB บังคับ (ลืมส่งกิจการ = ล้มดัง · ส่งกิจการให้ค่ากลาง = ล้มดัง)
--     🔁 เฟส 4-6 (บาร์ · เงินเดือน · LINE) เพิ่ม kind ของตัวเองที่นี่ (drop แล้ว add ใหม่ ยกรายชื่อเดิมมาครบ)
alter table app_settings drop constraint if exists app_settings_entity_scope_check;
alter table app_settings add constraint app_settings_entity_scope_check check (
  (kind in ('sales_revenue_account', 'sales_cash_account', 'pos_walkin_contact')) = (entity_id is not null)
);

-- A3. unique เดิม (tenant, kind, value) → พ่วงกิจการ (ค่าเดียวกันตั้งได้ทั้งกิจการ A และ B)
--     ★ แอปไม่มีที่ไหน upsert onConflict บน app_settings (ทุกที่ลบแล้ว insert) — ตรวจแล้ว
alter table app_settings drop constraint if exists app_settings_kind_value_key;
drop index if exists app_settings_scope_kind_value;
create unique index app_settings_scope_kind_value
  on app_settings (tenant_id, coalesce(entity_id, ''), kind, value);

-- A4. RLS: เห็น/เขียนได้แค่ค่ากลาง + ค่าของกิจการที่เลือกอยู่ ("ลืมกรอง = มองไม่เห็น")
--     🚨 คงกติกาเดิมครบ: ทุกบทบาทอ่านได้ (layout ต้องใช้ brand_*) แต่โทเคน LINE เฉพาะ admin · เขียนตาม app_setting_cap
drop policy if exists app_settings_sel on app_settings;
drop policy if exists app_settings_w on app_settings;
create policy app_settings_sel on app_settings for select
  using (
    tenant_id = (select my_tenant())
    and (entity_id is null or entity_id = (select my_current_entity()))
    and (has_cap('admin') or kind not in ('line_channel_token','line_group_id'))
  );
create policy app_settings_w on app_settings for all
  using (tenant_id = (select my_tenant()) and has_cap(app_setting_cap(kind))
         and (entity_id is null or entity_id = (select my_current_entity())))
  with check (tenant_id = (select my_tenant()) and has_cap(app_setting_cap(kind))
         and (entity_id is null or entity_id = (select my_current_entity())));
comment on policy app_settings_sel on app_settings is
  'อ่านได้ทุกบทบาทใน tenant (แถบเมนูต้องใช้ brand_*) แต่โทเคน LINE อ่านได้เฉพาะ main · '
  'ค่าต่อกิจการเห็นเฉพาะของกิจการที่เลือกอยู่ (0118 ทาง Y)';

-- A5. ตัวอ่านค่าตั้งตัวเดียว: ของกิจการ → ไม่มี ⇒ ค่ากลาง (สเปกส่วนที่ 6)
--     invoker (RLS เห็นแค่ค่ากลาง + กิจการที่เลือก) ⇒ p_entity ≠ กิจการที่เลือก = ไม่เห็นของกิจการนั้นเลย
--     (แท็บค้าง — ฝั่งบันทึกโดนด่าน entity_guard อยู่แล้ว)
--     ★ kind ไหนมีแถวของกิจการ ⇒ ใช้แถวของกิจการทั้งชุด (ไม่ปนกับค่ากลาง) · ไม่มี ⇒ ค่ากลางทั้งชุด
--       (รองรับ kind ที่มีหลายแถว เช่นลิสต์หมวด — วันหน้าถ้าทำต่อกิจการ จะไม่ได้ลิสต์ 2 ชุดปนกัน)
create or replace function settings_for(p_kinds text[], p_entity text default null)
returns table (kind text, value text, entity_id text, sort int)
language sql stable set search_path = public as $$
  with ent as (select coalesce(nullif(trim(coalesce(p_entity, '')), ''), my_current_entity()) as e)
  select a.kind, a.value, a.entity_id, a.sort
    from app_settings a, ent
   where a.tenant_id = my_tenant()
     and a.kind = any (p_kinds)
     and (a.entity_id = ent.e
          or (a.entity_id is null and not exists (
                select 1 from app_settings b
                 where b.tenant_id = a.tenant_id and b.kind = a.kind and b.entity_id = ent.e)))
   order by a.kind, a.sort, a.id;
$$;
revoke execute on function settings_for(text[], text) from public, anon;
grant execute on function settings_for(text[], text) to authenticated, service_role;

create or replace function setting_for(p_kind text, p_entity text default null)
returns text language sql stable set search_path = public as $$
  select value from settings_for(array[p_kind], p_entity) limit 1;
$$;
revoke execute on function setting_for(text, text) from public, anon;
grant execute on function setting_for(text, text) to authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- B. ตารางลูกของออเดอร์ได้ entity_id + FK ชี้แม่ 3 คอลัมน์
-- ════════════════════════════════════════════════════════════════════════════
alter table sales_orders drop constraint if exists sales_orders_entity_qu_key;
alter table sales_orders add constraint sales_orders_entity_qu_key unique (tenant_id, entity_id, qu_no);

do $$
declare
  t text;
  c record;
  tables text[] := array['sales_order_items', 'sales_payments', 'sales_installments', 'sales_credit_notes'];
begin
  foreach t in array tables loop
    execute format('alter table %I add column if not exists entity_id text', t);
    -- ★★ 0026: ปิด user trigger ก่อน backfill (audit trigger เขียน edit_log ที่ tenant_id = my_tenant() = null
    --    ตอน migration → ล้มทั้งตัว) · 'user' เท่านั้น — 'all' ปิด trigger ของ FK ด้วย
    execute format('alter table %I disable trigger user', t);
    execute format($f$
      update %I x set entity_id = o.entity_id
        from sales_orders o
       where o.tenant_id = x.tenant_id and o.qu_no = x.qu_no and x.entity_id is null
    $f$, t);
    execute format('alter table %I enable trigger user', t);
    execute format('alter table %I alter column entity_id set not null', t);
    execute format('alter table %I alter column entity_id drop default', t);
    -- ปลด FK เดิม (tenant, qu_no) → sales_orders ทุกตัว (ชื่อไม่เหมือนกันทุกตาราง — ไล่จาก pg_constraint)
    for c in
      select con.conname from pg_constraint con
       where con.conrelid = format('public.%I', t)::regclass and con.contype = 'f'
         and con.confrelid = 'public.sales_orders'::regclass
    loop
      execute format('alter table %I drop constraint %I', t, c.conname);
    end loop;
  end loop;
end $$;

-- 🪤 D137: ไม่มี on delete set null · cascade คงตามเดิมของแต่ละตาราง (รายการสินค้าเดิมไม่มี cascade)
alter table sales_order_items add constraint sales_order_items_qu_no_fkey
  foreign key (tenant_id, entity_id, qu_no) references sales_orders (tenant_id, entity_id, qu_no);
alter table sales_payments add constraint sales_payments_order_fkey
  foreign key (tenant_id, entity_id, qu_no) references sales_orders (tenant_id, entity_id, qu_no) on delete cascade;
alter table sales_installments add constraint sales_installments_order_fkey
  foreign key (tenant_id, entity_id, qu_no) references sales_orders (tenant_id, entity_id, qu_no) on delete cascade;
alter table sales_credit_notes add constraint sales_credit_notes_order_fkey
  foreign key (tenant_id, entity_id, qu_no) references sales_orders (tenant_id, entity_id, qu_no) on delete cascade;

create index if not exists sales_order_items_tenant_entity_idx on sales_order_items (tenant_id, entity_id, qu_no);
create index if not exists sales_payments_tenant_entity_idx on sales_payments (tenant_id, entity_id, qu_no);
create index if not exists sales_installments_tenant_entity_idx on sales_installments (tenant_id, entity_id, qu_no);

-- ════════════════════════════════════════════════════════════════════════════
-- C. เลิกค่าปริยายของ entity_id (D187) — ลืมส่ง = not null ล้มดัง ไม่ตกกิจการหลักเงียบ ๆ
-- ════════════════════════════════════════════════════════════════════════════
alter table sales_orders       alter column entity_id drop default;
alter table sale_menu          alter column entity_id drop default;
alter table warehouse_stock    alter column entity_id drop default;
alter table stock_moves        alter column entity_id drop default;
alter table sales_credit_notes alter column entity_id drop default;

-- ════════════════════════════════════════════════════════════════════════════
-- D. RLS ระดับกิจการ — ล้าง policy เดิมทุกตัวของตารางขาย แล้วเขียนใหม่ (D85)
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'sales_orders','sales_order_items','sales_payments','sales_installments','sales_credit_notes',
      'sale_menu','warehouse_stock','stock_moves')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ออเดอร์ + ลูก: ฝั่งบัญชีอ่านได้ด้วย (แท็บลูกหนี้-เจ้าหนี้ "ยอดค้างออเดอร์" · 0051) — ตอนนี้เห็นเฉพาะกิจการที่เลือก
create policy so_sel on sales_orders for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('sales.read') or has_cap('acct.read')));
create policy so_w on sales_orders for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'));

create policy soi_sel on sales_order_items for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('sales.read') or has_cap('acct.read')));
create policy soi_w on sales_order_items for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'));

-- การรับเงิน / แผนงวด / ใบลดหนี้: อ่านอย่างเดียว · เขียนผ่าน RPC (definer) เท่านั้น (0099/0101/0106 — ไม่มี write policy โดยตั้งใจ)
create policy sales_payments_sel on sales_payments for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('sales.read') or has_cap('acct.read')));
create policy sales_installments_sel on sales_installments for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('sales.read') or has_cap('acct.read')));
create policy sales_credit_notes_sel on sales_credit_notes for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and (has_cap('sales.read') or has_cap('acct.read')));

-- เมนูขาย: แก้ได้จากแท็บ "จัดการข้อมูล" (sales.config · 0051)
create policy sale_menu_sel on sale_menu for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.read'));
create policy sale_menu_w on sale_menu for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.config'));

create policy ws_sel on warehouse_stock for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.read'));
create policy ws_w on warehouse_stock for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'));

create policy sm_sel on stock_moves for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.read'));
create policy sm_w on stock_moves for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('sales.write'));

-- ════════════════════════════════════════════════════════════════════════════
-- E0. เลขขายต่อกิจการ — ตัวช่วยใหม่ (ไม่ได้ยกจากของเดิม)
-- ════════════════════════════════════════════════════════════════════════════

-- กิจการหลักของ tenant (ชุดเดียวกับชั้นที่ 3-4 ของ my_current_entity)
create or replace function fn_doc_main_entity(p_tenant uuid) returns text
language sql stable set search_path = public as $$
  select coalesce(
    (select entity_id from entities where tenant_id = p_tenant and is_default limit 1),
    (select entity_id from entities where tenant_id = p_tenant order by entity_id limit 1));
$$;
revoke execute on function fn_doc_main_entity(uuid) from public, anon, authenticated;
grant execute on function fn_doc_main_entity(uuid) to service_role;

/*
 * Q4 — ตัวนำหน้าเลขขายของกิจการหนึ่ง ห้ามซ้ำกับของกิจการอื่นใน tenant เดียวกัน (ทุกชนิดเอกสารขาย)
 *   เพราะ PK sales_orders คง (tenant, qu_no) + ตัวกันเลขซ้ำ (fn_doc_nos) มองทั้ง tenant
 *   ⇒ ตัวนำหน้าซ้ำ = 2 กิจการแย่งเลขชุดเดียวกัน · เลขใบกำกับของแต่ละบริษัทกระโดดข้าม (ต้องเรียงต่อเนื่องต่อบริษัท)
 * คืนข้อความไทย (ใช้ทั้งตอนบันทึกรูปแบบเลขและตอนออกเลข) · ผ่าน = null
 */
create or replace function fn_doc_sales_prefix_clash(p_tenant uuid, p_type text, p_entity text, p_cfg jsonb)
returns text language plpgsql stable set search_path = public as $$
declare
  v_pre text := upper(coalesce(p_cfg->>'prefix', ''));
  e record;
  t text;
  v_other text;
begin
  if left(coalesce(p_type, ''), 6) <> 'sales_' then return null; end if;
  for e in select entity_id, name from entities where tenant_id = p_tenant and entity_id <> p_entity order by entity_id loop
    foreach t in array fn_doc_types() loop
      continue when left(t, 6) <> 'sales_';
      v_other := upper(coalesce(fn_doc_cfg_get(p_tenant, t, e.entity_id)->>'prefix', ''));
      if v_other = v_pre then
        return format('ตัวนำหน้าเลข "%s" ซ้ำกับเลขขายของกิจการ %s (%s) — เลขขายนับแยกต่อกิจการ ตัวนำหน้าจึงต้องต่างกัน · แก้ที่ ตั้งค่า → เลขเอกสาร',
                      coalesce(p_cfg->>'prefix', ''), e.entity_id, e.name);
      end if;
    end loop;
  end loop;
  return null;
end $$;
revoke execute on function fn_doc_sales_prefix_clash(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_doc_sales_prefix_clash(uuid, text, text, jsonb) to service_role;

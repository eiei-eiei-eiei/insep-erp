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

-- ════════════════════════════════════════════════════════════════════════════
-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0118.mjs — ห้ามแก้มือ)
-- ════════════════════════════════════════════════════════════════════════════

-- ── กิจการเจ้าของรูปแบบเลข — ทุกชนิดใช้กิจการที่ส่งมา
--    ยกจาก 20261202000116_entity_workspace_production.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_doc_entity_for(p_tenant uuid, p_type text, p_entity text)
returns text language sql stable set search_path = public as $$
  -- ★ 0116 (Q5) prod_* · ★ 0118 (Q4 · Q9) sales_*: นับแยกต่อกิจการ ⇒ ทุกชนิดใช้กิจการที่ส่งมา
  --   เลิกอ่าน sales_doc_entity / sales_revenue_entity (ยุบแล้ว — กิจการของขาย = กิจการที่เลือกอยู่)
  --   รูปแบบ/ตัวนับเดิมของทุกลูกค้าอยู่ใต้กิจการหลักอยู่แล้ว (ตรวจก่อนลง 0118) ⇒ เลขของกิจการหลักไม่สะดุด
  select nullif(p_entity, '');
$$;

-- ── ด่านออกเลข — sales_* ต้องเป็นกิจการที่เลือกอยู่
--    ยกจาก 20261202000116_entity_workspace_production.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_doc_issue_guard(p_type text, p_entity text) returns void
language plpgsql stable set search_path = public as $$
begin
  if fn_doc_default(p_type) is null then
    raise exception 'ไม่รู้จักชนิดเอกสาร %', coalesce(p_type, '(ว่าง)');
  end if;
  if left(p_type, 6) = 'sales_' then
    if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารขาย'; end if;
    -- ★ 0118 (ทาง Y Q4): เลขขายนับต่อกิจการ ⇒ ต้องระบุกิจการของจอ และต้องตรงกับที่เลือกอยู่
    perform entity_guard(p_entity, 'sales.write');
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

-- ── รูปแบบเลขของกิจการ — ค่าปริยายของเลขขายในกิจการที่ไม่ใช่กิจการหลักมีรหัสกิจการ
--    ยกจาก 20260928000076_doc_numbering.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_doc_cfg_get(p_tenant uuid, p_type text, p_entity text)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('prefix', prefix, 'date_fmt', date_fmt, 'era', era, 'reset', reset,
              'digits', digits, 'sep', sep, 'num_first', num_first,
              'configured', true, 'updated_at', updated_at)
       from doc_numbering
      where tenant_id = p_tenant and entity_id = p_entity and doc_type = p_type),
    -- ★ 0118 (Q4): เลขขายของกิจการที่ไม่ใช่กิจการหลัก (ยังไม่ตั้งรูปแบบเอง) มีรหัสกิจการในตัวนำหน้า
    --   เช่น QU-EID02-261202-001 ⇒ ไม่ชนเลขของกิจการหลัก · กิจการหลักได้ค่าเดิมทุกตัวอักษร (เลขเดิมเดินต่อ)
    case when left(p_type, 6) = 'sales_' and p_entity is not null and p_entity <> fn_doc_main_entity(p_tenant)
         then jsonb_set(fn_doc_default(p_type), '{prefix}',
                        to_jsonb((fn_doc_default(p_type)->>'prefix') || '-' || p_entity || '-'))
         else fn_doc_default(p_type) end
    || jsonb_build_object('configured', false));
$$;

-- ── ออกเลข — ด่านตัวนำหน้าเลขขายซ้ำข้ามกิจการ (ตอนออกเลข)
--    ยกจาก 20260928000077_doc_numbering_phase2.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_next_doc_no(p_type text, p_entity text default null, p_date date default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_entity text;
  v_date   date := coalesce(p_date, (now() at time zone 'Asia/Bangkok')::date);
  v_cfg    jsonb;
  v_key    text;
  v_max    bigint;
  v_n      bigint;
  v_no     text;
  v_skip   int := 0;
  v_clash  text;
begin
  if v_tenant is null then
    raise exception 'ออกเลขเอกสารไม่ได้ — ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)';
  end if;
  perform fn_doc_issue_guard(p_type, p_entity);

  v_entity := fn_doc_entity_for(v_tenant, p_type, p_entity);
  v_cfg := fn_doc_cfg_get(v_tenant, p_type, v_entity);
  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายต่อกิจการห้ามซ้ำ — ตรวจซ้ำตอนออกเลข (รีเซ็ตรูปแบบ/เพิ่มกิจการทีหลังก็ไม่หลุด)
  v_clash := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);
  if v_clash is not null then raise exception '%', v_clash; end if;
  v_key := fn_doc_key(p_type, v_entity, v_cfg, (v_cfg->>'configured')::boolean, v_date);
  v_max := fn_doc_max_n(v_tenant, p_type, v_entity, v_cfg, v_date);

  insert into counters (tenant_id, key, value) values (v_tenant, v_key, v_max + 1)
  on conflict (tenant_id, key) do update set value = greatest(counters.value, v_max) + 1
  returning value into v_n;
  loop
    v_no := fn_doc_no_format(v_cfg, v_date, v_n);
    exit when not fn_doc_no_taken(v_tenant, p_type, v_entity, v_no);
    v_skip := v_skip + 1;
    if v_skip >= 5000 then
      raise exception 'ออกเลขเอกสารไม่ได้ — เลขถัดไปถูกใช้ไปแล้วติดกันเกิน 5,000 เลข · ตรวจรูปแบบที่ ตั้งค่า → เลขเอกสาร';
    end if;
    update counters set value = value + 1 where tenant_id = v_tenant and key = v_key
    returning value into v_n;
  end loop;
  return v_no;
end $$;

-- ── บันทึกรูปแบบเลข — ด่านตัวนำหน้าเลขขายซ้ำข้ามกิจการ
--    ยกจาก 20260928000079_doc_numbering_last_fix.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_doc_numbering_save(p_type text, p_entity text, p_cfg jsonb, p_next bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_tenant  uuid := my_tenant();
  v_today   date := (now() at time zone 'Asia/Bangkok')::date;
  v_entity  text;
  v_err     text;
  v_cfg     jsonb;
  v_old     jsonb;
  v_old_key text;
  v_key     text;
  v_last    bigint;
  v_no      text;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('admin') then raise exception 'ตั้งรูปแบบเลขเอกสารได้เฉพาะผู้ดูแลระบบ'; end if;
  if fn_doc_default(p_type) is null then raise exception 'ไม่รู้จักชนิดเอกสาร %', coalesce(p_type, '(ว่าง)'); end if;
  v_entity := fn_doc_entity_for(v_tenant, p_type, p_entity);
  if v_entity is null or not exists (select 1 from entities where tenant_id = v_tenant and entity_id = v_entity) then
    raise exception 'ไม่พบกิจการ %', coalesce(v_entity, '(ว่าง)');
  end if;
  v_err := fn_doc_cfg_error(p_cfg);
  if v_err is not null then raise exception '%', v_err; end if;
  v_cfg := fn_doc_cfg_clean(p_cfg);
  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายต่อกิจการห้ามซ้ำกับกิจการอื่น
  v_err := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);
  if v_err is not null then raise exception '%', v_err; end if;

  -- ★ อ่านรูปแบบเดิม **ก่อน** เขียนทับ — ใช้ยกตัวนับ และนับเลขที่แจกไปแล้วด้วย
  v_old := fn_doc_cfg_get(v_tenant, p_type, v_entity);
  v_old_key := fn_doc_key(p_type, v_entity, v_old, (v_old->>'configured')::boolean, v_today);

  insert into doc_numbering (tenant_id, entity_id, doc_type, prefix, date_fmt, era, reset, digits, sep,
                             num_first, updated_at, updated_by)
  values (v_tenant, v_entity, p_type, v_cfg->>'prefix', v_cfg->>'date_fmt', v_cfg->>'era', v_cfg->>'reset',
          (v_cfg->>'digits')::int, v_cfg->>'sep', (v_cfg->>'num_first')::boolean, now(), auth.uid())
  on conflict (tenant_id, entity_id, doc_type) do update set
    prefix = excluded.prefix, date_fmt = excluded.date_fmt, era = excluded.era, reset = excluded.reset,
    digits = excluded.digits, sep = excluded.sep, num_first = excluded.num_first,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  v_key := fn_doc_key(p_type, v_entity, v_cfg, true, v_today);
  if p_next is not null then
    if p_next < 1 then raise exception 'เลขถัดไปต้องเป็น 1 ขึ้นไป'; end if;
    v_last := fn_doc_last_n(v_tenant, p_type, v_entity, v_cfg, v_today, v_old_key);
    v_no := fn_doc_no_format(v_cfg, v_today, p_next);
    -- 🚨 บล็อกทั้งการบันทึก (raise → rollback รูปแบบด้วย): ต่ำกว่า/เท่าเลขล่าสุด (รวมเลขที่แจกไปแล้ว) หรือชน
    if p_next <= v_last then
      raise exception 'เลขถัดไปต้องมากกว่า % ซึ่งเป็นเลขล่าสุดที่ออกไปแล้วในรอบนี้ — ออกเลขย้อนลำดับไม่ได้',
        fn_doc_no_format(v_cfg, v_today, v_last);
    end if;
    if fn_doc_no_taken(v_tenant, p_type, v_entity, v_no) then
      raise exception 'เลข % ถูกใช้ไปแล้ว — ใส่เลขที่มากกว่านี้ หรือเว้นช่องเลขถัดไปว่างให้ระบบหาเอง', v_no;
    end if;
    insert into counters (tenant_id, key, value) values (v_tenant, v_key, p_next - 1)
    on conflict (tenant_id, key) do update set value = excluded.value;
  elsif v_key <> v_old_key then
    -- เปลี่ยนรูปแบบกลางรอบ = เดินต่อจากตัวนับเดิม (รวมเลขที่แจกไปแล้วแต่ยังไม่ถูกบันทึก)
    insert into counters (tenant_id, key, value)
    select v_tenant, v_key, value from counters where tenant_id = v_tenant and key = v_old_key
    on conflict (tenant_id, key) do nothing;
  end if;

  return jsonb_build_object('ok', true, 'entity_id', v_entity)
    || fn_doc_peek(v_tenant, p_type, v_entity, v_cfg, true, v_today);
end $$;

-- ── ตัวอย่างเลข — บอกตัวนำหน้าซ้ำตั้งแต่ก่อนกดบันทึก
--    ยกจาก 20260928000079_doc_numbering_last_fix.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_doc_numbering_preview(p_type text, p_entity text, p_cfg jsonb, p_next bigint default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant  uuid := my_tenant();
  v_today   date := (now() at time zone 'Asia/Bangkok')::date;
  v_entity  text;
  v_err     text;
  v_cfg     jsonb;
  v_old     jsonb;
  v_old_key text;
  v_last    bigint;
  v_no      text;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('admin') then raise exception 'ดูรูปแบบเลขเอกสารได้เฉพาะผู้ดูแลระบบ'; end if;
  if fn_doc_default(p_type) is null then raise exception 'ไม่รู้จักชนิดเอกสาร %', coalesce(p_type, '(ว่าง)'); end if;
  v_err := fn_doc_cfg_error(p_cfg);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  v_entity := fn_doc_entity_for(v_tenant, p_type, p_entity);
  v_cfg := fn_doc_cfg_clean(p_cfg);
  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายซ้ำกิจการอื่น = บอกบนจอทันที (ตัวตัดสินจริงคือ save/ออกเลข)
  v_err := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  v_old := fn_doc_cfg_get(v_tenant, p_type, v_entity);
  v_old_key := fn_doc_key(p_type, v_entity, v_old, (v_old->>'configured')::boolean, v_today);
  if p_next is not null then
    if p_next < 1 then return jsonb_build_object('ok', false, 'error', 'เลขถัดไปต้องเป็น 1 ขึ้นไป'); end if;
    v_last := fn_doc_last_n(v_tenant, p_type, v_entity, v_cfg, v_today, v_old_key);
    v_no := fn_doc_no_format(v_cfg, v_today, p_next);
    return jsonb_build_object('ok', true, 'next_no', v_no, 'next_n', p_next, 'skipped', 0, 'last_n', v_last,
      'taken', p_next <= v_last or fn_doc_no_taken(v_tenant, p_type, v_entity, v_no));
  end if;
  return jsonb_build_object('ok', true, 'taken', false)
    || fn_doc_peek(v_tenant, p_type, v_entity, v_cfg, true, v_today, v_old_key);
end $$;

-- ── ตัวแปลงตัวย่อ → ชนิดเอกสาร — ต้องระบุกิจการ
--    ยกจาก 20260928000076_doc_numbering.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_next_sales_doc(text);
create or replace function fn_next_sales_doc(p_prefix text, p_entity text) returns text
language sql security definer set search_path = public as $$
  select fn_next_doc_no(case p_prefix
           when 'QU' then 'sales_qu' when 'ORD' then 'sales_ord' when 'INV' then 'sales_inv'
           when 'TAX' then 'sales_tax' when 'RC' then 'sales_rcpt' end, p_entity);
$$;
revoke execute on function fn_next_sales_doc(text, text) from public, anon;
grant execute on function fn_next_sales_doc(text, text) to authenticated, service_role;

-- ── เลขที่กรอกเองถูกใช้หรือยัง — ระบุกิจการ
--    ยกจาก 20260928000078_backdate_sales.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_doc_manual_check(text, text);
create or replace function fn_doc_manual_check(p_type text, p_entity text, p_no text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if left(coalesce(p_type, ''), 6) <> 'sales_' then
    raise exception 'กรอกเลขเองได้เฉพาะเอกสารขาย';
  end if;
  perform fn_doc_issue_guard(p_type, p_entity);
  if not has_cap('sales.config') then
    raise exception 'กรอกเลขเอกสารเองได้เฉพาะหัวหน้าฝ่ายขาย';
  end if;
  return fn_doc_no_taken(v_tenant, p_type, fn_doc_entity_for(v_tenant, p_type, p_entity), trim(p_no));
end $$;
revoke execute on function fn_doc_manual_check(text, text, text) from public, anon;
grant execute on function fn_doc_manual_check(text, text, text) to authenticated, service_role;

-- ── สร้างใบเสนอราคา — กิจการของจอ + เลขนับต่อกิจการ
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_save_quotation(jsonb, jsonb);
create or replace function fn_save_quotation(p_entity text, p jsonb, p_items jsonb default '[]'::jsonb)
returns jsonb
language plpgsql set search_path = public as $$
declare
  -- ★ 0118: ออกเลขหลังผ่านด่านกิจการ (เดิมออกตอนประกาศตัวแปร = กินเลขก่อนตรวจอะไรทั้งนั้น)
  v_qu text;
  v_ord text;
  v_exp date := (now() at time zone 'Asia/Bangkok')::date + 15;   -- quExpire +15 วัน · ★ 0114 R3: เดิม current_date (UTC)
  it jsonb;
begin
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  v_qu := fn_next_doc_no('sales_qu', p_entity);
  v_ord := fn_next_doc_no('sales_ord', p_entity);

  insert into sales_orders(
    entity_id, qu_no, customer_id, customer_name, sale_name, qu_expire,
    sub_total, discount, sub_discount, vat_amount, grand_total,
    order_no, status, deposit, outstanding_balance,
    remarks, wht_percent, wht_amount, net_payable, category,
    is_deposit, deposit_percent
  ) values (
    p_entity, v_qu, nullif(p->>'customer_id',''), p->>'customer_name', nullif(p->>'sale_name',''), v_exp,
    coalesce((p->>'sub_total')::numeric,0), coalesce((p->>'discount')::numeric,0),
    coalesce((p->>'sub_discount')::numeric,0), coalesce((p->>'vat_amount')::numeric,0),
    coalesce((p->>'grand_total')::numeric,0),
    v_ord, 'รอคอนเฟิร์ม', 0,
    coalesce(nullif(p->>'net_payable','')::numeric, (p->>'grand_total')::numeric, 0),
    nullif(p->>'remarks',''), coalesce((p->>'wht_percent')::numeric,0),
    coalesce((p->>'wht_amount')::numeric,0),
    coalesce(nullif(p->>'net_payable','')::numeric, (p->>'grand_total')::numeric, 0),
    coalesce(nullif(p->>'category',''),'รายได้ค่าสินค้า'),
    coalesce((p->>'is_deposit')::boolean, false), coalesce((p->>'deposit_percent')::numeric, 0)
  );

  for it in select value from jsonb_array_elements(p_items) loop
    insert into sales_order_items(entity_id, qu_no, item_name, qty, price)
    values (p_entity, v_qu, it->>'name', coalesce((it->>'qty')::numeric,0), coalesce((it->>'price')::numeric,0));
  end loop;

  return jsonb_build_object('ok', true, 'qu_no', v_qu, 'order_no', v_ord,
    'qu_expire', to_char(v_exp,'DD/MM/') || (extract(year from v_exp)::int + 543)::text);
end $$;
revoke execute on function fn_save_quotation(text, jsonb, jsonb) from public, anon;
grant execute on function fn_save_quotation(text, jsonb, jsonb) to authenticated, service_role;

-- ── แก้ใบเสนอราคา — ค้นออเดอร์พ่วงกิจการ
--    ยกจาก 20261114000110_quotation_revision.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_update_quotation(text, jsonb, jsonb);
create or replace function fn_update_quotation(p_entity text, p_qu_no text, p jsonb, p_items jsonb default '[]'::jsonb)
returns jsonb
language plpgsql set search_path = public as $$
declare v_status text; it jsonb; v_fp text;
begin
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  select status into v_status from sales_orders where entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบใบเสนอราคา ' || p_qu_no); end if;
  if v_status <> 'รอคอนเฟิร์ม' then
    return jsonb_build_object('ok', false, 'error', 'แก้ไขไม่ได้ — สถานะปัจจุบันคือ "' || v_status || '"');
  end if;
  -- D168 — ลายนิ้วมือก่อนแก้ (ผู้เรียกส่งกลับมาที่ fn_quotation_close_revision หลังบันทึกแผนงวด)
  v_fp := fn_quotation_fingerprint(p_entity, p_qu_no);

  update sales_orders set
    customer_id = coalesce(nullif(p->>'customer_id',''), customer_id),
    customer_name = coalesce(nullif(p->>'customer_name',''), customer_name),
    sale_name = coalesce(nullif(p->>'sale_name',''), sale_name),
    sub_total = coalesce((p->>'sub_total')::numeric,0),
    discount = coalesce((p->>'discount')::numeric,0),
    sub_discount = coalesce((p->>'sub_discount')::numeric,0),
    vat_amount = coalesce((p->>'vat_amount')::numeric,0),
    grand_total = coalesce((p->>'grand_total')::numeric,0),
    outstanding_balance = coalesce(nullif(p->>'net_payable','')::numeric, (p->>'grand_total')::numeric, 0),
    remarks = nullif(p->>'remarks',''),
    wht_percent = coalesce((p->>'wht_percent')::numeric,0),
    wht_amount = coalesce((p->>'wht_amount')::numeric,0),
    net_payable = coalesce(nullif(p->>'net_payable','')::numeric, (p->>'grand_total')::numeric, 0),
    category = coalesce(nullif(p->>'category',''),'รายได้ค่าสินค้า'),
    is_deposit = coalesce((p->>'is_deposit')::boolean, is_deposit),
    deposit_percent = coalesce((p->>'deposit_percent')::numeric, deposit_percent)
  where entity_id = p_entity and qu_no = p_qu_no;

  delete from sales_order_items where entity_id = p_entity and qu_no = p_qu_no;
  for it in select value from jsonb_array_elements(p_items) loop
    insert into sales_order_items(entity_id, qu_no, item_name, qty, price)
    values (p_entity, p_qu_no, it->>'name', coalesce((it->>'qty')::numeric,0), coalesce((it->>'price')::numeric,0));
  end loop;

  return jsonb_build_object('ok', true, 'qu_no', p_qu_no, 'fp_before', v_fp);
end $$;
revoke execute on function fn_update_quotation(text, text, jsonb, jsonb) from public, anon;
grant execute on function fn_update_quotation(text, text, jsonb, jsonb) to authenticated, service_role;

-- ── ลายนิ้วมือใบเสนอราคา (D168) — ค้นพ่วงกิจการ
--    ยกจาก 20261114000110_quotation_revision.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_quotation_fingerprint(text);
create or replace function fn_quotation_fingerprint(p_entity text, p_qu_no text)
returns text
language sql stable set search_path = public as $$
  select md5(jsonb_build_object(
    'o', (select to_jsonb(x) from (
            select customer_id, customer_name, sale_name, sub_total, discount, sub_discount, vat_amount,
                   grand_total, net_payable, wht_percent, wht_amount, remarks, category, is_deposit, deposit_percent
            from sales_orders where entity_id = p_entity and qu_no = p_qu_no) x),
    'i', coalesce((select jsonb_agg(jsonb_build_array(item_name, qty, price) order by id)
                   from sales_order_items where entity_id = p_entity and qu_no = p_qu_no), '[]'::jsonb),
    'p', coalesce((select jsonb_agg(jsonb_build_array(label, percent, amount, due_date, ship_point) order by seq)
                   from sales_installments where entity_id = p_entity and qu_no = p_qu_no), '[]'::jsonb)
  )::text)
$$;
revoke execute on function fn_quotation_fingerprint(text, text) from public, anon;
grant execute on function fn_quotation_fingerprint(text, text) to authenticated, service_role;

-- ── ปิดรอบฉบับแก้ไข (D168) — ค้นพ่วงกิจการ
--    ยกจาก 20261114000110_quotation_revision.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_quotation_close_revision(text, text);
create or replace function fn_quotation_close_revision(p_entity text, p_qu_no text, p_fp_before text)
returns jsonb
language plpgsql set search_path = public as $$
declare v_rev integer;
begin
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  select qu_rev into v_rev from sales_orders where entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบใบเสนอราคา ' || p_qu_no); end if;
  if p_fp_before is null or fn_quotation_fingerprint(p_entity, p_qu_no) = p_fp_before then
    return jsonb_build_object('ok', true, 'rev', v_rev, 'changed', false);
  end if;
  update sales_orders
     set qu_rev = qu_rev + 1, qu_rev_on = (now() at time zone 'Asia/Bangkok')::date
   where entity_id = p_entity and qu_no = p_qu_no
  returning qu_rev into v_rev;
  return jsonb_build_object('ok', true, 'rev', v_rev, 'changed', true);
end $$;
revoke execute on function fn_quotation_close_revision(text, text, text) from public, anon;
grant execute on function fn_quotation_close_revision(text, text, text) to authenticated, service_role;

-- ── ปรับสต็อกคลังทั่วไป — กิจการของจอ (เลิก my_default_entity)
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_manual_stock_move(jsonb, text);
create or replace function fn_manual_stock_move(p_entity text, p jsonb, p_user text)
returns jsonb
language plpgsql set search_path = public as $$
declare
  v_code text := p->>'itemCode';
  v_qty numeric := coalesce((p->>'qty')::numeric,0);
  v_type text := p->>'actionType';
  v_before numeric; v_name text; v_after numeric; v_action text;
  -- ★ 0114 Y5: PK คือ (tenant, entity, item_code) แต่เดิมหา/แก้ด้วย item_code อย่างเดียว
  --   ⇒ 2 กิจการที่มีรหัสเดียวกัน ถูกเขียนทับพร้อมกันด้วยเลขของแถวที่ select เจอก่อน
  --   ★ 0118 (ทาง Y เฟส 3): ใช้กิจการของจอ (ผ่าน entity_guard) — เดิมใช้กิจการหลักเสมอ
  v_tenant uuid := my_tenant();
  v_entity text := p_entity;
begin
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  if v_tenant is null or v_entity is null then
    return jsonb_build_object('ok', false, 'error', 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'); end if;
  select qty, item_name into v_before, v_name from warehouse_stock
   where tenant_id = v_tenant and entity_id = v_entity and item_code = v_code for update;   -- ★ 0114 Y5
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบรหัสสินค้านี้ในฐานข้อมูล (warehouse_stock)'); end if;

  v_action := v_type;
  if v_type = 'IN' then v_after := coalesce(v_before,0) + abs(v_qty);
  elsif v_type = 'OUT' then v_after := coalesce(v_before,0) - abs(v_qty);
  elsif v_type = 'ADJUST' then
    v_after := coalesce(v_before,0) + v_qty;
    v_action := case when v_qty >= 0 then 'ADJUST_IN' else 'ADJUST_OUT' end;
  else return jsonb_build_object('ok', false, 'error', 'ประเภทไม่ถูกต้อง'); end if;

  update warehouse_stock set qty = v_after
   where tenant_id = v_tenant and entity_id = v_entity and item_code = v_code;   -- ★ 0114 Y5
  -- ★ 0114 Y5: ระบุ tenant/กิจการตรง ๆ (เดิมพึ่ง default ของคอลัมน์)
  insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty, ref_no, qty_after, user_name, remarks)
  values (v_tenant, v_entity, v_code, v_name, coalesce(v_before,0), v_action, abs(v_qty), nullif(p->>'refNo',''), v_after, p_user, nullif(p->>'remarks',''));

  return jsonb_build_object('ok', true, 'newStock', v_after);
end $$;
revoke execute on function fn_manual_stock_move(text, jsonb, text) from public, anon;
grant execute on function fn_manual_stock_move(text, jsonb, text) to authenticated, service_role;

-- ── ยืนยันจัดส่ง (ตัดสต็อก + ฟอร์ม ภส.) — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20260928000078_backdate_sales.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_confirm_fulfillment(text, text, date);
create or replace function fn_confirm_fulfillment(p_entity text, p_qu_no text, p_user text, p_date date default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order sales_orders%rowtype;
  v_next text; v_is_export boolean := false; v_trans_type text;
  it record;
  v_real numeric; v_before numeric; v_after numeric;
  v_liquor jsonb := '[]'::jsonb;
  v_summary jsonb := '[]'::jsonb;
  v_dup boolean := false; v_warning text := null;
  li jsonb;
  v_tenant uuid := my_tenant();
  -- D100 เฟส 3 — วันที่ของออกจริง (ลงฟอร์ม ภส.) · ไม่ส่ง = วันนี้ตามเวลาไทย (เดิม current_date = UTC)
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_ship date := coalesce(p_date, (now() at time zone 'Asia/Bangkok')::date);
begin
  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์จัดส่ง'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  -- 🚨 ฟอร์ม ภส. บันทึกของที่ออกไปแล้วเท่านั้น (ฝาแฝด: shipDateError ใน lib/sales/backdate.ts)
  if v_ship > v_today then
    return jsonb_build_object('ok', false, 'error',
      'วันที่ส่งของเลยวันนี้ไม่ได้ — ฟอร์ม ภส. บันทึกเฉพาะของที่ออกไปแล้ว');
  end if;

  select * into v_order from sales_orders
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity and status = 'รอคลังจัดส่ง' for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ออเดอร์นี้ถูกจัดส่งไปแล้ว หรือไม่พบข้อมูลในระบบ');
  end if;
  v_next := coalesce(v_order.next_status, 'ส่งของแล้ว');

  select coalesce(is_export,false) into v_is_export from contacts
    where contact_id = v_order.customer_id and tenant_id = v_tenant;
  v_trans_type := case when v_is_export then 'จำหน่ายต่างประเทศ' else 'จ่าย' end;

  for it in
    select soi.item_name, soi.qty,
           sm.category, sm.product_id, coalesce(sm.multiplier,1) as multiplier
    from sales_order_items soi
    left join sale_menu sm on sm.tenant_id = soi.tenant_id
                          and sm.entity_id = v_order.entity_id
                          and trim(sm.menu_name) = trim(soi.item_name)
    where soi.qu_no = p_qu_no and soi.tenant_id = v_tenant and soi.entity_id = p_entity
  loop
    if it.product_id is null or trim(it.product_id) = '' then continue; end if;
    v_real := it.qty * it.multiplier;

    select qty into v_before from warehouse_stock
      where item_code = trim(it.product_id)
        and tenant_id = v_tenant and entity_id = v_order.entity_id;
    if found then
      v_after := coalesce(v_before,0) - v_real;
      update warehouse_stock set qty = v_after
        where item_code = trim(it.product_id)
          and tenant_id = v_tenant and entity_id = v_order.entity_id;
      insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                              ref_no, qty_after, user_name, remarks)
      values (v_tenant, v_order.entity_id, trim(it.product_id),
              (select item_name from warehouse_stock
                 where item_code = trim(it.product_id)
                   and tenant_id = v_tenant and entity_id = v_order.entity_id),
              coalesce(v_before,0), 'OUT', v_real, coalesce(v_order.order_no, p_qu_no),
              v_after, p_user, 'จัดส่งออเดอร์ B2B');
      v_summary := v_summary || jsonb_build_object(
        'name', (select coalesce(item_name, it.item_name) from warehouse_stock
                   where item_code = trim(it.product_id)
                     and tenant_id = v_tenant and entity_id = v_order.entity_id),
        'remaining', v_after);
    end if;

    if it.category = 'สุรา' and v_real > 0 then
      v_liquor := v_liquor || jsonb_build_object('product_id', trim(it.product_id), 'amount', v_real);
    end if;
  end loop;

  if jsonb_array_length(v_liquor) > 0 then
    begin
      insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
      values (v_tenant, 'SELL_PRODUCT', coalesce(v_order.order_no, p_qu_no), 'ok', 'ตัดสต็อกขาย', v_liquor);
      for li in select value from jsonb_array_elements(v_liquor) loop
        -- D90 — เก็บเลขออเดอร์ลงคอลัมน์จริง แทนการให้รายงานไปแกะจากข้อความหมายเหตุ
      insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
        values (v_tenant, v_order.entity_id, v_ship, v_trans_type,
                li->>'product_id', (li->>'amount')::numeric,
                'ลูกค้า: ' || coalesce(v_order.customer_name,'') || ' (' || coalesce(v_order.order_no, p_qu_no) || ')',
                coalesce(v_order.order_no, p_qu_no));
      end loop;
    exception when unique_violation then
      v_dup := true;   -- เคยตัดสต็อกผลิตของ order นี้แล้ว → ข้าม (retry ปลอดภัย)
    end;
  end if;

  update sales_orders set status = v_next where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;

  return jsonb_build_object('ok', true, 'newStatus', v_next, 'duplicate', v_dup,
    'warning', v_warning, 'summary', v_summary,
    'customerName', v_order.customer_name, 'orderNo', coalesce(v_order.order_no, p_qu_no));
end $$;
revoke execute on function fn_confirm_fulfillment(text, text, text, date) from public, anon;
grant execute on function fn_confirm_fulfillment(text, text, text, date) to authenticated, service_role;

-- ── บันทึก action ออเดอร์ + ลงบัญชีรายรับ — บิลลงกิจการของออเดอร์
--    ยกจาก 20261105000104_sales_inv_paid_before.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_apply_order_action(text, jsonb, jsonb);
create or replace function fn_apply_order_action(p_entity text, p_qu_no text, p_update jsonb, p_revenue jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tx_id text;
  v_dup boolean := false;
  it jsonb; idx int := 0;
  v_tenant uuid := my_tenant();
  -- D145 — แผนงวด
  v_inst_seq int; v_next int; v_last int; v_planned numeric; v_net numeric; v_last_amt numeric;
begin
  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์บันทึกการขาย'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  update sales_orders set
    status              = coalesce(p_update->>'status', status),
    deposit             = coalesce((p_update->>'deposit')::numeric, deposit),
    outstanding_balance = coalesce((p_update->>'outstandingBalance')::numeric, outstanding_balance),
    due_date            = coalesce(_d(p_update,'dueDate'), due_date),
    payment_method      = coalesce(nullif(p_update->>'paymentMethod',''), payment_method),
    inv_no              = coalesce(nullif(p_update->>'invNo',''), inv_no),
    tax_no1             = coalesce(nullif(p_update->>'taxNo1',''), tax_no1),
    tax_no2             = coalesce(nullif(p_update->>'taxNo2',''), tax_no2),
    -- D89 — ช่องเลขใบเสร็จของกิจการที่ไม่จด VAT (คู่ขนานกับ tax_no1/tax_no2 ด้านบน)
    rcpt_no1            = coalesce(nullif(p_update->>'rcptNo1',''), rcpt_no1),
    rcpt_no2            = coalesce(nullif(p_update->>'rcptNo2',''), rcpt_no2),
    check_detail1       = coalesce(p_update->>'checkDetail1', check_detail1),
    check_detail2       = coalesce(p_update->>'checkDetail2', check_detail2),
    doc_to_print        = coalesce(nullif(p_update->>'docToPrint',''), doc_to_print),
    next_status         = coalesce(nullif(p_update->>'nextStatus',''), next_status),
    doc_date1           = coalesce(_d(p_update,'docDate1'), doc_date1),
    doc_date2           = coalesce(_d(p_update,'docDate2'), doc_date2),
    dep_inv_no          = coalesce(nullif(p_update->>'depInvNo',''), dep_inv_no),
    dep_inv_date        = coalesce(_d(p_update,'depInvDate'), dep_inv_date),
    dep_inv_amount      = coalesce((p_update->>'depInvAmount')::numeric, dep_inv_amount),
    dep_due_date        = coalesce(_d(p_update,'depDueDate'), dep_due_date),
    -- D156 — ยอดรับชำระแล้ว ณ วันออกใบแจ้งหนี้/ใบส่งสินค้า (ออเดอร์แบ่งงวด) · เขียนครั้งเดียวตอนออกเลข
    inv_paid_before     = coalesce((p_update->>'invPaidBefore')::numeric, inv_paid_before)
  where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;

  if p_revenue is not null and p_revenue <> 'null'::jsonb then
    -- idempotency: RECEIVE_REVENUE key ชน unique = เคยลงบัญชีแล้ว → duplicate (ไม่ลงซ้ำ)
    begin
      insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
      values (v_tenant, 'RECEIVE_REVENUE', p_revenue->>'idempotencyKey', 'ok',
              'รายรับจากขาย ' || p_qu_no, p_revenue);
    exception when unique_violation then
      v_dup := true;
    end;

    if not v_dup then
      -- ★ D145 — รับเงินของงวด: ต้องเป็นงวดถัดไป (รับตามลำดับ) · ตรวจก่อนลงบิล
      v_inst_seq := nullif(p_revenue->>'installmentSeq', '')::int;
      if v_inst_seq is not null then
        select min(seq) into v_next from sales_installments i
         where i.tenant_id = v_tenant and i.qu_no = p_qu_no and not sales_installment_paid(v_tenant, p_qu_no, i.seq);
        if v_next is distinct from v_inst_seq then
          raise exception 'ต้องรับงวดที่ % ก่อน (รับตามลำดับงวด)', coalesce(v_next::text, '-');
        end if;
        select amount into v_planned from sales_installments
         where tenant_id = v_tenant and qu_no = p_qu_no and seq = v_inst_seq;
      end if;

      v_tx_id := next_tx_id();
      insert into transactions(
        tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
        description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
        net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, idempotency_key, source
      ) values (
        v_tenant, v_tx_id, _d(p_revenue,'taxInvoiceDate'), 'รายรับ',
        nullif(p_revenue->>'accountName',''), p_revenue->>'category', p_revenue->>'contactName',
        nullif(p_revenue->>'contactId',''),
        p_revenue->>'description',
        coalesce((p_revenue->>'baseAmount')::numeric,0), coalesce((p_revenue->>'discount')::numeric,0),
        coalesce((p_revenue->>'amountAfterDiscount')::numeric,0), coalesce((p_revenue->>'vatAmount')::numeric,0),
        coalesce((p_revenue->>'whtRate')::numeric,0), coalesce((p_revenue->>'whtAmount')::numeric,0),
        coalesce((p_revenue->>'netAmount')::numeric,0),
        nullif(p_revenue->>'taxInvoiceNo',''), _d(p_revenue,'taxInvoiceDate'),
        'ปกติ', p_entity, p_revenue->>'idempotencyKey', 'sales'
      );

      for it in select value from jsonb_array_elements(coalesce(p_revenue->'items','[]'::jsonb)) loop
        idx := idx + 1;
        insert into transaction_items(tenant_id, item_id, tx_id, item_name, quantity, in_vat, ex_vat, total_price)
        values (v_tenant, v_tx_id || '-' || lpad(idx::text,2,'0'), v_tx_id, it->>'itemName',
                coalesce((it->>'quantity')::numeric,1), coalesce((it->>'inVat')::numeric,0),
                coalesce((it->>'exVat')::numeric,0), coalesce((it->>'totalPrice')::numeric,0));
      end loop;

      -- ★ D143 — แถวการรับเงินของครั้งนี้ (วิธีชำระ/เช็ค/เลขเอกสารของครั้งนี้เอง)
      --   seq = ครั้งที่รับของออเดอร์นี้ · ไม่ลงซ้ำเพราะอยู่ใต้ `not v_dup` เหมือนบิล
      insert into sales_payments(tenant_id, entity_id, qu_no, seq, label, amount, method, cheque_detail,
                                 doc_date, doc_no, tx_id, installment_seq)
      values (v_tenant, p_entity, p_qu_no,
              (select coalesce(max(seq), 0) + 1 from sales_payments
                where tenant_id = v_tenant and qu_no = p_qu_no),
              coalesce(nullif(p_revenue->>'paymentLabel', ''), 'รับชำระ'),
              coalesce((p_revenue->>'netAmount')::numeric, 0),
              nullif(p_revenue->>'paymentMethod', ''), nullif(p_revenue->>'chequeDetail', ''),
              _d(p_revenue, 'taxInvoiceDate'), nullif(p_revenue->>'taxInvoiceNo', ''), v_tx_id, v_inst_seq);

      -- ★ D145 — งวดที่รับแล้วเก็บยอดที่รับจริง · ส่วนต่างจากยอดงวดไปลงงวดสุดท้ายที่ยังไม่รับ
      --   🚨 งวดสุดท้ายต้องรับเต็ม (ไม่งั้นยอดค้างไม่มีงวดรองรับ) · ส่วนต่างทำให้งวดสุดท้าย ≤ 0 = ปฏิเสธ
      if v_inst_seq is not null then
        v_net := round(coalesce((p_revenue->>'netAmount')::numeric, 0), 2);
        update sales_installments set amount = v_net
         where tenant_id = v_tenant and qu_no = p_qu_no and seq = v_inst_seq;
        select max(seq) into v_last from sales_installments i
         where i.tenant_id = v_tenant and i.qu_no = p_qu_no and not sales_installment_paid(v_tenant, p_qu_no, i.seq);
        if round(v_planned - v_net, 2) <> 0 then
          if v_last is null then
            raise exception 'งวดสุดท้ายต้องรับเต็มยอดค้าง % — ถ้าลูกค้าจ่ายไม่ครบ ให้ปรับงวดเพิ่มงวดก่อน', v_planned;
          end if;
          select round(amount + (v_planned - v_net), 2) into v_last_amt from sales_installments
           where tenant_id = v_tenant and qu_no = p_qu_no and seq = v_last;
          if v_last_amt <= 0 then
            raise exception 'ยอดที่รับเกินจนงวดสุดท้ายไม่เหลือยอด — ปรับงวดก่อนรับเงิน';
          end if;
          update sales_installments set amount = v_last_amt
           where tenant_id = v_tenant and qu_no = p_qu_no and seq = v_last;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'duplicate', v_dup, 'tx_id', v_tx_id);
end $$;
revoke execute on function fn_apply_order_action(text, text, jsonb, jsonb) from public, anon;
grant execute on function fn_apply_order_action(text, text, jsonb, jsonb) to authenticated, service_role;

-- ── แก้วิธีชำระ (D144) — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20261030000100_sales_edit_payment.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_sales_edit_payment(text, integer, text, text, text);
create or replace function fn_sales_edit_payment(
  p_entity text,
  p_qu_no text, p_seq integer, p_method text, p_cheque text, p_account text
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_pay sales_payments%rowtype;
  v_tx transactions%rowtype;
  v_method text := nullif(trim(coalesce(p_method, '')), '');
  v_cheque text := nullif(trim(coalesce(p_cheque, '')), '');
  v_account text := nullif(trim(coalesce(p_account, '')), '');
  v_last int;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('sales.config') then
    raise exception 'แก้วิธีชำระได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป';
  end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  -- 🚨 ชุดเดียวกับ PAY_METHODS ใน lib/sales/payments.ts (เทสเทียบ)
  if v_method is null or not (v_method = any (array['โอนเงิน', 'เงินสด', 'บัตรเครดิต', 'เช็ค'])) then
    raise exception 'วิธีชำระไม่ถูกต้อง';
  end if;
  if v_method = 'เช็ค' and v_cheque is null then
    raise exception 'เปลี่ยนเป็นเช็ค ต้องกรอกรายละเอียดเช็คด้วย';
  end if;
  if v_method <> 'เช็ค' then v_cheque := null; end if;

  select * into v_pay from sales_payments
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no and seq = p_seq for update;
  if not found then raise exception 'ไม่พบการรับเงินครั้งนี้ (อาจถูกแก้จากอีกเครื่องไปแล้ว — โหลดหน้าใหม่)'; end if;

  if v_pay.tx_id is not null then
    select * into v_tx from transactions
     where tenant_id = v_tenant and tx_id = v_pay.tx_id for update;
    if found and v_tx.status = 'ยกเลิก' then
      raise exception 'บิลรายรับ % ของครั้งนี้ถูกยกเลิกไปแล้ว — แก้วิธีชำระไม่ได้', v_pay.tx_id;
    end if;
  end if;

  if v_account is not null and not exists (
    select 1 from bank_accounts where tenant_id = v_tenant and account_name = v_account
  ) then
    raise exception 'ไม่พบบัญชี "%" ในระบบ — ตรวจที่ ตั้งค่า → กิจการ (บัญชีรับรายได้จากการขาย)', v_account;
  end if;

  -- 1) แถวการรับเงิน
  update sales_payments set method = v_method, cheque_detail = v_cheque
   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq;

  -- 2) บิลรายรับ — บัญชี + วงเล็บท้ายคำอธิบาย ("อ้างอิง QU: … (เงินสด)" → "(โอนเงิน)")
  if v_tx.tx_id is not null then
    update transactions set
      account_name = coalesce(v_account, account_name),
      description = case
        when coalesce(description, '') ~ '\([^()]*\)\s*$'
          then regexp_replace(description, '\([^()]*\)\s*$', '(' || v_method || ')')
        else trim(coalesce(description, '') || ' (' || v_method || ')')
      end
     where tenant_id = v_tenant and tx_id = v_tx.tx_id;
  end if;

  -- 3) ช่องเดิมบนออเดอร์
  select max(seq) into v_last from sales_payments where tenant_id = v_tenant and qu_no = p_qu_no;
  update sales_orders set
    payment_method = case when p_seq = v_last then v_method else payment_method end,
    check_detail1  = case when v_pay.label = 'มัดจำ' then v_cheque else check_detail1 end,
    check_detail2  = case when v_pay.label <> 'มัดจำ' then v_cheque else check_detail2 end
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no;

  return jsonb_build_object(
    'ok', true,
    'from_method', v_pay.method,
    'from_account', v_tx.account_name,
    'to_account', coalesce(v_account, v_tx.account_name),
    'tx_id', v_tx.tx_id,
    'doc_no', v_pay.doc_no
  );
end $fn$;
revoke execute on function fn_sales_edit_payment(text, text, integer, text, text, text) from public, anon;
grant execute on function fn_sales_edit_payment(text, text, integer, text, text, text) to authenticated, service_role;

-- ── ตั้ง/ปรับแผนงวด (D145) — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20261030000101_sales_installments.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_sales_set_plan(text, jsonb);
create or replace function fn_sales_set_plan(p_entity text, p_qu_no text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_order sales_orders%rowtype;
  v_max_locked int;
  v_locked_unpaid numeric;
  v_remain numeric;
  v_sum numeric := 0;
  v_ship int := 0;
  v_n int := 0;
  v_sent boolean;
  r jsonb;
  v_amt numeric;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์แก้แผนงวด'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then raise exception 'แผนงวดไม่ถูกต้อง'; end if;

  select * into v_order from sales_orders where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  if v_order.status in ('ยกเลิก', 'ปิดการขาย') then
    raise exception 'ออเดอร์ % % แล้ว — ปรับงวดไม่ได้', p_qu_no, v_order.status;
  end if;
  if exists (
    select 1 from sales_payments p
      left join transactions t on t.tenant_id = p.tenant_id and t.tx_id = p.tx_id
     where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.installment_seq is null
       and coalesce(t.status, 'ปกติ') <> 'ยกเลิก'
  ) then
    raise exception 'ออเดอร์นี้รับเงินแบบเดิม (มัดจำ/ยอดค้าง) ไปแล้ว — ใช้ปุ่มเดิมจนปิดการขาย';
  end if;
  v_sent := v_order.status in ('รอคลังจัดส่ง', 'ส่งของแล้วรอชำระยอดค้าง', 'ส่งของแล้วรอชำระเงิน');

  -- งวดที่ล็อก = รับแล้ว หรือออกใบแจ้งหนี้แล้ว · ต้องเป็นก้อนต้นแผน (เลขงวดต่อกันจาก 1)
  select max(seq) into v_max_locked from sales_installments i
   where i.tenant_id = v_tenant and i.qu_no = p_qu_no
     and (i.inv_no is not null or sales_installment_paid(v_tenant, p_qu_no, i.seq));
  if v_max_locked is not null and exists (
    select 1 from sales_installments i
     where i.tenant_id = v_tenant and i.qu_no = p_qu_no and i.seq < v_max_locked
       and i.inv_no is null and not sales_installment_paid(v_tenant, p_qu_no, i.seq)
  ) then
    raise exception 'แผนงวดเดิมผิดลำดับ (มีงวดที่ยังไม่ล็อกอยู่ก่อนงวดที่ล็อก) — ติดต่อผู้ดูแลระบบ';
  end if;

  select coalesce(sum(amount), 0) into v_locked_unpaid from sales_installments i
   where i.tenant_id = v_tenant and i.qu_no = p_qu_no and i.seq <= coalesce(v_max_locked, 0)
     and not sales_installment_paid(v_tenant, p_qu_no, i.seq);
  v_remain := round(coalesce(v_order.outstanding_balance, 0) - v_locked_unpaid, 2);

  delete from sales_installments where tenant_id = v_tenant and qu_no = p_qu_no and seq > coalesce(v_max_locked, 0);

  for r in select value from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_amt := round(coalesce((r->>'amount')::numeric, 0), 2);
    if v_amt <= 0 then raise exception 'งวดที่ % ยอดต้องมากกว่า 0', coalesce(v_max_locked, 0) + v_n; end if;
    if coalesce(trim(r->>'label'), '') = '' then raise exception 'ทุกงวดต้องมีชื่อ'; end if;
    if coalesce((r->>'ship_point')::boolean, false) then
      if v_sent then raise exception 'ส่งคลังไปแล้ว — ไม่ต้องเลือกจุดส่งของ'; end if;
      v_ship := v_ship + 1;
    end if;
    v_sum := v_sum + v_amt;
    insert into sales_installments(tenant_id, entity_id, qu_no, seq, label, percent, amount, due_date, ship_point)
    values (v_tenant, p_entity, p_qu_no, coalesce(v_max_locked, 0) + v_n, trim(r->>'label'),
            nullif(r->>'percent', '')::numeric, v_amt, nullif(r->>'due_date', '')::date,
            coalesce((r->>'ship_point')::boolean, false));
  end loop;

  if v_n = 0 and v_max_locked is not null and v_remain > 0 then
    raise exception 'ยังค้างอีก % บาท — ต้องมีอย่างน้อย 1 งวดรองรับ', v_remain;
  end if;
  if v_n > 0 and abs(v_sum - v_remain) >= 0.005 then
    raise exception 'งวดที่ยังไม่รับรวมได้ % แต่ต้องแบ่งให้ได้ % — ต้องเท่ากันพอดี', v_sum, v_remain;
  end if;
  select v_ship + count(*) into v_ship from sales_installments i
   where i.tenant_id = v_tenant and i.qu_no = p_qu_no and i.seq <= coalesce(v_max_locked, 0)
     and i.ship_point and not sales_installment_paid(v_tenant, p_qu_no, i.seq);
  if v_ship > 1 then raise exception 'จุดส่งของเลือกได้งวดเดียว'; end if;

  return jsonb_build_object('ok', true, 'locked', coalesce(v_max_locked, 0), 'rows', v_n);
end $fn$;
revoke execute on function fn_sales_set_plan(text, text, jsonb) from public, anon;
grant execute on function fn_sales_set_plan(text, text, jsonb) to authenticated, service_role;

-- ── ใบแจ้งหนี้รายงวด (D145) — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_sales_installment_invoice(text, integer, text, date, date);
create or replace function fn_sales_installment_invoice(
  p_entity text,
  p_qu_no text, p_seq integer, p_inv_no text, p_inv_date date, p_due_date date
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_status text;
  v_next int;
  v_inst sales_installments%rowtype;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกใบแจ้งหนี้'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.write');
  select status into v_status from sales_orders where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  if v_status in ('ยกเลิก', 'ปิดการขาย') then raise exception 'ออเดอร์ % % แล้ว', p_qu_no, v_status; end if;

  select * into v_inst from sales_installments where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq for update;
  if not found then raise exception 'ไม่พบงวดที่ %', p_seq; end if;
  if v_inst.inv_no is not null then raise exception 'งวดที่ % ออกใบแจ้งหนี้ไปแล้ว (%)', p_seq, v_inst.inv_no; end if;
  select min(seq) into v_next from sales_installments i
   where i.tenant_id = v_tenant and i.qu_no = p_qu_no and not sales_installment_paid(v_tenant, p_qu_no, i.seq);
  if v_next is distinct from p_seq then
    raise exception 'ออกใบแจ้งหนี้ได้เฉพาะงวดถัดไป (งวดที่ %)', v_next;
  end if;
  if coalesce(trim(p_inv_no), '') = '' then raise exception 'ไม่มีเลขใบแจ้งหนี้'; end if;
  if fn_doc_no_taken(v_tenant, 'sales_inv', p_entity, trim(p_inv_no)) then
    raise exception 'เลข % มีเอกสารใช้อยู่แล้ว', trim(p_inv_no);
  end if;

  update sales_installments set inv_no = trim(p_inv_no), inv_date = coalesce(p_inv_date, (now() at time zone 'Asia/Bangkok')::date),   -- ★ 0114 R3
         due_date = coalesce(p_due_date, due_date)
   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq;
  -- ★ D146 — ใบแจ้งหนี้งวดแรกออกแล้ว = แก้ใบเสนอราคาไม่ได้อีก (fn_update_quotation รับแค่ 'รอคอนเฟิร์ม')
  --   สถานะเดียวกับใบแจ้งหนี้มัดจำแบบเดิม (D45) — ใบอยู่ในมือลูกค้าแล้ว ยอดสุทธิห้ามเปลี่ยน
  update sales_orders set status = 'รอชำระมัดจำ'
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no and status = 'รอคอนเฟิร์ม';
  return jsonb_build_object('ok', true, 'inv_no', trim(p_inv_no));
end $fn$;
revoke execute on function fn_sales_installment_invoice(text, text, integer, text, date, date) from public, anon;
grant execute on function fn_sales_installment_invoice(text, text, integer, text, date, date) to authenticated, service_role;

-- ── ยกเลิกใบแจ้งหนี้รายงวด — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20261030000102_sales_installment_invoice_status.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_sales_void_installment_invoice(text, integer);
create or replace function fn_sales_void_installment_invoice(p_entity text, p_qu_no text, p_seq integer)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_inv text;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('sales.config') then raise exception 'ยกเลิกใบแจ้งหนี้ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  select inv_no into v_inv from sales_installments
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no and seq = p_seq for update;
  if not found then raise exception 'ไม่พบงวดที่ %', p_seq; end if;
  if v_inv is null then raise exception 'งวดที่ % ยังไม่ได้ออกใบแจ้งหนี้', p_seq; end if;
  if sales_installment_paid(v_tenant, p_qu_no, p_seq) then
    raise exception 'งวดที่ % รับเงินแล้ว — ยกเลิกใบแจ้งหนี้ไม่ได้', p_seq;
  end if;
  update sales_installments set inv_no = null, inv_date = null
   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq;
  -- ★ D146 — ยังไม่รับเงินสักงวดและไม่เหลือใบแจ้งหนี้ใบไหน → กลับไปแก้ใบเสนอราคาได้ (เหมือน fn_void_deposit_invoice)
  update sales_orders o set status = 'รอคอนเฟิร์ม'
   where o.tenant_id = v_tenant and o.entity_id = p_entity and o.qu_no = p_qu_no and o.status = 'รอชำระมัดจำ'
     and not exists (select 1 from sales_installments i where i.tenant_id = v_tenant and i.qu_no = p_qu_no
                      and (i.inv_no is not null or sales_installment_paid(v_tenant, p_qu_no, i.seq)));
  return jsonb_build_object('ok', true, 'inv_no', v_inv);
end $fn$;
revoke execute on function fn_sales_void_installment_invoice(text, text, integer) from public, anon;
grant execute on function fn_sales_void_installment_invoice(text, text, integer) to authenticated, service_role;

-- ── ยกเลิกใบแจ้งหนี้มัดจำ (D45) — ออเดอร์ของกิจการที่เลือก
--    ยกจาก 20260827000051_roles_caps.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_void_deposit_invoice(text);
create or replace function fn_void_deposit_invoice(p_entity text, p_qu_no text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_status text; v_old text; v_tenant uuid := my_tenant();
begin
  -- 🚨 ระดับหัวหน้าเท่านั้น เหตุผลเดียวกับ fn_cancel_order
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกใบแจ้งหนี้มัดจำ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');

  select status, dep_inv_no into v_status, v_old from sales_orders
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;
  if v_status is null then return jsonb_build_object('ok', false, 'error', 'ไม่พบออเดอร์ ' || p_qu_no); end if;
  if v_status <> 'รอชำระมัดจำ' then
    return jsonb_build_object('ok', false, 'error', 'ยกเลิกได้เฉพาะออเดอร์ที่สถานะ "รอชำระมัดจำ" (ตอนนี้: ' || v_status || ')');
  end if;

  update sales_orders set
    status = 'รอคอนเฟิร์ม',
    dep_inv_no = null, dep_inv_date = null, dep_inv_amount = 0, dep_due_date = null,
    doc_to_print = null, next_status = null
  where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;

  return jsonb_build_object('ok', true, 'dep_inv_no', v_old);
end $$;
revoke execute on function fn_void_deposit_invoice(text, text) from public, anon;
grant execute on function fn_void_deposit_invoice(text, text) to authenticated, service_role;

-- ── ยกเลิกออเดอร์ (+ ใบลดหนี้ D159) — ออเดอร์ของกิจการที่เลือก · เลขใบลดหนี้ของกิจการนั้น
--    ยกจาก 20261126000114_fable_review_fixes.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_cancel_order(text, jsonb);
create or replace function fn_cancel_order(p_entity text, p_qu_no text, p_credit jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  -- D91 — ซ่อนคู่ จ่าย/รับ ออกจากฟอร์ม ภส. ได้ไหม (คำถามอยู่ที่ fn_excise_months_open ที่เดียว)
  v_hide boolean := false; v_locked text[];
  v_order sales_orders%rowtype;
  v_ref text; mv record; v_before numeric; v_after numeric;
  v_reversed int := 0;
  v_tenant uuid := my_tenant();
  -- D159 — ใบลดหนี้
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_has_vat boolean; v_cn_required boolean;
  v_cn_no text; v_cn_date date; v_cn_tx text; v_reason text; v_detail text; v_acc text;
  v_min_date date; v_entity text; s record;
begin
  -- 🚨 ยกเลิก = void ใบกำกับภาษีที่ออกไปแล้ว + คืนสต็อก → **ระดับหัวหน้าเท่านั้น**
  --    ใช้ sales.config (มีแต่ sales_manager กับ main) จงใจไม่ใช่ sales.write
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกออเดอร์ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  select * into v_order from sales_orders
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบออเดอร์ ' || p_qu_no); end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);
  -- ★ D160 — มีใบลดหนี้บางส่วนแล้ว = ยกเลิกทั้งออเดอร์ไม่ได้ (คืนสต็อก/ภาษีจะซ้ำกับที่คืนไปแล้ว)
  --   ฝาแฝด TS: CANCEL_AFTER_PARTIAL_TEXT ใน lib/sales/creditNote.ts
  if exists (select 1 from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and cn.kind <> 'cancel') then
    raise exception 'ออเดอร์นี้มีใบลดหนี้บางส่วนแล้ว — ยกเลิกทั้งออเดอร์ไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) ให้กด ออกใบลดหนี้ สำหรับส่วนที่เหลือแทน';
  end if;

  -- ★ D159 — ใบกำกับที่มี VAT ของออเดอร์นี้: อยู่งวดที่ยื่น ภพ.30 แล้ว หรือเดือนก่อน = ห้ามยกเลิกแบบเดิม
  --   (ภาษีขายจะหายจากงวดเดิมย้อนหลัง) ต้องออกใบลดหนี้ · ฝาแฝด TS: cancelMode() ใน lib/sales/creditNote.ts
  select exists (select 1 from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0),
         exists (select 1 from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0
                   and (to_char(t.transaction_date, 'YYYY-MM') <> to_char(v_today, 'YYYY-MM')
                        or exists (select 1 from tax_filings f
                                    where f.tenant_id = v_tenant and f.entity_id = t.entity_id and f.kind = 'vat'
                                      and f.period = to_char(t.transaction_date, 'YYYY-MM') and f.reopened_at is null)))
    into v_has_vat, v_cn_required;

  if p_credit is null then
    if v_cn_required then
      raise exception 'ออเดอร์นี้มีใบกำกับภาษีในเดือนก่อน หรือเดือนที่ยื่น ภ.พ.30 แล้ว — ยกเลิกแบบเดิมจะทำให้ภาษีขายหายจากงวดเดิม ต้องออกใบลดหนี้';
    end if;
  -- 1) void รายรับที่ลงบัญชีแล้ว (deposit + balance)
  update transactions set status = 'ยกเลิก'
    where tenant_id = v_tenant
      and (idempotency_key in (v_ref, v_ref || '-balance')
           -- ★ D145 — บิลของทุกงวด (key ไม่ใช่ ref/-balance) ตามแถวการรับเงิน
           or tx_id in (select p.tx_id from sales_payments p
                         where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null))
      and status <> 'ยกเลิก';
  else
    -- ── ออกใบลดหนี้ (ม.86/10) · บิลรายรับเดิมคงสถานะปกติ ⇒ ภพ.30 งวดเดิมไม่ขยับ ──
    if not v_has_vat then raise exception 'ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้ — ยกเลิกแบบเดิมได้เลย'; end if;
    v_reason := p_credit->>'reason';
    v_detail := coalesce(trim(p_credit->>'detail'), '');
    if v_reason is null or v_reason <> all (array['return','refund_advance','price_error','other']) then
      raise exception 'เลือกเหตุที่ออกใบลดหนี้';
    end if;
    if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
    v_cn_date := coalesce(nullif(p_credit->>'date', '')::date, v_today);
    if v_cn_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;
    select max(coalesce(t.tax_invoice_date, t.transaction_date)), min(t.entity_id) into v_min_date, v_entity
      from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0;
    if v_cn_date < v_min_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_min_date; end if;
    if not coalesce((select e.is_vat from entities e where e.tenant_id = v_tenant and e.entity_id = v_entity), false) then
      raise exception 'กิจการที่ออกใบกำกับไม่ได้จดทะเบียน VAT แล้ว — ออกใบลดหนี้ไม่ได้';
    end if;
    v_acc := nullif(trim(p_credit->>'refund_account'), '');
    if v_acc is not null and not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
      raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
    end if;

    -- ★ ยอด = ผลรวมของที่บันทึกไว้ในบิลเดิมตรง ๆ (ไม่ถอด VAT ใหม่ — สูตรเงินมีที่เดียว)
    select coalesce(sum(t.base_amount), 0) as base, coalesce(sum(t.discount), 0) as disc,
           coalesce(sum(t.amount_after_discount), 0) as pre, coalesce(sum(t.vat_amount), 0) as vat,
           coalesce(max(t.wht_rate), 0) as wrate, coalesce(sum(t.wht_amount), 0) as wht,
           coalesce(sum(t.net_amount), 0) as net,
           min(t.category) as cat, min(t.contact_name) as cname, min(t.contact_id) as cid,
           jsonb_agg(jsonb_build_object('tx_id', t.tx_id, 'doc_no', t.tax_invoice_no,
                     'date', coalesce(t.tax_invoice_date, t.transaction_date),
                     'pre_vat', t.amount_after_discount, 'vat', t.vat_amount) order by t.transaction_date, t.tx_id) as refs,
           string_agg(t.tax_invoice_no, ', ' order by t.transaction_date, t.tx_id) as nos
      into s from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0;

    v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_cn_date);
    v_cn_tx := next_tx_id();
    insert into transactions(
      tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
      description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
      net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, ap_ar_status, idempotency_key, source
    ) values (
      v_tenant, v_cn_tx, v_cn_date, 'ลดหนี้ขาย', v_acc, s.cat, s.cname, s.cid,
      'ใบลดหนี้ ' || v_cn_no || ' อ้างใบกำกับ ' || coalesce(s.nos, '-') || ' (ยกเลิก ' || v_ref || ')',
      s.base, s.disc, s.pre, s.vat, s.wrate, s.wht, s.net, v_cn_no, v_cn_date, 'ปกติ', v_entity,
      case when v_acc is null then 'AP' end, 'CN:' || v_ref, 'sales'
    );
    insert into sales_credit_notes(tenant_id, cn_no, qu_no, entity_id, cn_date, reason, detail, reason_text,
                                   refs, original_value, correct_value, diff_value, vat_amount, total_amount,
                                   refund_amount, wht_amount, refund_account, tx_id)
    values (v_tenant, v_cn_no, p_qu_no, v_entity, v_cn_date, v_reason, v_detail,
            coalesce(nullif(trim(p_credit->>'reason_text'), ''), v_reason),
            s.refs, s.pre, 0, s.pre, s.vat, round(s.pre + s.vat, 2), s.net, s.wht, v_acc, v_cn_tx);
  end if;

  -- 2) คืน warehouse_stock ตาม stock_moves OUT ที่ยังไม่ถูกคืน
  for mv in
    select item_code, item_name, qty from stock_moves
    where tenant_id = v_tenant and entity_id = v_order.entity_id
      and ref_no = v_ref and action = 'OUT'
      and not exists (select 1 from stock_moves r
                      where r.tenant_id = stock_moves.tenant_id
                        and r.entity_id = stock_moves.entity_id
                        and r.ref_no = v_ref and r.action = 'IN'
                        and r.item_code = stock_moves.item_code)
  loop
    select qty into v_before from warehouse_stock
      where item_code = mv.item_code and tenant_id = v_tenant and entity_id = v_order.entity_id
      for update;
    if found then
      v_after := coalesce(v_before,0) + mv.qty;
      update warehouse_stock set qty = v_after
        where item_code = mv.item_code and tenant_id = v_tenant and entity_id = v_order.entity_id;
      insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                              ref_no, qty_after, user_name, remarks)
      values (v_tenant, v_order.entity_id, mv.item_code, mv.item_name, coalesce(v_before,0),
              'IN', mv.qty, v_ref, v_after, 'system', 'คืนสต็อก: ยกเลิกออเดอร์');
      v_reversed := v_reversed + 1;
    end if;
  end loop;

  -- 3) คืนสต็อกผลิตสุรา ถ้าเคยตัด
  if exists (select 1 from integration_log
             where tenant_id = v_tenant and action='SELL_PRODUCT'
               and idempotency_key = v_ref and status='ok') then
    insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
    select v_tenant, v_order.entity_id, v_today, 'รับ',   -- ★ 0114 R3: เดิม current_date (UTC)
           li->>'product_id', (li->>'amount')::numeric,
           'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref, v_ref
    from integration_log, jsonb_array_elements(payload) li
    where tenant_id = v_tenant and action='SELL_PRODUCT'
      and idempotency_key = v_ref and status='ok';

    /*
     * D91 — ยกเลิกแล้วต้องไม่ไปกวนฟอร์มสรรพสามิต **แต่ห้ามแก้ฟอร์มที่ยื่นไปแล้ว**
     *
     * ★ ตัดสิน ณ ตอนกดยกเลิก แล้วแช่ผลไว้ในคอลัมน์ — ห้ามไปตัดสินตอนเปิดดูฟอร์ม
     *   ไม่งั้นพอเดือนนั้นถูกปิดทีหลัง แถวจะโผล่กลับมาเอง = ฟอร์มเปลี่ยนย้อนหลังอีกแบบ
     * 🚨 **เลิกถาม report_runs แล้ว** (D90 ถามผิดตาราง — นั่นคือเช็กลิสต์ ไม่ใช่ตัวล็อก)
     *   คำถามที่ถูกคือ "เดือนนั้นถูกปิดบัญชีสรรพสามิตหรือยัง" ซึ่งผู้ใช้ประกาศเอง
     * ★ คำถามอยู่ที่ fn_excise_months_open() ที่เดียว — ใช้ร่วมกับ fn_excise_recompute_hidden
     * ★ ซ่อนเป็นคู่ที่หักล้างกันพอดีเสมอ → ยอดคงเหลือบนฟอร์มยังตรงกับสต็อกจริง
     */
    v_hide := fn_excise_months_open(v_tenant, v_order.entity_id, v_ref);

    if v_hide then
      update log_product set excise_hidden = true
        where tenant_id = v_tenant and entity_id = v_order.entity_id and ref_no = v_ref;
    else
      -- เดือนไหนบ้างที่ปิดไปแล้ว — ส่งกลับให้หน้าจอขายบอกผู้ใช้ว่าต้องทำอะไรต่อ
      select array_agg(distinct m order by m) into v_locked
        from (
          select to_char(lp.doc_date,'YYYY-MM') as m
          from log_product lp
          where lp.tenant_id = v_tenant and lp.entity_id = v_order.entity_id and lp.ref_no = v_ref
        ) t
        where exists (
          select 1 from excise_month_close c
          where c.tenant_id = v_tenant and c.entity_id = v_order.entity_id
            and c.month = t.m and c.reopened_at is null
        );
    end if;

    update integration_log set status='duplicate', message='reversed by cancel'
      where tenant_id = v_tenant and action='SELL_PRODUCT'
        and idempotency_key = v_ref and status='ok';
  end if;

  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;

  return jsonb_build_object(
    'ok', true, 'reversed_stock', v_reversed, 'cn_no', v_cn_no,
    'excise_hidden', v_hide,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $$;
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

-- ── ใบลดหนี้บางส่วน (D160) — ออเดอร์ของกิจการที่เลือก · เลขใบลดหนี้ของกิจการนั้น
--    ยกจาก 20261106000107_sales_credit_note_partial.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
drop function if exists fn_sales_credit_note(text, jsonb);
create or replace function fn_sales_credit_note(p_entity text, p_qu_no text, p_cn jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_order sales_orders%rowtype;
  v_ref text; v_kind text; v_reason text; v_detail text; v_date date; v_acc text;
  v_pre numeric; v_vat numeric; v_total numeric; v_wht numeric; v_refund numeric;
  v_bill_pre numeric; v_bill_vat numeric; v_rem_pre numeric; v_rem_vat numeric;
  v_max_date date; v_entity text; s record;
  v_cn_no text; v_cn_tx text; v_restock boolean; v_items jsonb;
  it jsonb; v_item record; v_done numeric; v_qty numeric;
  m record; v_real numeric; v_before numeric; v_after numeric; v_liquor boolean := false;
  v_locked text[];
begin
  -- 🚨 ใบลดหนี้ = ลดภาษีขายที่ยื่นแล้ว + คืนเงิน → ระดับหัวหน้าเท่านั้น (เส้นเดียวกับยกเลิกออเดอร์ D85)
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  select * into v_order from sales_orders where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  if v_order.status <> 'ปิดการขาย' then
    raise exception 'ออกใบลดหนี้บางส่วนได้เฉพาะออเดอร์ที่ปิดการขายแล้ว';
  end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);

  v_kind := p_cn->>'kind';
  if v_kind is null or v_kind <> all (array['return','discount']) then raise exception 'เลือกว่าคืนสินค้าหรือลดราคา'; end if;
  v_reason := p_cn->>'reason';
  v_detail := coalesce(trim(p_cn->>'detail'), '');
  if v_reason is null or v_reason <> all (array['return','refund_advance','price_error','other']) then
    raise exception 'เลือกเหตุที่ออกใบลดหนี้';
  end if;
  if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
  v_date := coalesce(nullif(p_cn->>'date', '')::date, v_today);
  if v_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;

  select coalesce(sum(t.amount_after_discount), 0), coalesce(sum(t.vat_amount), 0),
         max(coalesce(t.tax_invoice_date, t.transaction_date)), min(t.entity_id)
    into v_bill_pre, v_bill_vat, v_max_date, v_entity
    from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก' and t.vat_amount > 0
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null));
  if v_bill_vat <= 0 then raise exception 'ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้'; end if;
  if v_date < v_max_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_max_date; end if;
  if not coalesce((select e.is_vat from entities e where e.tenant_id = v_tenant and e.entity_id = v_entity), false) then
    raise exception 'กิจการที่ออกใบกำกับไม่ได้จดทะเบียน VAT แล้ว — ออกใบลดหนี้ไม่ได้';
  end if;

  -- ★ ยอดที่ยังลดได้ = ใบกำกับทุกใบ − ใบลดหนี้ที่ออกไปแล้ว (ฝาแฝด partialRemaining ใน lib/sales/creditNote.ts)
  select round(v_bill_pre - coalesce(sum(cn.diff_value), 0), 2), round(v_bill_vat - coalesce(sum(cn.vat_amount), 0), 2)
    into v_rem_pre, v_rem_vat
    from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no;

  -- ★ ยอดคิดที่ lib (สูตรมีที่เดียว) · ที่นี่ตรวจแค่ขอบเขตและความสอดคล้อง — ยิง API ตรงก็ไม่รอด
  v_pre := round((p_cn->>'pre')::numeric, 2);
  v_vat := round((p_cn->>'vat')::numeric, 2);
  v_total := round((p_cn->>'total')::numeric, 2);
  v_wht := round(coalesce((p_cn->>'wht')::numeric, 0), 2);
  v_refund := round((p_cn->>'refund')::numeric, 2);
  if v_pre is null or v_pre <= 0 or v_vat is null or v_vat < 0 or v_wht < 0 then
    raise exception 'ยอดใบลดหนี้ไม่ถูกต้อง';
  end if;
  if round(v_pre + v_vat, 2) <> v_total or round(v_total - v_wht, 2) <> v_refund then
    raise exception 'ยอดใบลดหนี้ไม่สอดคล้องกัน (ก่อน VAT + VAT ต้องเท่ายอดรวม)';
  end if;
  if v_pre > v_rem_pre + 0.005 or v_vat > v_rem_vat + 0.005 then
    raise exception 'ลดได้ไม่เกินยอดที่เหลือ (ก่อน VAT % · VAT %)', v_rem_pre, v_rem_vat;
  end if;

  -- รายการที่คืน: ต้องเป็นของออเดอร์นี้ และไม่เกินจำนวนที่ยังไม่ได้คืน
  v_items := '[]'::jsonb;
  if v_kind = 'return' then
    if jsonb_array_length(coalesce(p_cn->'items', '[]'::jsonb)) = 0 then raise exception 'เลือกรายการที่ลูกค้าคืน'; end if;
    -- 🚨 รายการเดียวกันซ้ำในคำขอเดียว = ด่าน "ไม่เกินที่เหลือ" ข้างล่างนับแต่ใบเก่า → คืนเกินได้
    if (select count(*) from jsonb_array_elements(p_cn->'items')) <> (select count(distinct x->>'id') from jsonb_array_elements(p_cn->'items') x) then
      raise exception 'รายการที่คืนซ้ำกัน — รวมเป็นบรรทัดเดียว';
    end if;
    for it in select value from jsonb_array_elements(p_cn->'items') loop
      v_qty := (it->>'qty')::numeric;
      select soi.id, soi.item_name, soi.qty, soi.price into v_item from sales_order_items soi
        where soi.tenant_id = v_tenant and soi.qu_no = p_qu_no and soi.id = (it->>'id')::bigint;
      if not found then raise exception 'ไม่พบรายการ % ในออเดอร์นี้', it->>'id'; end if;
      select coalesce(sum((x->>'qty')::numeric), 0) into v_done
        from sales_credit_notes cn, jsonb_array_elements(cn.items) x
       where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and (x->>'id')::bigint = v_item.id;
      if v_qty is null or v_qty <= 0 or v_done + v_qty > v_item.qty + 0.000001 then
        raise exception '%: คืนได้ไม่เกิน %', v_item.item_name, v_item.qty - v_done;
      end if;
      v_items := v_items || jsonb_build_object('id', v_item.id, 'name', v_item.item_name, 'qty', v_qty, 'price', v_item.price);
    end loop;
  end if;

  v_acc := nullif(trim(p_cn->>'refund_account'), '');
  if v_acc is not null and not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
    raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
  end if;

  select min(t.category) as cat, min(t.contact_name) as cname, min(t.contact_id) as cid,
         coalesce(max(t.wht_rate), 0) as wrate,
         jsonb_agg(jsonb_build_object('tx_id', t.tx_id, 'doc_no', t.tax_invoice_no,
                   'date', coalesce(t.tax_invoice_date, t.transaction_date),
                   'pre_vat', t.amount_after_discount, 'vat', t.vat_amount) order by t.transaction_date, t.tx_id) as refs,
         string_agg(t.tax_invoice_no, ', ' order by t.transaction_date, t.tx_id) as nos
    into s from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก' and t.vat_amount > 0
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null));

  v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_date);
  v_cn_tx := next_tx_id();
  insert into transactions(
    tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
    description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
    net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, ap_ar_status, idempotency_key, source
  ) values (
    v_tenant, v_cn_tx, v_date, 'ลดหนี้ขาย', v_acc, s.cat, s.cname, s.cid,
    'ใบลดหนี้ ' || v_cn_no || ' (' || case v_kind when 'return' then 'คืนสินค้า' else 'ลดราคา' end
      || ') อ้างใบกำกับ ' || coalesce(s.nos, '-') || ' (' || v_ref || ')',
    v_pre, 0, v_pre, v_vat, s.wrate, v_wht, v_refund, v_cn_no, v_date, 'ปกติ', v_entity,
    case when v_acc is null then 'AP' end, 'CN:' || v_cn_no, 'sales'
  );

  v_restock := v_kind = 'return' and coalesce((p_cn->>'restock')::boolean, false);
  insert into sales_credit_notes(tenant_id, cn_no, qu_no, entity_id, cn_date, reason, detail, reason_text,
                                 refs, original_value, correct_value, diff_value, vat_amount, total_amount,
                                 refund_amount, wht_amount, refund_account, tx_id, kind, items, restocked)
  values (v_tenant, v_cn_no, p_qu_no, v_entity, v_date, v_reason, v_detail,
          coalesce(nullif(trim(p_cn->>'reason_text'), ''), v_reason),
          s.refs, v_rem_pre, round(v_rem_pre - v_pre, 2), v_pre, v_vat, v_total, v_refund, v_wht, v_acc, v_cn_tx,
          v_kind, v_items, v_restock);

  -- ── คืนเข้าสต็อก (ผู้ใช้เลือกทุกครั้ง) — คลัง + ฟอร์ม ภส. (สุรา = รับคืน) · ใช้แผนที่เมนูเดียวกับตอนส่งของ ──
  --   ★ อ้างอิงด้วยเลขใบลดหนี้ ไม่ใช่เลขออเดอร์ → ไม่ไปปนกับคู่ จ่าย/รับ ของการยกเลิก (D90/D91)
  if v_restock then
    for it in select value from jsonb_array_elements(v_items) loop
      select sm.product_id, coalesce(sm.multiplier, 1) as mult, sm.category into m
        from sale_menu sm
       where sm.tenant_id = v_tenant and sm.entity_id = v_order.entity_id and trim(sm.menu_name) = trim(it->>'name')
       limit 1;
      if m.product_id is null or trim(m.product_id) = '' then continue; end if;
      v_real := (it->>'qty')::numeric * m.mult;
      select qty into v_before from warehouse_stock
        where item_code = trim(m.product_id) and tenant_id = v_tenant and entity_id = v_order.entity_id for update;
      if found then
        v_after := coalesce(v_before, 0) + v_real;
        update warehouse_stock set qty = v_after
          where item_code = trim(m.product_id) and tenant_id = v_tenant and entity_id = v_order.entity_id;
        insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                                ref_no, qty_after, user_name, remarks)
        values (v_tenant, v_order.entity_id, trim(m.product_id), it->>'name', coalesce(v_before, 0), 'IN', v_real,
                v_cn_no, v_after, 'system', 'รับคืนสินค้า: ใบลดหนี้ ' || v_cn_no || ' (' || v_ref || ')');
      end if;
      if m.category = 'สุรา' and v_real > 0 then
        v_liquor := true;
        insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
        values (v_tenant, v_order.entity_id, v_date, 'รับ', trim(m.product_id), v_real,
                'รับคืนสินค้า ใบลดหนี้ ' || v_cn_no || ' (' || v_ref || ')', v_cn_no);
      end if;
    end loop;
    -- เดือนที่ปิดบัญชีสรรพสามิตไปแล้ว → บอกกลับให้หน้าจอเตือน (ไม่บล็อก · แพตเทิร์น D91)
    if v_liquor then
      select array_agg(c.month) into v_locked from excise_month_close c
       where c.tenant_id = v_tenant and c.entity_id = v_order.entity_id
         and c.month = to_char(v_date, 'YYYY-MM') and c.reopened_at is null;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'cn_no', v_cn_no,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $$;
revoke execute on function fn_sales_credit_note(text, text, jsonb) from public, anon;
grant execute on function fn_sales_credit_note(text, text, jsonb) to authenticated, service_role;

-- ── เดือนของคู่ จ่าย/รับ ยังเปิดอยู่ไหม — นับเฉพาะแถวของกิจการ + ปิดจาก authenticated
--    ยกจาก 20260901000058_excise_month_close.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
create or replace function fn_excise_months_open(p_tenant uuid, p_entity text, p_ref text)
returns boolean
language sql stable security definer set search_path = public as $fn$
  select not exists (
    select 1
    from (
      select distinct to_char(lp.doc_date, 'YYYY-MM') as m
      from log_product lp
      where lp.tenant_id = p_tenant and lp.entity_id = p_entity and lp.ref_no = p_ref
    ) t
    join excise_month_close c
      on c.tenant_id = p_tenant and c.entity_id = p_entity
     and c.month = t.m and c.reopened_at is null
  );
$fn$;
revoke execute on function fn_excise_months_open(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_excise_months_open(uuid, text, text) to service_role;

-- ── คำนวณการซ่อนคู่ จ่าย/รับ ใหม่ — จับคู่ออเดอร์พ่วงกิจการ
--    ยกจาก 20261202000116_entity_workspace_production.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118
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
     and so.entity_id = lp.entity_id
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

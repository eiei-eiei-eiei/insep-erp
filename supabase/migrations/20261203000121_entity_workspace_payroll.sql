-- ============================================================================
-- 0121 ทาง Y เฟส 5 — เงินเดือนทำตาม "กิจการที่เลือกอยู่" (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 3 · 4 · 5 · 6 · 9 · 11 · D192)
--
-- 🔧 ไฟล์นี้สร้างด้วย `node scripts/gen-0121.mjs` (ส่วน F ยกฟังก์ชันด้วยสคริปต์ + diff · D79/D85)
--    ส่วน 0-E (DDL) อยู่ที่ scripts/gen/0121-header.sql — แก้ที่นั่นแล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ:
--   0. ด่านก่อนลง (ล้มทั้งไฟล์ถ้าข้อมูลเดิมไม่ตรงสมมติฐาน — ไม่ลงครึ่งทาง)
--      + ตาราง "กิจการเงินเดือนเดิม" ต่อ tenant (_mig0121_pay) = payroll_entity → กิจการของงวด →
--        กิจการของพนักงาน → กิจการหลัก → กิจการแรก
--   A. ค่าตั้งเงินเดือน 6 kind เป็น "ต่อกิจการ" — 🚨 ย้ายค่าเดิม (ค่ากลาง) ไปผูกกิจการเงินเดือนเดิม
--      ไม่ทิ้งเป็นค่ากลาง (ไม่งั้นวันที่อีกกิจการเริ่มทำเงินเดือน จะได้บัญชีจ่ายเงินเดือนของบริษัทเดิมไปใช้)
--      ยุบ payroll_entity (Q9 — kind คงไว้ใน CHECK · แถวเก่าไม่มีใครอ่าน แบบ bar_entity D191)
--   B. คีย์ (สเปกส่วนที่ 5):
--      · B0 tenant ระบบที่ไม่มีกิจการ (platform/default) — ลบสูตรวันทำงานตั้งต้นที่ provision ใส่ไว้ (ไม่มีผลกับตัวเลข ·
--        เจอตอนลงครั้งแรก: ด่าน 0.5 หยุดทั้งไฟล์ ไม่มีอะไรลงครึ่งทาง)
--      · งวด PK → (tenant, entity, period_id) (Q7 — 2 บริษัทมีงวด PR-2026-05 ของตัวเองได้)
--      · payroll_items ได้ entity_id (backfill จากงวด) + PK/FK 3-4 คอลัมน์ชี้งวดและพนักงาน (ลูกอยู่กิจการเดียวกับแม่)
--      · กติกา pay_inputs / pay_components / pay_variables / pay_post_legs ได้ entity_id + PK (tenant, entity, code) (Q6)
--        🔁 ปรับจากสเปก: pay_post_legs เป็น "ตาราง config ขาลงบัญชี" (ไม่ใช่ลูกของงวด) ⇒ อยู่ชุดกติกา ไม่ใช่ FK ไปงวด
--      · pay_rates ใช้ร่วมทั้ง tenant — ไม่แตะ (Q6) · employees PK คงไว้ (รหัสพนักงานนับทั้ง tenant — สเปกส่วนที่ 5)
--   C. เลิกค่าปริยายของ entity_id (D187) — ลืมส่ง = not null ล้มดัง ไม่ตกกิจการหลักเงียบ ๆ
--   D. RLS ใหม่ทั้งชุด `entity_id = (select my_current_entity())` คง cap เดิมทุกตัว (drop policy เดิมจาก pg_policies · D85)
--   E. fn_payroll_data_entities() — ป้าย "กิจการนี้ยังไม่มีงวด — งวดเดิมอยู่ EIDxx" (สเปกส่วนที่ 11)
--   F. fn_post_payroll / fn_unpost_payroll รับ p_entity (กิจการของจอ = กิจการของงวด) + entity_guard
--      · บิลลงบัญชีเข้ากิจการของงวด (เลิก payload.entityId ที่มาจาก payroll_entity — ปิด 2 นิยามของ R1)
--      · คีย์กันซ้ำพ่วงกิจการ (`EID01:PR-2026-05-net`) — 2 กิจการลงงวดเดือนเดียวกันได้ไม่ชนกัน
--        ★ แถวเดิมใน transactions/integration_log ไม่แตะ · ถอนการลงบัญชีหาเจอทั้งคีย์ใหม่และคีย์เดิม (เฉพาะของกิจการนั้น)
--
-- ⚠️ ข้อมูลเดิม (ตรวจแล้ว 2026-12-03 ด้วย scripts/payroll-snapshot.ts --precheck + ด่านข้อ 0):
--    DB ลูกค้า: aim งวด 11 · พนักงาน 8 · บิลที่ลงไว้ 57 — อยู่ EID01 ทั้งหมด (= payroll_entity) ⇒ ไม่ย้ายแถวไหนเลย
--    DB เจ้าของ: ยังไม่มีงวด/พนักงาน — มีแต่กติกาตั้งต้น ⇒ ผูกกิจการหลัก
-- 🚫 ไม่แตะสูตรเงินเดือน/ภาษี/สปส. ใด ๆ — เปลี่ยนแค่ "แถวไหนเห็น/เข้า" + "ค่าตั้งของกิจการไหน"
-- ★ ไม่มีตารางใหม่ (D118 ไม่เกี่ยว · fn_mig_truncate เรียงตารางเงินเดือนก่อน entities อยู่แล้ว)
-- ★ definer ใหม่ 1 ตัว + สร้างใหม่ 2 ตัว (ลายเซ็นเปลี่ยน): revoke public/anon + grant authenticated (D99)
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- 0. "กิจการเงินเดือนเดิม" ต่อ tenant + ด่านก่อนลง
-- ════════════════════════════════════════════════════════════════════════════
-- ★ ตารางชั่วคราว (อยู่แค่ใน session ของการลงไฟล์นี้ · ลบเองท้ายไฟล์) — ใช้ที่เดียวทั้งด่าน/ย้ายค่าตั้ง/เติม entity_id ของกติกา
--   ตรงกับ payEntityOf() ใน scripts/payroll-snapshot.ts
--   (ไม่ใช้ on commit drop — ถ้าตัวลงไฟล์ไม่ห่อ transaction ตารางจะหายตั้งแต่คำสั่งแรก)
drop table if exists _mig0121_pay;
create temp table _mig0121_pay as
select t.id as tenant_id,
       coalesce(
         (select nullif(trim(s.value), '') from app_settings s
           where s.tenant_id = t.id and s.kind = 'payroll_entity' and nullif(trim(s.value), '') is not null
           order by s.id limit 1),
         (select min(p.entity_id) from payroll_periods p where p.tenant_id = t.id),
         (select min(e.entity_id) from employees e where e.tenant_id = t.id),
         (select e.entity_id from entities e where e.tenant_id = t.id and e.is_default order by e.entity_id limit 1),
         (select e.entity_id from entities e where e.tenant_id = t.id order by e.entity_id limit 1)
       ) as entity_id,
       t.slug like 'zz-test-%' as is_test
  from tenants t;

do $$
declare r record;
begin
  -- ★ ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-* · ลบทิ้งทั้งก้อนอยู่แล้ว) — ไม่ให้ขยะขวาง migration จริง
  -- 0.1 payroll_entity ที่ตั้งไว้ต้องเป็นกิจการที่มีอยู่จริงใน tenant นั้น
  for r in
    select s.tenant_id, s.value from app_settings s
     where s.kind = 'payroll_entity' and coalesce(trim(s.value), '') <> ''
       and not exists (select 1 from entities e where e.tenant_id = s.tenant_id and e.entity_id = trim(s.value))
       and not exists (select 1 from tenants tt where tt.id = s.tenant_id and tt.slug like 'zz-test-%')
  loop
    raise exception 'หยุด 0121: tenant % ตั้ง payroll_entity = % ซึ่งไม่มีกิจการนี้ — ต้องตรวจก่อน', r.tenant_id, r.value;
  end loop;

  -- 0.2 งวดทุกงวดอยู่ "กิจการเงินเดือนเดิม" (= payroll_entity ถ้าตั้งไว้) — ไม่งั้นไม่รู้ว่ากติกา/ค่าตั้งเดิมเป็นของกิจการไหน
  --     และบิลที่เคยลงตาม payroll_entity จะอยู่คนละกิจการกับงวด ⇒ ถามผู้ใช้ก่อน
  for r in
    select p.tenant_id, p.period_id, p.entity_id, m.entity_id as pay_entity
      from payroll_periods p join _mig0121_pay m on m.tenant_id = p.tenant_id
     where p.entity_id is distinct from m.entity_id and not m.is_test
  loop
    raise exception 'หยุด 0121: tenant % งวด % อยู่กิจการ % แต่กิจการเงินเดือนเดิมคือ % — งวดอยู่หลายกิจการ/ตั้ง payroll_entity ไม่ตรงงวด ต้องตัดสินกับผู้ใช้ก่อน',
      r.tenant_id, r.period_id, r.entity_id, r.pay_entity;
  end loop;

  -- 0.3 บรรทัดงวดต้องเป็นพนักงานของกิจการเดียวกับงวด (FK ใหม่ข้อ B บังคับ — บอกเหตุเป็นภาษาคนก่อน)
  for r in
    select i.tenant_id, i.period_id, i.emp_id, p.entity_id as pe, e.entity_id as ee
      from payroll_items i
      join payroll_periods p on p.tenant_id = i.tenant_id and p.period_id = i.period_id
      join employees e on e.tenant_id = i.tenant_id and e.emp_id = i.emp_id
     where p.entity_id is distinct from e.entity_id
       and not exists (select 1 from tenants tt where tt.id = i.tenant_id and tt.slug like 'zz-test-%')
  loop
    raise exception 'หยุด 0121: tenant % งวด % พนักงาน % อยู่กิจการ % แต่งวดอยู่ % — ต้องตรวจก่อน',
      r.tenant_id, r.period_id, r.emp_id, r.ee, r.pe;
  end loop;

  -- 0.4 บิลที่งวดลงบัญชีไว้ (post_state.txIds) ต้องอยู่กิจการเดียวกับงวด
  --     (หลัง 0121 ลงบัญชีเข้ากิจการของงวดเสมอ — บิลเดิมที่อยู่อีกกิจการ = รายงานภาษีคนละบริษัทกับงวด)
  for r in
    select p.tenant_id, p.period_id, x.tx_id, x.entity_id as xe, p.entity_id as pe
      from payroll_periods p
      cross join lateral jsonb_each(coalesce(p.post_state, '{}'::jsonb)) leg(k, v)
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(leg.v -> 'txIds') = 'array' then leg.v -> 'txIds' else '[]'::jsonb end) id(tx)
      join transactions x on x.tenant_id = p.tenant_id and x.tx_id = id.tx
     where x.entity_id is distinct from p.entity_id
       and not exists (select 1 from tenants tt where tt.id = p.tenant_id and tt.slug like 'zz-test-%')
  loop
    raise exception 'หยุด 0121: tenant % งวด % ลงบัญชีบิล % ไว้ที่กิจการ % แต่งวดอยู่ % — ต้องตัดสินกับผู้ใช้ก่อน',
      r.tenant_id, r.period_id, r.tx_id, r.xe, r.pe;
  end loop;

  -- 0.5 tenant ที่มีกติกา/ค่าตั้งเงินเดือนต้องหากิจการเจอ (ไม่มีกิจการเลย = เติม entity_id ไม่ได้)
  --     ★ ยกเว้น "สูตรวันทำงานตั้งต้น" ที่ provision ใส่ให้ทุก tenant (D152) — ข้อ B0 ลบทิ้ง (ดูเหตุผลที่นั่น)
  --       เจอจริงตอนลงครั้งแรก: tenant ระบบ platform/default ไม่มีกิจการ แต่มีแถวตั้งต้น 2 แถว
  for r in
    select m.tenant_id from _mig0121_pay m
     where m.entity_id is null
       and (exists (select 1 from pay_inputs x where x.tenant_id = m.tenant_id)
         or exists (select 1 from pay_components x where x.tenant_id = m.tenant_id)
         or exists (select 1 from pay_variables x where x.tenant_id = m.tenant_id
                     and not (x.work_days_for is not null and x.source = 'work_days_std'
                              and coalesce(x.steps, '[]'::jsonb) = '[]'::jsonb))
         or exists (select 1 from pay_post_legs x where x.tenant_id = m.tenant_id)
         or exists (select 1 from app_settings x where x.tenant_id = m.tenant_id
                     and x.kind in ('payroll_pay_account', 'payroll_sso_account', 'payroll_wht_account',
                                    'payroll_hours_per_day', 'payroll_rounding', 'pay_group')))
  loop
    raise exception 'หยุด 0121: tenant % มีกติกา/ค่าตั้งเงินเดือนแต่ไม่มีกิจการเลย — ต้องตรวจก่อน', r.tenant_id;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════════════
-- A. ค่าตั้งเงินเดือนต่อกิจการ (สเปกส่วนที่ 6 + 11 · Q6)
-- ════════════════════════════════════════════════════════════════════════════

-- A0. ปลด CHECK เดิมของ 0120 ก่อน — มันบังคับให้ kind นอกลิสต์ (รวม payroll_* / pay_group) ต้องเป็นค่ากลาง
--     ⇒ ถ้าย้ายค่าตั้งเงินเดือนไปผูกกิจการก่อนปลด จะล้มทั้งไฟล์ (บทเรียน 0120 — 23514)
--     ★ อยู่ในทรานแซกชันเดียวกับ A2 ที่ใส่ CHECK ใหม่ ⇒ ไม่มีช่วงที่ DB ไม่มีด่าน
alter table app_settings drop constraint if exists app_settings_entity_scope_check;

-- A1. 🚨 ค่าตั้งเงินเดือนเดิม (ค่ากลาง) → ผูกกิจการเงินเดือนเดิม (_mig0121_pay)
update app_settings s
   set entity_id = m.entity_id
  from _mig0121_pay m
 where m.tenant_id = s.tenant_id
   and s.kind in ('payroll_pay_account', 'payroll_sso_account', 'payroll_wht_account',
                  'payroll_hours_per_day', 'payroll_rounding', 'pay_group')
   and s.entity_id is null;

-- A2. kind ไหนเป็น "ต่อกิจการ" — DB บังคับ (ยกรายชื่อเดิมของ 0120 มาครบ + เงินเดือน 6 ตัว)
--     ฝาแฝด TS: ENTITY_SETTING_KINDS (lib/shared/entitySettings.ts)
--     🔁 เฟส 6 (LINE) เพิ่ม kind ของตัวเองที่นี่ (drop แล้ว add ใหม่ ยกรายชื่อเดิมมาครบ)
alter table app_settings add constraint app_settings_entity_scope_check check (
  (kind in ('sales_revenue_account', 'sales_cash_account', 'pos_walkin_contact',
            'bar_revenue_account', 'bar_cash_account', 'bar_income_cat',
            'bar_promptpay_type', 'bar_promptpay_id', 'bar_channels',
            'bar_day_start', 'bar_day_end', 'bar_round_cash', 'bar_block_negative',
            'bar_receipt_footer', 'bar_receipt_layout',
            'payroll_pay_account', 'payroll_sso_account', 'payroll_wht_account',
            'payroll_hours_per_day', 'payroll_rounding', 'pay_group')) = (entity_id is not null)
);

-- ════════════════════════════════════════════════════════════════════════════
-- B. คีย์ (สเปกส่วนที่ 5 · Q6 · Q7)
-- ════════════════════════════════════════════════════════════════════════════

-- B0. tenant ที่ไม่มีกิจการเลย (tenant ระบบ เช่น platform/default) — ลบ "สูตรวันทำงานตั้งต้น" ที่ provision ใส่ไว้ (D152)
--     ★ ไม่มีผลกับตัวเลข: ไม่มีแถว = วันทำงาน = วันมาตรฐาน ซึ่งเท่ากับแถวตั้งต้นพอดี (lib/payroll/workDays · formulaWorkDays)
--     ★ tenant ที่ไม่มีกิจการทำเงินเดือนไม่ได้อยู่แล้ว (ทุกตารางเงินเดือนผูกกิจการ) · แถวแบบอื่นของ tenant แบบนี้ = ด่าน 0.5 หยุด
--     ★★ ปิด user trigger (audit เขียน edit_log ที่ tenant_id = my_tenant() = null ตอน migration → ล้ม · 0026)
alter table pay_variables disable trigger user;
delete from pay_variables x
 using _mig0121_pay m
 where m.tenant_id = x.tenant_id and m.entity_id is null
   and x.work_days_for is not null and x.source = 'work_days_std'
   and coalesce(x.steps, '[]'::jsonb) = '[]'::jsonb;
alter table pay_variables enable trigger user;

-- B1. payroll_items ได้ entity_id — backfill จากงวด (ทุกงวดอยู่กิจการเดียว ด่าน 0.2)
alter table payroll_items add column if not exists entity_id text;
-- ★★ 0026: ปิด user trigger ก่อน backfill (audit trigger เขียน edit_log ที่ tenant_id = my_tenant() = null
--    ตอน migration → ล้มทั้งตัว) · 'user' เท่านั้น — 'all' ปิด trigger ของ FK ด้วย
alter table payroll_items disable trigger user;
update payroll_items i set entity_id = p.entity_id
  from payroll_periods p
 where p.tenant_id = i.tenant_id and p.period_id = i.period_id and i.entity_id is null;
alter table payroll_items enable trigger user;
alter table payroll_items alter column entity_id set not null;

-- B2. ปลด FK เดิมของบรรทัดงวด (ชี้งวด/พนักงานด้วยคีย์ที่ไม่พ่วงกิจการ) ก่อนผ่าตัด PK ของแม่
alter table payroll_items drop constraint if exists payroll_items_period_fkey;
alter table payroll_items drop constraint if exists payroll_items_emp_fkey;

-- B3. งวด PK → (tenant, entity, period_id) — Q7 (2 บริษัทมีงวดเดือนเดียวกันของตัวเอง)
alter table payroll_periods drop constraint payroll_periods_pkey,
                            add primary key (tenant_id, entity_id, period_id);

-- B4. พนักงาน: PK (tenant, emp_id) คงไว้ (รหัสนับทั้ง tenant) + unique พ่วงกิจการ ให้บรรทัดงวดชี้ได้ 3 คอลัมน์
alter table employees drop constraint if exists employees_entity_emp_key;
alter table employees add constraint employees_entity_emp_key unique (tenant_id, entity_id, emp_id);

-- B5. บรรทัดงวด PK + FK พ่วงกิจการ ⇒ DB การันตีว่าบรรทัดอยู่กิจการเดียวกับงวด **และ** พนักงาน
--     🪤 D137: ไม่มี on delete set null · cascade จากงวดคงตามเดิม (ลบงวดร่าง = ลบบรรทัด)
alter table payroll_items drop constraint payroll_items_pkey,
                          add primary key (tenant_id, entity_id, period_id, emp_id);
alter table payroll_items add constraint payroll_items_period_fkey
  foreign key (tenant_id, entity_id, period_id) references payroll_periods (tenant_id, entity_id, period_id) on delete cascade;
alter table payroll_items add constraint payroll_items_emp_fkey
  foreign key (tenant_id, entity_id, emp_id) references employees (tenant_id, entity_id, emp_id);
create index if not exists pi_entity_emp on payroll_items (tenant_id, entity_id, emp_id);

-- B6. กติกา 4 ตาราง ได้ entity_id (= กิจการเงินเดือนเดิม) + FK ไปกิจการ + PK (tenant, entity, code) — Q6
do $$
declare
  t text;
  tables text[] := array['pay_inputs', 'pay_components', 'pay_variables', 'pay_post_legs'];
begin
  foreach t in array tables loop
    execute format('alter table %I add column if not exists entity_id text', t);
    -- ★★ 0026: ปิด user trigger ก่อน backfill (audit trigger · เหตุผลเดียวกับ B1)
    execute format('alter table %I disable trigger user', t);
    execute format($f$
      update %I x set entity_id = m.entity_id
        from _mig0121_pay m
       where m.tenant_id = x.tenant_id and x.entity_id is null
    $f$, t);
    execute format('alter table %I enable trigger user', t);
    execute format('alter table %I alter column entity_id set not null', t);
    -- 🪤 D137: FK composite ที่มี tenant_id ห้าม on delete set null — ลบกิจการที่ยังมีกติกา = ล้มดัง ๆ
    execute format('alter table %I drop constraint if exists %I', t, t || '_entity_fk');
    execute format('alter table %I add constraint %I foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id)',
      t, t || '_entity_fk');
    execute format('alter table %I drop constraint %I, add primary key (tenant_id, entity_id, code)', t, t || '_pkey');
  end loop;
end $$;

-- B7. สูตรวันทำงานมีได้ชนิดค่าจ้างละ 1 แถว — "ต่อกิจการ" (เดิมต่อ tenant · 0103)
drop index if exists pay_variables_work_days_for_uq;
create unique index pay_variables_work_days_for_uq
  on pay_variables (tenant_id, entity_id, work_days_for)
  where work_days_for is not null;

-- ════════════════════════════════════════════════════════════════════════════
-- C. เลิกค่าปริยายของ entity_id (D187) — ลืมส่ง = not null ล้มดัง ไม่ตกกิจการหลักเงียบ ๆ
--    (employees / payroll_periods เคยเป็น default my_default_entity() · ตัวอื่นเพิ่งเติม — ประกาศซ้ำให้เทสล็อกได้)
-- ════════════════════════════════════════════════════════════════════════════
alter table employees       alter column entity_id drop default;
alter table payroll_periods alter column entity_id drop default;
alter table payroll_items   alter column entity_id drop default;
alter table pay_inputs      alter column entity_id drop default;
alter table pay_components  alter column entity_id drop default;
alter table pay_variables   alter column entity_id drop default;
alter table pay_post_legs   alter column entity_id drop default;

-- ════════════════════════════════════════════════════════════════════════════
-- D. RLS ระดับกิจการ — ล้าง policy เดิมทุกตัวของตารางเงินเดือน แล้วเขียนใหม่ (D85)
--    คง cap เดิม (0051 · 0087): อ่าน pay.read · พนักงาน/งวด/บรรทัด เขียน pay.write · กติกา เขียน pay.config
--    ★ เลิกเงื่อนไข my_entities() ของ D120 — my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ (0115) จึงครอบแทนได้
--    🚫 pay_rates ไม่แตะ (ใช้ร่วมทั้ง tenant · Q6)
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'employees', 'payroll_periods', 'payroll_items',
      'pay_inputs', 'pay_components', 'pay_variables', 'pay_post_legs')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy employees_sel on employees for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy employees_w on employees for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'));

create policy pp_sel on payroll_periods for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pp_w on payroll_periods for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'));

-- ★ บรรทัดงวดมี entity_id ในตัวแล้ว (FK การันตีว่าตรงกับงวด) — เลิก exists ไล่ผ่านงวดของ 0087 (ช้า + หลุดง่าย)
create policy pi_sel on payroll_items for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pi_w on payroll_items for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.write'));

-- ★ กติกา = เกณฑ์การคำนวณ → เขียนต้อง pay.config (พนักงานเงินเดือนกรอกงวดได้ แต่แก้สูตรไม่ได้ · 0051)
create policy pay_inputs_sel on pay_inputs for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pay_inputs_w on pay_inputs for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'));

create policy pay_components_sel on pay_components for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pay_components_w on pay_components for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'));

create policy pay_variables_sel on pay_variables for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pay_variables_w on pay_variables for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'));

create policy pay_post_legs_sel on pay_post_legs for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.read'));
create policy pay_post_legs_w on pay_post_legs for all
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'))
  with check (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity()) and has_cap('pay.config'));

-- ════════════════════════════════════════════════════════════════════════════
-- E. ป้าย "กิจการนี้ยังไม่มีงวด — งวดเดิมอยู่ EIDxx" (สเปกส่วนที่ 11 · aim: งวดเดิมอยู่ EID01)
--    RLS ใหม่ซ่อนงวด/พนักงานของกิจการอื่น ⇒ หน้าเงินเดือนรู้เองไม่ได้ว่ากิจการไหนมีข้อมูล → ถามตัวนี้
--    ★ คืนแค่ "รหัสกิจการ" ในสิทธิ์ของผู้ใช้ (my_entities · null = ทุกกิจการ) — ไม่มีข้อมูลเงินเดือนใด ๆ หลุด
--    ★ "มีข้อมูลเงินเดือน" = มีงวด หรือ มีพนักงาน
-- ════════════════════════════════════════════════════════════════════════════
create or replace function fn_payroll_data_entities() returns text[]
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_ents text[] := my_entities();
  v_out text[];
begin
  if v_tenant is null or not has_cap('pay.read') then
    return array[]::text[];
  end if;
  select coalesce(array_agg(e.entity_id order by e.entity_id), array[]::text[]) into v_out
    from entities e
   where e.tenant_id = v_tenant
     and (v_ents is null or e.entity_id = any (v_ents))
     and (exists (select 1 from payroll_periods p where p.tenant_id = v_tenant and p.entity_id = e.entity_id)
       or exists (select 1 from employees m where m.tenant_id = v_tenant and m.entity_id = e.entity_id));
  return v_out;
end $fn$;
revoke execute on function fn_payroll_data_entities() from public, anon;
grant execute on function fn_payroll_data_entities() to authenticated, service_role;
comment on function fn_payroll_data_entities() is
  'D192 — รหัสกิจการ (ในสิทธิ์ผู้ใช้) ที่มีงวด/พนักงาน · ใช้ทำป้าย "งวดเดิมอยู่กิจการอื่น — สลับไป?" · ไม่คืนข้อมูลเงินเดือน';

-- ════════════════════════════════════════════════════════════════════════════
-- F. ฟังก์ชัน (สร้างด้วย scripts/gen-0121.mjs — ห้ามแก้มือ)
-- ════════════════════════════════════════════════════════════════════════════

-- ── ลงบัญชีเงินเดือน (D66/D67/D85/D120) — งวดของกิจการที่เลือกอยู่ (Q7 · Q9)
--    ยกจาก 20261022000087_entity_scope_gaps.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0121
drop function if exists fn_post_payroll(text, text, date, jsonb);
create or replace function fn_post_payroll(
  -- ★ 0121: กิจการของจอ = กิจการของงวด (ต้องเป็นกิจการที่เลือกอยู่ · entity_guard)
  p_entity    text,
  p_period_id text,
  p_kind      text,      -- รหัสขา (pay_post_legs.code)
  p_date      date,
  p_payload   jsonb      -- { entityId, accountName, category, contactName, description,
                         --   amount, lines:[{empId, contactName, description, amount}] }
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_dup boolean := false;
  v_state jsonb;
  v_tx_id text;
  v_tx_ids text[] := '{}';
  v_legs int;
  ln jsonb;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('pay.write') then raise exception 'ไม่มีสิทธิ์ลงบัญชีเงินเดือน'; end if;
  -- ★ 0121 (ทาง Y เฟส 5): งวดเป็นของกิจการ — กิจการของจอต้องเป็นกิจการที่เลือกอยู่
  --   (แทนด่าน my_entities ของ D120: my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ)
  --   แท็บค้างจอกิจการเก่า = บล็อกพร้อมบอกให้รีเฟรช ไม่ลงบัญชี/ถอนผิดกิจการเงียบ ๆ
  perform entity_guard(p_entity, 'pay.write');
  if coalesce(p_kind,'') = '' then raise exception 'ต้องระบุขาที่จะลงบัญชี'; end if;
  if p_date is null then raise exception 'ต้องระบุวันที่ลงบัญชี'; end if;

  select post_state into v_state from payroll_periods
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;   -- ★ กันแตะงวดของลูกค้าเจ้าอื่น
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบงวด ' || p_period_id); end if;

  v_state := coalesce(v_state, '{}'::jsonb);
  if v_state ? p_kind then
    return jsonb_build_object('ok', false, 'error', 'งวดนี้ลงบัญชีขานี้ไปแล้ว — ต้องถอนก่อนถึงจะลงใหม่ได้');
  end if;

  -- idempotency: insert ก่อนแล้วจับ unique_violation (ปลอดภัยกับ race — แพตเทิร์นจาก 0029)
  begin
    insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
    values (v_tenant, 'POST_PAYROLL', p_entity || ':' || p_period_id || '-' || p_kind, 'ok',
            'ลงบัญชีเงินเดือน ' || p_period_id || ' (' || p_kind || ')', p_payload);
  exception when unique_violation then
    v_dup := true;
  end;

  if not v_dup then
    if jsonb_array_length(coalesce(p_payload->'lines','[]'::jsonb)) > 0 then
      -- แยกรายคน → ตรวจกับสลิปได้ทีละใบ
      for ln in select value from jsonb_array_elements(p_payload->'lines') loop
        if coalesce((ln->>'amount')::numeric, 0) <> 0 then
          v_tx_id := next_tx_id();
          insert into transactions(
            tenant_id, tx_id, transaction_date, type, account_name, category, contact_name,
            description, base_amount, amount_after_discount, net_amount,
            status, entity_id, payment_date, idempotency_key, source
          ) values (
            v_tenant, v_tx_id, p_date, 'รายจ่าย',
            nullif(p_payload->>'accountName',''), p_payload->>'category', ln->>'contactName',
            ln->>'description',
            (ln->>'amount')::numeric, (ln->>'amount')::numeric, (ln->>'amount')::numeric,
            'ปกติ', p_entity, p_date,
            p_entity || ':' || p_period_id || '-' || p_kind || '-' || (ln->>'empId'), 'payroll'
          );
          v_tx_ids := v_tx_ids || v_tx_id;
          update payroll_items set tx_id = v_tx_id
           where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id and emp_id = ln->>'empId';
        end if;
      end loop;
    else
      if coalesce((p_payload->>'amount')::numeric, 0) = 0 then
        return jsonb_build_object('ok', false, 'error', 'ยอดเป็นศูนย์ ไม่ต้องลงบัญชี');
      end if;
      v_tx_id := next_tx_id();
      insert into transactions(
        tenant_id, tx_id, transaction_date, type, account_name, category, contact_name,
        description, base_amount, amount_after_discount, net_amount,
        status, entity_id, payment_date, idempotency_key, source
      ) values (
        v_tenant, v_tx_id, p_date, 'รายจ่าย',
        nullif(p_payload->>'accountName',''), p_payload->>'category', p_payload->>'contactName',
        p_payload->>'description',
        (p_payload->>'amount')::numeric, (p_payload->>'amount')::numeric, (p_payload->>'amount')::numeric,
        'ปกติ', p_entity, p_date,
        p_entity || ':' || p_period_id || '-' || p_kind, 'payroll'
      );
      v_tx_ids := array[v_tx_id];
    end if;

    v_state := v_state || jsonb_build_object(
      p_kind, jsonb_build_object('txIds', to_jsonb(v_tx_ids), 'date', p_date)
    );
    select count(*) into v_legs from pay_post_legs where tenant_id = v_tenant and entity_id = p_entity and active;
    update payroll_periods set
      post_state = v_state,
      status = case when (select count(*) from jsonb_object_keys(v_state)) >= greatest(v_legs, 1)
                    then 'posted' else 'partial' end
     where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;
  end if;

  return jsonb_build_object('ok', true, 'duplicate', v_dup, 'tx_ids', to_jsonb(v_tx_ids));
end $$;
revoke execute on function fn_post_payroll(text, text, text, date, jsonb) from public, anon;
grant execute on function fn_post_payroll(text, text, text, date, jsonb) to authenticated, service_role;

-- ── ถอนการลงบัญชีเงินเดือน (D66/D85/D120) — งวดของกิจการที่เลือกอยู่
--    ยกจาก 20261022000087_entity_scope_gaps.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0121
drop function if exists fn_unpost_payroll(text, text);
create or replace function fn_unpost_payroll(p_entity text, p_period_id text, p_kind text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_state jsonb;
  v_ids jsonb;
  v_n int := 0;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('pay.write') then raise exception 'ไม่มีสิทธิ์ถอนการลงบัญชีเงินเดือน'; end if;
  -- ★ 0121 (ทาง Y เฟส 5): งวดเป็นของกิจการ — กิจการของจอต้องเป็นกิจการที่เลือกอยู่
  --   (แทนด่าน my_entities ของ D120: my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ)
  --   แท็บค้างจอกิจการเก่า = บล็อกพร้อมบอกให้รีเฟรช ไม่ลงบัญชี/ถอนผิดกิจการเงียบ ๆ
  perform entity_guard(p_entity, 'pay.write');

  select post_state into v_state from payroll_periods
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;
  if v_state is null then return jsonb_build_object('ok', false, 'error', 'ไม่พบงวด ' || p_period_id); end if;
  if not (v_state ? p_kind) then
    return jsonb_build_object('ok', false, 'error', 'ขานี้ยังไม่ได้ลงบัญชี');
  end if;

  v_ids := v_state -> p_kind -> 'txIds';
  update transactions set status = 'ยกเลิก'
   where tenant_id = v_tenant
     and tx_id in (select jsonb_array_elements_text(coalesce(v_ids, '[]'::jsonb)));
  get diagnostics v_n = row_count;

  update integration_log set status = 'duplicate', message = 'ถอนการลงบัญชีเงินเดือน'
   where tenant_id = v_tenant and action = 'POST_PAYROLL' and status = 'ok'
     and (idempotency_key = p_entity || ':' || p_period_id || '-' || p_kind
          -- ★ 0121: คีย์รูปแบบเดิม (ลงก่อน 0121 ไม่มีกิจการในคีย์) — เฉพาะแถวที่ลงไว้ให้กิจการนี้
          or (idempotency_key = p_period_id || '-' || p_kind
              and coalesce(nullif(payload->>'entityId', ''), p_entity) = p_entity));

  update payroll_items set tx_id = null
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id
     and tx_id in (select jsonb_array_elements_text(coalesce(v_ids, '[]'::jsonb)));

  v_state := v_state - p_kind;
  update payroll_periods set
    post_state = v_state,
    status = case when v_state = '{}'::jsonb then 'draft' else 'partial' end
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;

  return jsonb_build_object('ok', true, 'voided', v_n);
end $$;
revoke execute on function fn_unpost_payroll(text, text, text) from public, anon;
grant execute on function fn_unpost_payroll(text, text, text) to authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- G. เก็บกวาด
-- ════════════════════════════════════════════════════════════════════════════
drop table if exists _mig0121_pay;

notify pgrst, 'reload schema';

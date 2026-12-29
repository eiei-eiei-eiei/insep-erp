-- ============================================================================
-- 0143 ภาษีเงินเดือนตาม ป.96/2543 + ลดหย่อนรายคน (D242)
--
-- 🔧 สร้างด้วย `node scripts/gen-0143.mjs` — ยก fn_import_payroll_rules จาก 20261203000124_entity_import_fix.sql (นิยามล่าสุด) เติมคอลัมน์ regular
-- ★ เพิ่ม 2 คอลัมน์ที่เว้นว่างได้ ไม่แตะข้อมูลเดิมแม้แต่แถวเดียว
--   · pay_components.regular        จ่ายประจำทุกเดือนไหม (null = ระบบตัดสินจากวิธีคิด)
--   · pay_rates.allowance_caps      เพดานค่าลดหย่อน (null = ค่ามาตรฐานในแอป)
-- ★ ค่าลดหย่อนรายคนใช้ employees.tax_allowances (jsonb) ที่มีอยู่แล้ว
-- 🚨 ต้องลงก่อน deploy โค้ด D242 — โค้ดใหม่บันทึกรายการเพิ่ม/หักและชุดอัตราไม่ได้ถ้ายังไม่มีคอลัมน์
-- ============================================================================

alter table pay_components add column if not exists regular boolean;
alter table pay_rates add column if not exists allowance_caps jsonb;

comment on column pay_components.regular is 'D242 — จ่ายประจำทุกเดือน (ใช้คิดภาษี) · null = ตัดสินจากวิธีคิด';
comment on column pay_rates.allowance_caps is 'D242 — เพดานค่าลดหย่อนตามกฎหมาย · ช่องที่ไม่มี = ค่ามาตรฐานในแอป';

create or replace function fn_import_payroll_rules(p_tenant uuid, p_from text, p_to text)
returns jsonb language plpgsql set search_path = public as $fn$
declare
  v_rows jsonb := '[]'::jsonb;
  v_have integer;
  v_src integer;
  v_kind text;
begin
  select (select count(*) from pay_inputs where tenant_id = p_tenant and entity_id = p_to)
       + (select count(*) from pay_components where tenant_id = p_tenant and entity_id = p_to)
       + (select count(*) from pay_post_legs where tenant_id = p_tenant and entity_id = p_to)
       + (select count(*) from pay_variables v
           where v.tenant_id = p_tenant and v.entity_id = p_to
             and not (v.work_days_for is not null and v.source = 'work_days_std'
                      and coalesce(v.steps, '[]'::jsonb) = '[]'::jsonb))
    into v_have;
  if v_have > 0 then
    raise exception 'กิจการ % มีกติกาเงินเดือนแล้ว % รายการ — นำเข้าได้เฉพาะกิจการที่ยังไม่มีกติกาเงินเดือน (กติกาอ้างกันด้วยรหัส ปน 2 ชุดแล้วสูตรคำนวณผิดเงียบ ๆ)', p_to, v_have;
  end if;

  select (select count(*) from pay_inputs where tenant_id = p_tenant and entity_id = p_from)
       + (select count(*) from pay_components where tenant_id = p_tenant and entity_id = p_from)
       -- ★ 0124: แถว "สูตรวันทำงานตั้งต้น" ไม่นับ (กติกาเดียวกับฝั่งปลายทาง) — มีแค่นั้น = ยังไม่มีกติกาให้นำเข้า
       + (select count(*) from pay_variables v
           where v.tenant_id = p_tenant and v.entity_id = p_from
             and not (v.work_days_for is not null and v.source = 'work_days_std'
                      and coalesce(v.steps, '[]'::jsonb) = '[]'::jsonb))
       + (select count(*) from pay_post_legs where tenant_id = p_tenant and entity_id = p_from)
    into v_src;
  if v_src = 0 then
    raise exception 'กิจการ % ยังไม่มีกติกาเงินเดือนให้นำเข้า', p_from;
  end if;

  -- สูตรวันทำงานตั้งต้นของปลายทาง (ผลเท่ากับไม่มีแถว) — ลบเฉพาะรหัสที่ต้นทางจะนำมาแทน (กัน PK ชน)
  delete from pay_variables v
   where v.tenant_id = p_tenant and v.entity_id = p_to
     and v.work_days_for is not null and v.source = 'work_days_std'
     and coalesce(v.steps, '[]'::jsonb) = '[]'::jsonb
     and v.code in (select code from pay_variables where tenant_id = p_tenant and entity_id = p_from);

  insert into pay_inputs(tenant_id, entity_id, code, label, unit, sort, active, carry_forward)
  select p_tenant, p_to, code, label, unit, sort, active, carry_forward
    from pay_inputs where tenant_id = p_tenant and entity_id = p_from;
  select v_rows || coalesce(jsonb_agg(jsonb_build_object('table', 'pay_inputs', 'name', label, 'action', 'new') order by sort, code), '[]'::jsonb)
    into v_rows from pay_inputs where tenant_id = p_tenant and entity_id = p_from;

  insert into pay_variables(tenant_id, entity_id, code, name, source, const_value, input_key, steps, rounding, work_days_for, sort, active)
  select p_tenant, p_to, code, name, source, const_value, input_key, steps, rounding, work_days_for, sort, active
    from pay_variables where tenant_id = p_tenant and entity_id = p_from;
  select v_rows || coalesce(jsonb_agg(jsonb_build_object('table', 'pay_variables', 'name', name, 'action', 'new') order by sort, code), '[]'::jsonb)
    into v_rows from pay_variables where tenant_id = p_tenant and entity_id = p_from;

  insert into pay_components(tenant_id, entity_id, code, name, kind, method, amount, rate, multiplier, tiers,
                             input_keys, input_agg, group_codes, taxable, sso_base, ot_base, prorate_base, regular,
                             variable_code, wage_types, sort, active)
  select p_tenant, p_to, code, name, kind, method, amount, rate, multiplier, tiers,
         input_keys, input_agg, group_codes, taxable, sso_base, ot_base, prorate_base, regular,
         variable_code, wage_types, sort, active
    from pay_components where tenant_id = p_tenant and entity_id = p_from;
  select v_rows || coalesce(jsonb_agg(jsonb_build_object('table', 'pay_components', 'name', name, 'action', 'new') order by sort, code), '[]'::jsonb)
    into v_rows from pay_components where tenant_id = p_tenant and entity_id = p_from;

  -- 🚫 account_name ไม่พา (บัญชีเงินของบริษัทต้นทาง) — null = "บัญชีหลัก" ที่ปลายทางตั้งเอง (payroll_pay_account)
  insert into pay_post_legs(tenant_id, entity_id, code, name, amount_source, component_code, split_by_employee,
                            category, contact_name, suggest_day, sort, active)
  select p_tenant, p_to, code, name, amount_source, component_code, split_by_employee,
         category, contact_name, suggest_day, sort, active
    from pay_post_legs where tenant_id = p_tenant and entity_id = p_from;
  select v_rows || coalesce(jsonb_agg(jsonb_build_object('table', 'pay_post_legs', 'name', name, 'action', 'new',
                                                         'note', case when account_name is not null then 'บัญชีเงินไม่ถูกคัดลอก — ใช้บัญชีหลักของกิจการนี้' end)
                                      order by sort, code), '[]'::jsonb)
    into v_rows from pay_post_legs where tenant_id = p_tenant and entity_id = p_from;

  -- ค่าตั้งกติกา (ต่อกิจการ · CHECK 0121) — ปลายทางตั้งไว้แล้ว = ข้าม ไม่เขียนทับ
  foreach v_kind in array array['pay_group', 'payroll_hours_per_day', 'payroll_rounding'] loop
    if not exists (select 1 from app_settings where tenant_id = p_tenant and entity_id = p_from and kind = v_kind) then
      continue;
    end if;
    if exists (select 1 from app_settings where tenant_id = p_tenant and entity_id = p_to and kind = v_kind) then
      v_rows := v_rows || jsonb_build_object('table', 'app_settings', 'name', v_kind, 'action', 'skip_dup');
    else
      insert into app_settings(tenant_id, entity_id, kind, value, sort)
      select p_tenant, p_to, kind, value, sort from app_settings
       where tenant_id = p_tenant and entity_id = p_from and kind = v_kind;
      v_rows := v_rows || jsonb_build_object('table', 'app_settings', 'name', v_kind, 'action', 'new');
    end if;
  end loop;

  return v_rows;
end $fn$;
revoke execute on function fn_import_payroll_rules(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_import_payroll_rules(uuid, text, text) to service_role;

notify pgrst, 'reload schema';

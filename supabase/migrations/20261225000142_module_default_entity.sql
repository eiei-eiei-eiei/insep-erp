-- ============================================================================
-- 0142 — กิจการเริ่มต้นของแต่ละแอป + แต่ละแอปจำกิจการของตัวเอง (D240)
--
-- เดิม (0115 · Q8): ทั้งเบราว์เซอร์มีกิจการเดียว — สลับในบาร์เป็น EID02 แล้วไปบัญชี บัญชีก็เป็น EID02
-- ใหม่: เจ้าของตั้งได้ว่าแอปไหนเริ่มที่กิจการไหน (ตั้งค่า → แอป) · ไม่ตั้ง = เหมือนเดิมทุกอย่าง
--
-- ทำ:
--   1. app_settings.kind ใหม่ 'module_entity' — ค่ากลางทั้งลูกค้า (entity_id null) แถวละแอป รูปแบบ 'bar:EID02'
--      · app_setting_cap() ตกที่ 'admin' (เจ้าของเท่านั้นที่ตั้งได้) · ทุกบทบาทอ่านได้ (RLS เดิมของ 0118/0126)
--      🚨 ไม่ใช้ JSON โดยตั้งใจ — my_current_entity() อยู่ใน RLS ทุกตาราง ค่าเสียแถวเดียวแล้ว ::json ล้ม = ล็อกลูกค้าทั้งระบบ
--   2. my_current_entity() — เพิ่ม 2 ชั้น (ทุกชั้นยังผ่าน tenant + สิทธิ์ my_entities() เหมือนเดิม)
--        x-entity-id      ผู้ใช้เลือกเอง (ของแอปนี้) / การ์ด Claude ที่ผูกกิจการ      (เดิม)
--        x-entity-module  แอปที่กำลังเปิด → กิจการเริ่มต้นที่เจ้าของตั้งไว้            (ใหม่)
--        x-entity-shared  กิจการที่เลือกบนแถบบน ใช้ร่วมกันทุกแอปที่ไม่ได้ตั้งค่าเริ่มต้น (ใหม่)
--        last_entity_id → กิจการหลัก → กิจการแรก                                (เดิม)
--
-- ★ ลงก่อน push โค้ดได้ — โค้ดเดิมส่งแค่ x-entity-id ⇒ ผลเหมือนเดิมทุกคำขอ
-- ★ ไม่ย้าย/ไม่แตะข้อมูลเดิม · ไม่มีตารางใหม่ · signature เดิม ⇒ สิทธิ์ execute เดิมคงอยู่ (เขียนซ้ำไว้ให้ชัด · D99)
-- ============================================================================

alter table app_settings drop constraint if exists app_settings_kind_check;
alter table app_settings add constraint app_settings_kind_check
  check (kind in ('expense_cat','income_cat','wht_rate','tax_account',
                  'sales_revenue_account','sales_revenue_entity','sales_doc_entity',
                  'brand_name','brand_color','logo_url','default_mode',
                  'line_channel_token','line_group_id',
                  -- เงินเดือน (0040)
                  'pay_group',
                  'payroll_entity','payroll_pay_account','payroll_sso_account',
                  'payroll_wht_account','payroll_hours_per_day','payroll_rounding',
                  -- D80: หมวดที่จุดชนวนรับวัตถุดิบเข้าสต็อกผลิต (list — มีได้หลายแถว)
                  'material_forward_cat',
                  -- D86: ลูกค้าปริยายของหน้าขายหน้าร้าน (contact_id · แถวเดียว)
                  'pos_walkin_contact',
                  -- ★ D96 — บาร์/POS
                  'bar_entity','bar_revenue_account','bar_income_cat',
                  'bar_promptpay_type','bar_promptpay_id',
                  'bar_channels',                       -- list — ป้ายช่องทาง/งาน ตั้งชื่อเอง
                  'bar_day_start','bar_day_end',        -- รอบขาย · เท่ากัน = ไม่ได้ตั้งรอบ
                  'bar_round_cash','bar_block_negative',
                  'bar_receipt_footer',
                  -- ★ ผังหน้าตาบิล — **JSON ก้อนเดียว** ไม่แตกเป็น kind ละสวิตช์
                  --   เพราะทุกสวิตช์ใหม่จะกลายเป็น migration ใหม่ (กับดัก D80)
                  'bar_receipt_layout',
                  -- ★ D116 — บัญชีเงินสดของบาร์ (แถวเดียว · ไม่ตั้ง = ใช้ bar_revenue_account)
                  'bar_cash_account',
                  -- ★ D142 — บัญชีเงินสดของแอปขาย (แถวเดียว · ไม่ตั้ง = ใช้ sales_revenue_account)
                  'sales_cash_account',
                  -- ★ D161 — รูปแบบวันที่ (ค่าเดียวต่อ kind · ค่าเป็นคีย์ชุดปิดใน lib/shared/dateFormat.ts)
                  'date_format','doc_date_format',
                  -- ★ D240 — กิจการเริ่มต้นของแต่ละแอป (list — แถวละแอป 'bar:EID02' · ไม่มีแถว = ไม่กำหนด)
                  'module_entity'));

-- รูปแบบค่าเป็นชุดปิด — ค่าเพี้ยนต้องล้มตอนบันทึก ไม่ใช่ถูกข้ามเงียบ ๆ ตอนอ่าน
alter table app_settings drop constraint if exists app_settings_module_entity_check;
alter table app_settings add constraint app_settings_module_entity_check
  check (kind <> 'module_entity'
         or value ~ '^(production|sales|accounting|payroll|bar):[A-Za-z0-9_-]{1,40}$');
comment on constraint app_settings_module_entity_check on app_settings is
  'D240 — กิจการเริ่มต้นของแอป: แอป:รหัสกิจการ (ชื่อแอปฝาแฝด MODULES ใน lib/shared/workspaces.ts)';

-- แอปละ 1 แถวต่อลูกค้า — 2 แถวของแอปเดียวกัน = ไม่รู้ว่าจะใช้แถวไหน
create unique index if not exists app_settings_module_entity_once
  on app_settings (tenant_id, split_part(value, ':', 1)) where kind = 'module_entity';

create or replace function my_current_entity() returns text
language sql stable security definer set search_path = public as $$
  with h as (
    select nullif(current_setting('request.headers', true), '')::json as j
  ), ok as (
    select e.entity_id, e.is_default
    from entities e
    where e.tenant_id = my_tenant()
      and (my_entities() is null or e.entity_id = any(my_entities()))
  )
  select coalesce(
    (select ok.entity_id from ok, h where ok.entity_id = h.j->>'x-entity-id'),
    -- D240: กิจการเริ่มต้นของแอป · กิจการที่ผู้ใช้ไม่มีสิทธิ์/ถูกลบแล้ว = ไม่อยู่ใน ok ⇒ ข้ามไปชั้นถัดไป
    (select ok.entity_id from ok
      where ok.entity_id = (select split_part(s.value, ':', 2) from app_settings s, h
                             where s.tenant_id = my_tenant() and s.kind = 'module_entity'
                               and split_part(s.value, ':', 1) = h.j->>'x-entity-module')),
    (select ok.entity_id from ok, h where ok.entity_id = h.j->>'x-entity-shared'),
    (select ok.entity_id from ok
      where ok.entity_id = (select p.last_entity_id from profiles p where p.id = auth.uid())),
    (select ok.entity_id from ok where ok.is_default limit 1),
    (select ok.entity_id from ok order by ok.entity_id limit 1)
  );
$$;

revoke execute on function my_current_entity() from public, anon;
grant execute on function my_current_entity() to authenticated, service_role;

comment on function my_current_entity() is
  'D187/D240 — กิจการของคำขอนี้: x-entity-id (เลือกเอง) → กิจการเริ่มต้นของแอป (x-entity-module) → x-entity-shared → last_entity_id → กิจการหลัก · ตรวจ tenant + my_entities() ทุกชั้น';

notify pgrst, 'reload schema';

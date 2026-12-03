-- ============================================================================
-- 0123 ทาง Y เฟส 7 — นำเข้าจากอีกกิจการ (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 8 · Q13 · D194)
--
-- แกนกลางตัวเดียว `fn_import_from_entity(p_to, p_kind, p_from, p_apply)` (definer) แตกไปบล็อกของแต่ละหมวด:
--   · 'bar'           → fn_import_bar           (บาร์ทั้งชุด · ชื่อซ้ำ = ข้าม แล้วอ้างของเดิมในปลายทาง)
--   · 'payroll_rules' → fn_import_payroll_rules (ชุดกติกาเงินเดือน · ปลายทางต้องยังไม่มีกติกา — ผู้ใช้ตัดสิน 2026-12-03)
--   ฝาแฝด TS: IMPORT_KINDS ใน lib/shared/entityImport.ts (เทสอ่านซอร์สเทียบทั้ง 2 ฝั่ง)
--
-- กติการ่วม (สเปก 8.1 — แกนบังคับ ไม่ใช่ให้แต่ละหมวดจำเอง):
--   · role main เท่านั้น (entity_guard cap admin) · ปลายทาง = กิจการของจอ ต้องเป็นกิจการที่เลือกอยู่ (แท็บค้าง = บล็อก)
--   · ต้นทางอยู่ tenant เดียวกัน + ในสิทธิ์ (my_entities) + ไม่ใช่ปลายทาง
--   · คัดลอกครั้งเดียว ไม่มีลิงก์ค้าง · รหัสใหม่ออกด้วยตัวนับ/รูปแบบของปลายทาง · ของที่อ้างกันจับคู่ "รหัสเดิม → รหัสใหม่"
--   · ชื่อซ้ำในปลายทาง = ข้าม **ไม่เขียนทับ** (เขียนทับ = แก้ราคา/สูตรของอีกโรงเงียบ ๆ)
--   · ทั้งหมวดสำเร็จหรือล้มทั้งก้อน (ฟังก์ชันเดียว = ทรานแซกชันเดียว) · audit edit_log ทำงานตามปกติ (trigger เดิม)
--   · 🚫 ห้ามพาไปด้วย: สต็อก/ยอดคงเหลือ · ราคาทุน/ประวัติรับของ · ธุรกรรม/บิล/ล็อต · งวด · พนักงาน · บัญชีเงิน
--     (เทสอ่านซอร์สตรวจว่าคอลัมน์ต้องห้ามไม่อยู่ในคำสั่ง insert ใดเลย)
--
-- ★ พรีวิว = รันของจริงทั้งก้อนแล้วถอยด้วย exception (p_apply = false) ⇒ พรีวิวกับผลจริง **มาจากโค้ดเดียวกัน**
--   ไม่มีตรรกะพรีวิวแยกที่วันหนึ่งพูดไม่ตรงกับของจริง · ตัวแปร v_rows ไม่ถูกถอย (กติกา plpgsql)
-- ★ ไม่แตะตาราง/ข้อมูลเดิม — ฟังก์ชันใหม่ล้วน ⇒ ไม่มีกับดัก D191 (CHECK) / D192 (tenant ระบบไม่มีกิจการ)
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- A. บาร์ทั้งชุด (Q13 · สเปก 8.3) — internal: ผู้เรียกคือ fn_import_from_entity ที่ผ่าน entity_guard แล้ว
-- ════════════════════════════════════════════════════════════════════════════
--   คัดลอก: หมวดเมนู · วัตถุดิบ (ชื่อ หน่วย หน่วยซื้อ จุดเตือน) · เหล้าประจำบ้าน · ชุดตกแต่ง · สูตรของทำเอง
--           · เมนู + สูตร (วัตถุดิบ/ช่อง House/ชุดตกแต่ง) + ราคาขาย · หมวดห้องทดลอง
--   ไม่คัดลอก (ผู้ใช้ยืนยัน 2026-12-03): ยอดคงเหลือ · ทุนต่อหน่วย · ต้นทุนคงที่ของเมนู · ลำดับ/ปุ่มลัดหน้าขาย
--           · เมนู "สร้างให้" ลูกค้า · ลูกค้าบาร์ · สูตรห้องทดลอง (สูตรอยู่ใน "รอบทดลอง" = ประวัติตัดสต็อก)
--           · บิล/ล็อต/การใช้ทุกชนิด · ค่าตั้งบาร์ (พร้อมเพย์/บัญชีรับเงิน — 🚨 ต้องตั้งเองต่อโรง QR ผิด = เงินเข้าผิดบริษัท)
create or replace function fn_import_bar(p_tenant uuid, p_from text, p_to text)
returns jsonb language plpgsql set search_path = public as $fn$
declare
  v_rows jsonb := '[]'::jsonb;
  r record;
  v_id text;
  v_sort integer;
  m_cat jsonb := '{}'::jsonb;
  m_item jsonb := '{}'::jsonb;
  m_slot jsonb := '{}'::jsonb;
  m_gar jsonb := '{}'::jsonb;
  v_new_items text[] := '{}';
begin
  -- 1. หมวดเมนู — หมวดของระบบ (เช่น 'custom') จับคู่ด้วยรหัส · หมวดทั่วไปจับคู่ด้วยชื่อ
  select coalesce(max(sort), 0) into v_sort from bar_category where tenant_id = p_tenant and entity_id = p_to and not is_system;
  for r in select * from bar_category where tenant_id = p_tenant and entity_id = p_from order by sort, category_id loop
    if r.is_system then
      select category_id into v_id from bar_category
       where tenant_id = p_tenant and entity_id = p_to and category_id = r.category_id;
    else
      select category_id into v_id from bar_category
       where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
       order by category_id limit 1;
    end if;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_category', 'name', r.name, 'action', 'skip_dup');
    else
      v_id := case when r.is_system then r.category_id
                   else 'C-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)) end;
      if not r.is_system then v_sort := v_sort + 1; end if;
      insert into bar_category(tenant_id, entity_id, category_id, name, sort, is_system)
      values (p_tenant, p_to, v_id, r.name, case when r.is_system then r.sort else v_sort end, r.is_system);
      v_rows := v_rows || jsonb_build_object('table', 'bar_category', 'name', r.name, 'action', 'new');
    end if;
    m_cat := m_cat || jsonb_build_object(r.category_id, v_id);
  end loop;

  -- 2. วัตถุดิบ — 🚫 ไม่พา qty (ยอดคงเหลือ) / cost_per_unit (ทุน) / pin_sort (ปุ่มลัด) ⇒ ใช้ค่าปริยาย 0/null
  for r in select * from bar_item where tenant_id = p_tenant and entity_id = p_from order by name, item_id loop
    select item_id into v_id from bar_item
     where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
     order by item_id limit 1;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_item', 'name', r.name, 'action', 'skip_dup');
    else
      v_id := 'I-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
      insert into bar_item(tenant_id, entity_id, item_id, name, unit, pack_size, pack_label, low_qty, active)
      values (p_tenant, p_to, v_id, r.name, r.unit, r.pack_size, r.pack_label, r.low_qty, r.active);
      v_new_items := v_new_items || v_id;
      v_rows := v_rows || jsonb_build_object('table', 'bar_item', 'name', r.name, 'action', 'new');
    end if;
    m_item := m_item || jsonb_build_object(r.item_id, v_id);
  end loop;

  -- 3. เหล้าประจำบ้าน (ช่อง House) — ชี้ขวดที่จับคู่แล้ว
  for r in select * from bar_house_slot where tenant_id = p_tenant and entity_id = p_from order by sort, slot_id loop
    select slot_id into v_id from bar_house_slot
     where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
     order by slot_id limit 1;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_house_slot', 'name', r.name, 'action', 'skip_dup');
    else
      v_id := 'HS-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
      insert into bar_house_slot(tenant_id, entity_id, slot_id, name, item_id, sort)
      values (p_tenant, p_to, v_id, r.name, m_item ->> r.item_id, r.sort);
      v_rows := v_rows || jsonb_build_object('table', 'bar_house_slot', 'name', r.name, 'action', 'new');
    end if;
    m_slot := m_slot || jsonb_build_object(r.slot_id, v_id);
  end loop;

  -- 4. ชุดตกแต่ง — ปริมาณต่อชุดเป็น "สูตร" ไม่ใช่สต็อก (คัดลอกได้)
  for r in select * from bar_garnish where tenant_id = p_tenant and entity_id = p_from order by sort, garnish_id loop
    select garnish_id into v_id from bar_garnish
     where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
     order by garnish_id limit 1;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_garnish', 'name', r.name, 'action', 'skip_dup');
    else
      v_id := 'GN-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
      insert into bar_garnish(tenant_id, entity_id, garnish_id, name, item_id, qty, qty_text, sort)
      values (p_tenant, p_to, v_id, r.name, case when r.item_id is null then null else m_item ->> r.item_id end,
              r.qty, r.qty_text, r.sort);
      v_rows := v_rows || jsonb_build_object('table', 'bar_garnish', 'name', r.name, 'action', 'new');
    end if;
    m_gar := m_gar || jsonb_build_object(r.garnish_id, v_id);
  end loop;

  -- 5. สูตรของทำเอง — เฉพาะวัตถุดิบที่เพิ่งสร้างในข้อ 2 (วัตถุดิบที่ปลายทางมีอยู่แล้ว = ไม่แตะ ไม่เติมสูตรให้)
  for r in select p.*, i.name as item_name from bar_prep p
             join bar_item i on i.tenant_id = p.tenant_id and i.entity_id = p.entity_id and i.item_id = p.item_id
            where p.tenant_id = p_tenant and p.entity_id = p_from order by i.name loop
    v_id := m_item ->> r.item_id;
    if not (v_id = any (v_new_items)) then
      v_rows := v_rows || jsonb_build_object('table', 'bar_prep', 'name', r.item_name, 'action', 'skip_kept');
    else
      insert into bar_prep(tenant_id, entity_id, item_id, std_yield, note)
      values (p_tenant, p_to, v_id, r.std_yield, r.note);
      insert into bar_prep_input(tenant_id, entity_id, item_id, input_item_id, line_no, qty)
      select p_tenant, p_to, v_id, m_item ->> x.input_item_id, x.line_no, x.qty
        from bar_prep_input x
       where x.tenant_id = p_tenant and x.entity_id = p_from and x.item_id = r.item_id;
      v_rows := v_rows || jsonb_build_object('table', 'bar_prep', 'name', r.item_name, 'action', 'new');
    end if;
  end loop;

  -- 6. เมนู + สูตร — 🚫 ไม่พา fixed_cost (ต้นทุน) / sort / sort_all (ลำดับหน้าขาย) · เมนู "สร้างให้" ลูกค้า = ข้าม
  for r in select * from bar_menu where tenant_id = p_tenant and entity_id = p_from order by name, menu_id loop
    if r.created_for is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_menu', 'name', r.name, 'action', 'skip_custom');
      continue;
    end if;
    select menu_id into v_id from bar_menu
     where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
     order by menu_id limit 1;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_menu', 'name', r.name, 'action', 'skip_dup');
      continue;
    end if;
    v_id := 'BM' || lpad(next_serial('BM-' || p_to)::text, 4, '0');
    insert into bar_menu(tenant_id, entity_id, menu_id, name, price, category_id, method, glass, note, active)
    values (p_tenant, p_to, v_id, r.name, r.price, m_cat ->> r.category_id, r.method, r.glass, r.note, r.active);
    insert into bar_recipe(tenant_id, entity_id, menu_id, item_id, qty)
    select p_tenant, p_to, v_id, m_item ->> x.item_id, x.qty
      from bar_recipe x where x.tenant_id = p_tenant and x.entity_id = p_from and x.menu_id = r.menu_id;
    insert into bar_recipe_slot(tenant_id, entity_id, menu_id, slot_id, qty)
    select p_tenant, p_to, v_id, m_slot ->> x.slot_id, x.qty
      from bar_recipe_slot x where x.tenant_id = p_tenant and x.entity_id = p_from and x.menu_id = r.menu_id;
    insert into bar_recipe_garnish(tenant_id, entity_id, menu_id, garnish_id, qty)
    select p_tenant, p_to, v_id, m_gar ->> x.garnish_id, x.qty
      from bar_recipe_garnish x where x.tenant_id = p_tenant and x.entity_id = p_from and x.menu_id = r.menu_id;
    v_rows := v_rows || jsonb_build_object('table', 'bar_menu', 'name', r.name, 'action', 'new');
  end loop;

  -- 7. หมวดห้องทดลอง — หมวดของระบบสร้างให้ปลายทางเอง (bar_lab_ensure_categories) · หมวดทั่วไปจับคู่ด้วยชื่อ
  --    🚫 สูตรห้องทดลอง (bar_lab_recipe) ไม่คัดลอก — ตัวสูตรอยู่ใน "รอบทดลอง" (bar_lab_use*) ซึ่งเป็นประวัติตัดสต็อก
  perform bar_lab_ensure_categories(p_tenant, p_to);
  select coalesce(max(sort), 0) into v_sort from bar_lab_category where tenant_id = p_tenant and entity_id = p_to;
  for r in select * from bar_lab_category where tenant_id = p_tenant and entity_id = p_from and not is_system
            order by sort, category_id loop
    select category_id into v_id from bar_lab_category
     where tenant_id = p_tenant and entity_id = p_to and lower(btrim(name)) = lower(btrim(r.name))
     order by category_id limit 1;
    if v_id is not null then
      v_rows := v_rows || jsonb_build_object('table', 'bar_lab_category', 'name', r.name, 'action', 'skip_dup');
    else
      v_sort := v_sort + 1;
      insert into bar_lab_category(tenant_id, entity_id, category_id, name, sort, is_system)
      values (p_tenant, p_to, bar_lab_next_id('LC', p_to), r.name, v_sort, false);
      v_rows := v_rows || jsonb_build_object('table', 'bar_lab_category', 'name', r.name, 'action', 'new');
    end if;
  end loop;

  return v_rows;
end $fn$;
revoke execute on function fn_import_bar(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_import_bar(uuid, text, text) to service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- B. ชุดกติกาเงินเดือน (Q6 · Q13 · สเปก 8.3) — internal
-- ════════════════════════════════════════════════════════════════════════════
--   🚨 ปลายทางต้อง **ยังไม่มีกติกา** (ผู้ใช้ตัดสิน 2026-12-03): กติกาอ้างกันด้วยรหัส (input_keys · variable_code ·
--      group_codes · component_code) — ข้ามตัวที่ซ้ำแล้วเติมตัวที่เหลือ = สูตรที่นำเข้าไปชี้ช่องของปลายทางที่ความหมายต่าง
--      = เงินเดือนคำนวณผิดเงียบ ๆ ⇒ คัดลอกทั้งชุด **รหัสเดิม** (ไม่ออกรหัสใหม่ ไม่ต้องไล่แก้รหัสใน array/jsonb)
--   ★ "สูตรวันทำงานตั้งต้น" ของ provision (D152 — ผลเท่ากับไม่มีแถว) ไม่นับว่ามีกติกา และถูกแทนด้วยของต้นทาง
--   คัดลอก: ช่องกรอก · รายการรายได้/รายหัก · ตัวแปร/สูตรวันทำงาน · ขาลงบัญชี (🚫 ล้างบัญชีเงิน → ใช้ "บัญชีหลัก" ของปลายทาง)
--           · ค่าตั้ง กลุ่มพนักงาน / ชั่วโมงต่อวัน / การปัดเศษ (ปลายทางตั้งไว้แล้ว = ข้าม)
--   ไม่คัดลอก: พนักงาน · งวด · บัญชีจ่ายเงินเดือน/สปส./ภาษี (ผูกบัญชีเงินของกิจการ) · ชุดอัตรา pay_rates (ใช้ร่วมอยู่แล้ว)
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
       + (select count(*) from pay_variables where tenant_id = p_tenant and entity_id = p_from)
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
                             input_keys, input_agg, group_codes, taxable, sso_base, ot_base, prorate_base,
                             variable_code, wage_types, sort, active)
  select p_tenant, p_to, code, name, kind, method, amount, rate, multiplier, tiers,
         input_keys, input_agg, group_codes, taxable, sso_base, ot_base, prorate_base,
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

-- ════════════════════════════════════════════════════════════════════════════
-- C. แกนกลาง — ตัวเดียวที่ผู้ใช้เรียก
-- ════════════════════════════════════════════════════════════════════════════
create or replace function fn_import_from_entity(p_to text, p_kind text, p_from text, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid;
  v_from text := nullif(btrim(coalesce(p_from, '')), '');
  v_rows jsonb := '[]'::jsonb;
  v_counts jsonb;
begin
  -- main เท่านั้น (cap admin) + ปลายทาง = กิจการของจอ = กิจการที่เลือกอยู่ (แท็บค้าง = บล็อก "รีเฟรช")
  v_tenant := entity_guard(p_to, 'admin');
  if v_from is null then raise exception 'เลือกกิจการต้นทางก่อน'; end if;
  if v_from = p_to then raise exception 'ต้นทางกับปลายทางเป็นกิจการเดียวกัน — เลือกกิจการอื่นเป็นต้นทาง'; end if;
  if not exists (select 1 from entities where tenant_id = v_tenant and entity_id = v_from) then
    raise exception 'ไม่พบกิจการต้นทาง %', v_from;
  end if;
  if my_entities() is not null and not (v_from = any (my_entities())) then
    raise exception 'ไม่มีสิทธิ์ในกิจการต้นทาง %', v_from;
  end if;

  begin
    case p_kind
      when 'bar' then v_rows := fn_import_bar(v_tenant, v_from, p_to);
      when 'payroll_rules' then v_rows := fn_import_payroll_rules(v_tenant, v_from, p_to);
      else raise exception 'ไม่รู้จักหมวดนำเข้า %', p_kind;
    end case;
    -- พรีวิว: ทุกอย่างที่เขียนในบล็อกนี้ถอยทั้งหมด · v_rows (ตัวแปร) ไม่ถอย
    if not coalesce(p_apply, false) then
      raise exception using errcode = 'IMPDR', message = 'import dry run';
    end if;
  exception when sqlstate 'IMPDR' then
    null;
  end;

  select coalesce(jsonb_object_agg(a, n), '{}'::jsonb) into v_counts
    from (select x->>'action' as a, count(*) as n from jsonb_array_elements(v_rows) x group by 1) c;

  return jsonb_build_object('ok', true, 'kind', p_kind, 'from', v_from, 'to', p_to,
                            'applied', coalesce(p_apply, false), 'rows', v_rows, 'counts', v_counts);
end $fn$;
revoke execute on function fn_import_from_entity(text, text, text, boolean) from public, anon;
grant execute on function fn_import_from_entity(text, text, text, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';

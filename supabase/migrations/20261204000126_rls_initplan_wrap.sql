-- ============================================================================
-- 0126 · ห่อการเรียกฟังก์ชันใน RLS policy เดิมด้วย (select …) — ประสิทธิภาพเท่านั้น สิทธิ์ไม่เปลี่ยน (D199)
-- ----------------------------------------------------------------------------
-- 🤖 ไฟล์นี้สร้างด้วย scripts/gen-0126.ts — ห้ามแก้มือ (D79/D85)
--    ยกจาก pg_policies ของ DB จริงทั้ง 2 ก้อน (เหมือนกันทุกตัวอักษร · 2026-12-03)
--    แปลงด้วย lib/shared/rlsWrap.ts · ทุก clause ผ่านด่าน "ถอดการห่อแล้วต้องเท่าของเดิม" ก่อนเขียน
--
-- ทำไม: `tenant_id = my_tenant()` = Postgres เรียกฟังก์ชันทุกแถว · `tenant_id = (select my_tenant())`
--   = InitPlan คิดครั้งเดียวต่อคิวรี · ฟังก์ชันที่ห่อเป็น STABLE + ไม่ขึ้นกับแถวทุกตัว ⇒ ผลเหมือนเดิม
--
-- policy ใน public 122 ตัว · แก้ 121 ตัว (71 ตาราง) · ห่อ 259 จุด · has_cap 179 · my_entities 42 · my_tenant 37 · auth.uid 1
-- ไม่แตะ (1 ตัวใน public ไม่มีอะไรต้องห่อ):
--   · has_cap(app_setting_cap(kind)) / has_cap(integration_log_cap(action)) — ขึ้นกับคอลัมน์ของแถว ห่อแล้วสิทธิ์ผิด
--   · policy บน storage.objects 4 ตัว — เจ้าของตารางคือ supabase_storage_admin · role ของ migration alter ไม่ได้
--
-- ★ alter policy แก้เฉพาะ using / with check ⇒ for / to / permissive คงเดิมโดยโครงสร้าง
-- ★ ท้ายไฟล์: fn_audit_rls_policies() (service role เท่านั้น) + ด่านตรวจว่าไม่เหลือการเรียกตรงใน public
-- ============================================================================

alter policy app_settings_sel on public.app_settings
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND ((entity_id IS NULL) OR (entity_id = ( SELECT my_current_entity() AS my_current_entity))) AND ((select has_cap('admin'::text)) OR (kind <> ALL (ARRAY['line_channel_token'::text, 'line_group_id'::text])))));

alter policy bank_accounts_sel on public.bank_accounts
  using (((tenant_id = (select my_tenant())) AND (((select my_entities()) IS NULL) OR (COALESCE(array_length(entity_ids, 1), 0) = 0) OR (entity_ids && (select my_entities())))));

alter policy bank_accounts_w on public.bank_accounts
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.config'::text)) AND (((select my_entities()) IS NULL) OR (COALESCE(array_length(entity_ids, 1), 0) = 0) OR (entity_ids && (select my_entities())))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('acct.config'::text)) AND (((select my_entities()) IS NULL) OR (COALESCE(array_length(entity_ids, 1), 0) = 0) OR (entity_ids <@ (select my_entities())))));

alter policy bar_category_sel on public.bar_category
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_category_w on public.bar_category
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_customer_sel on public.bar_customer
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_customer_w on public.bar_customer
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_customer_fav_sel on public.bar_customer_fav
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_customer_fav_w on public.bar_customer_fav
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_garnish_sel on public.bar_garnish
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_garnish_w on public.bar_garnish
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.config'::text))));

alter policy bar_house_slot_sel on public.bar_house_slot
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_house_slot_w on public.bar_house_slot
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.config'::text))));

alter policy bar_item_sel on public.bar_item
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_item_w on public.bar_item
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_lab_category_sel on public.bar_lab_category
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_lab_recipe_sel on public.bar_lab_recipe
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_lab_use_sel on public.bar_lab_use
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_lab_use_line_sel on public.bar_lab_use_line
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_menu_ins on public.bar_menu
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_menu_sel on public.bar_menu
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_menu_upd on public.bar_menu
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_move_sel on public.bar_move
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_move_w on public.bar_move
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_post_sel on public.bar_post
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_prep_sel on public.bar_prep
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_prep_batch_sel on public.bar_prep_batch
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_prep_batch_line_sel on public.bar_prep_batch_line
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_prep_input_sel on public.bar_prep_input
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_receive_sel on public.bar_receive
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_receive_w on public.bar_receive
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_recipe_sel on public.bar_recipe
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_recipe_w on public.bar_recipe
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_recipe_garnish_sel on public.bar_recipe_garnish
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_recipe_garnish_w on public.bar_recipe_garnish
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_recipe_slot_sel on public.bar_recipe_slot
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_recipe_slot_w on public.bar_recipe_slot
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_sale_sel on public.bar_sale
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_sale_w on public.bar_sale
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy bar_sale_item_sel on public.bar_sale_item
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

alter policy bar_sale_item_w on public.bar_sale_item
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.write'::text))));

alter policy contacts_sel on public.contacts
  using ((tenant_id = (select my_tenant())));

alter policy contacts_w on public.contacts
  using (((tenant_id = (select my_tenant())) AND ((select has_cap('sales.write'::text)) OR (select has_cap('acct.write'::text)))))
  with check (((tenant_id = (select my_tenant())) AND ((select has_cap('sales.write'::text)) OR (select has_cap('acct.write'::text)))));

alter policy containers_sel on public.containers
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy containers_w on public.containers
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy counters_sel on public.counters
  using ((tenant_id = (select my_tenant())));

alter policy doc_numbering_sel on public.doc_numbering
  using ((tenant_id = (select my_tenant())));

alter policy edit_log_sel on public.edit_log
  using (((tenant_id = (select my_tenant())) AND (select has_cap('admin'::text))));

alter policy employees_sel on public.employees
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy employees_w on public.employees
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))));

alter policy entities_sel on public.entities
  using (((tenant_id = (select my_tenant())) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy entities_upd on public.entities
  using (((tenant_id = (select my_tenant())) AND (select has_cap('admin'::text))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('admin'::text))));

alter policy excise_close_sel on public.excise_month_close
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy integration_log_sel on public.integration_log
  using (((tenant_id = (select my_tenant())) AND has_cap(integration_log_cap(action))));

alter policy log_dilute_sel on public.log_dilute
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_dilute_w on public.log_dilute
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_distill_sel on public.log_distill
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_distill_w on public.log_distill
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_distill_run_sel on public.log_distill_run
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_distill_run_w on public.log_distill_run
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_ferment_draw_sel on public.log_ferment_draw
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_ferment_draw_w on public.log_ferment_draw
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_ferment_sel on public.log_ferment
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_ferment_w on public.log_ferment
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_ferment_monitor_sel on public.log_ferment_monitor
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_ferment_monitor_w on public.log_ferment_monitor
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_material_sel on public.log_material
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_material_w on public.log_material
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_product_sel on public.log_product
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_product_w on public.log_product
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_redistill_sel on public.log_redistill
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_redistill_w on public.log_redistill
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy log_redistill_round_sel on public.log_redistill_round
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.read'::text))));

alter policy log_redistill_round_w on public.log_redistill_round
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy materials_sel on public.materials
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('prod.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy materials_w on public.materials
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy pay_components_sel on public.pay_components
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pay_components_w on public.pay_components
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))));

alter policy pay_inputs_sel on public.pay_inputs
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pay_inputs_w on public.pay_inputs
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))));

alter policy pay_post_legs_sel on public.pay_post_legs
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pay_post_legs_w on public.pay_post_legs
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))));

alter policy pay_rates_sel on public.pay_rates
  using (((tenant_id = (select my_tenant())) AND (select has_cap('pay.read'::text))));

alter policy pay_rates_w on public.pay_rates
  using (((tenant_id = (select my_tenant())) AND (select has_cap('pay.config'::text))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('pay.config'::text))));

alter policy pi_sel on public.payroll_items
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pi_w on public.payroll_items
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))));

alter policy pp_sel on public.payroll_periods
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pp_w on public.payroll_periods
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.write'::text))));

alter policy pay_variables_sel on public.pay_variables
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.read'::text))));

alter policy pay_variables_w on public.pay_variables
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('pay.config'::text))));

alter policy products_sel on public.products
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('prod.read'::text)) OR (select has_cap('sales.read'::text)))));

alter policy products_w on public.products
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('prod.write'::text))));

alter policy profiles_sel on public.profiles
  using (((tenant_id = (select my_tenant())) AND ((id = (select auth.uid())) OR (select has_cap('admin'::text)))));

alter policy profiles_write on public.profiles
  using (((tenant_id = (select my_tenant())) AND (select has_cap('admin'::text))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('admin'::text))));

alter policy report_runs_sel on public.report_runs
  using (((tenant_id = (select my_tenant())) AND ((select has_cap('prod.read'::text)) OR (select has_cap('acct.read'::text))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy report_runs_w on public.report_runs
  using (((tenant_id = (select my_tenant())) AND ((select has_cap('prod.write'::text)) OR (select has_cap('acct.write'::text))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))))
  with check (((tenant_id = (select my_tenant())) AND ((select has_cap('prod.write'::text)) OR (select has_cap('acct.write'::text))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy sale_menu_sel on public.sale_menu
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.read'::text))));

alter policy sale_menu_w on public.sale_menu
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.config'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.config'::text))));

alter policy sales_credit_notes_sel on public.sales_credit_notes
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('sales.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy sales_installments_sel on public.sales_installments
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('sales.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy soi_sel on public.sales_order_items
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('sales.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy soi_w on public.sales_order_items
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))));

alter policy so_sel on public.sales_orders
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('sales.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy so_w on public.sales_orders
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))));

alter policy sales_payments_sel on public.sales_payments
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('sales.read'::text)) OR (select has_cap('acct.read'::text)))));

alter policy sm_sel on public.stock_moves
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.read'::text))));

alter policy sm_w on public.stock_moves
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))));

alter policy stock_product_sel on public.stock_product
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND ((select has_cap('prod.read'::text)) OR (select has_cap('sales.read'::text)))));

alter policy tax_filing_sel on public.tax_filings
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.read'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy tax_pay_sel on public.tax_payments
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.read'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy ts_sel on public.tax_summaries
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.read'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy ts_w on public.tax_summaries
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy tenants_sel on public.tenants
  using ((id = (select my_tenant())));

alter policy ti_sel on public.transaction_items
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.read'::text)) AND (EXISTS ( SELECT 1
   FROM transactions t
  WHERE ((t.tenant_id = transaction_items.tenant_id) AND (t.tx_id = transaction_items.tx_id) AND (((select my_entities()) IS NULL) OR (t.entity_id = ANY ((select my_entities())::text[]))))))));

alter policy ti_w on public.transaction_items
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (EXISTS ( SELECT 1
   FROM transactions t
  WHERE ((t.tenant_id = transaction_items.tenant_id) AND (t.tx_id = transaction_items.tx_id) AND (((select my_entities()) IS NULL) OR (t.entity_id = ANY ((select my_entities())::text[]))))))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (EXISTS ( SELECT 1
   FROM transactions t
  WHERE ((t.tenant_id = transaction_items.tenant_id) AND (t.tx_id = transaction_items.tx_id) AND (((select my_entities()) IS NULL) OR (t.entity_id = ANY ((select my_entities())::text[]))))))));

alter policy tx_sel on public.transactions
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.read'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy tx_w on public.transactions
  using (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))))
  with check (((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy ws_sel on public.warehouse_stock
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.read'::text))));

alter policy ws_w on public.warehouse_stock
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))))
  with check (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('sales.write'::text))));

alter policy wht_sel on public.wht_certificates
  using (((tenant_id = (select my_tenant())) AND ((select has_cap('acct.read'::text)) OR ((select has_cap('pay.read'::text)) AND (emp_id IS NOT NULL))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

alter policy wht_w on public.wht_certificates
  using (((tenant_id = (select my_tenant())) AND ((select has_cap('acct.write'::text)) OR ((select has_cap('pay.write'::text)) AND (emp_id IS NOT NULL))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))))
  with check (((tenant_id = (select my_tenant())) AND ((select has_cap('acct.write'::text)) OR ((select has_cap('pay.write'::text)) AND (emp_id IS NOT NULL))) AND (((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))));

-- ── ตัวอ่าน pg_policies ให้ test:tenant + db:audit-grants (กันถอยกลับ) ─────────────────
--    invoker + เปิดเฉพาะ service role (แบบ fn_audit_table_grants · 0085)
create or replace function fn_audit_rls_policies()
returns table (
  schemaname text, tablename text, policyname text, permissive text,
  roles text[], cmd text, qual text, with_check text
)
language sql stable security invoker set search_path = public, pg_catalog as $fn$
  select p.schemaname::text, p.tablename::text, p.policyname::text, p.permissive::text,
         p.roles::text[], p.cmd::text, p.qual, p.with_check
  from pg_policies p
  where p.schemaname in ('public', 'storage')
  order by 1, 2, 3;
$fn$;

-- 🚨 ต้องอยู่ในไฟล์เดียวกันเสมอ (D99: revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_audit_rls_policies() from public, anon, authenticated;
grant  execute on function fn_audit_rls_policies() to service_role;

-- ── ด่านท้ายไฟล์: policy ใน public ต้องไม่เหลือการเรียกตรง (ตรรกะเดียวกับ bareCalls() ใน rlsWrap.ts) ──
--    นับการเรียกทั้งหมด − ที่อยู่ใน "( SELECT …" (รูปที่ DB deparse) ⇒ ต้องเหลือ 0
do $chk$
declare
  r record;
  v_all  text := '(^|[^[:alnum:]_.])(auth\.uid|my_tenant|my_current_entity|my_entities|my_role)\(\)|(^|[^[:alnum:]_.])has_cap\(''[^'']*''(::text)?\)';
  v_wrap text := '\( SELECT (auth\.uid|my_tenant|my_current_entity|my_entities|my_role)\(\)|\( SELECT has_cap\(''[^'']*''(::text)?\)';
  v_bad  text := '';
begin
  for r in
    select p.tablename, p.policyname, e.expr
      from pg_policies p
      cross join lateral (values (p.qual), (p.with_check)) e(expr)
     where p.schemaname = 'public' and e.expr is not null
  loop
    if regexp_count(r.expr, v_all) <> regexp_count(r.expr, v_wrap) then
      v_bad := v_bad || format(E'\n  %s.%s', r.tablename, r.policyname);
    end if;
  end loop;
  if v_bad <> '' then
    raise exception 'policy ยังเรียกฟังก์ชันตรงไม่ห่อ (select …):%', v_bad;
  end if;
end
$chk$;

notify pgrst, 'reload schema';

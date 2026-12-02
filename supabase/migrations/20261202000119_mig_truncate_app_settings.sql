-- ============================================================================
-- 0119 — fn_mig_truncate ลบ app_settings ก่อน entities (D190 ตามแก้ 0118)
-- ★ สร้างด้วย node scripts/gen-0119.mjs — ห้ามแก้ไฟล์นี้ด้วยมือ
-- ============================================================================

-- ── fn_mig_truncate — ยกจาก 20261105000106_sales_credit_note.sql (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0119
create or replace function fn_mig_truncate(p_tenant uuid) returns void
language plpgsql security definer set search_path = public as $fn$
declare
  t text;
  -- เรียงตามลำดับ FK (ลูกก่อนแม่) เพราะ delete ไม่ cascade เองเหมือน truncate
  tables text[] := array[
    'transaction_items','transactions','tax_summaries','tax_payments','tax_filings','wht_certificates',
    'log_material','log_ferment','log_distill','log_distill_run',
    'log_ferment_monitor','log_dilute','log_ferment_draw','log_product','stock_product',
    -- ★ D94 — กลั่นซ้ำ: รอบมี FK ไปล็อต · ล็อตมี entity_id FK
    'log_redistill_round','log_redistill',
    -- ★ D143 — การรับเงินมี FK ไปออเดอร์ → ต้องมาก่อน sales_orders
    'sales_credit_notes','sales_payments','sales_installments','sales_order_items','sales_orders','warehouse_stock','stock_moves','sale_menu',
    -- ★ D96 — บาร์/POS · ลูกก่อนแม่:
    --   sale_item→sale · fav→customer,menu · recipe→menu,item · menu→category,customer
    --   receive/move→item · sale→customer
    -- ★ D129 — ห้องทดลอง: บรรทัด → รายการ → สูตร/หมวด (ลูกก่อนแม่ · หมวด FK ไป entities)
    'bar_lab_use_line','bar_lab_use','bar_lab_recipe','bar_lab_category',
    -- ★ D130 — ของทำเอง: บรรทัดล็อต → ล็อต → วัตถุดิบในสูตร → ของทำเอง (ทั้งหมดก่อน bar_item)
    'bar_prep_batch_line','bar_prep_batch','bar_prep_input','bar_prep',
    'bar_sale_item','bar_sale','bar_post','bar_move','bar_receive',
    'bar_customer_fav','bar_recipe',
    -- ★ D127 — recipe_slot → house_slot → item · garnish → item (ลูกก่อนแม่)
    -- ★ D131 — บรรทัดสูตรที่อ้างชุดตกแต่ง ต้องมาก่อน bar_garnish (FK restrict)
    'bar_recipe_garnish',
    'bar_recipe_slot','bar_house_slot','bar_garnish',
    'bar_menu','bar_category','bar_customer','bar_item',
    -- เงินเดือน (0040 + 0042) — ต้องมาก่อน entities ไม่งั้นติด FK
    'payroll_items','payroll_periods','employees',
    'pay_components','pay_inputs','pay_rates','pay_variables','pay_post_legs',
    'contacts','bank_accounts',
    'materials','containers','products',
    -- ★ report_runs มี entity_id FK → ต้องมาก่อน entities ด้วย (0050)
    'report_runs',
    -- ★ D91 — excise_month_close มี entity_id FK → ต้องมาก่อน entities ด้วย
    'excise_month_close',
    -- ★ D100 — doc_numbering มี entity_id FK → ต้องมาก่อน entities ด้วย
    'doc_numbering',
    -- ★ 0119 (D190) — app_settings มี FK (tenant_id, entity_id) → entities ตั้งแต่ 0118 (ค่าตั้งขายต่อกิจการ)
    --   ต้องมาก่อน entities ไม่งั้นลบ/รีเซ็ตลูกค้าที่ตั้งบัญชีรับรายได้ไว้ไม่ได้
    'app_settings',
    'entities',
    'integration_log','edit_log','counters'
  ];
begin
  if p_tenant is null then
    raise exception 'fn_mig_truncate: ต้องระบุ tenant — ห้ามล้างข้ามลูกค้า';
  end if;
  foreach t in array tables loop
    execute format('delete from %I where tenant_id = $1', t) using p_tenant;
  end loop;
end $fn$;
-- 🚨 D99: นิยามใหม่ → revoke ซ้ำ (revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;

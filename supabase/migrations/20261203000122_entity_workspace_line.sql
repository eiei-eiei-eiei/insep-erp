-- ============================================================================
-- 0122 ทาง Y เฟส 6 — LINE: กลุ่มกลาง + แยกต่อกิจการได้ (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 6 · Q10 · D193)
--
-- 🔧 ไฟล์นี้สร้างด้วย `node scripts/gen-0122.mjs` — รายชื่อ kind "ต้องมีกิจการ" ยกจาก CHECK ล่าสุด (20261203000121_entity_workspace_payroll.sql)
--    แก้ที่สคริปต์แล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ: CHECK app_settings_entity_scope_check เพิ่มกลุ่มที่ 3 — "เป็นได้ทั้ง 2 ระดับ"
--   · kind ต่อกิจการ (ขาย 3 · บาร์ 12 · เงินเดือน 6)  → ต้องมี entity_id (เหมือนเดิมทุกตัว)
--   · line_channel_token / line_group_id (ใหม่)        → ค่ากลาง (null) = กลุ่มกลาง · มีค่า = กลุ่มแยกของกิจการ
--   · kind อื่น                                          → ห้ามมี entity_id (เหมือนเดิม)
--
-- ★ ไม่ย้ายข้อมูล — ค่า LINE เดิมทุกแถวเป็นค่ากลางอยู่แล้ว (CHECK เดิมบังคับ) = กลุ่มกลาง ลูกค้าเดิมไม่เห็นอะไรเปลี่ยน
-- ★ CHECK ใหม่หลวมกว่าเดิมเท่านั้น ⇒ ไม่มีแถวไหนล้มตอน add constraint (ไม่ต้องมีด่านก่อนลง)
-- ★ RLS app_settings_sel/_w ของ 0118 ใช้ได้เลย: เห็น/เขียนค่ากลาง + ของกิจการที่เลือกอยู่ · โทเคน LINE เฉพาะ admin
-- ★ ตัวอ่านคือ lib/line.ts (service role · กรอง tenant จาก session / แถว tenants) + lib/shared/lineTarget.ts
--   เลือก "ทีละ kind" แบบ settings_for(): ของกิจการชนะ ไม่มี ⇒ ค่ากลาง (ตั้งแค่ Group ID ของกิจการ = ใช้โทเคนกลางต่อได้)
-- 🪤 ลำดับในนิพจน์: `=` ผูกแน่นกว่า `or` ใน Postgres ⇒ "(kind in บังคับ) = (entity_id is not null)" ถูกคิดก่อน
--    แล้วค่อย or กับ kind ของ LINE (เทสอ่านซอร์สของเฟส 3-5 ยังจับรายชื่อชุดบังคับจากรูปแบบเดิมได้)
-- ============================================================================

alter table app_settings drop constraint if exists app_settings_entity_scope_check;
alter table app_settings add constraint app_settings_entity_scope_check check (
  (kind in ('sales_revenue_account', 'sales_cash_account', 'pos_walkin_contact',
            'bar_revenue_account', 'bar_cash_account', 'bar_income_cat',
            'bar_promptpay_type', 'bar_promptpay_id', 'bar_channels',
            'bar_day_start', 'bar_day_end', 'bar_round_cash',
            'bar_block_negative', 'bar_receipt_footer', 'bar_receipt_layout',
            'payroll_pay_account', 'payroll_sso_account', 'payroll_wht_account',
            'payroll_hours_per_day', 'payroll_rounding', 'pay_group')) = (entity_id is not null)
  or kind in ('line_channel_token', 'line_group_id')
);
comment on constraint app_settings_entity_scope_check on app_settings is
  'ทาง Y: kind ต่อกิจการต้องมี entity_id · LINE (token/group) เป็นได้ทั้งค่ากลางและของกิจการ (0122 · Q10) · kind อื่นห้ามมี';

notify pgrst, 'reload schema';

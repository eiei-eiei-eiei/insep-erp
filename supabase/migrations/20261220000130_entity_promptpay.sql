-- ============================================================================
-- 0130 · พร้อมเพย์ของกิจการ — QR สแกนจ่ายบนใบเสนอราคา / ใบแจ้งหนี้ (D222)
-- ----------------------------------------------------------------------------
-- ผู้ใช้ขอ (2026-12-20): ใบเสนอราคา/ใบแจ้งหนี้มี QR สแกนจ่าย · ตั้งที่ ตั้งค่า → กิจการ แยกต่อกิจการ
--   (หน้าตาเหมือนพร้อมเพย์ของบาร์)
--
-- ★ คอลัมน์บน entities (ไม่ใช่ app_settings) — เป็นข้อมูลของกิจการบนเอกสาร ตัวเดียวกับ bank_line
--   ⇒ ไม่ต้องแตะ CHECK whitelist ของ app_settings / ENTITY_SETTING_KINDS · grant/RLS ตาม entities เดิม
-- ★ แยกจากพร้อมเพย์ของบาร์ (app_settings bar_promptpay_*) โดยตั้งใจ — บาร์รับเงินหน้าร้าน
--   อาจเป็นคนละบัญชีกับเงินขายส่ง · ไม่มีการ fallback ข้ามกันทั้ง 2 ทาง
-- 🚨 ไม่ตั้ง (null) = ไม่มี QR บนเอกสาร (ห้ามมีค่าปริยาย — เลขผิด = เงินเข้าบัญชีคนแปลกหน้า)
-- ★ promptpay_id เก็บตามที่พิมพ์ (มีขีดได้) — ตัวตรวจ/ตัดตัวเลขอยู่ที่ lib/shared/promptpay ที่เดียว
--   ฝั่ง server ตรวจด้วย promptPayError() ก่อนเขียน (เลขใช้ไม่ได้ = ไม่บันทึก)
-- ============================================================================

alter table entities add column if not exists promptpay_type text;
alter table entities add column if not exists promptpay_id text;

alter table entities drop constraint if exists entities_promptpay_type_check;
alter table entities add constraint entities_promptpay_type_check
  check (promptpay_type is null or promptpay_type in ('mobile', 'natid', 'ewallet'));

-- ตั้งเลขแล้วต้องรู้ชนิดด้วย (ชนิดผิด = แปลงเลขผิดรูป = เงินเข้าผิดคน)
alter table entities drop constraint if exists entities_promptpay_pair_check;
alter table entities add constraint entities_promptpay_pair_check
  check (promptpay_id is null or promptpay_type is not null);

comment on column entities.promptpay_type is
  'ชนิดปลายทางพร้อมเพย์บนเอกสารขาย (D222) — mobile / natid / ewallet · null = ไม่ตั้ง';
comment on column entities.promptpay_id is
  'เลขพร้อมเพย์บนเอกสารขาย (D222) — ตามที่พิมพ์ · null = ไม่มี QR บนใบเสนอราคา/ใบแจ้งหนี้';

notify pgrst, 'reload schema';

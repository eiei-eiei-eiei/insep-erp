-- ============================================================================
-- 0128 · ตำแหน่ง + ขนาดโลโก้บนหัวเอกสารขาย ต่อกิจการ (D207)
-- ----------------------------------------------------------------------------
-- ต่อจาก D205 (entities.logo_url) — ผู้ใช้ขอโลโก้บนหัวเอกสารขาย + เลือกตำแหน่ง/ขนาดได้
--   ตำแหน่ง: left = ซ้ายของชื่อบริษัท (ค่าเริ่มต้น) · above = เหนือชื่อบริษัท · none = ไม่แสดง
--   ขนาด:   s / m (ค่าเริ่มต้น) / l — กรอบ สูงสุด×กว้างสุด ต่อตำแหน่งอยู่ใน lib/sales/docLogo.ts (DOC_LOGO_BOX)
--   ★ ชุดปิด ไม่ใช่ตัวเลขอิสระ — ทุกขนาดทดสอบแล้วว่าไม่ชนหัวขวา (ชื่อเอกสาร/ต้นฉบับ-สำเนา)
--
-- ★ คอลัมน์บน entities (ไม่ใช่ app_settings) — เป็นคุณสมบัติของกิจการ ตัวเดียวกับ logo_url
--   ⇒ ไม่ต้องแตะ CHECK whitelist ของ app_settings / ENTITY_SETTING_KINDS · grant ตาม entities เดิม
-- ★ ไม่มีโลโก้ (logo_url null) = หัวเอกสารเหมือนเดิมทุกตัวอักษร ไม่ว่าค่านี้เป็นอะไร (golden S20)
-- ============================================================================

alter table entities add column if not exists doc_logo_position text not null default 'left';
alter table entities add column if not exists doc_logo_size text not null default 'm';

alter table entities drop constraint if exists entities_doc_logo_position_check;
alter table entities add constraint entities_doc_logo_position_check
  check (doc_logo_position in ('left', 'above', 'none'));

alter table entities drop constraint if exists entities_doc_logo_size_check;
alter table entities add constraint entities_doc_logo_size_check
  check (doc_logo_size in ('s', 'm', 'l'));

comment on column entities.doc_logo_position is
  'ตำแหน่งโลโก้บนหัวเอกสารขาย (D207) — left ซ้ายของชื่อบริษัท · above เหนือชื่อ · none ไม่แสดง';
comment on column entities.doc_logo_size is
  'ขนาดโลโก้บนหัวเอกสารขาย (D207) — s/m/l · กรอบจริงอยู่ใน lib/sales/docLogo.ts';

notify pgrst, 'reload schema';

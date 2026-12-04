-- ============================================================================
-- 0127 · โลโก้ต่อกิจการ + bucket `branding` สำหรับปุ่มอัปโหลดโลโก้ (D205)
-- ----------------------------------------------------------------------------
-- ที่มา: ผู้ใช้ถามว่าลิงก์โลโก้ควรมาจากไหน (Google Drive ลิงก์แชร์เป็นหน้าเว็บ ไม่ใช่ไฟล์รูป)
--        → ทำปุ่มอัปโหลดเอง + ย้ายโลโก้ไปแท็บ "กิจการ" แบบ **แยกต่อกิจการ** (ผู้ใช้เลือกแบบ ก)
--
-- 1. bucket `branding` (public) — อ่านผ่านลิงก์สาธารณะได้โดยไม่ต้องล็อกอิน (หน้า login ใช้โลโก้)
--    🚨 ไม่มี policy บน storage.objects โดยตั้งใจ — role ของ migration ไม่ใช่เจ้าของตารางนั้น
--       (ตรวจ DB จริงทั้ง 2 ก้อน 2026-12-04: owner = supabase_storage_admin · pg_has_role = false)
--       ⇒ อ่าน = ลิงก์ public (ไม่ผ่าน RLS) · เขียน = server action ด้วย service role หลังตรวจ cap admin
--       + บังคับ path `<tenant_id>/<entity_id>/…` จาก session เท่านั้น (lib/shared/logoUpload.ts)
--    ★ ขนาด/ชนิดไฟล์บังคับที่ bucket ด้วย (ชั้นที่ 2 ต่อจากที่ server ตรวจ)
--      ไม่รับ SVG — SVG ฝังสคริปต์ได้ (วางลิงก์ SVG เองในช่องลิงก์ยังได้)
--
-- 2. entities.logo_url — โลโก้ของกิจการนี้ (null = ใช้ตัวอักษรแรกของชื่อ)
--    ค่าเดิม (app_settings kind 'logo_url' ระดับ tenant) คัดลอกให้ **ทุกกิจการ** ของ tenant นั้น
--    ⇒ หลังลง migration หน้าตาเหมือนเดิมทุกจุด จนกว่าผู้ใช้จะเปลี่ยนเอง
--    แล้วลบแถว app_settings เดิม — แหล่งเดียว (บทเรียน 0030: 2 แหล่ง = วันหนึ่งไม่ตรงกัน)
--    ★ kind 'logo_url' ยังอยู่ใน CHECK ของ app_settings (ถอดต้องยกรายชื่อทั้งหมดมา · D80) — ไม่มีโค้ดเขียนแล้ว
--
-- 3. view tenant_branding (หน้า login · anon อ่านได้) — logo_url = โลโก้ของ **กิจการหลัก**
--    (is_default ก่อน แล้วรหัสน้อยสุด — ลำดับเดียวกับ fn_doc_main_entity)
--    🪤 เรียก fn_doc_main_entity ในวิวไม่ได้: สิทธิ์ execute ของฟังก์ชันในวิวตรวจกับ **ผู้เรียก** (anon)
--       ไม่ใช่เจ้าของวิว — ฟังก์ชันนั้น grant ให้ service_role อย่างเดียว ⇒ เขียนลำดับเองในวิว
--    ★ คอลัมน์ชุดเดิม ลำดับเดิม (create or replace view เปลี่ยนชื่อ/ลำดับคอลัมน์ไม่ได้)
-- ============================================================================

-- ── 1. bucket ────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── 2. entities.logo_url ─────────────────────────────────────────────────────
alter table entities add column if not exists logo_url text;

alter table entities drop constraint if exists entities_logo_url_check;
alter table entities add constraint entities_logo_url_check
  check (logo_url is null or (length(logo_url) between 1 and 2000 and logo_url ~ '^https?://'));

comment on column entities.logo_url is
  'โลโก้ของกิจการ (D205) — แถบเมนูตามกิจการที่เลือก · หน้า login ใช้ของกิจการหลัก · บิลบาร์ที่ไม่ได้ใส่โลโก้เอง · null = ตัวอักษรแรกของชื่อ';

-- คัดลอกค่าเดิมระดับ tenant ให้ทุกกิจการ (เฉพาะที่ยังไม่มี — รันซ้ำได้)
update entities e
   set logo_url = s.value
  from app_settings s
 where s.tenant_id = e.tenant_id
   and s.kind = 'logo_url'
   and s.entity_id is null
   and e.logo_url is null
   and s.value ~ '^https?://'
   and length(s.value) <= 2000;

-- ด่าน: ทุกค่าเดิมที่ใช้ได้ต้องถูกคัดลอกครบก่อนลบ (ไม่งั้นโลโก้ของลูกค้าหายเงียบ ๆ)
do $$
declare
  v_missing int;
begin
  select count(*) into v_missing
    from app_settings s
    join entities e on e.tenant_id = s.tenant_id
   where s.kind = 'logo_url'
     and s.entity_id is null
     and s.value ~ '^https?://'
     and length(s.value) <= 2000
     and e.logo_url is null;
  if v_missing > 0 then
    raise exception '0127: คัดลอกโลโก้เดิมไม่ครบ % กิจการ — ยกเลิกทั้งไฟล์', v_missing;
  end if;
end $$;

delete from app_settings where kind = 'logo_url';

-- ── 3. view หน้า login ───────────────────────────────────────────────────────
create or replace view tenant_branding
with (security_invoker = off) as
  select
    t.slug,
    max(s.value) filter (where s.kind = 'brand_name')  as brand_name,
    (select e.logo_url
       from entities e
      where e.tenant_id = t.id
      order by e.is_default desc nulls last, e.entity_id
      limit 1)                                         as logo_url,
    max(s.value) filter (where s.kind = 'brand_color') as brand_color
  from tenants t
  left join app_settings s
    on s.tenant_id = t.id
   and s.kind in ('brand_name', 'brand_color')  -- ★ whitelist เท่านั้น (anon อ่านวิวนี้ได้)
  where t.is_active
  group by t.id, t.slug;

-- ★ ไม่ grant ซ้ำ: create or replace view คงสิทธิ์เดิมไว้ (anon/authenticated select จาก 0030/0085)
--   และ tableGrantsSql.test ห้าม grant ให้ anon ในไฟล์ตั้งแต่ 0085 — test:tenant ตรวจว่า anon ยังอ่านได้

comment on view tenant_branding is
  'แบรนด์ต่อ tenant สำหรับหน้า login (ก่อนล็อกอิน RLS อ่าน app_settings ไม่ได้) '
  '· ห้ามเพิ่ม kind อื่นนอกจาก brand_name/brand_color · logo_url = โลโก้ของกิจการหลัก (D205) — anon อ่านวิวนี้ได้';

notify pgrst, 'reload schema';

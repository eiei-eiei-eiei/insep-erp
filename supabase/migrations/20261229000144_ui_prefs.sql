-- ============================================================================
-- 0144 — ค่าหน้าจอของผู้ใช้แต่ละคน: แถบล่างมือถือ + ลำดับแอปในหน้ารวม (D246)
--
-- เพิ่มอย่างเดียว ไม่แก้ของเดิม:
--   1. profiles.ui_prefs           — jsonb ก้อนเดียวต่อคน (ค่าเริ่มต้น {})
--   2. fn_set_ui_pref(key, value)  — บันทึกทีละ key ของตัวเองเท่านั้น
--
-- ★ ทำไมไม่ใช้ app_settings: ตารางนั้นเป็นค่ากลางของลูกค้าทั้งราย — ของ "แต่ละคน" ต้องอยู่กับโปรไฟล์
-- ★ ทำไมไม่ให้แอป update profiles ตรง ๆ: policy เขียนของ profiles เปิดเฉพาะ main (0051) ⇒ พนักงานจัดแถบตัวเองไม่ได้
-- ★ โค้ดขึ้นก่อน migration ได้: layout อ่านคอลัมน์นี้แยกคิวรี อ่านไม่ได้ = ใช้แถบเริ่มต้น
-- ★ ไม่มีตารางใหม่ (D118 ไม่เกี่ยว) · definer ใหม่ 1 ตัว: revoke public/anon + grant authenticated (D99)
-- ============================================================================

alter table profiles add column if not exists ui_prefs jsonb not null default '{}'::jsonb;

comment on column profiles.ui_prefs is
  'D246 — ค่าหน้าจอของผู้ใช้ (nav.<แอป> = แถบล่างมือถือ · home = ลำดับแอป) · ไม่ใช่สิทธิ์/ข้อมูลงาน · เขียนผ่าน fn_set_ui_pref เท่านั้น';

create or replace function fn_set_ui_pref(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if my_tenant() is null then
    raise exception 'ไม่รู้ว่าอยู่ลูกค้ารายไหน (ต้องล็อกอินก่อน)';
  end if;
  -- ฝาแฝด PrefKey ใน lib/shared/uiPrefs.ts
  if p_key is null or p_key !~ '^(nav\.(production|sales|accounting|payroll|bar|settings)|home)$' then
    raise exception 'ไม่รู้จักค่าหน้าจอ %', coalesce(p_key, '(ว่าง)');
  end if;
  -- ค่าจริงไม่กี่ร้อยตัวอักษร — กันใช้ช่องนี้เก็บของอื่น
  if length(p_value::text) > 2000 then
    raise exception 'ค่าหน้าจอยาวเกินไป';
  end if;
  -- ว่าง = กลับไปใช้ค่าเริ่มต้น · แก้เฉพาะ key เดียว ของแอปอื่นอยู่ครบ
  update profiles
     set ui_prefs = case
           when p_value is null or p_value = 'null'::jsonb then ui_prefs - p_key
           else jsonb_set(ui_prefs, array[p_key], p_value, true)
         end
   where id = auth.uid();
end $fn$;

revoke execute on function fn_set_ui_pref(text, jsonb) from public, anon;
grant execute on function fn_set_ui_pref(text, jsonb) to authenticated, service_role;

comment on function fn_set_ui_pref(text, jsonb) is
  'D246 — บันทึกค่าหน้าจอ 1 key ของตัวเอง (null = คืนค่าเริ่มต้น)';

notify pgrst, 'reload schema';

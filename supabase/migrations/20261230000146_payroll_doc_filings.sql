-- ============================================================================
-- 0146 "ยื่นแล้ว" ของเอกสารเงินเดือน — ภ.ง.ด.1 · สปส.1-10 · ภ.ง.ด.1ก (D251 · เจ้าของสั่ง 2026-12-30)
--
-- ใช้ตาราง tax_filings ตัวเดิม (D95) ไม่สร้างตารางใหม่ — กติกาชุดเดียวกัน:
--   ถอน = เติม reopened_at ไม่ลบแถว · 1 กิจการ + 1 แบบ + 1 งวด ติ๊กที่ยังไม่ถูกถอนได้แถวเดียว
--
--   1. CHECK ของ kind รับเพิ่ม pnd1 · sso110 · pnd1k (งวดรายปีของ pnd1k เก็บ 'yyyy' ค.ศ.)
--   2. ใครเห็น: แบบของบัญชี = acct.read เหมือนเดิม · แบบของเงินเดือน = pay.read
--      🚨 ไม่ปนกัน — ฝ่ายบัญชีที่ไม่มีสิทธิ์เงินเดือนไม่เห็นแถวของเงินเดือน และกลับกัน
--   3. fn_file_payroll_doc / fn_unfile_payroll_doc — ทางเดียวที่เขียนแถวของเงินเดือนได้
--   4. fn_unfile_tax รับเฉพาะแบบของบัญชี (เดิมไม่เช็ค kind เลย ⇒ คนบัญชีถอนแถวของเงินเดือนได้)
--
-- ★ ไม่ backfill — ระบบไม่มีหลักฐานว่าเดือนเก่ายื่นหรือยัง จอจึงบอกว่า "ยังไม่ได้บันทึกว่ายื่น" ไม่ใช่ "ค้างยื่น"
-- ============================================================================

-- ── 1. ชนิดของแบบ ───────────────────────────────────────────────────────────
alter table tax_filings drop constraint if exists tax_filings_kind_check;
alter table tax_filings add constraint tax_filings_kind_check
  check (kind in ('vat','pnd3','pnd53','pnd1','sso110','pnd1k'));

-- ── 2. ใครเห็นแถวไหน ────────────────────────────────────────────────────────
alter policy tax_filing_sel on public.tax_filings
  using (
    tenant_id = (select my_tenant())
    and (
      (kind in ('vat','pnd3','pnd53') and (select has_cap('acct.read')))
      or (kind in ('pnd1','sso110','pnd1k') and (select has_cap('pay.read')))
    )
    and ((select my_entities()) is null or entity_id = any ((select my_entities())::text[]))
  );

-- ── 3. บันทึก / ถอน "ยื่นแล้ว" ของเอกสารเงินเดือน ────────────────────────────
create or replace function fn_file_payroll_doc(
  p_entity text, p_kind text, p_period text, p_filed_on date, p_note text
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := entity_guard(p_entity, 'pay.write');
  v_id bigint;
begin
  if p_kind is null or p_kind not in ('pnd1','sso110','pnd1k') then
    raise exception 'ไม่รู้จักเอกสารเงินเดือน: %', p_kind;
  end if;
  if p_kind = 'pnd1k' then
    if coalesce(p_period,'') !~ '^\d{4}$' then raise exception 'ปีภาษีต้องเป็น ค.ศ. 4 หลัก'; end if;
  elsif coalesce(p_period,'') !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'งวดต้องเป็นรูปแบบ yyyy-MM';
  end if;
  if p_filed_on is null then raise exception 'ต้องระบุวันที่ยื่น'; end if;
  if p_filed_on > fn_today_th() then raise exception 'วันที่ยื่นเป็นวันล่วงหน้าไม่ได้'; end if;

  -- เอกสารยื่นนับเฉพาะงวดที่ลงบัญชีแล้ว (D81) ⇒ ยังไม่ลงบัญชี = ยังไม่มีตัวเลขให้ยื่น
  if not exists (
    select 1 from payroll_periods
     where tenant_id = v_tenant and entity_id = p_entity and status in ('partial','posted')
       and (case when p_kind = 'pnd1k' then left(period_id, 8) = 'PR-' || p_period || '-'
                 else period_id = 'PR-' || p_period end)
  ) then
    return jsonb_build_object('ok', false,
      'error', 'งวดนี้ยังไม่ได้ลงบัญชี จึงยังไม่มีเอกสารให้ยื่น — ลงบัญชีที่แท็บ งวดจ่าย ก่อน');
  end if;

  begin
    insert into tax_filings(tenant_id, entity_id, kind, period, filed_on, filed_by, source, note)
    values (v_tenant, p_entity, p_kind, p_period, p_filed_on, auth.uid(), 'manual', nullif(p_note,''))
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'บันทึกว่ายื่นแล้วไปก่อนหน้านี้ — ถ้าต้องแก้ ให้กด "ถอนการบันทึกยื่น" ก่อน');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $fn$;

-- ถอน = ระดับหัวหน้า (pay.config) เหมือนฝั่งบัญชี (acct.config)
create or replace function fn_unfile_payroll_doc(p_entity text, p_kind text, p_period text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := entity_guard(p_entity, 'pay.config');
  v_n int := 0;
begin
  if p_kind is null or p_kind not in ('pnd1','sso110','pnd1k') then
    raise exception 'ไม่รู้จักเอกสารเงินเดือน: %', p_kind;
  end if;
  update tax_filings
     set reopened_at = now(), reopened_by = auth.uid(), reopen_note = nullif(p_note,'')
   where tenant_id = v_tenant and entity_id = p_entity
     and kind = p_kind and period = p_period and reopened_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'เอกสารนี้ยังไม่ได้บันทึกว่ายื่น');
  end if;
  return jsonb_build_object('ok', true);
end $fn$;

revoke execute on function fn_file_payroll_doc(text, text, text, date, text) from public, anon, authenticated;
grant  execute on function fn_file_payroll_doc(text, text, text, date, text) to authenticated;
revoke execute on function fn_unfile_payroll_doc(text, text, text, text) from public, anon, authenticated;
grant  execute on function fn_unfile_payroll_doc(text, text, text, text) to authenticated;

-- ── 4. fn_unfile_tax — เฉพาะแบบของบัญชี ──
--    ยกจาก 20260914000071_tax_filings.sql · เปลี่ยนเฉพาะจุดที่มี ★ 0146
create or replace function fn_unfile_tax(p_kind text, p_period text, p_entity text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_n int := 0;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('acct.config') then
    raise exception 'ต้องมีสิทธิ์ตั้งค่าหน้าบัญชีถึงจะถอนการบันทึกยื่นได้';
  end if;
  -- ★ 0146 — แถวของเอกสารเงินเดือนถอนผ่าน fn_unfile_payroll_doc (pay.config) เท่านั้น
  if p_kind is null or p_kind not in ('vat','pnd3','pnd53') then raise exception 'ไม่รู้จักชนิดภาษี: %', p_kind; end if;
  if my_entities() is not null and not (p_entity = any(my_entities())) then
    raise exception 'ไม่มีสิทธิ์ในกิจการ %', p_entity;
  end if;

  if exists (select 1 from tax_payments
             where tenant_id = v_tenant and entity_id = p_entity
               and kind = p_kind and period = p_period and status = 'ปกติ') then
    return jsonb_build_object('ok', false,
      'error', 'งวดนี้ยังมีการบันทึกจ่ายอยู่ (จ่ายแล้ว = ยื่นแล้ว) — กด "ถอนการบันทึกจ่าย" ก่อน');
  end if;

  update tax_filings
     set reopened_at = now(), reopened_by = auth.uid(), reopen_note = nullif(p_note,'')
   where tenant_id = v_tenant and entity_id = p_entity
     and kind = p_kind and period = p_period and reopened_at is null;
  get diagnostics v_n = row_count;
  -- 🚨 ไม่มีแถวให้ถอน = ตอบ error ภาษาไทย ไม่ใช่ ok (บทเรียน D93/D94)
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'งวดนี้ยังไม่ได้บันทึกว่ายื่น');
  end if;

  return jsonb_build_object('ok', true);
end $$;

-- create or replace คงสิทธิ์เดิมไว้ — เขียนซ้ำให้เห็นชัด (D99)
revoke execute on function fn_unfile_tax(text, text, text, text) from public, anon, authenticated;
grant  execute on function fn_unfile_tax(text, text, text, text) to authenticated;

notify pgrst, 'reload schema';

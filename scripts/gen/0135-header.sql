-- ============================================================================
-- 0135 · D230 — ล็อกบิลที่ระบบขาย/เงินเดือน/ภาษีสร้าง (แก้/ยกเลิกที่ต้นทางเท่านั้น)
--              + ยกเลิกการรับเงินครั้งล่าสุดของออเดอร์ขาย
-- แผน: docs/plans/D230_LOCK_SYSTEM_BILLS_PLAN.md (ผู้คุมอนุมัติ 2026-12-23 · Q1=ก · Q3/Q4/Q5=ใช่)
-- ไฟล์นี้สร้างด้วย scripts/gen/gen-0135.mjs — ห้ามแก้มือ (แก้ที่ scripts/gen/0135-header.sql แล้วรันสคริปต์ใหม่)
--
-- ส่วน A — ล็อก
--   1. fn_system_tx_lock_text(source, type) — ประโยค "ไปแก้ที่ไหน" (ฝาแฝด LOCK_FIX ใน lib/accounting/txLock.ts)
--   2. trg_system_tx_guard บน transactions — แถว source in ('sales','payroll','tax')
--      · whitelist ช่องที่แก้ได้ (ฝาแฝด LOCK_FREE_FIELDS) + ช่องเคลียค้างเฉพาะ "ค้าง → เคลียแล้ว" (LOCK_SETTLE_FIELDS)
--      · ปล่อยทุก role ที่ไม่ใช่ authenticated/anon (= ฟังก์ชัน security definer ของต้นทาง · service role · SQL Editor)
--        แบบเดียวกับ trg_bar_tx_guard (0132) · ทุกผู้เขียนที่ถูกต้องเป็น definer (เทส txSourcesSql.test.ts)
--      · ไม่บล็อก INSERT (เหมือนบาร์) — คนล็อกอินยิง insert source='sales' ปลอมได้ แต่ได้บิลที่ตัวเองแก้ไม่ได้ ไม่มีช่องโหว่เงิน
--      · ไม่แตะ trg_bar_tx_guard
--   3. trg_system_tx_items_guard บน transaction_items — รายการสินค้าของบิล sales/payroll/tax/bar (Q4 รวมบาร์)
--      ปิดช่อง fn_edit_transaction (หัวบิลผ่านถ้าส่งยอดเดิม แต่ลบ/เขียนรายการใหม่) + เขียนตรงผ่าน policy ti_w
--      · D228 (0134) fn_bar_credit_note / fn_bar_void_credit_note / fn_bar_replace_tax_invoice เป็น definer = ผ่าน
--      · อ่านบิลแม่ด้วยสิทธิ์ผู้ใช้ (policy ti_w บังคับให้มองเห็นบิลแม่อยู่แล้ว) — ไม่ต้องมี definer ช่วย
--
-- ส่วน B — ยกเลิกการรับเงินครั้งล่าสุด (Q1 = ก)
--   4. sales_payments + order_before / order_after (สถานะออเดอร์ก่อน/หลังรับเงินครั้งนั้น) + void_reason/voided_at/voided_by
--   5. fn_sales_order_snapshot — ภาพออเดอร์ + แผนงวด (ใช้ภายใน · revoke จาก authenticated)
--   6. fn_apply_order_action — ยกจาก 0118 (นิยามล่าสุด) เติมเฉพาะการแช่ snapshot (gen-0135.mjs assert diff)
--   7. fn_sales_void_payment — ด่านตามลำดับเดียวกับ voidPaymentBlock() (lib/sales/voidPayment.ts)
--      ผ่านแล้ว: บิลของครั้งนั้น "ยกเลิก" + ปล่อยคีย์ (D195) · RECEIVE_REVENUE → duplicate · ออเดอร์/งวดคืนค่า order_before
--      แถวการรับเงินคงไว้ (เลขเอกสารไม่ถูกใช้ซ้ำ — fn_doc_nos อ่าน sales_payments.doc_no)
--
-- ไม่มีตารางใหม่ (ไม่ต้องแตะ fn_mig_truncate / tenantTables) · ไม่แตะฟังก์ชันที่ 0134 นิยามใหม่
-- ============================================================================

-- ── 1. ประโยคล็อก ────────────────────────────────────────────────────────────
-- 🚨 ฝาแฝด LOCK_FIX / SALES_CN_FIX / BAR_CN_FIX ใน lib/accounting/txLock.ts (txLock.test.ts เทียบทุกตัวอักษร)
create or replace function fn_system_tx_lock_text(p_source text, p_type text default null) returns text
language sql immutable set search_path = public as $fn$
  select 'แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้ — ' || case
    when p_source = 'sales' and p_type = 'ลดหนี้ขาย' then
      'ใบลดหนี้จากแอปขาย — ยกเลิกใบลดหนี้ที่ออกแล้วยังทำในแอปไม่ได้ (แจ้งผู้ดูแลระบบ) · ยังไม่คืนเงิน: กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้'
    when p_source = 'sales' then
      'บิลจากแอปขาย — แก้ยอด/วันที่/ยกเลิกที่ ขาย → จัดการออเดอร์ (แก้วิธีชำระ · ยกเลิกการรับเงินครั้งนี้ แล้วรับใหม่ · ยกเลิกออเดอร์ · ออกใบลดหนี้)'
    when p_source = 'payroll' then
      'บิลจากการลงบัญชีเงินเดือน — ถอนการลงบัญชีที่ เงินเดือน → งวดจ่าย แล้วแก้งวดและลงใหม่'
    when p_source = 'tax' then
      'บิลจ่ายภาษี — ถอนการบันทึกจ่ายที่ บัญชี → เอกสารสรรพากร แล้วบันทึกจ่ายใหม่'
    when p_source = 'bar' and p_type = 'ลดหนี้ขาย' then
      'ใบลดหนี้บาร์ — ยกเลิกที่ บาร์ → ประวัติ → ยกเลิกใบลดหนี้ แล้วออกใหม่'
    when p_source = 'bar' then
      'บิลสรุปยอดขายบาร์รายวัน — ถอนการลงบัญชีวันนั้นที่ บาร์ → แดชบอร์ด แล้วลงใหม่'
    else 'บิลนี้ระบบสร้างให้อัตโนมัติ (' || coalesce(p_source, '-') || ')'
  end
$fn$;

-- ── 2. ด่านบน transactions ──────────────────────────────────────────────────
create or replace function trg_system_tx_guard() returns trigger
language plpgsql set search_path = public as $fn$
declare
  -- ★ whitelist — ฝาแฝด LOCK_FREE_FIELDS ใน lib/accounting/txLock.ts
  --   payment_date: ไม่มีรายงาน/คิว/เอกสารภาษีอ่านช่องนี้ (แผนข้อ 11.2 · เทส txSourcesSql.test.ts กันถอย)
  v_free text[] := array['category', 'description', 'account_name', 'payment_date'];
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception '%', fn_system_tx_lock_text(old.source, old.type);
  end if;
  -- ช่องเคลียค้าง (ฝาแฝด LOCK_SETTLE_FIELDS): ปล่อยเฉพาะ "ค้าง → เคลียแล้ว" (fn_settle_apar · ใบลดหนี้ขายที่ยังไม่คืนเงิน)
  --   ห้ามตั้งค้างใหม่ / สลับ AP↔AR / ย้ายวันเคลียของบิลที่เคลียแล้ว
  if old.ap_ar_status is not null and new.ap_ar_status is null then
    v_free := v_free || array['ap_ar_status', 'settled_on'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception '%', fn_system_tx_lock_text(old.source, old.type);
  end if;
  return new;
end $fn$;
-- (ฟังก์ชัน trigger เรียกตรงไม่ได้อยู่แล้ว · ไม่ใช่ definer — ไม่ต้อง revoke)

drop trigger if exists trg_system_tx_guard on transactions;
create trigger trg_system_tx_guard before update or delete on transactions
  for each row when (old.source in ('sales', 'payroll', 'tax'))
  execute function trg_system_tx_guard();

-- ── 3. ด่านบน transaction_items ─────────────────────────────────────────────
-- ★ อ่านบิลแม่ด้วยสิทธิ์ผู้ใช้ (ไม่ใช่ definer) พอแล้ว: policy ti_w บังคับว่าบิลแม่ต้องมองเห็น
--   · UPDATE/DELETE — แถวที่บิลแม่มองไม่เห็นถูก USING กรองทิ้งก่อนถึง trigger
--   · INSERT — มองไม่เห็นบิลแม่ = trigger อ่านได้ null แล้วผ่าน แต่ WITH CHECK ของ ti_w ปฏิเสธต่อ
--   🪤 ตัว trigger ห้ามเป็น definer — current_user จะกลายเป็นเจ้าของฟังก์ชัน ด่าน role ใช้ไม่ได้
create or replace function trg_system_tx_items_guard() returns trigger
language plpgsql set search_path = public as $fn$
declare
  v_src text;
  v_type text;
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    select t.source, t.type into v_src, v_type from transactions t
     where t.tenant_id = old.tenant_id and t.tx_id = old.tx_id;
    if v_src in ('sales', 'payroll', 'tax', 'bar') then
      raise exception '%', fn_system_tx_lock_text(v_src, v_type);
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select t.source, t.type into v_src, v_type from transactions t
     where t.tenant_id = new.tenant_id and t.tx_id = new.tx_id;
    if v_src in ('sales', 'payroll', 'tax', 'bar') then
      raise exception '%', fn_system_tx_lock_text(v_src, v_type);
    end if;
  end if;
  return coalesce(new, old);
end $fn$;

drop trigger if exists trg_system_tx_items_guard on transaction_items;
create trigger trg_system_tx_items_guard before insert or update or delete on transaction_items
  for each row execute function trg_system_tx_items_guard();

-- ── 4. sales_payments: snapshot + ยกเลิกรายครั้ง ──────────────────────────────
-- ★ ไม่มีคอลัมน์สถานะเดิมยังเป็นจริง: "ยกเลิกแล้ว" อ่านจากบิล (status ยกเลิก) — voided_at เป็นหลักฐานว่าใคร/ทำไม
alter table sales_payments
  add column if not exists order_before jsonb,
  add column if not exists order_after  jsonb,
  add column if not exists void_reason  text,
  add column if not exists voided_at    timestamptz,
  add column if not exists voided_by    uuid;
comment on column sales_payments.order_before is 'D230 — ออเดอร์+แผนงวดก่อนรับเงินครั้งนี้ (fn_sales_order_snapshot) · null = รับก่อน 0135 ยกเลิกรายครั้งไม่ได้';
comment on column sales_payments.order_after  is 'D230 — ออเดอร์+แผนงวดหลังรับเงินครั้งนี้ · ตอนนี้ไม่เท่า = มีอะไรเกิดหลังจากนั้น ยกเลิกรายครั้งไม่ได้';

-- ── 5. ภาพออเดอร์ (ใช้ภายใน) ─────────────────────────────────────────────────
-- 🚨 ช่องของงวด = SNAPSHOT_INSTALLMENT_FIELDS ใน lib/sales/voidPayment.ts (เทสเทียบ)
--   ช่องออเดอร์เก็บครบทุกคอลัมน์ (ใช้คืนค่า) · ช่องที่ใช้ตัดสิน "เปลี่ยนไปแล้ว" = SNAPSHOT_MATCH_FIELDS
create or replace function fn_sales_order_snapshot(p_tenant uuid, p_qu_no text) returns jsonb
language sql stable set search_path = public as $fn$
  select to_jsonb(o) - 'tenant_id'
         || jsonb_build_object('installments', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'seq', i.seq, 'label', i.label, 'percent', i.percent, 'amount', i.amount,
                       'due_date', i.due_date, 'inv_no', i.inv_no, 'inv_date', i.inv_date, 'ship_point', i.ship_point)
                     order by i.seq)
                from sales_installments i
               where i.tenant_id = p_tenant and i.qu_no = p_qu_no), '[]'::jsonb))
    from sales_orders o
   where o.tenant_id = p_tenant and o.qu_no = p_qu_no
$fn$;
revoke execute on function fn_sales_order_snapshot(uuid, text) from public, anon, authenticated;
grant execute on function fn_sales_order_snapshot(uuid, text) to service_role;

-- ── 7. ยกเลิกการรับเงินครั้งล่าสุด ───────────────────────────────────────────
-- 🚨 ลำดับด่าน + ประโยค = voidPaymentBlock() / VOID_PAY_BLOCK ใน lib/sales/voidPayment.ts (voidPayment.test.ts เทียบ)
-- 🚨 ช่องที่เทียบ "ไม่มีอะไรเกิดหลังจากนั้น" (v_match) = SNAPSHOT_MATCH_FIELDS ตามลำดับ (เทสเทียบ)
--    = ช่องที่ fn_apply_order_action เขียน ยกเว้น payment_method/check_detail1/2 (fn_sales_edit_payment แก้ได้หลังรับ) + แผนงวด
create or replace function fn_sales_void_payment(p_entity text, p_qu_no text, p_seq integer, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_order sales_orders%rowtype;
  v_pay sales_payments%rowtype;
  v_tx transactions%rowtype;
  v_latest int;
  v_now jsonb;
  v_match text[] := array[
    'status', 'deposit', 'outstanding_balance', 'due_date', 'inv_no', 'tax_no1', 'tax_no2',
    'rcpt_no1', 'rcpt_no2', 'doc_to_print', 'next_status', 'doc_date1', 'doc_date2',
    'dep_inv_no', 'dep_inv_date', 'dep_inv_amount', 'dep_due_date', 'inv_paid_before', 'installments'];
  v_key text;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('sales.config') then
    raise exception 'ยกเลิกการรับเงินได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป';
  end if;
  perform entity_guard(p_entity, 'sales.config');
  if char_length(v_reason) < 3 then raise exception 'พิมพ์เหตุผลที่ยกเลิก (อย่างน้อย 3 ตัวอักษร)'; end if;

  select * into v_order from sales_orders
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;

  -- ด่าน 1: cancelled
  if v_order.status = 'ยกเลิก' then raise exception 'ออเดอร์นี้ยกเลิกแล้ว'; end if;

  -- ด่าน 2: voided (ไม่มีครั้งนี้ / ยกเลิกไปแล้ว)
  select * into v_pay from sales_payments
   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq for update;
  if found and v_pay.tx_id is not null then
    select * into v_tx from transactions where tenant_id = v_tenant and tx_id = v_pay.tx_id for update;
  end if;
  if v_pay.seq is null or v_pay.voided_at is not null or v_tx.status = 'ยกเลิก' then
    raise exception 'การรับเงินครั้งนี้ยกเลิกไปแล้ว';
  end if;

  -- ด่าน 3: credit_note
  if exists (select 1 from sales_credit_notes c where c.tenant_id = v_tenant and c.qu_no = p_qu_no) then
    raise exception 'ออเดอร์นี้มีใบลดหนี้แล้ว (ใบลดหนี้อ้างบิลรับเงิน) — ยกเลิกการรับเงินรายครั้งไม่ได้';
  end if;

  -- ด่าน 4: not_latest (ครั้งล่าสุดที่ยังไม่ยกเลิก)
  select max(p.seq) into v_latest from sales_payments p
   where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.voided_at is null
     and not exists (select 1 from transactions t
                      where t.tenant_id = v_tenant and t.tx_id = p.tx_id and t.status = 'ยกเลิก');
  if v_latest is distinct from p_seq then
    raise exception 'ยกเลิกได้เฉพาะการรับเงินครั้งล่าสุด — ยกเลิกครั้งหลังก่อน';
  end if;

  -- ด่าน 5: no_snapshot
  if v_pay.order_before is null or v_pay.order_after is null then
    raise exception 'การรับเงินครั้งนี้บันทึกก่อนระบบรองรับการยกเลิกรายครั้ง — ใช้ ยกเลิกออเดอร์ หรือ ออกใบลดหนี้ แทน';
  end if;

  -- ด่าน 6: changed
  v_now := fn_sales_order_snapshot(v_tenant, p_qu_no);
  if (select jsonb_object_agg(k, v_now -> k) from unnest(v_match) k)
     is distinct from
     (select jsonb_object_agg(k, v_pay.order_after -> k) from unnest(v_match) k) then
    raise exception 'ออเดอร์เปลี่ยนไปหลังรับเงินครั้งนี้แล้ว (เช่น คลังจัดส่ง หรือออกเอกสารอื่น) — ใช้ ยกเลิกออเดอร์ หรือ ออกใบลดหนี้ แทน';
  end if;

  -- ด่าน 7: vat_locked (ฝาแฝด cancelMode() · ด่าน D159 ใน fn_cancel_order)
  if v_tx.tx_id is not null and v_tx.vat_amount > 0
     and (to_char(v_tx.transaction_date, 'YYYY-MM') <> to_char(v_today, 'YYYY-MM')
          or exists (select 1 from tax_filings f
                      where f.tenant_id = v_tenant and f.entity_id = v_tx.entity_id and f.kind = 'vat'
                        and f.period = to_char(v_tx.transaction_date, 'YYYY-MM') and f.reopened_at is null)) then
    raise exception 'ใบกำกับภาษีของครั้งนี้อยู่เดือนก่อน หรือเดือนนั้นยื่น ภพ.30 แล้ว — ต้องออกใบลดหนี้แทน (ยกเลิก = ภาษีขายหายจากงวดที่ผ่านไปแล้ว)';
  end if;

  -- ── ผ่านทุกด่าน ──
  -- (ก) บิลรายรับ: ยกเลิก + ปล่อยคีย์ (D195 · รับใหม่ด้วยคีย์เดิมได้)
  if v_tx.tx_id is not null then
    v_key := v_tx.idempotency_key;
    update transactions
       set status = 'ยกเลิก',
           idempotency_key = case when idempotency_key is null or position('#void-' in idempotency_key) > 0
                                  then idempotency_key else idempotency_key || '#void-' || tx_id end
     where tenant_id = v_tenant and tx_id = v_tx.tx_id;
    if v_key is not null then
      update integration_log set status = 'duplicate', message = 'reversed by void payment ' || p_qu_no || ' #' || p_seq
       where tenant_id = v_tenant and action = 'RECEIVE_REVENUE' and idempotency_key = v_key and status = 'ok';
    end if;
  end if;

  -- (ข) ออเดอร์ + แผนงวด คืนค่าก่อนรับเงิน (ช่องชุดเดียวกับที่ fn_apply_order_action เขียน)
  update sales_orders o set
    (status, deposit, outstanding_balance, due_date, payment_method, inv_no, tax_no1, tax_no2,
     rcpt_no1, rcpt_no2, check_detail1, check_detail2, doc_to_print, next_status, doc_date1, doc_date2,
     dep_inv_no, dep_inv_date, dep_inv_amount, dep_due_date, inv_paid_before)
    = (select r.status, r.deposit, r.outstanding_balance, r.due_date, r.payment_method, r.inv_no, r.tax_no1, r.tax_no2,
              r.rcpt_no1, r.rcpt_no2, r.check_detail1, r.check_detail2, r.doc_to_print, r.next_status, r.doc_date1, r.doc_date2,
              r.dep_inv_no, r.dep_inv_date, r.dep_inv_amount, r.dep_due_date, r.inv_paid_before
         from jsonb_populate_record(null::sales_orders, v_pay.order_before) r)
   where o.tenant_id = v_tenant and o.entity_id = p_entity and o.qu_no = p_qu_no;
  update sales_installments i set amount = (b ->> 'amount')::numeric
    from jsonb_array_elements(coalesce(v_pay.order_before -> 'installments', '[]'::jsonb)) b
   where i.tenant_id = v_tenant and i.qu_no = p_qu_no and i.seq = (b ->> 'seq')::int;

  -- (ค) แถวการรับเงินคงไว้เป็นประวัติ (audit_sales_payments ลง edit_log)
  update sales_payments set void_reason = v_reason, voided_at = now(), voided_by = auth.uid()
   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq;

  return jsonb_build_object('ok', true, 'tx_id', v_tx.tx_id, 'seq', p_seq);
end $fn$;
revoke execute on function fn_sales_void_payment(text, text, integer, text) from public, anon;
grant execute on function fn_sales_void_payment(text, text, integer, text) to authenticated, service_role;

-- ── 6. fn_apply_order_action (ยกจาก 0118 · เติมเฉพาะ ★ 0135) ─────────────────

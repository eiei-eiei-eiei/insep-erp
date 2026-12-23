-- ════════════════════════════════════════════════════════════════════════════
-- 0137 — D232: ยกเลิกใบลดหนี้ขายที่ออกผิด · ออกใบใหม่แทน (ใบยกเลิกทั้งออเดอร์)
--             · ห้ามลงวันที่ใบลดหนี้ในเดือนที่ยื่น ภพ.30 แล้ว
-- แผน docs/plans/D232_SALES_CN_VOID_PLAN.md (อนุมัติ 2026-12-24 · Q1-Q5 ตามคำแนะนำ)
--
-- ทำไม: D230 (0135) ล็อกแถว `ลดหนี้ขาย` source sales จากฝั่งบัญชี ⇒ ใบลดหนี้ที่ออกผิดไม่มีทางยกเลิกในแอป
-- ★ ยกเลิก = ไม่ลบแถว (เลขไม่กลับมาใช้ซ้ำ · fn_doc_nos ข้ามเลขที่มีในตารางนี้อยู่แล้ว — ไม่ต้องยก fn_doc_*)
--   แถว sales_credit_notes: status 'ยกเลิก' + voided_* · บิล `ลดหนี้ขาย`: status 'ยกเลิก' + ปล่อยคีย์ (D195)
-- ★ ใบบางส่วน (return/discount) ไม่เคยแตะแถวออเดอร์ ⇒ ยกเลิกแล้วไม่ต้องถอยออเดอร์ · ยอดที่ลดได้กลับมาเอง
--   เพราะผู้อ่านทุกตัวกรอง status = 'ปกติ' (ยก fn_sales_credit_note · fn_cancel_order · fn_sales_void_payment)
-- ★ ใบยกเลิกทั้งออเดอร์ (cancel) ยกเลิกเปล่า ๆ ไม่ได้ (ออเดอร์ยกเลิกแล้ว ออกใบใหม่ไม่ได้) → "ออกใบใหม่แทน" (Q1 = ก)
-- ★ Q4: ออกใบลดหนี้ลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว = ห้าม (เดิมไม่เช็ค ⇒ ภาษีขายของงวดที่ยื่นเปลี่ยนเงียบ ๆ)
-- 🚨 ฝาแฝด TS: lib/sales/voidCreditNote.ts (ด่าน/ประโยคยกเลิก) · lib/sales/creditNote.ts (cnDateFiledText · Q4)
--    lib/accounting/txLock.ts (SALES_CN_FIX) — เทสอ่านไฟล์นี้เทียบทุกตัวอักษร
-- 🚨 ฟังก์ชันเดิมยกด้วย scripts/gen-0137.mjs (นิยามล่าสุด + จุดแทนต้องเจอ 1 ครั้ง) — ห้ามแก้มือ
-- ไม่มีตารางใหม่ (ไม่ต้องแตะ fn_mig_truncate / tenantTables)
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. คอลัมน์สถานะ (แบบ bar_credit_note 0134) ─────────────────────────────────
alter table sales_credit_notes
  add column if not exists status         text not null default 'ปกติ',
  add column if not exists voided_at      timestamptz,
  add column if not exists voided_by      uuid,
  add column if not exists void_reason    text,
  add column if not exists replaces_cn_no text;   -- ออกใบใหม่แทน (Q1) — เลขใบเดิมที่ถูกแทน
alter table sales_credit_notes drop constraint if exists sales_credit_notes_status_check;
alter table sales_credit_notes add constraint sales_credit_notes_status_check check (status in ('ปกติ', 'ยกเลิก'));
alter table sales_credit_notes drop constraint if exists sales_credit_notes_void_pair;
alter table sales_credit_notes add constraint sales_credit_notes_void_pair check ((status = 'ยกเลิก') = (voided_at is not null));
comment on column sales_credit_notes.status is
  'D232 — ยกเลิกแล้วไม่ลบแถว (เลขไม่กลับมาใช้ซ้ำ) · ผู้อ่านยอด/จำนวนที่ลดไปแล้วต้องกรอง status = ''ปกติ''';

-- ── 2. ตัวกลาง: ยกเลิกใบ 1 ใบ (ด่าน + บิล + สต็อก) ─────────────────────────────────
-- ใช้ภายในเท่านั้น — ผู้เรียกคือ fn_sales_void_credit_note / fn_sales_replace_cancel_cn ที่ผ่าน has_cap + entity_guard แล้ว
-- p_mode: 'void' = ยกเลิกใบบางส่วน (ถอยสต็อกที่รับคืน) · 'replace' = ใบยกเลิกทั้งออเดอร์ที่จะออกใบใหม่แทน (สต็อกไม่ขยับ)
-- 🚨 ลำดับด่าน/ประโยค = cnVoidBlock() ใน lib/sales/voidCreditNote.ts
create or replace function fn_sales_cn_void_row(p_tenant uuid, p_entity text, p_cn_no text, p_reason text, p_mode text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_cn     sales_credit_notes%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_latest text;
  v_today  date := fn_today_th();
  mv record; v_before numeric; v_after numeric;
  v_neg    jsonb := '[]'::jsonb;
  v_liquor boolean := false; v_hide boolean := false; v_locked text[];
begin
  select * into v_cn from sales_credit_notes
   where tenant_id = p_tenant and entity_id = p_entity and cn_no = p_cn_no;
  if not found then raise exception 'ไม่พบใบลดหนี้เลขที่ %', p_cn_no; end if;
  -- ล็อกออเดอร์ก่อน (ลำดับเดียวกับ fn_sales_credit_note) — กันออก/ยกเลิกใบของออเดอร์เดียวกันพร้อมกัน
  perform 1 from sales_orders
   where tenant_id = p_tenant and entity_id = p_entity and qu_no = v_cn.qu_no for update;
  select * into v_cn from sales_credit_notes
   where tenant_id = p_tenant and entity_id = p_entity and cn_no = p_cn_no for update;

  -- ด่าน 1: voided
  if v_cn.status <> 'ปกติ' then raise exception 'ใบลดหนี้เลขที่ % ถูกยกเลิกไปแล้ว', p_cn_no; end if;

  -- ด่าน 2: not_latest — ใบหลังพิมพ์ "มูลค่าเดิม" ต่อจากยอดหลังใบก่อน ⇒ ยกเลิกใบกลาง = ใบหลังพิมพ์ตัวเลขผิด
  -- ★ "ล่าสุด" เรียง created_at แล้ว cn_no — ไม่ใช้ cn_no อย่างเดียว: เลขรันตามวันที่ใบ (CN-YYMMDD-…)
  --   และวันที่ใบลงย้อนได้ ⇒ ใบที่ออกทีหลังแต่ลงวันที่ก่อนได้เลขน้อยกว่า เรียงด้วยเลขจะเลือกผิดใบ
  select cn.cn_no into v_latest from sales_credit_notes cn
   where cn.tenant_id = p_tenant and cn.entity_id = p_entity and cn.qu_no = v_cn.qu_no and cn.status = 'ปกติ'
   order by cn.created_at desc, cn.cn_no desc
   limit 1;
  if v_latest is distinct from p_cn_no then
    raise exception 'ยกเลิกได้เฉพาะใบลดหนี้ใบล่าสุดของออเดอร์ (%) — ยกเลิกใบหลังก่อน (ใบหลังพิมพ์มูลค่าเดิมต่อจากใบนี้)', v_latest;
  end if;

  -- ด่าน 3: filed — ภาษีขายของงวดที่ยื่นไปแล้วจะเปลี่ยน (แบบบาร์ fn_bar_void_credit_note)
  if exists (select 1 from tax_filings f
              where f.tenant_id = p_tenant and f.entity_id = p_entity and f.kind = 'vat'
                and f.period = to_char(v_cn.cn_date, 'YYYY-MM') and f.reopened_at is null) then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ยกเลิกใบลดหนี้ไม่ได้ (ภาษีของงวดที่ยื่นไปแล้วจะเปลี่ยน)',
      to_char(v_cn.cn_date, 'MM/YYYY');
  end if;

  -- ด่าน 4: kind — ใบยกเลิกทั้งออเดอร์ต้องใช้ "ออกใบใหม่แทน" · ใบบางส่วนออกใหม่ด้วยปุ่มเดิมได้
  if p_mode = 'void' and v_cn.kind = 'cancel' then
    raise exception 'ใบลดหนี้จากการยกเลิกทั้งออเดอร์ — ยกเลิกเฉย ๆ ไม่ได้ (ออเดอร์ยกเลิกไปแล้ว ออกใบใหม่ไม่ได้) ให้กด ออกใบใหม่แทน';
  end if;
  if p_mode = 'replace' and v_cn.kind <> 'cancel' then
    raise exception 'ออกใบใหม่แทนได้เฉพาะใบลดหนี้จากการยกเลิกทั้งออเดอร์ — ใบบางส่วนให้ยกเลิกใบ แล้วกด ออกใบลดหนี้ ใหม่';
  end if;
  if p_mode not in ('void', 'replace') then raise exception 'p_mode ไม่ถูกต้อง: %', p_mode; end if;

  -- ด่าน 5: เหตุผล (ฝาแฝด voidReasonError ใน lib/sales/voidPayment.ts)
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'พิมพ์เหตุผลที่ยกเลิก (อย่างน้อย 3 ตัวอักษร)';
  end if;

  -- ── บิล `ลดหนี้ขาย`: ยกเลิก + ปล่อยคีย์ (D195 — `tx_idem` unique ต่อ tenant ไม่สนสถานะ · ใบใหม่ใช้คีย์เดิมได้)
  update transactions
     set status = 'ยกเลิก',
         idempotency_key = case when idempotency_key is null then null else idempotency_key || '#void-' || tx_id end
   where tenant_id = p_tenant and tx_id = v_cn.tx_id and status <> 'ยกเลิก';

  -- ── สต็อกที่รับคืนไว้ (ใบบางส่วนที่ติ๊กคืนเข้าสต็อก · ref = เลขใบลดหนี้ ไม่ปนกับคู่ของการยกเลิกออเดอร์)
  if p_mode = 'void' and v_cn.restocked then
    -- คลัง: หักกลับยอดสุทธิที่ ref นี้เคยรับเข้า · Q3 คลังติดลบได้ (ใบผิด = ของไม่ได้กลับมาจริง) แต่ต้องบอกบนจอ
    for mv in
      select m.item_code, max(m.item_name) as item_name,
             sum(case when m.action = 'IN' then m.qty when m.action = 'OUT' then -m.qty else 0 end) as qty
        from stock_moves m
       where m.tenant_id = p_tenant and m.entity_id = p_entity and m.ref_no = p_cn_no
       group by m.item_code
    loop
      if mv.qty <= 0 then continue; end if;
      select qty into v_before from warehouse_stock
       where tenant_id = p_tenant and entity_id = p_entity and item_code = mv.item_code for update;
      if found then
        v_after := coalesce(v_before, 0) - mv.qty;
        update warehouse_stock set qty = v_after
         where tenant_id = p_tenant and entity_id = p_entity and item_code = mv.item_code;
        insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                                ref_no, qty_after, user_name, remarks)
        values (p_tenant, p_entity, mv.item_code, mv.item_name, coalesce(v_before, 0), 'OUT', mv.qty,
                p_cn_no, v_after, 'system', 'ยกเลิกใบลดหนี้ ' || p_cn_no || ' — ' || v_reason);
        if v_after < 0 then
          v_neg := v_neg || jsonb_build_object('item', mv.item_name, 'qty_after', v_after);
        end if;
      end if;
    end loop;

    -- สุรา (ฟอร์ม ภส.): แถว 'รับ' ของใบนี้ → แถวหักกลับ 'อื่นๆ' ลงวันนี้
    --   🚨 ไม่ใช้ 'จ่าย' — ฟอร์ม ภส. นับ 'จ่าย' เป็นจำหน่ายในประเทศ (lib/production/reports.ts outLocal) = ยอดขายปลอม
    for mv in
      select lp.product_id, sum(case when lp.trans_type = 'รับ' then lp.amount else -lp.amount end) as qty
        from log_product lp
       where lp.tenant_id = p_tenant and lp.entity_id = p_entity and lp.ref_no = p_cn_no
       group by lp.product_id
    loop
      if mv.qty <= 0 then continue; end if;
      v_liquor := true;
      insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
      values (p_tenant, p_entity, v_today, 'อื่นๆ', mv.product_id, mv.qty,
              'ยกเลิกใบลดหนี้ ' || p_cn_no || ' — ' || v_reason, p_cn_no);
    end loop;
    -- D91 — ซ่อนคู่ที่หักล้างกันเมื่อทุกเดือนที่เกี่ยวยังไม่ปิดบัญชีสรรพสามิต (ตัดสินตอนนี้แล้วแช่ค่า)
    --   ปิดเดือนไปแล้ว = ไม่ซ่อน (ห้ามแก้ฟอร์มที่ยื่นแล้ว) แล้วส่งเดือนกลับให้จอเตือน
    if v_liquor then
      v_hide := fn_excise_months_open(p_tenant, p_entity, p_cn_no);
      if v_hide then
        update log_product set excise_hidden = true
         where tenant_id = p_tenant and entity_id = p_entity and ref_no = p_cn_no;
      else
        select array_agg(distinct c.month order by c.month) into v_locked
          from log_product lp
          join excise_month_close c
            on c.tenant_id = lp.tenant_id and c.entity_id = lp.entity_id
           and c.month = to_char(lp.doc_date, 'YYYY-MM') and c.reopened_at is null
         where lp.tenant_id = p_tenant and lp.entity_id = p_entity and lp.ref_no = p_cn_no;
      end if;
    end if;
  end if;

  update sales_credit_notes
     set status = 'ยกเลิก', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where tenant_id = p_tenant and entity_id = p_entity and cn_no = p_cn_no;

  return jsonb_build_object(
    'ok', true, 'cn_no', p_cn_no, 'tx_id', v_cn.tx_id, 'qu_no', v_cn.qu_no,
    'negative_stock', v_neg, 'excise_hidden', v_hide,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $fn$;
revoke execute on function fn_sales_cn_void_row(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function fn_sales_cn_void_row(uuid, text, text, text, text) to service_role;

-- ── 3. ยกเลิกใบลดหนี้ (ใบบางส่วน) ─────────────────────────────────────────────────
create or replace function fn_sales_void_credit_note(p_entity text, p_cn_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
begin
  -- 🚨 ใบลดหนี้ = ภาษีขาย + เงินคืนลูกค้า → ระดับหัวหน้าเท่านั้น (เส้นเดียวกับตอนออก fn_sales_credit_note)
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  return fn_sales_cn_void_row(v_tenant, p_entity, p_cn_no, p_reason, 'void');
end $fn$;
revoke execute on function fn_sales_void_credit_note(text, text, text) from public, anon, authenticated;
grant execute on function fn_sales_void_credit_note(text, text, text) to authenticated, service_role;

-- ── 4. ออกใบใหม่แทน (ใบยกเลิกทั้งออเดอร์ · Q1 = ก) ─────────────────────────────────
-- ยอด/ใบกำกับที่อ้าง/รายการ คัดลอกจากใบเดิม (ไม่คิดใหม่ — สูตรเงินมีที่เดียว) · แก้ได้แค่ วันที่ · เหตุ · บัญชีคืนเงิน
-- ออเดอร์คงยกเลิก · สต็อก/ภส. ไม่ขยับ (คืนไปแล้วตอนยกเลิกออเดอร์)
create or replace function fn_sales_replace_cancel_cn(p_entity text, p_cn_no text, p_credit jsonb, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
  v_today  date := fn_today_th();
  v_old    sales_credit_notes%rowtype;
  v_tx     transactions%rowtype;
  v_ref    text; v_reason text; v_detail text; v_date date; v_acc text; v_min date; v_nos text;
  v_cn_no  text; v_cn_tx text;
begin
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  select * into v_old from sales_credit_notes
   where tenant_id = v_tenant and entity_id = p_entity and cn_no = p_cn_no;
  if not found then raise exception 'ไม่พบใบลดหนี้เลขที่ %', p_cn_no; end if;
  select * into v_tx from transactions where tenant_id = v_tenant and tx_id = v_old.tx_id;
  if not found then raise exception 'ไม่พบบิลของใบลดหนี้ %', p_cn_no; end if;
  select coalesce(o.order_no, o.qu_no) into v_ref from sales_orders o
   where o.tenant_id = v_tenant and o.entity_id = p_entity and o.qu_no = v_old.qu_no;

  -- ตรวจใบใหม่ก่อนยกเลิกใบเดิม (ข้อมูลผิด = ไม่มีอะไรเปลี่ยน · ข้อความเดียวกับ fn_cancel_order)
  v_reason := p_credit->>'reason';
  v_detail := coalesce(trim(p_credit->>'detail'), '');
  if v_reason is null or v_reason <> all (array['return','refund_advance','price_error','other']) then
    raise exception 'เลือกเหตุที่ออกใบลดหนี้';
  end if;
  if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
  v_date := coalesce(nullif(p_credit->>'date', '')::date, v_today);
  if v_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;
  select max((r->>'date')::date), string_agg(r->>'doc_no', ', ') into v_min, v_nos
    from jsonb_array_elements(v_old.refs) r;
  if v_date < v_min then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_min; end if;
  -- Q4 (ฝาแฝด cnDateFiledText ใน lib/sales/creditNote.ts)
  if exists (select 1 from tax_filings f
              where f.tenant_id = v_tenant and f.entity_id = p_entity and f.kind = 'vat'
                and f.period = to_char(v_date, 'YYYY-MM') and f.reopened_at is null) then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน', to_char(v_date, 'MM/YYYY');
  end if;
  if not coalesce((select e.is_vat from entities e where e.tenant_id = v_tenant and e.entity_id = p_entity), false) then
    raise exception 'กิจการที่ออกใบกำกับไม่ได้จดทะเบียน VAT แล้ว — ออกใบลดหนี้ไม่ได้';
  end if;
  v_acc := nullif(trim(p_credit->>'refund_account'), '');
  if v_acc is not null and not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
    raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
  end if;

  -- ยกเลิกใบเดิม (ด่าน voided/ล่าสุด/ยื่นแล้ว/ชนิด/เหตุผล อยู่ในตัวกลาง)
  perform fn_sales_cn_void_row(v_tenant, p_entity, p_cn_no, p_reason, 'replace');

  v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_date);
  v_cn_tx := next_tx_id();
  insert into transactions(
    tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
    description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
    net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, ap_ar_status, idempotency_key, source
  ) values (
    v_tenant, v_cn_tx, v_date, 'ลดหนี้ขาย', v_acc, v_tx.category, v_tx.contact_name, v_tx.contact_id,
    'ใบลดหนี้ ' || v_cn_no || ' อ้างใบกำกับ ' || coalesce(v_nos, '-') || ' (ยกเลิก ' || coalesce(v_ref, v_old.qu_no) || ') แทนใบ ' || p_cn_no,
    v_tx.base_amount, v_tx.discount, v_tx.amount_after_discount, v_tx.vat_amount, v_tx.wht_rate, v_tx.wht_amount,
    v_tx.net_amount, v_cn_no, v_date, 'ปกติ', p_entity,
    case when v_acc is null then 'AP' end, 'CN:' || coalesce(v_ref, v_old.qu_no), 'sales'
  );
  insert into sales_credit_notes(tenant_id, cn_no, qu_no, entity_id, cn_date, reason, detail, reason_text,
                                 refs, original_value, correct_value, diff_value, vat_amount, total_amount,
                                 refund_amount, wht_amount, refund_account, tx_id, kind, items, restocked, replaces_cn_no)
  values (v_tenant, v_cn_no, v_old.qu_no, p_entity, v_date, v_reason, v_detail,
          coalesce(nullif(trim(p_credit->>'reason_text'), ''), v_reason),
          v_old.refs, v_old.original_value, v_old.correct_value, v_old.diff_value, v_old.vat_amount, v_old.total_amount,
          v_old.refund_amount, v_old.wht_amount, v_acc, v_cn_tx, v_old.kind, v_old.items, v_old.restocked, p_cn_no);

  return jsonb_build_object('ok', true, 'cn_no', v_cn_no, 'voided_cn_no', p_cn_no, 'tx_id', v_cn_tx);
end $fn$;
revoke execute on function fn_sales_replace_cancel_cn(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function fn_sales_replace_cancel_cn(text, text, jsonb, text) to authenticated, service_role;

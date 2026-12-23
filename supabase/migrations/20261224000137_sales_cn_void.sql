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

-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0137)
--   fn_sales_credit_note   ← 20261202000118_entity_workspace_sales.sql
--   fn_cancel_order        ← 20261202000118_entity_workspace_sales.sql
--   fn_sales_void_payment  ← 20261223000135_system_tx_lock.sql
--   fn_system_tx_lock_text ← 20261223000135_system_tx_lock.sql
-- ============================================================================

-- ── 5. ผู้อ่านใบลดหนี้ข้ามใบที่ยกเลิก + Q4 ─────────────────────────────────────────
create or replace function fn_sales_credit_note(p_entity text, p_qu_no text, p_cn jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_order sales_orders%rowtype;
  v_ref text; v_kind text; v_reason text; v_detail text; v_date date; v_acc text;
  v_pre numeric; v_vat numeric; v_total numeric; v_wht numeric; v_refund numeric;
  v_bill_pre numeric; v_bill_vat numeric; v_rem_pre numeric; v_rem_vat numeric;
  v_max_date date; v_entity text; s record;
  v_cn_no text; v_cn_tx text; v_restock boolean; v_items jsonb;
  it jsonb; v_item record; v_done numeric; v_qty numeric;
  m record; v_real numeric; v_before numeric; v_after numeric; v_liquor boolean := false;
  v_locked text[];
begin
  -- 🚨 ใบลดหนี้ = ลดภาษีขายที่ยื่นแล้ว + คืนเงิน → ระดับหัวหน้าเท่านั้น (เส้นเดียวกับยกเลิกออเดอร์ D85)
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  select * into v_order from sales_orders where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  if v_order.status <> 'ปิดการขาย' then
    raise exception 'ออกใบลดหนี้บางส่วนได้เฉพาะออเดอร์ที่ปิดการขายแล้ว';
  end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);

  v_kind := p_cn->>'kind';
  if v_kind is null or v_kind <> all (array['return','discount']) then raise exception 'เลือกว่าคืนสินค้าหรือลดราคา'; end if;
  v_reason := p_cn->>'reason';
  v_detail := coalesce(trim(p_cn->>'detail'), '');
  if v_reason is null or v_reason <> all (array['return','refund_advance','price_error','other']) then
    raise exception 'เลือกเหตุที่ออกใบลดหนี้';
  end if;
  if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
  v_date := coalesce(nullif(p_cn->>'date', '')::date, v_today);
  if v_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;

  select coalesce(sum(t.amount_after_discount), 0), coalesce(sum(t.vat_amount), 0),
         max(coalesce(t.tax_invoice_date, t.transaction_date)), min(t.entity_id)
    into v_bill_pre, v_bill_vat, v_max_date, v_entity
    from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก' and t.vat_amount > 0
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null));
  if v_bill_vat <= 0 then raise exception 'ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้'; end if;
  if v_date < v_max_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_max_date; end if;
  -- ★ 0137 (D232 Q4): ใบลดหนี้ลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว = ห้าม
  --   🔴 เดิมไม่เช็ค ⇒ เลือกวันย้อนไปเดือนที่ยื่นแล้ว = ภาษีขายของงวดที่ยื่นเปลี่ยนเงียบ ๆ · ฝาแฝด cnDateFiledText (lib/sales/creditNote.ts)
  if exists (select 1 from tax_filings f
              where f.tenant_id = v_tenant and f.entity_id = v_entity and f.kind = 'vat'
                and f.period = to_char(v_date, 'YYYY-MM') and f.reopened_at is null) then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน', to_char(v_date, 'MM/YYYY');
  end if;
  if not coalesce((select e.is_vat from entities e where e.tenant_id = v_tenant and e.entity_id = v_entity), false) then
    raise exception 'กิจการที่ออกใบกำกับไม่ได้จดทะเบียน VAT แล้ว — ออกใบลดหนี้ไม่ได้';
  end if;

  -- ★ ยอดที่ยังลดได้ = ใบกำกับทุกใบ − ใบลดหนี้ที่ออกไปแล้ว (ฝาแฝด partialRemaining ใน lib/sales/creditNote.ts)
  select round(v_bill_pre - coalesce(sum(cn.diff_value), 0), 2), round(v_bill_vat - coalesce(sum(cn.vat_amount), 0), 2)
    into v_rem_pre, v_rem_vat
    from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and cn.status = 'ปกติ';  -- ★ 0137 (D232): ใบที่ยกเลิกไม่นับ

  -- ★ ยอดคิดที่ lib (สูตรมีที่เดียว) · ที่นี่ตรวจแค่ขอบเขตและความสอดคล้อง — ยิง API ตรงก็ไม่รอด
  v_pre := round((p_cn->>'pre')::numeric, 2);
  v_vat := round((p_cn->>'vat')::numeric, 2);
  v_total := round((p_cn->>'total')::numeric, 2);
  v_wht := round(coalesce((p_cn->>'wht')::numeric, 0), 2);
  v_refund := round((p_cn->>'refund')::numeric, 2);
  if v_pre is null or v_pre <= 0 or v_vat is null or v_vat < 0 or v_wht < 0 then
    raise exception 'ยอดใบลดหนี้ไม่ถูกต้อง';
  end if;
  if round(v_pre + v_vat, 2) <> v_total or round(v_total - v_wht, 2) <> v_refund then
    raise exception 'ยอดใบลดหนี้ไม่สอดคล้องกัน (ก่อน VAT + VAT ต้องเท่ายอดรวม)';
  end if;
  if v_pre > v_rem_pre + 0.005 or v_vat > v_rem_vat + 0.005 then
    raise exception 'ลดได้ไม่เกินยอดที่เหลือ (ก่อน VAT % · VAT %)', v_rem_pre, v_rem_vat;
  end if;

  -- รายการที่คืน: ต้องเป็นของออเดอร์นี้ และไม่เกินจำนวนที่ยังไม่ได้คืน
  v_items := '[]'::jsonb;
  if v_kind = 'return' then
    if jsonb_array_length(coalesce(p_cn->'items', '[]'::jsonb)) = 0 then raise exception 'เลือกรายการที่ลูกค้าคืน'; end if;
    -- 🚨 รายการเดียวกันซ้ำในคำขอเดียว = ด่าน "ไม่เกินที่เหลือ" ข้างล่างนับแต่ใบเก่า → คืนเกินได้
    if (select count(*) from jsonb_array_elements(p_cn->'items')) <> (select count(distinct x->>'id') from jsonb_array_elements(p_cn->'items') x) then
      raise exception 'รายการที่คืนซ้ำกัน — รวมเป็นบรรทัดเดียว';
    end if;
    for it in select value from jsonb_array_elements(p_cn->'items') loop
      v_qty := (it->>'qty')::numeric;
      select soi.id, soi.item_name, soi.qty, soi.price into v_item from sales_order_items soi
        where soi.tenant_id = v_tenant and soi.qu_no = p_qu_no and soi.id = (it->>'id')::bigint;
      if not found then raise exception 'ไม่พบรายการ % ในออเดอร์นี้', it->>'id'; end if;
      select coalesce(sum((x->>'qty')::numeric), 0) into v_done
        from sales_credit_notes cn, jsonb_array_elements(cn.items) x
       where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and cn.status = 'ปกติ' and (x->>'id')::bigint = v_item.id;  -- ★ 0137 (D232)
      if v_qty is null or v_qty <= 0 or v_done + v_qty > v_item.qty + 0.000001 then
        raise exception '%: คืนได้ไม่เกิน %', v_item.item_name, v_item.qty - v_done;
      end if;
      v_items := v_items || jsonb_build_object('id', v_item.id, 'name', v_item.item_name, 'qty', v_qty, 'price', v_item.price);
    end loop;
  end if;

  v_acc := nullif(trim(p_cn->>'refund_account'), '');
  if v_acc is not null and not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
    raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
  end if;

  select min(t.category) as cat, min(t.contact_name) as cname, min(t.contact_id) as cid,
         coalesce(max(t.wht_rate), 0) as wrate,
         jsonb_agg(jsonb_build_object('tx_id', t.tx_id, 'doc_no', t.tax_invoice_no,
                   'date', coalesce(t.tax_invoice_date, t.transaction_date),
                   'pre_vat', t.amount_after_discount, 'vat', t.vat_amount) order by t.transaction_date, t.tx_id) as refs,
         string_agg(t.tax_invoice_no, ', ' order by t.transaction_date, t.tx_id) as nos
    into s from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก' and t.vat_amount > 0
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null));

  v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_date);
  v_cn_tx := next_tx_id();
  insert into transactions(
    tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
    description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
    net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, ap_ar_status, idempotency_key, source
  ) values (
    v_tenant, v_cn_tx, v_date, 'ลดหนี้ขาย', v_acc, s.cat, s.cname, s.cid,
    'ใบลดหนี้ ' || v_cn_no || ' (' || case v_kind when 'return' then 'คืนสินค้า' else 'ลดราคา' end
      || ') อ้างใบกำกับ ' || coalesce(s.nos, '-') || ' (' || v_ref || ')',
    v_pre, 0, v_pre, v_vat, s.wrate, v_wht, v_refund, v_cn_no, v_date, 'ปกติ', v_entity,
    case when v_acc is null then 'AP' end, 'CN:' || v_cn_no, 'sales'
  );

  v_restock := v_kind = 'return' and coalesce((p_cn->>'restock')::boolean, false);
  insert into sales_credit_notes(tenant_id, cn_no, qu_no, entity_id, cn_date, reason, detail, reason_text,
                                 refs, original_value, correct_value, diff_value, vat_amount, total_amount,
                                 refund_amount, wht_amount, refund_account, tx_id, kind, items, restocked)
  values (v_tenant, v_cn_no, p_qu_no, v_entity, v_date, v_reason, v_detail,
          coalesce(nullif(trim(p_cn->>'reason_text'), ''), v_reason),
          s.refs, v_rem_pre, round(v_rem_pre - v_pre, 2), v_pre, v_vat, v_total, v_refund, v_wht, v_acc, v_cn_tx,
          v_kind, v_items, v_restock);

  -- ── คืนเข้าสต็อก (ผู้ใช้เลือกทุกครั้ง) — คลัง + ฟอร์ม ภส. (สุรา = รับคืน) · ใช้แผนที่เมนูเดียวกับตอนส่งของ ──
  --   ★ อ้างอิงด้วยเลขใบลดหนี้ ไม่ใช่เลขออเดอร์ → ไม่ไปปนกับคู่ จ่าย/รับ ของการยกเลิก (D90/D91)
  if v_restock then
    for it in select value from jsonb_array_elements(v_items) loop
      select sm.product_id, coalesce(sm.multiplier, 1) as mult, sm.category into m
        from sale_menu sm
       where sm.tenant_id = v_tenant and sm.entity_id = v_order.entity_id and trim(sm.menu_name) = trim(it->>'name')
       limit 1;
      if m.product_id is null or trim(m.product_id) = '' then continue; end if;
      v_real := (it->>'qty')::numeric * m.mult;
      select qty into v_before from warehouse_stock
        where item_code = trim(m.product_id) and tenant_id = v_tenant and entity_id = v_order.entity_id for update;
      if found then
        v_after := coalesce(v_before, 0) + v_real;
        update warehouse_stock set qty = v_after
          where item_code = trim(m.product_id) and tenant_id = v_tenant and entity_id = v_order.entity_id;
        insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                                ref_no, qty_after, user_name, remarks)
        values (v_tenant, v_order.entity_id, trim(m.product_id), it->>'name', coalesce(v_before, 0), 'IN', v_real,
                v_cn_no, v_after, 'system', 'รับคืนสินค้า: ใบลดหนี้ ' || v_cn_no || ' (' || v_ref || ')');
      end if;
      if m.category = 'สุรา' and v_real > 0 then
        v_liquor := true;
        insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
        values (v_tenant, v_order.entity_id, v_date, 'รับ', trim(m.product_id), v_real,
                'รับคืนสินค้า ใบลดหนี้ ' || v_cn_no || ' (' || v_ref || ')', v_cn_no);
      end if;
    end loop;
    -- เดือนที่ปิดบัญชีสรรพสามิตไปแล้ว → บอกกลับให้หน้าจอเตือน (ไม่บล็อก · แพตเทิร์น D91)
    if v_liquor then
      select array_agg(c.month) into v_locked from excise_month_close c
       where c.tenant_id = v_tenant and c.entity_id = v_order.entity_id
         and c.month = to_char(v_date, 'YYYY-MM') and c.reopened_at is null;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'cn_no', v_cn_no,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $$;
revoke execute on function fn_sales_credit_note(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_sales_credit_note(text, text, jsonb) to authenticated, service_role;

create or replace function fn_cancel_order(p_entity text, p_qu_no text, p_credit jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  -- D91 — ซ่อนคู่ จ่าย/รับ ออกจากฟอร์ม ภส. ได้ไหม (คำถามอยู่ที่ fn_excise_months_open ที่เดียว)
  v_hide boolean := false; v_locked text[];
  v_order sales_orders%rowtype;
  v_ref text; mv record; v_before numeric; v_after numeric;
  v_reversed int := 0;
  v_tenant uuid := my_tenant();
  -- D159 — ใบลดหนี้
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_has_vat boolean; v_cn_required boolean;
  v_cn_no text; v_cn_date date; v_cn_tx text; v_reason text; v_detail text; v_acc text;
  v_min_date date; v_entity text; s record;
begin
  -- 🚨 ยกเลิก = void ใบกำกับภาษีที่ออกไปแล้ว + คืนสต็อก → **ระดับหัวหน้าเท่านั้น**
  --    ใช้ sales.config (มีแต่ sales_manager กับ main) จงใจไม่ใช่ sales.write
  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกออเดอร์ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;
  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  select * into v_order from sales_orders
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบออเดอร์ ' || p_qu_no); end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);
  -- ★ D160 — มีใบลดหนี้บางส่วนแล้ว = ยกเลิกทั้งออเดอร์ไม่ได้ (คืนสต็อก/ภาษีจะซ้ำกับที่คืนไปแล้ว)
  --   ฝาแฝด TS: CANCEL_AFTER_PARTIAL_TEXT ใน lib/sales/creditNote.ts
  if exists (select 1 from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and cn.kind <> 'cancel' and cn.status = 'ปกติ') then  -- ★ 0137 (D232): ใบที่ยกเลิกไม่นับ
    raise exception 'ออเดอร์นี้มีใบลดหนี้บางส่วนแล้ว — ยกเลิกทั้งออเดอร์ไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) ให้กด ออกใบลดหนี้ สำหรับส่วนที่เหลือแทน';
  end if;

  -- ★ D159 — ใบกำกับที่มี VAT ของออเดอร์นี้: อยู่งวดที่ยื่น ภพ.30 แล้ว หรือเดือนก่อน = ห้ามยกเลิกแบบเดิม
  --   (ภาษีขายจะหายจากงวดเดิมย้อนหลัง) ต้องออกใบลดหนี้ · ฝาแฝด TS: cancelMode() ใน lib/sales/creditNote.ts
  select exists (select 1 from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0),
         exists (select 1 from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0
                   and (to_char(t.transaction_date, 'YYYY-MM') <> to_char(v_today, 'YYYY-MM')
                        or exists (select 1 from tax_filings f
                                    where f.tenant_id = v_tenant and f.entity_id = t.entity_id and f.kind = 'vat'
                                      and f.period = to_char(t.transaction_date, 'YYYY-MM') and f.reopened_at is null)))
    into v_has_vat, v_cn_required;

  if p_credit is null then
    if v_cn_required then
      raise exception 'ออเดอร์นี้มีใบกำกับภาษีในเดือนก่อน หรือเดือนที่ยื่น ภ.พ.30 แล้ว — ยกเลิกแบบเดิมจะทำให้ภาษีขายหายจากงวดเดิม ต้องออกใบลดหนี้';
    end if;
  -- 1) void รายรับที่ลงบัญชีแล้ว (deposit + balance)
  update transactions set status = 'ยกเลิก'
    where tenant_id = v_tenant
      and (idempotency_key in (v_ref, v_ref || '-balance')
           -- ★ D145 — บิลของทุกงวด (key ไม่ใช่ ref/-balance) ตามแถวการรับเงิน
           or tx_id in (select p.tx_id from sales_payments p
                         where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null))
      and status <> 'ยกเลิก';
  else
    -- ── ออกใบลดหนี้ (ม.86/10) · บิลรายรับเดิมคงสถานะปกติ ⇒ ภพ.30 งวดเดิมไม่ขยับ ──
    if not v_has_vat then raise exception 'ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้ — ยกเลิกแบบเดิมได้เลย'; end if;
    v_reason := p_credit->>'reason';
    v_detail := coalesce(trim(p_credit->>'detail'), '');
    if v_reason is null or v_reason <> all (array['return','refund_advance','price_error','other']) then
      raise exception 'เลือกเหตุที่ออกใบลดหนี้';
    end if;
    if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
    v_cn_date := coalesce(nullif(p_credit->>'date', '')::date, v_today);
    if v_cn_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;
    select max(coalesce(t.tax_invoice_date, t.transaction_date)), min(t.entity_id) into v_min_date, v_entity
      from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0;
    if v_cn_date < v_min_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_min_date; end if;
    -- ★ 0137 (D232 Q4): ใบลดหนี้ลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว = ห้าม
    --   🔴 เดิมไม่เช็ค ⇒ เลือกวันย้อนไปเดือนที่ยื่นแล้ว = ภาษีขายของงวดที่ยื่นเปลี่ยนเงียบ ๆ · ฝาแฝด cnDateFiledText (lib/sales/creditNote.ts)
    if exists (select 1 from tax_filings f
                where f.tenant_id = v_tenant and f.entity_id = v_entity and f.kind = 'vat'
                  and f.period = to_char(v_cn_date, 'YYYY-MM') and f.reopened_at is null) then
      raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน', to_char(v_cn_date, 'MM/YYYY');
    end if;
    if not coalesce((select e.is_vat from entities e where e.tenant_id = v_tenant and e.entity_id = v_entity), false) then
      raise exception 'กิจการที่ออกใบกำกับไม่ได้จดทะเบียน VAT แล้ว — ออกใบลดหนี้ไม่ได้';
    end if;
    v_acc := nullif(trim(p_credit->>'refund_account'), '');
    if v_acc is not null and not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
      raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
    end if;

    -- ★ ยอด = ผลรวมของที่บันทึกไว้ในบิลเดิมตรง ๆ (ไม่ถอด VAT ใหม่ — สูตรเงินมีที่เดียว)
    select coalesce(sum(t.base_amount), 0) as base, coalesce(sum(t.discount), 0) as disc,
           coalesce(sum(t.amount_after_discount), 0) as pre, coalesce(sum(t.vat_amount), 0) as vat,
           coalesce(max(t.wht_rate), 0) as wrate, coalesce(sum(t.wht_amount), 0) as wht,
           coalesce(sum(t.net_amount), 0) as net,
           min(t.category) as cat, min(t.contact_name) as cname, min(t.contact_id) as cid,
           jsonb_agg(jsonb_build_object('tx_id', t.tx_id, 'doc_no', t.tax_invoice_no,
                     'date', coalesce(t.tax_invoice_date, t.transaction_date),
                     'pre_vat', t.amount_after_discount, 'vat', t.vat_amount) order by t.transaction_date, t.tx_id) as refs,
           string_agg(t.tax_invoice_no, ', ' order by t.transaction_date, t.tx_id) as nos
      into s from transactions t
     where t.tenant_id = v_tenant and t.status <> 'ยกเลิก'
       and (t.idempotency_key in (v_ref, v_ref || '-balance')
            or t.tx_id in (select p.tx_id from sales_payments p
                            where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null)) and t.vat_amount > 0;

    v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_cn_date);
    v_cn_tx := next_tx_id();
    insert into transactions(
      tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
      description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
      net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, ap_ar_status, idempotency_key, source
    ) values (
      v_tenant, v_cn_tx, v_cn_date, 'ลดหนี้ขาย', v_acc, s.cat, s.cname, s.cid,
      'ใบลดหนี้ ' || v_cn_no || ' อ้างใบกำกับ ' || coalesce(s.nos, '-') || ' (ยกเลิก ' || v_ref || ')',
      s.base, s.disc, s.pre, s.vat, s.wrate, s.wht, s.net, v_cn_no, v_cn_date, 'ปกติ', v_entity,
      case when v_acc is null then 'AP' end, 'CN:' || v_ref, 'sales'
    );
    insert into sales_credit_notes(tenant_id, cn_no, qu_no, entity_id, cn_date, reason, detail, reason_text,
                                   refs, original_value, correct_value, diff_value, vat_amount, total_amount,
                                   refund_amount, wht_amount, refund_account, tx_id)
    values (v_tenant, v_cn_no, p_qu_no, v_entity, v_cn_date, v_reason, v_detail,
            coalesce(nullif(trim(p_credit->>'reason_text'), ''), v_reason),
            s.refs, s.pre, 0, s.pre, s.vat, round(s.pre + s.vat, 2), s.net, s.wht, v_acc, v_cn_tx);
  end if;

  -- 2) คืน warehouse_stock ตาม stock_moves OUT ที่ยังไม่ถูกคืน
  for mv in
    select item_code, item_name, qty from stock_moves
    where tenant_id = v_tenant and entity_id = v_order.entity_id
      and ref_no = v_ref and action = 'OUT'
      and not exists (select 1 from stock_moves r
                      where r.tenant_id = stock_moves.tenant_id
                        and r.entity_id = stock_moves.entity_id
                        and r.ref_no = v_ref and r.action = 'IN'
                        and r.item_code = stock_moves.item_code)
  loop
    select qty into v_before from warehouse_stock
      where item_code = mv.item_code and tenant_id = v_tenant and entity_id = v_order.entity_id
      for update;
    if found then
      v_after := coalesce(v_before,0) + mv.qty;
      update warehouse_stock set qty = v_after
        where item_code = mv.item_code and tenant_id = v_tenant and entity_id = v_order.entity_id;
      insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                              ref_no, qty_after, user_name, remarks)
      values (v_tenant, v_order.entity_id, mv.item_code, mv.item_name, coalesce(v_before,0),
              'IN', mv.qty, v_ref, v_after, 'system', 'คืนสต็อก: ยกเลิกออเดอร์');
      v_reversed := v_reversed + 1;
    end if;
  end loop;

  -- 3) คืนสต็อกผลิตสุรา ถ้าเคยตัด
  if exists (select 1 from integration_log
             where tenant_id = v_tenant and action='SELL_PRODUCT'
               and idempotency_key = v_ref and status='ok') then
    insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
    select v_tenant, v_order.entity_id, v_today, 'รับ',   -- ★ 0114 R3: เดิม current_date (UTC)
           li->>'product_id', (li->>'amount')::numeric,
           'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref, v_ref
    from integration_log, jsonb_array_elements(payload) li
    where tenant_id = v_tenant and action='SELL_PRODUCT'
      and idempotency_key = v_ref and status='ok';

    /*
     * D91 — ยกเลิกแล้วต้องไม่ไปกวนฟอร์มสรรพสามิต **แต่ห้ามแก้ฟอร์มที่ยื่นไปแล้ว**
     *
     * ★ ตัดสิน ณ ตอนกดยกเลิก แล้วแช่ผลไว้ในคอลัมน์ — ห้ามไปตัดสินตอนเปิดดูฟอร์ม
     *   ไม่งั้นพอเดือนนั้นถูกปิดทีหลัง แถวจะโผล่กลับมาเอง = ฟอร์มเปลี่ยนย้อนหลังอีกแบบ
     * 🚨 **เลิกถาม report_runs แล้ว** (D90 ถามผิดตาราง — นั่นคือเช็กลิสต์ ไม่ใช่ตัวล็อก)
     *   คำถามที่ถูกคือ "เดือนนั้นถูกปิดบัญชีสรรพสามิตหรือยัง" ซึ่งผู้ใช้ประกาศเอง
     * ★ คำถามอยู่ที่ fn_excise_months_open() ที่เดียว — ใช้ร่วมกับ fn_excise_recompute_hidden
     * ★ ซ่อนเป็นคู่ที่หักล้างกันพอดีเสมอ → ยอดคงเหลือบนฟอร์มยังตรงกับสต็อกจริง
     */
    v_hide := fn_excise_months_open(v_tenant, v_order.entity_id, v_ref);

    if v_hide then
      update log_product set excise_hidden = true
        where tenant_id = v_tenant and entity_id = v_order.entity_id and ref_no = v_ref;
    else
      -- เดือนไหนบ้างที่ปิดไปแล้ว — ส่งกลับให้หน้าจอขายบอกผู้ใช้ว่าต้องทำอะไรต่อ
      select array_agg(distinct m order by m) into v_locked
        from (
          select to_char(lp.doc_date,'YYYY-MM') as m
          from log_product lp
          where lp.tenant_id = v_tenant and lp.entity_id = v_order.entity_id and lp.ref_no = v_ref
        ) t
        where exists (
          select 1 from excise_month_close c
          where c.tenant_id = v_tenant and c.entity_id = v_order.entity_id
            and c.month = t.m and c.reopened_at is null
        );
    end if;

    update integration_log set status='duplicate', message='reversed by cancel'
      where tenant_id = v_tenant and action='SELL_PRODUCT'
        and idempotency_key = v_ref and status='ok';
  end if;

  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0
    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;

  return jsonb_build_object(
    'ok', true, 'reversed_stock', v_reversed, 'cn_no', v_cn_no,
    'excise_hidden', v_hide,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $$;
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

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
  -- ★ 0137 (D232): ใบลดหนี้ที่ยกเลิกแล้วไม่นับ (ยกเลิกใบลดหนี้ครบทุกใบ = ยกเลิกการรับเงินรายครั้งได้อีก)
  if exists (select 1 from sales_credit_notes c where c.tenant_id = v_tenant and c.qu_no = p_qu_no and c.status = 'ปกติ') then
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
revoke execute on function fn_sales_void_payment(text, text, integer, text) from public, anon, authenticated;
grant execute on function fn_sales_void_payment(text, text, integer, text) to authenticated, service_role;

-- ── 6. ประโยคล็อกแถวใบลดหนี้ขาย (ฝาแฝด SALES_CN_FIX ใน lib/accounting/txLock.ts) ─────────
create or replace function fn_system_tx_lock_text(p_source text, p_type text default null) returns text
language sql immutable set search_path = public as $fn$
  select 'แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้ — ' || case
    when p_source = 'sales' and p_type = 'ลดหนี้ขาย' then
      'ใบลดหนี้จากแอปขาย — ยกเลิก/ออกใบใหม่แทนที่ ขาย → จัดการออเดอร์ → ใบลดหนี้ · ยังไม่คืนเงิน: กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้'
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

notify pgrst, 'reload schema';

-- 0139 — D234 ฟื้นออเดอร์ที่ยกเลิกผิด (สคริปต์ scripts/gen-0139.mjs · ส่วนใหม่ใน scripts/gen/0139-header.sql)
--   fn_cancel_order      ← 20261224000138_sales_cn_void_fix.sql  (แก้เฉพาะจุดที่มี ★ 0139)
--   fn_sales_cn_void_row ← 20261224000137_sales_cn_void.sql  (แก้เฉพาะจุดที่มี ★ 0139)
--   fn_mig_truncate      ← 20261223000134_bar_credit_note.sql  (แก้เฉพาะจุดที่มี ★ 0139)

-- ════════════════════════════════════════════════════════════════════════════
-- 0139 — D234: ฟื้นออเดอร์ที่ยกเลิกผิด (NEXT_STEPS 0.-48)
-- แผน docs/plans/D234_SALES_REVIVE_PLAN.md (อนุมัติ ff32907 · เจ้าของตอบ Q1-Q7 ตามคำแนะนำ 2026-12-24)
--
-- ทำไม: ยกเลิกออเดอร์ผิดแล้วไม่มีทางกลับ — ต้องสร้างออเดอร์ใหม่ เลขเอกสารใหม่ ใบกำกับที่ส่งลูกค้าไปแล้วกลายเป็นใบยกเลิก
-- ★ ฟื้น = ย้อนสิ่งที่การยกเลิกครั้งนั้นทำ **ตามที่จดไว้** (ห้ามเดาจากข้อมูลตอนนี้):
--   ตารางใหม่ sales_order_cancels จด 1 แถวต่อการยกเลิก 1 ครั้ง — ภาพออเดอร์ก่อน/หลัง · บิลที่ยกเลิก · ใบลดหนี้ ·
--   แถวคลัง IN · แถวสุรา 'รับ' · ซ่อนบนฟอร์ม ภส. ไหม · fn_cancel_order (ยกด้วยสคริปต์) เขียนแถวนี้ — เพิ่มการจด ไม่เปลี่ยนพฤติกรรม
-- ★ ออเดอร์ที่ยกเลิกก่อน 0139 (Q2): เติมแถว source='edit_log' เฉพาะที่ตรวจผ่านเข้มทุกข้อ (fn_sales_cancel_backfill)
--   — ไม่ผ่าน = ไม่มีแถว = ปุ่มเทา "ยกเลิกก่อนระบบเก็บภาพ" · ห้ามเดา
-- ★ Q3 เดือนสรรพสามิตปิด = ห้ามฟื้น · Q4 เปิด = ลบแถว 'รับ' ที่การยกเลิกสร้าง (ตาม id ที่จด) + ปลดซ่อนแถวขายเดิม
--   Q5 คลังติดลบได้ (บอกบนจอ) · Q6 ใบลดหนี้คืนเงินแล้ว = ห้าม · Q7 บิลอยู่เดือนที่ยื่น ภพ.30 แล้ว = ห้าม
-- ★ ฟื้นแล้วยกเลิกซ้ำ / ฟื้นซ้ำได้: ใบลดหนี้ปล่อยคีย์ #void- (D195 · ตัวกลาง D232) · fn_cancel_order ข้ามแถวคลัง
--   ของรอบที่ฟื้นแล้ว (IN ที่ถูกฟื้น · OUT ของการฟื้น) ⇒ ออเดอร์ที่ไม่เคยฟื้นทำงานเหมือนเดิมทุกแถว
-- 🚨 ฝาแฝด TS: lib/sales/reviveOrder.ts (ด่าน/ประโยค/ลำดับ — reviveOrderSql.test.ts เทียบทุกตัวอักษร)
-- 🚨 ฟังก์ชันเดิมยกด้วย scripts/gen-0139.mjs (นิยามล่าสุด + จุดแทนต้องเจอ 1 ครั้ง) — ห้ามแก้มือ
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. ตาราง (D118: grant ในไฟล์เดียวกัน · RLS ห่อ (select …) D199) ───────────────────
create table if not exists sales_order_cancels (
  tenant_id           uuid not null references tenants(id) on delete cascade,
  id                  bigserial,
  entity_id           text not null,
  qu_no               text not null,
  cancelled_at        timestamptz not null default now(),
  cancelled_by        uuid,
  order_before        jsonb not null,               -- fn_sales_order_snapshot ก่อนยกเลิก
  order_after         jsonb not null,               -- fn_sales_order_snapshot หลังยกเลิก (ด่าน "แก้หลังยกเลิก")
  cn_no               text,                         -- ทาง B: ใบลดหนี้ที่การยกเลิกออก · null = ทาง A / ยังไม่มีบิล
  voided_tx_ids       text[] not null default '{}', -- ทาง A: บิลที่การยกเลิกเปลี่ยนเป็น 'ยกเลิก'
  stock_in_move_ids   bigint[] not null default '{}', -- แถว stock_moves IN ที่การยกเลิกคืนเข้าคลัง
  log_product_ids     bigint[] not null default '{}', -- แถว log_product 'รับ' ที่การยกเลิกคืนสุรา
  excise_hidden       boolean not null default false, -- ตอนยกเลิกซ่อนคู่บนฟอร์ม ภส. ไหม (D91)
  source              text not null,
  revived_at          timestamptz,
  revived_by          uuid,
  revive_reason       text,
  revive_out_move_ids bigint[] not null default '{}', -- แถว stock_moves OUT ที่การฟื้นตัดกลับ
  primary key (tenant_id, id),
  -- D137: ไม่ใช้ on delete set null เปล่า · ลบออเดอร์ = ประวัติยกเลิกไปด้วย (แบบ sales_credit_notes)
  foreign key (tenant_id, entity_id, qu_no) references sales_orders (tenant_id, entity_id, qu_no) on delete cascade,
  constraint sales_order_cancels_source_check check (source in ('cancel', 'edit_log')),
  constraint sales_order_cancels_revive_pair check ((revived_at is null) = (revive_reason is null))
);
create index if not exists sales_order_cancels_order on sales_order_cancels (tenant_id, entity_id, qu_no, id desc);
comment on table sales_order_cancels is
  'D234 — 1 แถวต่อการยกเลิกออเดอร์ 1 ครั้ง (จดโดย fn_cancel_order / เติมย้อนหลังจาก edit_log) · ฟื้นอ่านเฉพาะที่นี่ ห้ามเดา';

-- RLS: อ่านอย่างเดียว (แบบ sales_credit_notes 0118) · ไม่มี policy เขียน = เขียนผ่าน RPC definer เท่านั้น
alter table sales_order_cancels enable row level security;
drop policy if exists sales_order_cancels_sel on sales_order_cancels;
create policy sales_order_cancels_sel on sales_order_cancels for select
  using (tenant_id = (select my_tenant()) and entity_id = (select my_current_entity())
         and ((select has_cap('sales.read')) or (select has_cap('acct.read'))));

grant select, insert, update, delete on table public.sales_order_cancels to authenticated, service_role;
grant usage, select on sequence public.sales_order_cancels_id_seq to authenticated, service_role;

-- ── 2. ข้อเท็จจริงที่ด่านใช้ (ตัวเดียวทั้งจอและ RPC) ─────────────────────────────────
-- 🚨 ภายในเท่านั้น (service_role) — ผู้เรียก: fn_sales_revive_plan / fn_sales_revive_order (ผ่าน has_cap + entity_guard แล้ว)
-- ชื่อช่อง = type ReviveFacts ใน lib/sales/reviveOrder.ts
create or replace function fn_sales_revive_facts(p_tenant uuid, p_entity text, p_qu_no text)
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_order   sales_orders%rowtype;
  v_c       sales_order_cancels%rowtype;
  v_ref     text;
  v_now     jsonb;
  -- = SNAPSHOT_MATCH_FIELDS (lib/sales/voidPayment.ts · ตัวเดียวกับ fn_sales_void_payment)
  v_match   text[] := array[
    'status', 'deposit', 'outstanding_balance', 'due_date', 'inv_no', 'tax_no1', 'tax_no2',
    'rcpt_no1', 'rcpt_no2', 'doc_to_print', 'next_status', 'doc_date1', 'doc_date2',
    'dep_inv_no', 'dep_inv_date', 'dep_inv_amount', 'dep_due_date', 'inv_paid_before', 'installments'];
  v_changed boolean := false;
  v_trail   boolean := true;
  v_cn      sales_credit_notes%rowtype;
  v_cn_tx   transactions%rowtype;
  v_cn_j    jsonb := 'null'::jsonb;
  v_cn_filed boolean := false;
  v_tx_filed text[];
  v_locked  text[];
  v_bills   jsonb; v_stock jsonb; v_liquor jsonb;
begin
  select * into v_order from sales_orders
   where tenant_id = p_tenant and entity_id = p_entity and qu_no = p_qu_no;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);

  -- แถวยกเลิกล่าสุด — ฟื้นไปแล้ว = ไม่มีภาพของการยกเลิกครั้งนี้
  select * into v_c from sales_order_cancels c
   where c.tenant_id = p_tenant and c.entity_id = p_entity and c.qu_no = p_qu_no
   order by c.id desc limit 1;
  if not found or v_c.revived_at is not null then
    return jsonb_build_object(
      'qu_no', p_qu_no, 'status', v_order.status, 'cancel_id', null, 'source', null, 'cancelled_at', null,
      'changed', false, 'trail_ok', true, 'before_status', null, 'before_outstanding', null,
      'cancel_cn_no', null, 'cn', null, 'cn_filed', false,
      'tx_filed_months', '[]'::jsonb, 'excise_locked_months', '[]'::jsonb,
      'bills', '[]'::jsonb, 'stock', '[]'::jsonb, 'liquor', '[]'::jsonb);
  end if;

  -- แก้หลังยกเลิก: ออเดอร์ตอนนี้ ≠ ภาพหลังยกเลิก (ช่องชุดเดียวกับ D230 + แผนงวด)
  v_now := fn_sales_order_snapshot(p_tenant, p_qu_no);
  v_changed := (select jsonb_object_agg(k, v_now -> k) from unnest(v_match) k)
               is distinct from
               (select jsonb_object_agg(k, v_c.order_after -> k) from unnest(v_match) k);

  -- ประวัติครบ: ทุกแถวที่จดยังอยู่ตรงตามที่การยกเลิกสร้าง (id + ref + ชนิด + ข้อความตรงตัว · 🪤 ห้าม like กับเลขเอกสาร D231)
  if exists (select 1 from unnest(v_c.stock_in_move_ids) i(id)
              where not exists (select 1 from stock_moves m
                                 where m.id = i.id and m.tenant_id = p_tenant and m.entity_id = p_entity
                                   and m.ref_no = v_ref and m.action = 'IN' and m.remarks = 'คืนสต็อก: ยกเลิกออเดอร์'))
     or exists (select 1 from stock_moves m
                 where m.tenant_id = p_tenant and m.id = any(v_c.stock_in_move_ids)
                   and not exists (select 1 from warehouse_stock w
                                    where w.tenant_id = p_tenant and w.entity_id = p_entity and w.item_code = m.item_code))
     or exists (select 1 from unnest(v_c.log_product_ids) i(id)
                 where not exists (select 1 from log_product lp
                                    where lp.id = i.id and lp.tenant_id = p_tenant and lp.entity_id = p_entity
                                      and lp.ref_no = v_ref and lp.trans_type = 'รับ'
                                      and lp.note = 'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref))
     or (cardinality(v_c.log_product_ids) > 0
         and not exists (select 1 from integration_log g
                          where g.tenant_id = p_tenant and g.action = 'SELL_PRODUCT' and g.idempotency_key = v_ref
                            and g.status = 'duplicate' and g.message = 'reversed by cancel'))
     or exists (select 1 from unnest(v_c.voided_tx_ids) i(id)
                 where not exists (select 1 from transactions t
                                    where t.tenant_id = p_tenant and t.tx_id = i.id and t.status = 'ยกเลิก')) then
    v_trail := false;
  end if;

  -- ทาง B: ใบลดหนี้ที่ยังใช้อยู่ใบล่าสุด (D232 — อาจเป็นใบที่ออกใหม่แทน) · เดือนใบยื่นไหม · คืนเงินแล้วไหม (Q6)
  if v_c.cn_no is not null then
    select * into v_cn from sales_credit_notes cn
     where cn.tenant_id = p_tenant and cn.entity_id = p_entity and cn.qu_no = p_qu_no and cn.status = 'ปกติ'
     order by cn.created_at desc, cn.cn_no desc
     limit 1;
    if found then
      select * into v_cn_tx from transactions t where t.tenant_id = p_tenant and t.tx_id = v_cn.tx_id;
      v_cn_filed := exists (select 1 from tax_filings f
                             where f.tenant_id = p_tenant and f.entity_id = p_entity and f.kind = 'vat'
                               and f.period = to_char(v_cn.cn_date, 'YYYY-MM') and f.reopened_at is null);
      -- คืนเงินแล้ว = ฝาแฝด cnRefundOf (lib/sales/voidCreditNote.ts): บิลไม่ยกเลิก · ไม่ค้าง · มีบัญชีเงิน
      v_cn_j := jsonb_build_object(
        'cn_no', v_cn.cn_no, 'kind', v_cn.kind, 'cn_date', v_cn.cn_date, 'total', v_cn.total_amount,
        'refunded', coalesce(v_cn_tx.status <> 'ยกเลิก' and nullif(v_cn_tx.ap_ar_status, '') is null
                             and nullif(v_cn_tx.account_name, '') is not null, false),
        'refund_account', v_cn_tx.account_name, 'refund_amount', coalesce(v_cn_tx.net_amount, 0),
        'refund_date', coalesce(v_cn_tx.settled_on, v_cn_tx.transaction_date));
    end if;
  end if;

  -- ทาง A (Q7): เดือนของบิลที่จะกลับมา ที่ยื่น ภพ.30 แล้ว (ภพ.30 กรองเดือนด้วย transaction_date)
  select array_agg(distinct to_char(t.transaction_date, 'YYYY-MM') order by to_char(t.transaction_date, 'YYYY-MM'))
    into v_tx_filed
    from transactions t
   where t.tenant_id = p_tenant and t.tx_id = any(v_c.voided_tx_ids)
     and exists (select 1 from tax_filings f
                  where f.tenant_id = p_tenant and f.entity_id = t.entity_id and f.kind = 'vat'
                    and f.period = to_char(t.transaction_date, 'YYYY-MM') and f.reopened_at is null);

  -- Q3: เดือนสรรพสามิตที่ปิดแล้วของแถวสุราของออเดอร์ (คำถามเดียวกับ fn_excise_months_open)
  select array_agg(distinct c.month order by c.month) into v_locked
    from log_product lp
    join excise_month_close c
      on c.tenant_id = lp.tenant_id and c.entity_id = lp.entity_id
     and c.month = to_char(lp.doc_date, 'YYYY-MM') and c.reopened_at is null
   where lp.tenant_id = p_tenant and lp.entity_id = p_entity and lp.ref_no = v_ref;

  -- พรีวิว (ป๊อปอัพบอกผลครบก่อนกด)
  select coalesce(jsonb_agg(jsonb_build_object('tx_id', t.tx_id, 'date', t.transaction_date, 'net', t.net_amount,
                                               'doc_no', t.tax_invoice_no) order by t.transaction_date, t.tx_id), '[]'::jsonb)
    into v_bills
    from transactions t where t.tenant_id = p_tenant and t.tx_id = any(v_c.voided_tx_ids);
  select coalesce(jsonb_agg(jsonb_build_object('item_code', x.item_code, 'item_name', x.item_name, 'qty', x.qty,
                                               'qty_now', x.qty_now) order by x.item_code), '[]'::jsonb)
    into v_stock
    from (select m.item_code, max(m.item_name) as item_name, sum(m.qty) as qty,
                 (select w.qty from warehouse_stock w
                   where w.tenant_id = p_tenant and w.entity_id = p_entity and w.item_code = m.item_code) as qty_now
            from stock_moves m
           where m.tenant_id = p_tenant and m.id = any(v_c.stock_in_move_ids)
           group by m.item_code) x;
  select coalesce(jsonb_agg(jsonb_build_object('product_id', lp.product_id, 'amount', lp.amount) order by lp.id), '[]'::jsonb)
    into v_liquor
    from log_product lp where lp.tenant_id = p_tenant and lp.id = any(v_c.log_product_ids);

  return jsonb_build_object(
    'qu_no', p_qu_no, 'status', v_order.status, 'cancel_id', v_c.id, 'source', v_c.source,
    'cancelled_at', v_c.cancelled_at, 'changed', v_changed, 'trail_ok', v_trail,
    'before_status', v_c.order_before ->> 'status',
    'before_outstanding', v_c.order_before -> 'outstanding_balance',
    'cancel_cn_no', v_c.cn_no, 'cn', v_cn_j, 'cn_filed', v_cn_filed,
    'tx_filed_months', coalesce(to_jsonb(v_tx_filed), '[]'::jsonb),
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb),
    'bills', v_bills, 'stock', v_stock, 'liquor', v_liquor);
end $fn$;
revoke execute on function fn_sales_revive_facts(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_sales_revive_facts(uuid, text, text) to service_role;

-- ── 3. ข้อมูลป๊อปอัพ "ฟื้นออเดอร์" (จออ่าน log_product / tax_filings / excise_month_close เองไม่ได้ทุกบทบาท) ──
create or replace function fn_sales_revive_plan(p_entity text, p_qu_no text)
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := my_tenant();
begin
  if not has_cap('sales.config') then raise exception 'ฟื้นออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายหรือเจ้าของ'; end if;
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  return fn_sales_revive_facts(v_tenant, p_entity, p_qu_no);
end $fn$;
revoke execute on function fn_sales_revive_plan(text, text) from public, anon, authenticated;
grant execute on function fn_sales_revive_plan(text, text) to authenticated, service_role;

-- ── 4. ฟื้นออเดอร์ ───────────────────────────────────────────────────────────────
-- 🚨 ลำดับด่าน + ประโยค = reviveBlock() / reviveBlockText() ใน lib/sales/reviveOrder.ts (reviveOrderSql.test.ts เทียบ)
create or replace function fn_sales_revive_order(p_entity text, p_qu_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant  uuid := my_tenant();
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_order   sales_orders%rowtype;
  v_c       sales_order_cancels%rowtype;
  v_f       jsonb;
  v_ref     text;
  mv record; v_before numeric; v_after numeric; v_mid bigint; v_n int;
  v_out_ids bigint[] := '{}';
  v_neg     jsonb := '[]'::jsonb;
begin
  if not has_cap('sales.config') then raise exception 'ฟื้นออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายหรือเจ้าของ'; end if;
  perform entity_guard(p_entity, 'sales.config');
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;

  -- ล็อกออเดอร์ก่อน (ลำดับเดียวกับ fn_cancel_order / fn_sales_cn_void_row) แล้วค่อยอ่านข้อเท็จจริง
  select * into v_order from sales_orders
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;
  if not found then raise exception 'ไม่พบออเดอร์ %', p_qu_no; end if;
  v_ref := coalesce(v_order.order_no, p_qu_no);
  v_f := fn_sales_revive_facts(v_tenant, p_entity, p_qu_no);

  -- ด่าน 1: not_cancelled
  if v_f ->> 'status' is distinct from 'ยกเลิก' then
    raise exception 'ออเดอร์นี้ไม่ได้อยู่ในสถานะยกเลิก';
  end if;
  -- ด่าน 2: no_snapshot
  if v_f ->> 'cancel_id' is null then
    raise exception 'ออเดอร์นี้ยกเลิกก่อนระบบเก็บภาพก่อนยกเลิก (หรือประวัติไม่ครบ) — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน';
  end if;
  -- ด่าน 3: changed
  if (v_f ->> 'changed')::boolean then
    raise exception 'ออเดอร์ถูกแก้หลังยกเลิก (ภาพก่อนยกเลิกไม่ตรงกับตอนนี้แล้ว) — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน';
  end if;
  -- ด่าน 4: trail
  if not (v_f ->> 'trail_ok')::boolean then
    raise exception 'ประวัติการคืนสต็อกของการยกเลิกครั้งนี้ถูกแก้หรือลบไปแล้ว — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน';
  end if;
  -- ด่าน 5-7: ทาง B (ใบลดหนี้ของการยกเลิก)
  if v_f ->> 'cancel_cn_no' is not null then
    if jsonb_typeof(v_f -> 'cn') is distinct from 'object' or v_f -> 'cn' ->> 'kind' <> 'cancel' then
      raise exception 'ไม่พบใบลดหนี้จากการยกเลิกที่ยังใช้อยู่ของออเดอร์นี้ — ฟื้นอัตโนมัติไม่ได้';
    end if;
    if (v_f ->> 'cn_filed')::boolean then
      raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ฟื้นไม่ได้ (ใบลดหนี้ของการยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีของงวดนั้นจะเปลี่ยน)',
        to_char((v_f -> 'cn' ->> 'cn_date')::date, 'MM/YYYY');
    end if;
    if (v_f -> 'cn' ->> 'refunded')::boolean then
      raise exception 'ใบลดหนี้ของการยกเลิกคืนเงินลูกค้าไปแล้ว — ฟื้นไม่ได้ (ถ้าคืนเงินจริง ออเดอร์นี้ไม่ได้ยกเลิกผิด · ถ้าลูกค้าจ่ายกลับมา ให้สร้างออเดอร์ใหม่)';
    end if;
  end if;
  -- ด่าน 8: ทาง A — บิลอยู่เดือนที่ยื่น ภพ.30 แล้ว (Q7)
  if jsonb_array_length(v_f -> 'tx_filed_months') > 0 then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ฟื้นไม่ได้ (บิลรายรับที่ยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีขายจะเพิ่มย้อนหลัง)',
      (select string_agg(to_char(to_date(m, 'YYYY-MM'), 'MM/YYYY'), ', ' order by m)
         from jsonb_array_elements_text(v_f -> 'tx_filed_months') m);
  end if;
  -- ด่าน 9: สรรพสามิตปิดเดือนแล้ว (Q3)
  if jsonb_array_length(v_f -> 'excise_locked_months') > 0 then
    raise exception 'เดือนสรรพสามิต % ปิดบัญชีสรรพสามิตแล้ว — ฟื้นไม่ได้ (ถอนการปิดเดือนก่อน)',
      (select string_agg(to_char(to_date(m, 'YYYY-MM'), 'MM/YYYY'), ', ' order by m)
         from jsonb_array_elements_text(v_f -> 'excise_locked_months') m);
  end if;
  -- ด่าน 10: เหตุผล (ฝาแฝด reviveReasonError)
  if char_length(v_reason) < 3 then raise exception 'พิมพ์เหตุผลที่ฟื้นออเดอร์ (อย่างน้อย 3 ตัวอักษร)'; end if;

  select * into v_c from sales_order_cancels
   where tenant_id = v_tenant and id = (v_f ->> 'cancel_id')::bigint for update;

  -- ── ผ่านทุกด่าน ── (raise ใด ๆ ด้านล่างถอยทั้งคำสั่ง)
  -- (ก) ทาง B: ยกเลิกใบลดหนี้ของการยกเลิก (ด่าน D232 เดิมในตัวกลาง · ปล่อยคีย์ #void- ⇒ ยกเลิกซ้ำออกใบใหม่ได้)
  if v_c.cn_no is not null then
    perform fn_sales_cn_void_row(v_tenant, p_entity, v_f -> 'cn' ->> 'cn_no', 'ฟื้นออเดอร์ — ' || v_reason, 'revive');
  end if;

  -- (ข) ทาง A: บิลรายรับที่การยกเลิกเปลี่ยนเป็นยกเลิก → ปกติ (คีย์ไม่เคยถูกปล่อย ⇒ ไม่ชน)
  update transactions set status = 'ปกติ'
   where tenant_id = v_tenant and tx_id = any(v_c.voided_tx_ids) and status = 'ยกเลิก';

  -- (ค) คลัง: ตัดกลับเท่าที่การยกเลิกคืนเข้า (Q5 ติดลบได้ — ของออกไปจริงแล้ว · บอกบนจอ)
  for mv in
    select m.item_code, max(m.item_name) as item_name, sum(m.qty) as qty
      from stock_moves m
     where m.tenant_id = v_tenant and m.id = any(v_c.stock_in_move_ids)
     group by m.item_code
     order by m.item_code
  loop
    select qty into v_before from warehouse_stock
     where tenant_id = v_tenant and entity_id = p_entity and item_code = mv.item_code for update;
    v_after := coalesce(v_before, 0) - mv.qty;
    update warehouse_stock set qty = v_after
     where tenant_id = v_tenant and entity_id = p_entity and item_code = mv.item_code;
    insert into stock_moves(tenant_id, entity_id, item_code, item_name, qty_before, action, qty,
                            ref_no, qty_after, user_name, remarks)
    values (v_tenant, p_entity, mv.item_code, mv.item_name, coalesce(v_before, 0), 'OUT', mv.qty,
            v_ref, v_after, 'system', 'ฟื้นออเดอร์ (ยกเลิกผิด): ' || v_reason)
    returning id into v_mid;
    v_out_ids := v_out_ids || v_mid;
    if v_after < 0 then
      v_neg := v_neg || jsonb_build_object('item', coalesce(mv.item_name, mv.item_code), 'qty_after', v_after);
    end if;
  end loop;

  -- (ง) สุรา (Q4): ลบแถว 'รับ' ที่การยกเลิกสร้าง (ตาม id ที่จด + ตรวจซ้ำว่าเป็นแถวของการยกเลิกจริง)
  --     ลบผ่าน trigger สต็อก (log_product_stock) + edit_log จด · การขายเดิมกลับมาบนฟอร์ม ภส. ตามเดือนเดิม
  if cardinality(v_c.log_product_ids) > 0 then
    delete from log_product lp
     where lp.tenant_id = v_tenant and lp.entity_id = p_entity and lp.id = any(v_c.log_product_ids)
       and lp.ref_no = v_ref and lp.trans_type = 'รับ' and lp.note = 'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref;
    get diagnostics v_n = row_count;
    if v_n <> cardinality(v_c.log_product_ids) then
      raise exception 'ประวัติการคืนสต็อกของการยกเลิกครั้งนี้ถูกแก้หรือลบไปแล้ว — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน';
    end if;
    update integration_log set status = 'ok', message = 'revived (D234)'
     where tenant_id = v_tenant and action = 'SELL_PRODUCT' and idempotency_key = v_ref
       and status = 'duplicate' and message = 'reversed by cancel';
  end if;
  -- ออเดอร์ไม่ได้ยกเลิกแล้ว ⇒ ทุกแถวของ ref ต้องโผล่บนฟอร์ม (fn_excise_recompute_hidden ไล่เฉพาะออเดอร์ยกเลิก — ไม่แตะให้)
  update log_product set excise_hidden = false
   where tenant_id = v_tenant and entity_id = p_entity and ref_no = v_ref and excise_hidden;

  -- (จ) ออเดอร์: สถานะ + ยอดค้างก่อนยกเลิก (ช่องอื่นเท่าภาพหลังยกเลิก = ตรวจในด่าน 3 · fn_cancel_order แตะแค่ 2 ช่องนี้)
  update sales_orders
     set status = v_c.order_before ->> 'status',
         outstanding_balance = (v_c.order_before ->> 'outstanding_balance')::numeric
   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no;

  update sales_order_cancels
     set revived_at = now(), revived_by = auth.uid(), revive_reason = v_reason, revive_out_move_ids = v_out_ids
   where tenant_id = v_tenant and id = v_c.id;

  return jsonb_build_object(
    'ok', true, 'qu_no', p_qu_no, 'status', v_c.order_before ->> 'status',
    'cn_no', case when v_c.cn_no is not null then v_f -> 'cn' ->> 'cn_no' end,
    'bills', cardinality(v_c.voided_tx_ids), 'negative_stock', v_neg);
end $fn$;
revoke execute on function fn_sales_revive_order(text, text, text) from public, anon, authenticated;
grant execute on function fn_sales_revive_order(text, text, text) to authenticated, service_role;

-- ── 5. เติมย้อนหลัง (Q2) — ออเดอร์ที่ยกเลิกก่อน 0139 · เข้มทุกข้อ ไม่ผ่าน = ไม่เติม (ห้ามเดา) ──────────
-- ★ ทุกแถวที่การยกเลิกสร้าง เกิดใน transaction เดียวกับแถว edit_log ของการยกเลิก ⇒ created_at = now() ของ
--   transaction เดียวกันพอดี — จับคู่ด้วยเวลาตรงตัว + ref + ข้อความตรงตัว ไม่ใช่ "ใกล้เคียง"
-- p_apply=false = ดูอย่างเดียว (test:tenant ใช้เทียบกับแถวที่ fn_cancel_order จดเอง)
create or replace function fn_sales_cancel_backfill(p_tenant uuid, p_apply boolean)
returns table (tenant_id uuid, entity_id text, qu_no text, ok boolean, reason text)
language plpgsql security definer set search_path = public as $fn$
#variable_conflict use_column
declare
  o       record;
  e       edit_log%rowtype;
  g       integration_log%rowtype;
  v_ref   text;
  v_now   jsonb;
  v_cols  text[] := array[
    'status', 'deposit', 'outstanding_balance', 'due_date', 'inv_no', 'tax_no1', 'tax_no2',
    'rcpt_no1', 'rcpt_no2', 'doc_to_print', 'next_status', 'doc_date1', 'doc_date2',
    'dep_inv_no', 'dep_inv_date', 'dep_inv_amount', 'dep_due_date', 'inv_paid_before'];
  v_cn_at int; v_cn_all int; v_cn_no text;
  v_tx    text[]; v_in bigint[]; v_lp bigint[]; v_hidden boolean;
  v_why   text;
begin
  for o in
    select s.tenant_id, s.entity_id, s.qu_no, s.order_no from sales_orders s
     where s.status = 'ยกเลิก' and (p_tenant is null or s.tenant_id = p_tenant)
       and not exists (select 1 from sales_order_cancels x where x.tenant_id = s.tenant_id and x.qu_no = s.qu_no)
     order by s.tenant_id, s.qu_no
  loop
    v_ref := coalesce(o.order_no, o.qu_no);
    v_why := null;
    e := null; g := null;

    -- แถว edit_log ของการยกเลิก (ล่าสุด) — สถานะ อื่น → ยกเลิก
    select * into e from edit_log el
     where el.tenant_id = o.tenant_id and el.table_name = 'sales_orders' and el.row_pk = o.qu_no
       and el.action = 'update' and el.after ->> 'status' = 'ยกเลิก'
       and el.before ->> 'status' is distinct from 'ยกเลิก'
     order by el.id desc limit 1;
    if e.id is null then v_why := 'no_edit_log'; end if;

    -- ไม่มีการแก้ออเดอร์ / แผนงวดหลังยกเลิก
    if v_why is null and exists (select 1 from edit_log el
                                   where el.tenant_id = o.tenant_id and el.table_name in ('sales_orders', 'sales_installments')
                                     and el.row_pk = o.qu_no and el.id > e.id) then
      v_why := 'edited_after';
    end if;
    -- เป็นการ update ของ fn_cancel_order จริง: เปลี่ยนแค่ status + outstanding_balance (→ 0)
    if v_why is null and (
         exists (select 1 from jsonb_object_keys(e.after) k
                  where k not in ('status', 'outstanding_balance') and e.after -> k is distinct from e.before -> k)
         or exists (select 1 from jsonb_object_keys(e.before) k where not (e.after ? k))
         or (e.after -> 'outstanding_balance') is distinct from '0'::jsonb) then
      v_why := 'not_cancel_update';
    end if;
    -- ภาพก่อนยกเลิกครบช่องที่จะคืน
    if v_why is null and not (e.before ? 'status' and e.before ? 'outstanding_balance'
                              and coalesce(e.before ->> 'status', '') <> '') then
      v_why := 'before_incomplete';
    end if;
    -- ออเดอร์ตอนนี้ = ภาพหลังยกเลิก (กันแก้แบบไม่ผ่าน trigger)
    if v_why is null then
      v_now := fn_sales_order_snapshot(o.tenant_id, o.qu_no);
      if (select jsonb_object_agg(k, v_now -> k) from unnest(v_cols) k)
         is distinct from (select jsonb_object_agg(k, e.after -> k) from unnest(v_cols) k) then
        v_why := 'changed';
      end if;
    end if;

    -- ใบลดหนี้ของการยกเลิก (ทาง B): ต้องมีใบ kind='cancel' ที่ออกในจังหวะเดียวกันพอดี 1 ใบ (ใบที่ออกใหม่แทนทีหลังไม่นับ)
    if v_why is null then
      select count(*) filter (where cn.created_at = e.created_at), count(*), min(cn.cn_no) filter (where cn.created_at = e.created_at)
        into v_cn_at, v_cn_all, v_cn_no
        from sales_credit_notes cn
       where cn.tenant_id = o.tenant_id and cn.entity_id = o.entity_id and cn.qu_no = o.qu_no and cn.kind = 'cancel';
      if v_cn_at > 1 or (v_cn_all > 0 and v_cn_at <> 1) then v_why := 'cn_mismatch'; end if;
    end if;

    -- บิลที่การยกเลิกเปลี่ยนเป็นยกเลิก (ทาง A): แถว edit_log ของ transactions ในจังหวะเดียวกัน
    if v_why is null then
      select coalesce(array_agg(distinct el.row_pk order by el.row_pk), '{}') into v_tx
        from edit_log el
       where el.tenant_id = o.tenant_id and el.table_name = 'transactions' and el.action = 'update'
         and el.created_at = e.created_at
         and el.after ->> 'status' = 'ยกเลิก' and el.before ->> 'status' is distinct from 'ยกเลิก'
         and (el.after ->> 'idempotency_key' in (v_ref, v_ref || '-balance')
              or el.row_pk in (select p.tx_id from sales_payments p
                                where p.tenant_id = o.tenant_id and p.qu_no = o.qu_no and p.tx_id is not null));
      if v_cn_no is not null and cardinality(v_tx) > 0 then v_why := 'mixed';
      elsif exists (select 1 from unnest(v_tx) i(id)
                     where not exists (select 1 from transactions t
                                        where t.tenant_id = o.tenant_id and t.tx_id = i.id and t.status = 'ยกเลิก')) then
        v_why := 'tx_changed';
      -- ทาง A: ทุกบิลของออเดอร์ต้องยกเลิกอยู่ (การยกเลิกแบบเดิมยกเลิกทุกบิล)
      elsif v_cn_no is null and exists (
              select 1 from transactions t
               where t.tenant_id = o.tenant_id and t.status <> 'ยกเลิก'
                 and (t.idempotency_key in (v_ref, v_ref || '-balance')
                      or t.tx_id in (select p.tx_id from sales_payments p
                                      where p.tenant_id = o.tenant_id and p.qu_no = o.qu_no and p.tx_id is not null))) then
        v_why := 'bill_live';
      end if;
    end if;

    -- คลัง IN ของการยกเลิก (จังหวะเดียวกันพอดี · มีแถวแบบเดียวกันจังหวะอื่น = ไม่ชัด → ไม่เติม)
    if v_why is null then
      select coalesce(array_agg(m.id order by m.id), '{}') into v_in
        from stock_moves m
       where m.tenant_id = o.tenant_id and m.entity_id = o.entity_id and m.ref_no = v_ref and m.action = 'IN'
         and m.remarks = 'คืนสต็อก: ยกเลิกออเดอร์' and m.created_at = e.created_at;
      if exists (select 1 from stock_moves m
                  where m.tenant_id = o.tenant_id and m.entity_id = o.entity_id and m.ref_no = v_ref and m.action = 'IN'
                    and m.remarks = 'คืนสต็อก: ยกเลิกออเดอร์' and m.created_at <> e.created_at) then
        v_why := 'stock_ambiguous';
      end if;
    end if;

    -- สุรา 'รับ' ของการยกเลิก + บันทึกการตัดสุราต้องถูกพลิกโดยการยกเลิก
    if v_why is null then
      select coalesce(array_agg(lp.id order by lp.id), '{}'), coalesce(bool_and(lp.excise_hidden), false)
        into v_lp, v_hidden
        from log_product lp
       where lp.tenant_id = o.tenant_id and lp.entity_id = o.entity_id and lp.ref_no = v_ref
         and lp.trans_type = 'รับ' and lp.note = 'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref and lp.created_at = e.created_at;
      select * into g from integration_log il
       where il.tenant_id = o.tenant_id and il.action = 'SELL_PRODUCT' and il.idempotency_key = v_ref;
      if exists (select 1 from log_product lp
                  where lp.tenant_id = o.tenant_id and lp.entity_id = o.entity_id and lp.ref_no = v_ref
                    and lp.trans_type = 'รับ' and lp.note = 'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref
                    and lp.created_at <> e.created_at) then
        v_why := 'liquor_ambiguous';
      elsif cardinality(v_lp) > 0 and not (g.status is not distinct from 'duplicate' and g.message is not distinct from 'reversed by cancel') then
        v_why := 'liquor_log';
      elsif cardinality(v_lp) = 0 and g.status is not distinct from 'ok' then
        v_why := 'liquor_log';
      end if;
    end if;

    if v_why is null and p_apply then
      insert into sales_order_cancels(tenant_id, entity_id, qu_no, cancelled_at, cancelled_by, order_before, order_after,
                                      cn_no, voided_tx_ids, stock_in_move_ids, log_product_ids, excise_hidden, source)
      values (o.tenant_id, o.entity_id, o.qu_no, e.created_at, e.user_id,
              (e.before - 'tenant_id') || jsonb_build_object('installments', v_now -> 'installments'),
              (e.after - 'tenant_id') || jsonb_build_object('installments', v_now -> 'installments'),
              v_cn_no, v_tx, v_in, v_lp, v_hidden, 'edit_log');
    end if;

    tenant_id := o.tenant_id; entity_id := o.entity_id; qu_no := o.qu_no;
    ok := v_why is null; reason := coalesce(v_why, 'ok');
    return next;
  end loop;
end $fn$;
revoke execute on function fn_sales_cancel_backfill(uuid, boolean) from public, anon, authenticated;
grant execute on function fn_sales_cancel_backfill(uuid, boolean) to service_role;

-- ── 7. ยกฟังก์ชันเดิม (scripts/gen-0139.mjs) ──────────────────────────────────────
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
  -- ★ 0139 (D234) — จดการยกเลิกครั้งนี้ (ฟื้นออเดอร์อ่านจาก sales_order_cancels เท่านั้น)
  v_snap jsonb; v_tx_ids text[] := '{}'; v_in_ids bigint[] := '{}'; v_lp_ids bigint[] := '{}'; v_mid bigint;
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
  v_snap := fn_sales_order_snapshot(v_tenant, p_qu_no);  -- ★ 0139: ภาพก่อนแตะอะไร (ล็อกออเดอร์แล้ว = ไม่มีใครแทรก)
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
  with u as (update transactions set status = 'ยกเลิก'
    where tenant_id = v_tenant
      and (idempotency_key in (v_ref, v_ref || '-balance')
           -- ★ D145 — บิลของทุกงวด (key ไม่ใช่ ref/-balance) ตามแถวการรับเงิน
           or tx_id in (select p.tx_id from sales_payments p
                         where p.tenant_id = v_tenant and p.qu_no = p_qu_no and p.tx_id is not null))
      and status <> 'ยกเลิก'
    returning tx_id)  -- ★ 0139: จดบิลที่การยกเลิกครั้งนี้เปลี่ยน (ไม่รวมบิลที่ยกเลิกอยู่ก่อน เช่น D230)
  select coalesce(array_agg(tx_id order by tx_id), '{}') into v_tx_ids from u;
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
      raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนที่ยังไม่ยื่น ภพ.30', to_char(v_cn_date, 'MM/YYYY');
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
                        and r.item_code = stock_moves.item_code
                        -- ★ 0139 (D234): IN ของรอบที่ฟื้นไปแล้วไม่นับ (ของถูกตัดออกไปใหม่ตอนฟื้น)
                        and not exists (select 1 from sales_order_cancels c
                                         where c.tenant_id = r.tenant_id and c.revived_at is not null
                                           and r.id = any(c.stock_in_move_ids)))
      -- ★ 0139 (D234): OUT ของการฟื้นไม่ใช่ของที่ส่งเพิ่ม — คืนเฉพาะ OUT ของการขายเดิม
      and not exists (select 1 from sales_order_cancels c
                       where c.tenant_id = stock_moves.tenant_id and stock_moves.id = any(c.revive_out_move_ids))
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
              'IN', mv.qty, v_ref, v_after, 'system', 'คืนสต็อก: ยกเลิกออเดอร์')
      returning id into v_mid;
      v_in_ids := v_in_ids || v_mid;  -- ★ 0139
      v_reversed := v_reversed + 1;
    end if;
  end loop;

  -- 3) คืนสต็อกผลิตสุรา ถ้าเคยตัด
  if exists (select 1 from integration_log
             where tenant_id = v_tenant and action='SELL_PRODUCT'
               and idempotency_key = v_ref and status='ok') then
    with ins as (insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)
    select v_tenant, v_order.entity_id, v_today, 'รับ',   -- ★ 0114 R3: เดิม current_date (UTC)
           li->>'product_id', (li->>'amount')::numeric,
           'คืนสต็อก: ยกเลิกออเดอร์ ' || v_ref, v_ref
    from integration_log, jsonb_array_elements(payload) li
    where tenant_id = v_tenant and action='SELL_PRODUCT'
      and idempotency_key = v_ref and status='ok'
    returning id)  -- ★ 0139: จดแถวคืนสุราของการยกเลิกครั้งนี้ (ฟื้นลบตาม id นี้ · Q4)
    select coalesce(array_agg(id order by id), '{}') into v_lp_ids from ins;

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

  -- ★ 0139 (D234): จดการยกเลิกครั้งนี้ (ภาพก่อน/หลัง + ทุกแถวที่สร้าง/เปลี่ยน) — ฟื้นอ่านจากที่นี่เท่านั้น
  insert into sales_order_cancels(tenant_id, entity_id, qu_no, cancelled_at, cancelled_by, order_before, order_after,
                                  cn_no, voided_tx_ids, stock_in_move_ids, log_product_ids, excise_hidden, source)
  values (v_tenant, p_entity, p_qu_no, now(), auth.uid(), v_snap, fn_sales_order_snapshot(v_tenant, p_qu_no),
          v_cn_no, v_tx_ids, v_in_ids, v_lp_ids, coalesce(v_hide, false), 'cancel');

  return jsonb_build_object(
    'ok', true, 'reversed_stock', v_reversed, 'cn_no', v_cn_no,
    'excise_hidden', v_hide,
    'excise_locked_months', coalesce(to_jsonb(v_locked), '[]'::jsonb));
end $$;
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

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
  -- ★ 0139 (D234): 'revive' = ฟื้นออเดอร์ที่ยกเลิกผิด — ยกเลิกใบยกเลิกทั้งออเดอร์ (สต็อกไม่ขยับในตัวกลาง · ตัวฟื้นตัดคลัง/สุราเอง)
  if p_mode = 'revive' and v_cn.kind <> 'cancel' then
    raise exception 'ฟื้นออเดอร์ได้เฉพาะใบลดหนี้จากการยกเลิกทั้งออเดอร์';
  end if;
  if p_mode not in ('void', 'replace', 'revive') then raise exception 'p_mode ไม่ถูกต้อง: %', p_mode; end if;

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
    -- ★ 0139 (D234) — ประวัติการยกเลิกมี FK ไปออเดอร์ → ต้องมาก่อน sales_orders (และ entities)
    'sales_order_cancels','sales_credit_notes','sales_payments','sales_installments','sales_order_items','sales_orders','warehouse_stock','stock_moves','sale_menu',
    -- ★ D96 — บาร์/POS · ลูกก่อนแม่:
    --   sale_item→sale · fav→customer,menu · recipe→menu,item · menu→category,customer
    --   receive/move→item · sale→customer
    -- ★ D129 — ห้องทดลอง: บรรทัด → รายการ → สูตร/หมวด (ลูกก่อนแม่ · หมวด FK ไป entities)
    'bar_lab_use_line','bar_lab_use','bar_lab_recipe','bar_lab_category',
    -- ★ D130 — ของทำเอง: บรรทัดล็อต → ล็อต → วัตถุดิบในสูตร → ของทำเอง (ทั้งหมดก่อน bar_item)
    'bar_prep_batch_line','bar_prep_batch','bar_prep_input','bar_prep',
    -- ★ 0132 (D224) — ใบกำกับเต็มรูปมี FK ไป bar_sale + contacts + entities → ต้องมาก่อนทั้งสาม
    -- ★ 0134 (D228) — ใบลดหนี้มี FK ไป bar_tax_invoice + contacts + entities → ต้องมาก่อนทั้งสาม
    'bar_sale_item','bar_credit_note','bar_tax_invoice','bar_sale','bar_post','bar_move','bar_receive',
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
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;
grant execute on function fn_mig_truncate(uuid) to service_role;

-- ── 6. เติมย้อนหลังครั้งเดียว + รายงานต่อ tenant (เติม / ไม่เติม + เหตุ) ──────────────
do $bf$
declare r record;
begin
  for r in
    select b.tenant_id, count(*) filter (where b.ok) as n_ok, count(*) filter (where not b.ok) as n_no,
           string_agg(case when not b.ok then b.reason end, ',' order by b.reason) as why
      from fn_sales_cancel_backfill(null, true) b
     group by b.tenant_id
     order by b.tenant_id
  loop
    raise notice 'D234 backfill tenant %: เติม % · ไม่เติม % (%)', r.tenant_id, r.n_ok, r.n_no, coalesce(r.why, '-');
  end loop;
end $bf$;

notify pgrst, 'reload schema';

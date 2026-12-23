-- ============================================================================
-- 0134 บาร์ — ใบลดหนี้ / เปลี่ยนใบกำกับภาษีเต็มรูป ในเดือนที่ยื่น ภพ.30 แล้ว (D228)
--
-- 🔧 สร้างด้วย `node scripts/gen-0134.mjs` (ส่วนนี้มาจาก scripts/gen/0134-header.sql
--    ส่วนที่ยกฟังก์ชันเดิมต่อท้ายจากสคริปต์ — ห้ามแก้ไฟล์ migration มือ)
-- แผน: docs/plans/BAR_CN_PLAN.md (อนุมัติ 2026-12-23 · เจ้าของใช้คำตอบที่เสนอ Q1–Q9)
--
-- ทำอะไร
--   ค. fn_bar_unpost_day — เดือนที่ยื่น ภพ.30 แล้ว (tax_filings kind='vat' ยังไม่ reopen) ถอนไม่ได้
--      🔴 บั๊กจริงบน main: เดิมถอนได้ แถวรายรับกลายเป็น 'ยกเลิก' = ภาษีขายของงวดที่ยื่นหายย้อนหลังเงียบ ๆ
--   ข. ตาราง bar_credit_note + เลขชุด bar_cn + RPC ออก/ยกเลิกใบลดหนี้
--      ลงบัญชีทันทีเป็นแถว 'ลดหนี้ขาย' (source='bar' — ล็อกจากฝั่งบัญชีด้วย trg_bar_tx_guard เดิม)
--      แถวรายรับเดิมของวันขาย + ใบเต็มรูปเดิมไม่ถูกแตะ
--   ก. fn_bar_replace_tax_invoice — ใบเขียนผิด ยอดเท่าเดิม บนวันที่ลงบัญชีแล้ว (ป.86/2542 ข้อ 25)
--      แก้แถวบัญชีที่ล็อกไว้เฉพาะคู่ค้า/เลขใบ · ตรวจซ้ำหลัง update ว่ายอด/VAT/วันที่ไม่ขยับ
--   ด่านใบลดหนี้ปกติบนบิล: fn_bar_void_sale · fn_bar_edit_sale (ย้ายวัน) · fn_bar_void_tax_invoice
--   bar_move.reason เติม 'คืนสินค้า'
--
-- 🚨 ไม่แตะ trg_bar_tx_guard (งานล็อก source อื่น 0135 ทำคู่ขนาน) — RPC definer ของบาร์ข้ามล็อกด้วยกลไกเดิม
--    (current_user ไม่ใช่ authenticated/anon) แบบเดียวกับ fn_bar_post_day/fn_bar_unpost_day
-- 🚨 ฝาแฝด TS: lib/bar/creditNote.ts (golden B32) — creditNote.test.ts อ่านไฟล์นี้มาเทียบข้อความ/เงื่อนไข
--    สูตรยอด = lib/shared/creditNote (partialTotals ตัวเดียวกับแอปขาย D160) — RPC ตรวจแค่ขอบเขต
-- ============================================================================

-- ── 1. ตาราง ─────────────────────────────────────────────────────────────────
create table bar_credit_note (
  -- 🚨 ไม่ cascade (แบบ bar_tax_invoice / tax_filings) — ลบลูกค้าทั้งเจ้าผ่าน fn_mig_truncate เท่านั้น
  tenant_id      uuid not null references tenants(id),
  entity_id      text not null,
  id             bigserial,
  cn_no          text not null,                    -- เลขใบลดหนี้ (ชุด bar_cn)
  tax_no         text not null,                    -- ใบกำกับเต็มรูปที่อ้าง (ม.86/10(4))
  sale_no        text not null,
  cn_date        date not null,                    -- = วันลงบัญชี/เดือนภาษีของใบลดหนี้ (Q1)
  kind           text not null check (kind in ('full', 'return', 'discount')),
  reason         text not null check (reason in ('return', 'refund_advance', 'price_error', 'other')),
  detail         text not null default '',
  reason_text    text not null,                    -- ข้อความเหตุบนใบ (ม.86/10(6)) ประกอบที่ lib/shared/creditNote
  -- ผู้ซื้อ + ใบเดิม — แช่ ณ ตอนออก (ใบพิมพ์ซ้ำไม่เปลี่ยนตามลูกค้า/คู่ค้าที่แก้ทีหลัง · D66/D75)
  buyer_name     text not null,
  buyer_address  text not null,
  buyer_tax_id   text not null,
  buyer_branch   text not null default '',
  contact_id     text not null,
  ref_date       date not null,                    -- วันที่ใบกำกับเดิม
  ref_base       numeric(14,2) not null,           -- มูลค่าตามใบกำกับเดิม (ม.86/10(5))
  ref_vat        numeric(14,2) not null,
  original_value numeric(14,2) not null,           -- มูลค่าที่ยังลดได้ก่อนใบนี้ (ก่อน VAT)
  correct_value  numeric(14,2) not null,           -- มูลค่าที่ถูกต้อง
  diff_value     numeric(14,2) not null,           -- ผลต่าง (ก่อน VAT)
  vat_amount     numeric(14,2) not null,
  total_amount   numeric(14,2) not null,
  items          jsonb not null default '[]'::jsonb,   -- [{id: line_no, name, qty, price}] (kind='return')
  restocked      boolean not null default false,
  refund_account text not null,                    -- Q4 คืนเงินตอนออกเสมอ (ไม่มีค้างจ่าย)
  tx_id          text not null,                    -- แถว 'ลดหนี้ขาย' ในบัญชี
  status         text not null default 'ปกติ' check (status in ('ปกติ', 'ยกเลิก')),
  created_at     timestamptz not null default now(),
  created_by     uuid,
  voided_at      timestamptz,
  voided_by      uuid,
  void_reason    text,
  primary key (tenant_id, entity_id, id),
  foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id),
  foreign key (tenant_id, entity_id, tax_no) references bar_tax_invoice (tenant_id, entity_id, tax_no),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, contact_id),
  constraint bar_credit_note_amount_check check (diff_value > 0 and vat_amount >= 0 and diff_value + vat_amount = total_amount),
  constraint bar_credit_note_void_pair check ((status = 'ยกเลิก') = (voided_at is not null))
);
create unique index bar_credit_note_no on bar_credit_note (tenant_id, entity_id, cn_no);  -- รวมใบที่ยกเลิก (D180)
create index bar_credit_note_tax on bar_credit_note (tenant_id, entity_id, tax_no);

-- RLS: ยก bar_tax_invoice_sel (0132) คำต่อคำ · ไม่มี policy เขียน (เขียนผ่าน RPC definer เท่านั้น)
alter table bar_credit_note enable row level security;
create policy bar_credit_note_sel on bar_credit_note for select
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

-- D118 — grant ในไฟล์เดียวกับ create table (CRUD ให้ authenticated — RLS คุมจริง · ไม่มี policy เขียน = เขียนตรงไม่ได้)
grant select, insert, update, delete on table public.bar_credit_note to authenticated, service_role;
grant usage, select on sequence public.bar_credit_note_id_seq to authenticated, service_role;

-- ── 2. bar_move.reason เติม 'คืนสินค้า' (ยกรายการเดิมจาก 0092 ครบ) ────────────────────
alter table bar_move drop constraint if exists bar_move_reason_check;
alter table bar_move add constraint bar_move_reason_check
  check (reason in ('รับเข้า','ขาย','ยกเลิกบิล','แก้บิล','ปรับยอด','เสียหาย','ชิม/เทสต์','ห้องทดลอง','ทำของ','คืนสินค้า'));

-- ── 3. ออกใบลดหนี้ ───────────────────────────────────────────────────────────
-- p_cn: {kind, reason, detail, reason_text, date, refund_account, restock, pre, vat, total, items:[{id, qty}]}
--   ยอด pre/vat/total คิดที่ lib (barCnTotals → partialTotals) — ที่นี่ตรวจขอบเขต + ความสอดคล้องเท่านั้น
create or replace function fn_bar_credit_note(p_entity text, p_tax_no text, p_cn jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  -- Q8 ✅ หัวหน้าบาร์ + เจ้าของ (bar.config) — ลดภาษีขาย + คืนเงิน
  v_tenant  uuid := bar_guard(p_entity, 'bar.config');
  v_today   date := (now() at time zone 'Asia/Bangkok')::date;
  v_inv     bar_tax_invoice%rowtype;
  v_sale    bar_sale%rowtype;
  v_post    bar_post%rowtype;
  v_kind    text := p_cn->>'kind';
  v_reason  text := p_cn->>'reason';
  v_detail  text := coalesce(btrim(p_cn->>'detail'), '');
  v_date    date;
  v_acc     text := nullif(btrim(coalesce(p_cn->>'refund_account', '')), '');
  v_pre     numeric; v_vat numeric; v_total numeric;
  v_rem_pre numeric; v_rem_vat numeric;
  v_items   jsonb := '[]'::jsonb;
  it        jsonb;
  v_line    record;
  v_done    numeric;
  v_qty     numeric;
  v_restock boolean;
  v_no      text;
  v_tx      text;
  v_cat     text;
  v_rec     record;
begin
  if not coalesce((select is_vat from entities where tenant_id = v_tenant and entity_id = p_entity), false) then
    raise exception 'กิจการนี้ไม่ได้จดทะเบียน VAT — ออกใบลดหนี้ไม่ได้';
  end if;

  select * into v_inv from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = p_tax_no for update;
  if not found then raise exception 'ไม่พบใบกำกับภาษีเลขที่ %', p_tax_no; end if;
  if v_inv.status <> 'ปกติ' then raise exception 'ใบกำกับภาษีเลขที่ % ถูกยกเลิกแล้ว — ออกใบลดหนี้ไม่ได้', p_tax_no; end if;

  -- ใบต้องอยู่ในบัญชีแล้ว (วันยังไม่ลง = ยกเลิกใบ/บิลแบบเดิม · barCnMode 'void')
  select * into v_post from bar_post
   where tenant_id = v_tenant and entity_id = p_entity and post_date = v_inv.issue_date and status = 'ปกติ';
  if not found then
    raise exception 'ยอดวันที่ % ยังไม่ลงบัญชี — ใบกำกับภาษียังไม่อยู่ในบัญชี ให้ยกเลิกใบกำกับภาษี/บิลแบบเดิมแทนการออกใบลดหนี้',
      to_char(v_inv.issue_date, 'DD/MM/YYYY');
  end if;

  select * into v_sale from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = v_inv.sale_no for update;

  if v_kind is null or v_kind <> all (array['full', 'return', 'discount']) then
    raise exception 'เลือกว่าลดทั้งใบ คืนบางรายการ หรือลดราคา';
  end if;
  if v_reason is null or v_reason <> all (array['return', 'refund_advance', 'price_error', 'other']) then
    raise exception 'เลือกเหตุที่ออกใบลดหนี้';
  end if;
  if v_reason = 'other' and v_detail = '' then raise exception 'เหตุอื่น — พิมพ์อธิบายสั้น ๆ ว่าลดหนี้เพราะอะไร'; end if;
  v_date := coalesce(nullif(p_cn->>'date', '')::date, v_today);
  if v_date > v_today then raise exception 'วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต'; end if;
  if v_date < v_inv.issue_date then
    raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', to_char(v_inv.issue_date, 'YYYY-MM-DD');
  end if;
  -- Q4 ✅ คืนเงินตอนออกเสมอ — แถวบาร์ล็อกจากฝั่งบัญชี (ค้างจ่ายแล้วกดชำระไม่ได้)
  if v_acc is null then raise exception 'เลือกบัญชีที่คืนเงินให้ลูกค้า'; end if;
  if not exists (select 1 from bank_accounts b where b.tenant_id = v_tenant and b.account_name = v_acc) then
    raise exception 'ไม่พบบัญชี % ที่ใช้คืนเงิน', v_acc;
  end if;

  -- ★ ยอดที่ยังลดได้ = ใบเดิม − ใบลดหนี้ปกติที่ออกแล้ว (ฝาแฝด partialRemaining ใน lib/shared/creditNote)
  select round(v_inv.base - coalesce(sum(c.diff_value), 0), 2), round(v_inv.vat - coalesce(sum(c.vat_amount), 0), 2)
    into v_rem_pre, v_rem_vat
    from bar_credit_note c
   where c.tenant_id = v_tenant and c.entity_id = p_entity and c.tax_no = p_tax_no and c.status = 'ปกติ';

  v_pre   := round((p_cn->>'pre')::numeric, 2);
  v_vat   := round((p_cn->>'vat')::numeric, 2);
  v_total := round((p_cn->>'total')::numeric, 2);
  if v_pre is null or v_pre <= 0 or v_vat is null or v_vat < 0 then
    raise exception 'ยอดใบลดหนี้ไม่ถูกต้อง';
  end if;
  if round(v_pre + v_vat, 2) <> v_total then
    raise exception 'ยอดใบลดหนี้ไม่สอดคล้องกัน (ก่อน VAT + VAT ต้องเท่ายอดรวม)';
  end if;
  if v_pre > v_rem_pre + 0.005 or v_vat > v_rem_vat + 0.005 then
    raise exception 'ลดได้ไม่เกินยอดที่เหลือ (ก่อน VAT % · VAT %)', v_rem_pre, v_rem_vat;
  end if;
  -- ลดทั้งใบ = ปิดยอดที่เหลือพอดี (lib ใช้ยอดคงเหลือตรง ๆ ไม่ถอดใหม่)
  if v_kind = 'full' and (v_pre <> v_rem_pre or v_vat <> v_rem_vat) then
    raise exception 'ลดทั้งใบต้องเท่ายอดที่เหลือพอดี (ก่อน VAT % · VAT %)', v_rem_pre, v_rem_vat;
  end if;

  -- รายการที่คืน: บรรทัดของบิลนี้ · ไม่ยกเลิก · ไม่ซ้ำ · ไม่เกินที่ขาย − ที่คืนแล้ว (ใบลดหนี้ปกติ)
  if v_kind = 'return' then
    if jsonb_array_length(coalesce(p_cn->'items', '[]'::jsonb)) = 0 then raise exception 'เลือกรายการที่ลูกค้าคืน'; end if;
    if (select count(*) from jsonb_array_elements(p_cn->'items'))
       <> (select count(distinct x->>'id') from jsonb_array_elements(p_cn->'items') x) then
      raise exception 'รายการที่คืนซ้ำกัน — รวมเป็นบรรทัดเดียว';
    end if;
    for it in select value from jsonb_array_elements(p_cn->'items') loop
      v_qty := (it->>'qty')::numeric;
      select si.line_no, si.menu_name, si.qty, si.amount into v_line from bar_sale_item si
       where si.tenant_id = v_tenant and si.entity_id = p_entity and si.sale_no = v_inv.sale_no
         and si.line_no = (it->>'id')::int and si.voided_at is null;
      if not found then raise exception 'ไม่พบรายการ % ในบิลนี้', it->>'id'; end if;
      select coalesce(sum((x->>'qty')::numeric), 0) into v_done
        from bar_credit_note c, jsonb_array_elements(c.items) x
       where c.tenant_id = v_tenant and c.entity_id = p_entity and c.tax_no = p_tax_no and c.status = 'ปกติ'
         and (x->>'id')::int = v_line.line_no;
      if v_qty is null or v_qty <= 0 or v_done + v_qty > v_line.qty + 0.000001 then
        raise exception '%: คืนได้ไม่เกิน %', v_line.menu_name, v_line.qty - v_done;
      end if;
      v_items := v_items || jsonb_build_object('id', v_line.line_no, 'name', v_line.menu_name, 'qty', v_qty,
                                               'price', round(v_line.amount / nullif(v_line.qty, 0), 4));
    end loop;
  end if;

  -- หมวดของแถวใบเต็มรูปในบัญชี (ผู้ใช้อาจแก้หมวดไว้ · D224 ปุ่มแก้หมวด) — ไม่มีใช้ค่าปริยายของบาร์
  select t.category into v_cat
    from jsonb_array_elements(coalesce(v_post.totals->'full', '[]'::jsonb)) e
    join transactions t on t.tenant_id = v_tenant and t.tx_id = e->>'tx_id'
   where e->>'tax_no' = p_tax_no
   limit 1;

  v_no := fn_next_doc_no('bar_cn', p_entity, v_date);
  v_tx := next_tx_id();
  insert into transactions(
    tenant_id, tx_id, transaction_date, type, account_name, category, contact_name, contact_id,
    description, base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount,
    net_amount, tax_invoice_no, tax_invoice_date, status, entity_id, idempotency_key, source
  ) values (
    v_tenant, v_tx, v_date, 'ลดหนี้ขาย', v_acc, coalesce(v_cat, 'รายได้บาร์'), v_inv.buyer_name, v_inv.contact_id,
    'ใบลดหนี้ ' || v_no || ' (' || case v_kind when 'full' then 'ลดทั้งใบ' when 'return' then 'คืนสินค้า' else 'ลดราคา' end
      || ') อ้างใบกำกับภาษี ' || p_tax_no || ' (บิล ' || v_inv.sale_no || ')',
    v_pre, 0, v_pre, v_vat, 0, 0, v_total, v_no, v_date, 'ปกติ', p_entity, 'BCN:' || v_no, 'bar'
  );

  v_restock := v_kind = 'return' and coalesce((p_cn->>'restock')::boolean, false);
  insert into bar_credit_note (tenant_id, entity_id, cn_no, tax_no, sale_no, cn_date, kind, reason, detail, reason_text,
                               buyer_name, buyer_address, buyer_tax_id, buyer_branch, contact_id,
                               ref_date, ref_base, ref_vat, original_value, correct_value, diff_value, vat_amount, total_amount,
                               items, restocked, refund_account, tx_id, created_by)
  values (v_tenant, p_entity, v_no, p_tax_no, v_inv.sale_no, v_date, v_kind, v_reason, v_detail,
          coalesce(nullif(btrim(p_cn->>'reason_text'), ''), v_reason),
          v_inv.buyer_name, v_inv.buyer_address, v_inv.buyer_tax_id, v_inv.buyer_branch, v_inv.contact_id,
          v_inv.issue_date, v_inv.base, v_inv.vat, v_rem_pre, round(v_rem_pre - v_pre, 2), v_pre, v_vat, v_total,
          v_items, v_restock, v_acc, v_tx, auth.uid());

  -- ── คืนเข้าสต็อก (Q9 · ค่าตั้งต้นไม่คืน) — กลับทิศที่บรรทัดนั้นตัดไปจริงตามสัดส่วน คืน/ขาย ──
  --   บรรทัดตั้งแต่ 0090 มีร่องรอยรายบรรทัด (bar_move.ref_line) · ก่อนนั้นคิดจากสูตรแบบ fn_bar_void_sale
  if v_restock then
    for it in select value from jsonb_array_elements(v_items) loop
      select si.line_no, si.qty, si.menu_id, si.moves_linked into v_line from bar_sale_item si
       where si.tenant_id = v_tenant and si.entity_id = p_entity and si.sale_no = v_inv.sale_no
         and si.line_no = (it->>'id')::int;
      if v_line.moves_linked then
        for v_rec in
          select m.item_id, -sum(m.delta) as amt from bar_move m
           where m.tenant_id = v_tenant and m.entity_id = p_entity and m.ref_no = v_inv.sale_no
             and m.ref_line = v_line.line_no and m.reason = 'ขาย'
           group by m.item_id
        loop
          if v_rec.amt <> 0 then
            perform bar_apply_move(v_tenant, p_entity, v_rec.item_id,
                                   round(v_rec.amt * (it->>'qty')::numeric / v_line.qty, 4),
                                   'คืนสินค้า', v_no, 'คืนสินค้า ใบลดหนี้ ' || v_no || ' (บิล ' || v_inv.sale_no || ')');
          end if;
        end loop;
      else
        for v_rec in
          select r.item_id, r.qty * (it->>'qty')::numeric as amt from bar_recipe r
           where r.tenant_id = v_tenant and r.entity_id = p_entity and r.menu_id = v_line.menu_id
        loop
          perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.amt,
                                 'คืนสินค้า', v_no, 'คืนสินค้า ใบลดหนี้ ' || v_no || ' (บิล ' || v_inv.sale_no || ')');
        end loop;
      end if;
    end loop;
  end if;

  -- Q7 ✅ ยอดสะสมลูกค้าบาร์หักยอดใบลดหนี้ (ไม่หักจำนวนครั้ง)
  if v_sale.customer_id is not null then
    update bar_customer set spend_total = greatest(0, spend_total - v_total)
     where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_sale.customer_id;
  end if;

  return jsonb_build_object('ok', true, 'cn_no', v_no, 'tx_id', v_tx);
end $fn$;
revoke execute on function fn_bar_credit_note(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_bar_credit_note(text, text, jsonb) to authenticated;

-- ── 4. ยกเลิกใบลดหนี้ — ไม่ลบแถว (เลขไม่กลับมาใช้ซ้ำ · D180) ─────────────────────────
create or replace function fn_bar_void_credit_note(p_entity text, p_cn_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_cn     bar_credit_note%rowtype;
  v_cust   text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_rec    record;
begin
  if v_reason is null then raise exception 'ต้องระบุเหตุผลที่ยกเลิกใบลดหนี้'; end if;
  select * into v_cn from bar_credit_note
   where tenant_id = v_tenant and entity_id = p_entity and cn_no = p_cn_no for update;
  if not found then raise exception 'ไม่พบใบลดหนี้เลขที่ %', p_cn_no; end if;
  if v_cn.status <> 'ปกติ' then raise exception 'ใบลดหนี้เลขที่ % ถูกยกเลิกไปแล้ว', p_cn_no; end if;
  -- 🚨 เดือนของใบลดหนี้ยื่น ภพ.30 แล้ว = ห้าม (ภาษีขายของงวดที่ยื่นจะเปลี่ยนย้อนหลัง)
  if exists (select 1 from tax_filings f
              where f.tenant_id = v_tenant and f.entity_id = p_entity and f.kind = 'vat'
                and f.period = to_char(v_cn.cn_date, 'YYYY-MM') and f.reopened_at is null) then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ยกเลิกใบลดหนี้ไม่ได้ (ภาษีของงวดที่ยื่นไปแล้วจะเปลี่ยน)',
      to_char(v_cn.cn_date, 'MM/YYYY');
  end if;

  update transactions set status = 'ยกเลิก'
   where tenant_id = v_tenant and tx_id = v_cn.tx_id and status = 'ปกติ';

  -- กลับสต็อกที่เคยรับคืน (ref_no = เลขใบลดหนี้)
  for v_rec in
    select m.item_id, sum(m.delta) as amt from bar_move m
     where m.tenant_id = v_tenant and m.entity_id = p_entity and m.ref_no = p_cn_no and m.reason = 'คืนสินค้า'
     group by m.item_id
  loop
    if v_rec.amt <> 0 then
      perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, -v_rec.amt,
                             'คืนสินค้า', p_cn_no, 'ยกเลิกใบลดหนี้ ' || p_cn_no || ' — ' || v_reason);
    end if;
  end loop;

  select customer_id into v_cust from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = v_cn.sale_no;
  if v_cust is not null then
    update bar_customer set spend_total = spend_total + v_cn.total_amount
     where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_cust;
  end if;

  update bar_credit_note
     set status = 'ยกเลิก', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where tenant_id = v_tenant and entity_id = p_entity and id = v_cn.id;

  return jsonb_build_object('ok', true, 'cn_no', p_cn_no, 'tx_id', v_cn.tx_id);
end $fn$;
revoke execute on function fn_bar_void_credit_note(text, text, text) from public, anon, authenticated;
grant execute on function fn_bar_void_credit_note(text, text, text) to authenticated;

-- ── 5. เปลี่ยนใบกำกับภาษีเต็มรูปบนวันที่ลงบัญชีแล้ว (ยอดเท่าเดิม · Q2) ──────────────────
-- ใบเขียนผิด (ชื่อ/ที่อยู่/เลขภาษี/สาขาผู้ซื้อ) ≠ เหตุออกใบลดหนี้ → ยกเลิกใบเดิม + ออกใบใหม่ลงวันเดิม (ป.86/2542 ข้อ 25)
-- ★ ทางของบาร์เท่านั้น: แถวบัญชีที่ล็อกไว้ถูกแก้ **เฉพาะ** contact_id / contact_name / tax_invoice_no
--   แล้วตรวจซ้ำว่ายอด/VAT/วันที่/สถานะ/บัญชีไม่ขยับ (ไม่ตรง = ล้มทั้งรายการ) · edit_log จดผ่าน audit_transactions
-- 🚨 p_buyer เป็น whitelist {name,address,tax_id,branch} — ส่งคีย์อื่น (ยอด/วันที่ ฯลฯ) = ปฏิเสธ
create or replace function fn_bar_replace_tax_invoice(
  p_entity text, p_tax_no text, p_buyer jsonb, p_reason text, p_save_customer boolean default true
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant  uuid := bar_guard(p_entity, 'bar.config');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old     bar_tax_invoice%rowtype;
  v_new     bar_tax_invoice%rowtype;
  v_post    bar_post%rowtype;
  v_key     text;
  v_cn      text;
  v_tx      text;
  v_contact text;
  v_res     jsonb;
  v_before  transactions%rowtype;
  v_after   transactions%rowtype;
begin
  if p_buyer is null or jsonb_typeof(p_buyer) <> 'object' then raise exception 'ข้อมูลผู้ซื้อไม่ถูกต้อง'; end if;
  for v_key in select jsonb_object_keys(p_buyer) loop
    if v_key <> all (array['name', 'address', 'tax_id', 'branch']) then
      raise exception 'เปลี่ยนใบกำกับภาษีแก้ได้เฉพาะข้อมูลผู้ซื้อ — ช่อง "%" แก้ทางนี้ไม่ได้ (ยอด/วันที่ห้ามขยับ)', v_key;
    end if;
  end loop;
  if v_reason is null then raise exception 'ต้องระบุเหตุผลที่เปลี่ยนใบกำกับภาษี'; end if;

  select * into v_old from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = p_tax_no for update;
  if not found then raise exception 'ไม่พบใบกำกับภาษีเลขที่ %', p_tax_no; end if;
  if v_old.status <> 'ปกติ' then raise exception 'ใบกำกับภาษีเลขที่ % ถูกยกเลิกไปแล้ว', p_tax_no; end if;

  select string_agg(cn_no, ', ' order by cn_no) into v_cn from bar_credit_note
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = p_tax_no and status = 'ปกติ';
  if v_cn is not null then
    raise exception 'บิลนี้มีใบลดหนี้เลขที่ % — ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน', v_cn;
  end if;

  select * into v_post from bar_post
   where tenant_id = v_tenant and entity_id = p_entity and post_date = v_old.issue_date and status = 'ปกติ' for update;
  if not found then
    raise exception 'ยอดวันที่ % ยังไม่ลงบัญชี — ใช้ปุ่ม ยกเลิกใบกำกับภาษี แล้วออกใบใหม่ได้เลย', to_char(v_old.issue_date, 'DD/MM/YYYY');
  end if;
  select e->>'tx_id' into v_tx
    from jsonb_array_elements(coalesce(v_post.totals->'full', '[]'::jsonb)) e
   where e->>'tax_no' = p_tax_no limit 1;
  select * into v_before from transactions where tenant_id = v_tenant and tx_id = v_tx for update;
  if not found or v_before.status <> 'ปกติ' or v_before.tax_invoice_no is distinct from p_tax_no then
    raise exception 'ไม่พบแถวบัญชีของใบกำกับภาษี % ในการลงบัญชีวันที่ % — ถอนแล้วลงบัญชีวันนั้นใหม่ก่อน',
      p_tax_no, to_char(v_old.issue_date, 'DD/MM/YYYY');
  end if;

  update bar_tax_invoice
     set status = 'ยกเลิก', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where tenant_id = v_tenant and entity_id = p_entity and id = v_old.id;

  -- ★ ออกใบใหม่ด้วย fn_bar_issue_tax_invoice ตัวเดิม (กติกาผู้ซื้อ/คู่ค้า/ลูกค้า/เลขชุด/"ออกแทน" มีที่เดียว · B31)
  --   ด่าน "วันลงบัญชีแล้ว" ของตัวเดิมมีไว้กันบิลย้ายออกจากแถวรวมรายวัน (VAT นับซ้ำ) — กรณีนี้ใบเดิมมีแถวของตัวเองอยู่แล้ว
  --   ไม่มีบิลย้ายเข้า/ออกแถวรวม ⇒ ปิดแถว bar_post ชั่วคราว **ในทรานแซกชันเดียวกัน** แล้วเปิดคืนทันที (ล้มกลางทาง = ย้อนทั้งหมด)
  update bar_post set status = 'ยกเลิก' where tenant_id = v_tenant and entity_id = p_entity and id = v_post.id;
  v_res := fn_bar_issue_tax_invoice(p_entity, v_old.sale_no, p_buyer, p_save_customer);
  update bar_post set status = 'ปกติ' where tenant_id = v_tenant and entity_id = p_entity and id = v_post.id;

  select * into v_new from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = v_res->>'tax_no';
  if v_new.gross <> v_old.gross or v_new.base <> v_old.base or v_new.vat <> v_old.vat or v_new.issue_date <> v_old.issue_date then
    raise exception 'ยอดของใบใหม่ไม่เท่าใบเดิม (% → %) — ยกเลิกทั้งรายการ', v_old.gross, v_new.gross;
  end if;
  v_contact := v_new.contact_id;

  update transactions
     set contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no
   where tenant_id = v_tenant and tx_id = v_tx;

  -- 🚨 ตรวจซ้ำ: นอกจากคู่ค้า/เลขใบ ห้ามมีช่องไหนในแถวบัญชีขยับ
  select * into v_after from transactions where tenant_id = v_tenant and tx_id = v_tx;
  if (v_after.status, v_after.transaction_date, v_after.type, v_after.entity_id, v_after.account_name,
      v_after.base_amount, v_after.discount, v_after.amount_after_discount, v_after.vat_amount,
      v_after.wht_rate, v_after.wht_amount, v_after.wht_base, v_after.net_amount,
      v_after.tax_invoice_date, v_after.ap_ar_status, v_after.source)
     is distinct from
     (v_before.status, v_before.transaction_date, v_before.type, v_before.entity_id, v_before.account_name,
      v_before.base_amount, v_before.discount, v_before.amount_after_discount, v_before.vat_amount,
      v_before.wht_rate, v_before.wht_amount, v_before.wht_base, v_before.net_amount,
      v_before.tax_invoice_date, v_before.ap_ar_status, v_before.source) then
    raise exception 'แถวบัญชี % มีช่องอื่นนอกจากคู่ค้า/เลขใบเปลี่ยน — ยกเลิกทั้งรายการ', v_tx;
  end if;

  -- bar_post.totals->'full' ชี้เลขใบใหม่ (ใบพิมพ์/แดชบอร์ดอ่านจากที่นี่)
  update bar_post
     set totals = jsonb_set(totals, '{full}', (
           select jsonb_agg(case when e->>'tax_no' = p_tax_no
                                 then e || jsonb_build_object('tax_no', v_new.tax_no, 'replaced', p_tax_no)
                                 else e end)
             from jsonb_array_elements(totals->'full') e))
   where tenant_id = v_tenant and entity_id = p_entity and id = v_post.id;

  return jsonb_build_object('ok', true, 'tax_no', v_new.tax_no, 'replaced', p_tax_no, 'tx_id', v_tx,
                            'contact_id', v_contact, 'created_contact', v_res->'created_contact',
                            'customer_id', v_res->'customer_id');
end $fn$;
revoke execute on function fn_bar_replace_tax_invoice(text, text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function fn_bar_replace_tax_invoice(text, text, jsonb, text, boolean) to authenticated;

-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0134)
--   fn_bar_unpost_day       ← 20260912000065_bar_rpc.sql
--   fn_doc_types            ← 20261222000132_bar_tax_invoice.sql
--   fn_doc_default          ← 20261222000132_bar_tax_invoice.sql
--   fn_doc_nos              ← 20261222000132_bar_tax_invoice.sql
--   fn_bar_void_sale        ← 20261222000132_bar_tax_invoice.sql
--   fn_bar_edit_sale        ← 20261222000132_bar_tax_invoice.sql
--   fn_bar_void_tax_invoice ← 20261222000132_bar_tax_invoice.sql
--   fn_mig_truncate         ← 20261222000132_bar_tax_invoice.sql
-- ============================================================================

-- ── 6. ส่วน ค — ถอนการลงบัญชีในเดือนที่ยื่น ภพ.30 แล้ว ─────────────────────────────
create or replace function fn_bar_unpost_day(p_entity text, p_date date)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_post bar_post%rowtype;
  v_n int;
begin
  select * into v_post from bar_post
   where tenant_id = v_tenant and entity_id = p_entity
     and post_date = p_date and status = 'ปกติ' for update;
  if not found then
    raise exception 'วันที่ % ยังไม่ได้ลงบัญชี ไม่มีอะไรให้ถอน', to_char(p_date, 'DD/MM/YYYY');
  end if;

  -- ★ 0134 (D228 ส่วน ค): เดือนที่ยื่น ภพ.30 แล้ว ถอนไม่ได้
  --   🔴 เดิมถอนได้ → แถวรายรับของวันนั้นเป็น 'ยกเลิก' = ภาษีขายของงวดที่ยื่นไปแล้วหายย้อนหลังเงียบ ๆ (แบบ D159 ฝั่งขาย)
  --   ทางหนีเดิมยังอยู่: ถอนการบันทึกยื่น (reopened_at) ที่การ์ด ยื่นและชำระภาษี · ฝาแฝด unpostBlockReason (lib/bar/creditNote.ts)
  if exists (select 1 from tax_filings f
              where f.tenant_id = v_tenant and f.entity_id = p_entity and f.kind = 'vat'
                and f.period = to_char(p_date, 'YYYY-MM') and f.reopened_at is null) then
    raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ถอนการลงบัญชีไม่ได้ (ภาษีขายของงวดที่ยื่นไปแล้วจะหายย้อนหลัง) · ยอดลด ให้ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้เปลี่ยนใบกำกับภาษี (แท็บประวัติ) · ถ้าต้องแก้วันนั้นจริง ให้ถอนการบันทึกยื่นที่การ์ด ยื่นและชำระภาษี ฝั่งบัญชีก่อน', to_char(p_date, 'MM/YYYY');
  end if;
  -- ★ 0134 (D228): ใบเต็มรูปของวันนั้นมีใบลดหนี้ปกติ = ถอนไม่ได้ (แถวใบเดิมถูกยกเลิก แต่แถวลดหนี้ค้าง = VAT ติดลบไม่มีต้นทาง)
  --   ฝาแฝด cnUnpostLockText (lib/bar/creditNote.ts)
  if exists (select 1 from bar_credit_note c
              join bar_tax_invoice i on i.tenant_id = c.tenant_id and i.entity_id = c.entity_id and i.tax_no = c.tax_no
             where c.tenant_id = v_tenant and c.entity_id = p_entity and i.issue_date = p_date and c.status = 'ปกติ') then
    raise exception 'ยอดวันที่ % มีใบลดหนี้เลขที่ % — ถอนการลงบัญชีไม่ได้ (ใบลดหนี้จะค้างในบัญชีโดยไม่มีใบกำกับภาษีเดิม) · ต้องยกเลิกใบลดหนี้ก่อน', to_char(p_date, 'DD/MM/YYYY'),
      (select string_agg(c.cn_no, ', ' order by c.cn_no) from bar_credit_note c
         join bar_tax_invoice i on i.tenant_id = c.tenant_id and i.entity_id = c.entity_id and i.tax_no = c.tax_no
        where c.tenant_id = v_tenant and c.entity_id = p_entity and i.issue_date = p_date and c.status = 'ปกติ');
  end if;

  update transactions set status = 'ยกเลิก'
   where tenant_id = v_tenant and tx_id = any(v_post.tx_ids) and status = 'ปกติ';
  get diagnostics v_n = row_count;

  update bar_post set status = 'ยกเลิก'
   where tenant_id = v_tenant and entity_id = p_entity and id = v_post.id;

  return jsonb_build_object('ok', true, 'post_date', p_date, 'voided_tx', v_n);
end $fn$;
revoke execute on function fn_bar_unpost_day(text, date) from public, anon;
grant execute on function fn_bar_unpost_day(text, date) to authenticated;

-- ── 7. เลขชุด bar_cn ──────────────────────────────────────────────────────────
create or replace function fn_doc_types() returns text[]
language sql immutable set search_path = public as $$
  select array['sales_qu','sales_ord','sales_inv','sales_tax','sales_rcpt','sales_cn','bar_bill','bar_rcpt','bar_tax','bar_cn',
               'acct_wht','prod_batch','prod_lot'];
$$;

create or replace function fn_doc_default(p_type text) returns jsonb
language sql immutable set search_path = public as $$
  select case
    when p_type in ('sales_qu','sales_ord','sales_inv','sales_tax','sales_rcpt','sales_cn','bar_bill','bar_rcpt','bar_tax','bar_cn') then
      jsonb_build_object('prefix', case p_type
          when 'sales_qu' then 'QU' when 'sales_ord' then 'ORD' when 'sales_inv' then 'INV'
          when 'sales_tax' then 'TAX' when 'sales_rcpt' then 'RC' when 'sales_cn' then 'CN'
          when 'bar_bill' then 'B' when 'bar_rcpt' then 'BR' when 'bar_tax' then 'BT' when 'bar_cn' then 'BCN' end,
        'date_fmt', 'YYMMDD', 'era', 'ce', 'reset', 'day', 'digits', 3, 'sep', '-', 'num_first', false)
    -- `6901` · `69100` = ปี พ.ศ. 2 หลัก + ลำดับอย่างน้อย 2 หลัก ไม่มีตัวคั่น (golden A9)
    when p_type = 'acct_wht' then
      jsonb_build_object('prefix', '', 'date_fmt', 'YY', 'era', 'be', 'reset', 'year',
                         'digits', 2, 'sep', '', 'num_first', false)
    -- `12/69` = เลขรันหน้าปี พ.ศ. ไม่เติมศูนย์ (golden P12)
    when p_type = 'prod_batch' then
      jsonb_build_object('prefix', '', 'date_fmt', 'YY', 'era', 'be', 'reset', 'year',
                         'digits', 1, 'sep', '/', 'num_first', true)
    -- `S1/69` (D94)
    when p_type = 'prod_lot' then
      jsonb_build_object('prefix', 'S', 'date_fmt', 'YY', 'era', 'be', 'reset', 'year',
                         'digits', 1, 'sep', '/', 'num_first', true)
  end;
$$;

create or replace function fn_doc_nos(p_tenant uuid, p_type text, p_entity text)
returns setof text language sql stable set search_path = public as $$
  select x from (
    select unnest(array[qu_no, order_no, inv_no, dep_inv_no, tax_no1, tax_no2, rcpt_no1, rcpt_no2]) as x
      from sales_orders where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    -- ★ D145 — ใบเสร็จรายงวดเก็บเลขที่แถวการรับเงิน · ใบแจ้งหนี้รายงวดเก็บที่แผนงวด
    select doc_no from sales_payments where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    -- ★ D159 — ใบลดหนี้ (เลขชุดของตัวเอง แต่กันเลขซ้ำร่วมกับเอกสารขายทุกใบเหมือนชุดอื่น)
    select cn_no from sales_credit_notes where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    select inv_no from sales_installments where left(p_type, 6) = 'sales_' and tenant_id = p_tenant
    union all
    select sale_no from bar_sale where p_type = 'bar_bill' and tenant_id = p_tenant and entity_id = p_entity
    union all
    -- ★ 0132 (D224): ใบกำกับอย่างย่อ (bar_rcpt) กับเต็มรูป (bar_tax) ใช้ทะเบียนเลขร่วมกัน
    --   ผู้ใช้ตั้งตัวนำหน้าซ้ำกันเองก็ไม่ได้เลขชน (ตัวนับข้ามเลขที่ใช้แล้วเสมอ · D100) · รวมใบเต็มรูปที่ยกเลิก (D180)
    -- ★ 0134 (D228): ใบลดหนี้บาร์ (bar_cn) อยู่ทะเบียนเลขเดียวกับใบกำกับอย่างย่อ/เต็มรูป · รวมใบที่ยกเลิก (D180)
    select rcpt_no from bar_sale where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity
    union all
    select tax_no from bar_tax_invoice where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity
    union all
    select cn_no from bar_credit_note where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity
    union all
    select doc_no from wht_certificates where p_type = 'acct_wht' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_ferment where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_distill where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select batch from log_ferment_draw where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity
    union all
    select lot_no from log_redistill where p_type = 'prod_lot' and tenant_id = p_tenant and entity_id = p_entity
  ) s where x is not null;
$$;

-- ── 8. ด่านใบลดหนี้ปกติบนฟังก์ชันบาร์เดิม ─────────────────────────────────────────
create or replace function fn_bar_void_sale(p_entity text, p_sale_no text, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  -- 🚨 ยังไม่ตัดสินสิทธิ์ตรงนี้ — ต้องอ่านสภาพบิลก่อนถึงจะรู้ว่าต้องใช้ cap ระดับไหน
  --    `bar.read` คือด่านต่ำสุดที่พอให้มองเห็นบิล · ตัวจริงเช็คอีกทีข้างล่าง
  v_tenant uuid := bar_guard(p_entity, 'bar.read');
  v_sale bar_sale%rowtype;
  v_rec record;
begin
  select * into v_sale from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no for update;
  if not found then raise exception 'ไม่พบบิล %', p_sale_no; end if;

  -- ── สิทธิ์ตามสภาพบิล (D96) ────────────────────────────────────────────────
  --  🐛 เดิมบังคับ `bar.config` ทุกกรณี ⇒ **พนักงานบาร์เปิดบิลผิดแล้วลบเองไม่ได้เลย**
  --     ต้องไปตามเจ้าของร้านมากดให้ ทั้งที่บิลนั้นยังไม่มีอะไรอยู่ในนั้นสักรายการ
  --  ★ เส้นแบ่งอยู่ที่ **บิลปิดไปแล้วหรือยัง** ไม่ใช่ที่จำนวนรายการ —
  --    บิลที่ปิดแล้วคือเงินที่รับมาแล้วและใบเสร็จที่อาจอยู่ในมือลูกค้า
  if v_sale.status = 'เปิดอยู่' then
    perform bar_guard(p_entity, 'bar.write');
  else
    perform bar_guard(p_entity, 'bar.config');
  end if;
  if v_sale.status = 'ยกเลิก' then raise exception 'บิล % ถูกยกเลิกไปแล้ว', p_sale_no; end if;

  if v_sale.business_date is not null and exists (
    select 1 from bar_post
     where tenant_id = v_tenant and entity_id = p_entity
       and post_date = v_sale.business_date and status = 'ปกติ'
  ) then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ต้องถอนบัญชีวันนั้นก่อนจึงจะยกเลิกบิลได้',
                    to_char(v_sale.business_date, 'DD/MM/YYYY');
  end if;

  -- ★ 0134 (D228): บิลที่มีใบลดหนี้ปกติ — คืนสต็อก/ภาษีซ้ำ (ฝาแฝด cnLiveLockText ใน lib/bar/creditNote.ts)
  if exists (select 1 from bar_credit_note
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิลนี้มีใบลดหนี้เลขที่ % — ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน',
      (select string_agg(cn_no, ', ' order by cn_no) from bar_credit_note
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ปกติ');
  end if;

  -- ★ 0132 (D224): บิลที่มีใบกำกับภาษีเต็มรูปปกติ (อยู่ในมือลูกค้าแล้ว) ต้องยกเลิกใบก่อน
  if exists (select 1 from bar_tax_invoice
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิล % มีใบกำกับภาษีเต็มรูปเลขที่ % — ยกเลิกใบกำกับภาษีก่อนแล้วจึงยกเลิกบิล',
      p_sale_no,
      (select tax_no from bar_tax_invoice
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ปกติ');
  end if;

  -- คืนสต็อก — D127: บรรทัดตั้งแต่ 0090 คืน **ตามที่ตัดไปจริง** (bar_move ของบรรทัดนั้น)
  for v_rec in
    select m.item_id, -sum(m.delta) as amt
      from bar_move m
      join bar_sale_item si on si.tenant_id = m.tenant_id and si.entity_id = m.entity_id
                           and si.sale_no = m.ref_no and si.line_no = m.ref_line
     where m.tenant_id = v_tenant and m.entity_id = p_entity and m.ref_no = p_sale_no
       and m.reason = 'ขาย' and si.voided_at is null and si.moves_linked
     group by m.item_id
  loop
    if v_rec.amt <> 0 then
      perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.amt,
                             'ยกเลิกบิล', p_sale_no, p_reason);
    end if;
  end loop;

  -- คืนสต็อกของทุกแถวที่ยังไม่ถูกยกเลิก — เฉพาะบรรทัดก่อน 0090 (ไม่มีร่องรอยรายบรรทัด · คืนตามสูตรแบบเดิม)
  for v_rec in
    select r.item_id, r.qty * si.qty as amt
      from bar_sale_item si
      join bar_recipe r on r.tenant_id = si.tenant_id and r.entity_id = si.entity_id
                       and r.menu_id = si.menu_id
     where si.tenant_id = v_tenant and si.entity_id = p_entity
       and si.sale_no = p_sale_no and si.voided_at is null
       and not si.moves_linked
  loop
    perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.amt,
                           'ยกเลิกบิล', p_sale_no, p_reason);
  end loop;

  update bar_sale set status = 'ยกเลิก', note = coalesce(p_reason, note)
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no;

  -- 🚨 สถิติลูกค้าต้องถอย — ไม่งั้น "มากี่ครั้ง/ยอดสะสม" จะพองขึ้นทุกครั้งที่ยกเลิกบิล
  if v_sale.customer_id is not null and v_sale.status = 'ปกติ' then
    update bar_customer set
      visits = greatest(0, visits - 1),
      spend_total = greatest(0, spend_total - v_sale.grand_total)
    where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_sale.customer_id;
  end if;

  return jsonb_build_object('ok', true, 'sale_no', p_sale_no);
end $fn$;
revoke execute on function fn_bar_void_sale(text, text, text) from public, anon;
grant execute on function fn_bar_void_sale(text, text, text) to authenticated;

create or replace function fn_bar_edit_sale(
  p_entity text, p_sale_no text, p_business_date date, p_method text
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_sale bar_sale%rowtype;
  v_method text := nullif(trim(coalesce(p_method, '')), '');
  -- 🪤 เวลาไทย ไม่ใช่ current_date (server เป็น UTC — บทเรียน D100 เฟส 0)
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_n int;
begin
  select * into v_sale from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no for update;
  if not found then raise exception 'ไม่พบบิล %', p_sale_no; end if;
  if v_sale.status <> 'ปกติ' then
    raise exception 'แก้ได้เฉพาะบิลที่รับเงินแล้ว (บิล % สถานะ %)', p_sale_no, v_sale.status;
  end if;
  if p_business_date is null then raise exception 'ต้องระบุวันขาย'; end if;
  if p_business_date > v_today then raise exception 'วันขายเป็นวันในอนาคตไม่ได้'; end if;
  if v_method is null then raise exception 'ต้องเลือกวิธีรับเงิน'; end if;
  -- ★ ป้ายเก่า (QR/โอนเงิน/บัตรเครดิต) คงไว้ได้ถ้าไม่ได้เปลี่ยน · เปลี่ยนใหม่ต้องเป็น 2 ค่าปัจจุบัน
  if v_method is distinct from v_sale.method and v_method not in ('เงินสด', 'โอน/QR') then
    raise exception 'วิธีรับเงินต้องเป็น เงินสด หรือ โอน/QR';
  end if;

  if p_business_date = v_sale.business_date and v_method is not distinct from v_sale.method then
    return jsonb_build_object('ok', true, 'sale_no', p_sale_no, 'changed', false);
  end if;

  -- ★ 0134 (D228): บิลที่มีใบลดหนี้ปกติ — คืนสต็อก/ภาษีซ้ำ (ฝาแฝด cnLiveLockText ใน lib/bar/creditNote.ts)
  if p_business_date <> v_sale.business_date and exists (select 1 from bar_credit_note
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิลนี้มีใบลดหนี้เลขที่ % — ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน',
      (select string_agg(cn_no, ', ' order by cn_no) from bar_credit_note
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ปกติ');
  end if;

  -- ★ 0132 (D224): วันที่บนใบกำกับภาษีเต็มรูป = วันขาย — ย้ายวันขายแล้วใบที่อยู่ในมือลูกค้าจะผิดเดือนเงียบ ๆ
  --   (เปลี่ยนวิธีรับเงินได้ตามเดิม — ไม่มีบนใบ)
  if p_business_date <> v_sale.business_date and exists (
    select 1 from bar_tax_invoice
     where tenant_id = v_tenant and entity_id = p_entity
       and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิล % มีใบกำกับภาษีเต็มรูปแล้ว — ย้ายวันขายไม่ได้ (ยกเลิกใบกำกับภาษีก่อน แล้วย้ายวัน แล้วออกใบใหม่)', p_sale_no;
  end if;

  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = v_sale.business_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ต้องถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วค่อยแก้บิล',
      to_char(v_sale.business_date, 'DD/MM/YYYY');
  end if;
  if p_business_date <> v_sale.business_date and exists (
    select 1 from bar_post
     where tenant_id = v_tenant and entity_id = p_entity
       and post_date = p_business_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ย้ายบิลเข้าวันนั้นไม่ได้ ต้องถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด)',
      to_char(p_business_date, 'DD/MM/YYYY');
  end if;

  update bar_sale set business_date = p_business_date, method = v_method
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no;
  get diagnostics v_n = row_count;
  -- 🚨 row_count = 0 ต้องตอบ error ไทย ไม่ใช่ ok (บทเรียน D93)
  if v_n = 0 then raise exception 'แก้บิล % ไม่สำเร็จ — รีเฟรชหน้าแล้วลองใหม่', p_sale_no; end if;

  -- สถิติลูกค้า: วันแรก/วันล่าสุดที่มา คิดใหม่จากบิลจริง (ย้ายวันแล้วค่าเดิมอาจผิด)
  if v_sale.customer_id is not null and p_business_date <> v_sale.business_date then
    update bar_customer c set
      first_seen = s.first_d, last_seen = s.last_d
      from (select min(business_date) first_d, max(business_date) last_d
              from bar_sale
             where tenant_id = v_tenant and entity_id = p_entity
               and customer_id = v_sale.customer_id and status = 'ปกติ') s
     where c.tenant_id = v_tenant and c.entity_id = p_entity
       and c.customer_id = v_sale.customer_id;
  end if;

  return jsonb_build_object('ok', true, 'sale_no', p_sale_no, 'changed', true,
                            'from_date', v_sale.business_date, 'to_date', p_business_date);
end $fn$;
revoke execute on function fn_bar_edit_sale(text, text, date, text) from public, anon;
grant execute on function fn_bar_edit_sale(text, text, date, text) to authenticated;

create or replace function fn_bar_void_tax_invoice(p_entity text, p_tax_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  -- Q8 ✅ หัวหน้าบาร์ + เจ้าของ (bar.config)
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_inv    bar_tax_invoice%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then raise exception 'ต้องระบุเหตุผลที่ยกเลิกใบกำกับภาษี'; end if;
  select * into v_inv from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = p_tax_no for update;
  if not found then raise exception 'ไม่พบใบกำกับภาษีเลขที่ %', p_tax_no; end if;
  if v_inv.status <> 'ปกติ' then raise exception 'ใบกำกับภาษีเลขที่ % ถูกยกเลิกไปแล้ว', p_tax_no; end if;
  -- ★ 0134 (D228): บิลที่มีใบลดหนี้ปกติ — คืนสต็อก/ภาษีซ้ำ (ฝาแฝด cnLiveLockText ใน lib/bar/creditNote.ts)
  if exists (select 1 from bar_credit_note
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = v_inv.sale_no and status = 'ปกติ') then
    raise exception 'บิลนี้มีใบลดหนี้เลขที่ % — ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน',
      (select string_agg(cn_no, ', ' order by cn_no) from bar_credit_note
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = v_inv.sale_no and status = 'ปกติ');
  end if;

  -- 🚨 วันที่ลงบัญชีแล้ว = ห้าม (แถวเต็มรูปในบัญชีจะค้างอยู่ ทั้งที่ใบยกเลิกแล้ว)
  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = v_inv.issue_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วยกเลิกใบกำกับภาษีเต็มรูป แล้วลงบัญชีใหม่',
      to_char(v_inv.issue_date, 'DD/MM/YYYY');
  end if;

  update bar_tax_invoice
     set status = 'ยกเลิก', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where tenant_id = v_tenant and entity_id = p_entity and id = v_inv.id;

  return jsonb_build_object('ok', true, 'tax_no', p_tax_no, 'sale_no', v_inv.sale_no);
end $fn$;
revoke execute on function fn_bar_void_tax_invoice(text, text, text) from public, anon, authenticated;
grant execute on function fn_bar_void_tax_invoice(text, text, text) to authenticated;

-- ── 9. ลบข้อมูลลูกค้าทั้งเจ้า (restore:tenant · เก็บกวาด test:tenant) ─────────────────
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
    'sales_credit_notes','sales_payments','sales_installments','sales_order_items','sales_orders','warehouse_stock','stock_moves','sale_menu',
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
-- 🚨 D99: นิยามใหม่ → revoke ซ้ำ (revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;
grant execute on function fn_mig_truncate(uuid) to service_role;

notify pgrst, 'reload schema';

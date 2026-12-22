-- ============================================================================
-- 0132 บาร์ — ใบกำกับภาษีเต็มรูป (D224 · "เฟส F2" ของ D96)
--
-- 🔧 สร้างด้วย `node scripts/gen-0132.mjs` (ส่วนนี้มาจาก scripts/gen/0132-header.sql
--    ส่วนที่ยกฟังก์ชันเดิมต่อท้ายจากสคริปต์ — ห้ามแก้ไฟล์ migration มือ)
-- แผน: docs/plans/BAR_F2_PLAN.md (อนุมัติ 2026-12-22 · Q1–Q11)
--
-- ทำอะไร
--   1. ตาราง bar_tax_invoice — 1 แถว = ใบเต็มรูป 1 ใบที่เคยออก (รวมใบที่ยกเลิก · ใบปกติได้ใบเดียวต่อบิล)
--      ผู้ซื้อ + ยอด แช่ ณ ตอนออก (ใบพิมพ์ซ้ำต้องไม่เปลี่ยนตามลูกค้าบาร์ที่แก้/ลบทีหลัง)
--   2. เลขชุดใหม่ bar_tax (ค่าปริยาย BT-YYMMDD-001 · ตั้งเองได้ที่ ตั้งค่า → เลขเอกสาร)
--      ทะเบียนเลขร่วมกับ bar_rcpt (ตั้ง prefix ชนกันเองก็ไม่ได้เลขซ้ำ)
--   3. RPC ออก/ยกเลิกใบ — ออกได้เฉพาะวันที่ยังไม่ลงบัญชี (ไม่มีช่องที่ใบเปลี่ยนสถานะระหว่างลงแล้ว)
--   4. fn_bar_post_day: บิลที่มีใบเต็มรูปปกติ ไม่อยู่ในแถวรวมรายวัน แต่ลงเป็นแถวของตัวเอง
--      (contact_id + เลขใบ) — ยอดรวมของวันเท่าเดิมทุกสตางค์ · VAT ไม่นับซ้ำ
--   5. ล็อกแถว transactions source='bar' จากฝั่งบัญชี (Q11 ทาง ก) — trigger trg_bar_tx_guard
--
-- 🚨 ฝาแฝด TS ของกติกาผู้ซื้อ/ข้อความ: lib/bar/taxInvoice.ts (golden B31) — taxInvoice.test.ts อ่านไฟล์นี้มาเทียบ
-- ============================================================================

-- ── 1. ตาราง ─────────────────────────────────────────────────────────────────
create table bar_tax_invoice (
  -- 🚨 ไม่ cascade (แบบ tax_filings) — ลบลูกค้าทั้งเจ้าผ่าน fn_mig_truncate เท่านั้น (ตารางนี้อยู่ในลิสต์)
  tenant_id     uuid not null references tenants(id),
  entity_id     text not null,
  id            bigserial,
  sale_no       text not null,
  tax_no        text not null,                    -- เลขใบกำกับเต็มรูป (ชุด bar_tax)
  issue_date    date not null,                    -- = business_date ของบิลเสมอ (Q3)
  status        text not null default 'ปกติ' check (status in ('ปกติ', 'ยกเลิก')),
  -- ผู้ซื้อ — แช่ ณ ตอนออก (D66/D75)
  buyer_name    text not null,
  buyer_address text not null,
  buyer_tax_id  text not null,
  buyer_branch  text not null default '',         -- 'สำนักงานใหญ่' | '00012' | '' (ไม่ระบุ · D223)
  contact_id    text not null,                    -- คู่ค้าที่ ภพ.30 อ่านเลขภาษี/สาขาผู้ซื้อ
  customer_id   text,                             -- bar_customer ต้นทาง — 🪤 ไม่ใส่ FK (ลบลูกค้าได้ตาม PDPA · D137)
  -- ยอด — แช่ ณ ตอนออก (= ยอดบิล · ถอด VAT สูตร B11)
  gross         numeric(14,2) not null,
  base          numeric(14,2) not null,
  vat           numeric(14,2) not null,
  replaces_no   text,                             -- ออกแทนใบเต็มรูปเลขที่ (ยกเลิกแล้วออกใหม่ · Q6)
  abbr_no       text,                             -- ใบกำกับอย่างย่อที่ใบนี้ออกแทน (rcpt_no ของบิล · Q6)
  issued_at     timestamptz not null default now(),
  issued_by     uuid,
  voided_at     timestamptz,
  voided_by     uuid,
  void_reason   text,
  primary key (tenant_id, entity_id, id),
  foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id),
  foreign key (tenant_id, entity_id, sale_no) references bar_sale (tenant_id, entity_id, sale_no),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, contact_id),
  -- ด่านชั้นสุดท้าย — ฝาแฝด lib/bar/taxInvoice.ts (TAX_ID_PATTERN · BRANCH_NO_PATTERN)
  constraint bar_tax_invoice_buyer_check check (
    btrim(buyer_name) <> '' and btrim(buyer_address) <> ''
    and buyer_tax_id ~ '^[0-9]{13}$'
    and (buyer_branch in ('', 'สำนักงานใหญ่') or buyer_branch ~ '^[0-9]{5}$')),
  constraint bar_tax_invoice_amount_check check (gross > 0 and base + vat = gross),
  constraint bar_tax_invoice_void_pair check ((status = 'ยกเลิก') = (voided_at is not null))
);
create unique index bar_tax_invoice_live on bar_tax_invoice (tenant_id, entity_id, sale_no) where status = 'ปกติ';
create unique index bar_tax_invoice_no   on bar_tax_invoice (tenant_id, entity_id, tax_no);  -- รวมใบที่ยกเลิก (D180)

-- RLS: ยก bar_sale_sel (0120 + ห่อ select 0126) คำต่อคำ · ไม่มี policy เขียน (แบบ bar_post — เขียนผ่าน RPC definer เท่านั้น)
alter table bar_tax_invoice enable row level security;
create policy bar_tax_invoice_sel on bar_tax_invoice for select
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));

-- D118 — grant ในไฟล์เดียวกับ create table (กติกา APP_TABLES: CRUD ให้ authenticated — RLS คุมจริง · ไม่มี policy เขียน = เขียนตรงไม่ได้)
grant select, insert, update, delete on table public.bar_tax_invoice to authenticated, service_role;
grant usage, select on sequence public.bar_tax_invoice_id_seq to authenticated, service_role;

-- ── 2. ล็อกแถวบาร์ฝั่งบัญชี (Q11 ทาง ก) ──────────────────────────────────────
-- แถว source='bar' = ผลของ fn_bar_post_day · แก้ยอด/ยกเลิกจากฝั่งบัญชี = บาร์กับบัญชีไม่ตรงกันเงียบ ๆ
--   (bar_post ยังจำว่าลงแล้ว · ถอนแล้วลงใหม่ไม่ได้ · ใบกำกับเต็มรูปค้างผิดวัน)
-- ★ บล็อกเฉพาะคนที่ล็อกอิน (authenticated/anon) — ยิงตรง หรือผ่าน RPC แบบ invoker (fn_void_transaction · fn_edit_transaction)
--   ทางที่ถูกต้องทุกทางรันเป็น role อื่น: RPC definer ของบาร์ (fn_bar_post_day/fn_bar_unpost_day) · fn_mig_truncate
--   (restore:tenant · เก็บกวาด test:tenant) · สคริปต์ service_role · SQL Editor
-- 🪤 RPC definer ฝั่งบัญชีในอนาคตจะข้ามล็อกนี้ได้ — ต้องกรอง source เอง (กติกาใน CLAUDE.md · D224)
-- ★ ช่องที่ไม่มีผลต่อเงิน/ภาษี (หมวด · รายละเอียด · ชื่อบัญชี ฯลฯ) แก้ได้ตามเดิม
create or replace function trg_bar_tx_guard() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception 'บิลสรุปยอดขายบาร์ลบจากฝั่งบัญชีไม่ได้ — ถอนการลงบัญชีวันนั้นที่ บาร์ → แดชบอร์ด แล้วลงใหม่';
  end if;
  if (new.status, new.transaction_date, new.type, new.entity_id, new.contact_id, new.contact_name,
      new.base_amount, new.discount, new.amount_after_discount, new.vat_amount,
      new.wht_rate, new.wht_amount, new.wht_base, new.net_amount,
      new.tax_invoice_no, new.tax_invoice_date, new.ap_ar_status, new.source)
     is distinct from
     (old.status, old.transaction_date, old.type, old.entity_id, old.contact_id, old.contact_name,
      old.base_amount, old.discount, old.amount_after_discount, old.vat_amount,
      old.wht_rate, old.wht_amount, old.wht_base, old.net_amount,
      old.tax_invoice_no, old.tax_invoice_date, old.ap_ar_status, old.source) then
    raise exception 'บิลสรุปยอดขายบาร์ แก้ยอด/วันที่/สถานะ/ภาษีจากฝั่งบัญชีไม่ได้ (แก้หมวด/รายละเอียด/บัญชีได้) — ถอนการลงบัญชีวันนั้นที่ บาร์ → แดชบอร์ด แล้วลงใหม่';
  end if;
  return new;
end $fn$;
-- (ฟังก์ชัน trigger เรียกตรงไม่ได้อยู่แล้ว · ไม่ใช่ definer — ไม่ต้อง revoke)

create trigger trg_bar_tx_guard before update or delete on transactions
  for each row when (old.source = 'bar') execute function trg_bar_tx_guard();

-- ── 3. ออกใบกำกับภาษีเต็มรูป ──────────────────────────────────────────────────
-- p_buyer: {"name","address","tax_id","branch"} — branch: 'สำนักงานใหญ่' | 'NNNNN' | '' (ไม่ระบุ)
-- คืน {tax_no, contact_id, created_contact, customer_id}
create or replace function fn_bar_issue_tax_invoice(
  p_entity text, p_sale_no text, p_buyer jsonb, p_save_customer boolean default true
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  -- Q8 ✅ พนักงานบาร์ออกได้ (bar.write) · bar_guard ตรวจ entity_guard ในตัว (แท็บค้างกิจการเก่า = บล็อก)
  v_tenant   uuid := bar_guard(p_entity, 'bar.write');
  v_sale     bar_sale%rowtype;
  v_name     text := btrim(coalesce(p_buyer->>'name', ''));
  v_addr     text := btrim(coalesce(p_buyer->>'address', ''));
  -- Q4 ✅ ตัดขีด/ช่องว่างแล้วต้องเป็นตัวเลข 13 หลัก — ไม่ตรวจ checksum
  v_tax      text := regexp_replace(coalesce(p_buyer->>'tax_id', ''), '[[:space:]-]', '', 'g');
  v_branch   text := btrim(coalesce(p_buyer->>'branch', ''));
  v_bkey     text;
  v_contact  text;
  v_created  boolean := false;
  v_customer text;
  v_live     text;
  v_prev     text;
  v_no       text;
  v_vat      numeric(14,2);
  v_con      text;
begin
  if not coalesce((select is_vat from entities where tenant_id = v_tenant and entity_id = p_entity), false) then
    raise exception 'กิจการนี้ไม่ได้จด VAT — ออกใบกำกับภาษีไม่ได้ตามกฎหมาย (ใช้ใบเสร็จรับเงินแทน)';
  end if;

  select * into v_sale from bar_sale
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no for update;
  if not found then raise exception 'ไม่พบบิล %', p_sale_no; end if;
  if v_sale.status = 'เปิดอยู่' then
    raise exception 'บิลยังไม่ได้รับเงิน — ปิดบิลก่อนแล้วจึงออกใบกำกับภาษีเต็มรูป';
  end if;
  if v_sale.status <> 'ปกติ' then raise exception 'บิลนี้ถูกยกเลิกแล้ว'; end if;
  if v_sale.business_date is null then raise exception 'บิล % ไม่มีวันขาย — รีเฟรชหน้าแล้วลองใหม่', p_sale_no; end if;

  select tax_no into v_live from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ปกติ';
  if v_live is not null then
    raise exception 'บิลนี้ออกใบกำกับภาษีเต็มรูปไปแล้ว (เลขที่ %) — ถ้าข้อมูลผิด ให้ยกเลิกใบเดิมแล้วออกใหม่', v_live;
  end if;
  if not (v_sale.grand_total > 0) then
    raise exception 'บิลยอด 0 บาท — ไม่มีภาษีให้ออกใบกำกับภาษี';
  end if;
  -- 🚨 วันที่ลงบัญชีแล้ว = ห้าม (ไม่งั้นบิลนี้อยู่ทั้งในแถวรวมที่ลงไปแล้ว และในใบเต็มรูป = VAT นับซ้ำ)
  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = v_sale.business_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วออกใบกำกับภาษีเต็มรูป แล้วลงบัญชีใหม่',
      to_char(v_sale.business_date, 'DD/MM/YYYY');
  end if;

  -- ผู้ซื้อครบ 4 ช่อง (Q1 ✅) — ฝาแฝด buyerError() ใน lib/bar/taxInvoice.ts
  if v_name = '' then raise exception 'ต้องกรอกชื่อผู้ซื้อ'; end if;
  if v_addr = '' then raise exception 'ต้องกรอกที่อยู่ผู้ซื้อ'; end if;
  if v_tax !~ '^[0-9]{13}$' then raise exception 'เลขผู้เสียภาษีของผู้ซื้อต้องเป็นตัวเลข 13 หลัก'; end if;
  if not (v_branch in ('', 'สำนักงานใหญ่') or v_branch ~ '^[0-9]{5}$') then
    raise exception 'สาขาของผู้ซื้อไม่ถูกต้อง — เลือก สำนักงานใหญ่ · สาขาที่ (ตัวเลข) · หรือ ไม่ระบุ';
  end if;

  -- ── คู่ค้าใน contacts (Q2 ✅) — ภพ.30 อ่านเลขภาษี/สาขาผู้ซื้อจากที่นี่ (ผ่าน contact_id)
  --    สาขาเทียบแบบ formatBranch (lib/shared/format.ts): ว่าง/-/สำนักงานใหญ่/00000 = สนญ. · เลข 1-4 หลักเติม 0
  v_bkey := case when v_branch in ('', 'สำนักงานใหญ่') then '00000' else v_branch end;
  select c.contact_id into v_contact
    from contacts c
   where c.tenant_id = v_tenant
     and regexp_replace(coalesce(c.tax_id, ''), '[[:space:]-]', '', 'g') = v_tax
     and (case
            when nullif(btrim(coalesce(c.branch, '')), '') is null
              or btrim(c.branch) in ('-', 'สำนักงานใหญ่', '00000') then '00000'
            when btrim(c.branch) ~ '^[0-9]{1,4}$' then lpad(btrim(c.branch), 5, '0')
            else btrim(c.branch)
          end) = v_bkey
   order by c.contact_id
   limit 1;
  if v_contact is null then
    v_contact := 'C-' || lpad(next_serial('CONTACT')::text, 4, '0');
    begin
      insert into contacts (tenant_id, contact_id, entity_id, name, tax_id, branch, address, contact_type, roles)
      values (v_tenant, v_contact, p_entity, v_name, v_tax, nullif(v_branch, ''), v_addr, 'ลูกค้า', array['ลูกค้า']);
    exception when unique_violation then
      get stacked diagnostics v_con = constraint_name;
      if v_con = 'contacts_name_branch_norm' then
        raise exception 'ชื่อ "%" มีในทะเบียนคู่ค้าแล้วแต่เลขภาษีไม่ตรง — ตรวจเลขภาษีหรือแก้ชื่อ', v_name;
      end if;
      raise;
    end;
    v_created := true;
  end if;

  -- ── ลูกค้าบาร์ (Q7 ✅ ติ๊กไว้ตั้งแต่แรก) — บิลมีลูกค้า = อัปเดต 4 ช่อง · ขาจร = สร้างใหม่แล้วผูกบิล
  v_customer := v_sale.customer_id;
  if coalesce(p_save_customer, false) then
    if v_customer is not null and exists (
         select 1 from bar_customer
          where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_customer) then
      update bar_customer set name = v_name, address = v_addr, tax_id = v_tax, branch = nullif(v_branch, '')
       where tenant_id = v_tenant and entity_id = p_entity and customer_id = v_customer;
    else
      v_customer := 'BC-S' || lpad(next_serial('BAR_CUSTOMER')::text, 5, '0');
      insert into bar_customer (tenant_id, entity_id, customer_id, name, tax_id, branch, address,
                                first_seen, last_seen, visits, spend_total)
      values (v_tenant, p_entity, v_customer, v_name, v_tax, nullif(v_branch, ''), v_addr,
              v_sale.business_date, v_sale.business_date, 1, v_sale.grand_total);
      update bar_sale set customer_id = v_customer
       where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no;
    end if;
  end if;

  -- ใบที่ถูกยกเลิกล่าสุดของบิลนี้ — ใบใหม่พิมพ์ "ออกแทน…" (Q6 ✅)
  select tax_no into v_prev from bar_tax_invoice
   where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ยกเลิก'
   order by voided_at desc, id desc limit 1;

  -- เลขชุด bar_tax ลงวันที่ = วันขาย (Q3 ✅ ใบย้อนหลังลงวันขายของบิล)
  v_no := fn_next_doc_no('bar_tax', p_entity, v_sale.business_date);
  -- B11 — สูตรเดียวกับ vatFromGross() และ fn_bar_post_day: ถอด VAT แล้ว base = ยอด − VAT (ลบ ไม่คิดแยก)
  v_vat := round(v_sale.grand_total * 7 / 107, 2);

  insert into bar_tax_invoice (tenant_id, entity_id, sale_no, tax_no, issue_date,
                               buyer_name, buyer_address, buyer_tax_id, buyer_branch,
                               contact_id, customer_id, gross, base, vat,
                               replaces_no, abbr_no, issued_by)
  values (v_tenant, p_entity, p_sale_no, v_no, v_sale.business_date,
          v_name, v_addr, v_tax, v_branch,
          v_contact, v_customer, v_sale.grand_total, round(v_sale.grand_total - v_vat, 2), v_vat,
          v_prev, v_sale.rcpt_no, auth.uid());

  return jsonb_build_object('ok', true, 'tax_no', v_no, 'contact_id', v_contact,
                            'created_contact', v_created, 'customer_id', v_customer);
end $fn$;
revoke execute on function fn_bar_issue_tax_invoice(text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function fn_bar_issue_tax_invoice(text, text, jsonb, boolean) to authenticated;

-- ── 4. ยกเลิกใบกำกับภาษีเต็มรูป — ไม่ลบแถว (เลขไม่กลับมาใช้ซ้ำ · D180) ─────────────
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

-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0132)
--   fn_doc_types   ← 20261105000106_sales_credit_note.sql
--   fn_doc_default ← 20261105000106_sales_credit_note.sql
--   fn_doc_nos     ← 20261202000116_entity_workspace_production.sql
--   fn_bar_post_day  ← 20261203000120_entity_workspace_bar.sql
--   fn_bar_void_sale ← 20261024000090_bar_house_spirit.sql
--   fn_bar_edit_sale ← 20261108000109_bar_manager_edit_sale.sql
--   fn_mig_truncate  ← 20261202000119_mig_truncate_app_settings.sql
-- ============================================================================

-- ── 5. เลขชุด bar_tax ─────────────────────────────────────────────────────────
create or replace function fn_doc_types() returns text[]
language sql immutable set search_path = public as $$
  select array['sales_qu','sales_ord','sales_inv','sales_tax','sales_rcpt','sales_cn','bar_bill','bar_rcpt','bar_tax',
               'acct_wht','prod_batch','prod_lot'];
$$;

create or replace function fn_doc_default(p_type text) returns jsonb
language sql immutable set search_path = public as $$
  select case
    when p_type in ('sales_qu','sales_ord','sales_inv','sales_tax','sales_rcpt','sales_cn','bar_bill','bar_rcpt','bar_tax') then
      jsonb_build_object('prefix', case p_type
          when 'sales_qu' then 'QU' when 'sales_ord' then 'ORD' when 'sales_inv' then 'INV'
          when 'sales_tax' then 'TAX' when 'sales_rcpt' then 'RC' when 'sales_cn' then 'CN'
          when 'bar_bill' then 'B' when 'bar_rcpt' then 'BR' when 'bar_tax' then 'BT' end,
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
    select rcpt_no from bar_sale where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity
    union all
    select tax_no from bar_tax_invoice where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity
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

-- ── 6. ลงบัญชีรายวัน — แยกบิลที่มีใบเต็มรูปออกเป็นแถวของตัวเอง ────────────────────
create or replace function fn_bar_post_day(
  p_entity text, p_date date, p_account text, p_category text default 'รายได้บาร์'
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_rec record;
  v_tx text;
  v_ids text[] := '{}';
  v_totals jsonb := '{}'::jsonb;
  v_sum numeric := 0;
  v_is_vat boolean;
  v_base numeric;
  v_vat numeric;
  v_docs text;
  v_cash text;
  v_acc text;
  -- ★ 0132 (D224) ใบกำกับภาษีเต็มรูป
  v_inv record;
  v_full jsonb := '[]'::jsonb;
begin
  if p_date is null then raise exception 'ต้องระบุวันที่'; end if;
  if coalesce(trim(p_account), '') = '' then
    raise exception 'ยังไม่ได้ตั้งบัญชีรับเงินของบาร์ — ไปตั้งที่ ตั้งค่าบาร์';
  end if;
  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = p_date and status = 'ปกติ') then
    raise exception 'ยอดวันที่ % ลงบัญชีไปแล้ว', to_char(p_date, 'DD/MM/YYYY');
  end if;
  if not exists (select 1 from bar_sale
                  where tenant_id = v_tenant and entity_id = p_entity
                    and business_date = p_date and status = 'ปกติ') then
    raise exception 'วันที่ % ไม่มีบิลที่ปิดแล้ว ไม่มีอะไรให้ลงบัญชี', to_char(p_date, 'DD/MM/YYYY');
  end if;

  -- D116 — บัญชีเงินสดแยก (ไม่ตั้ง = ลงบัญชีหลัก p_account เหมือนเดิม)
  select nullif(trim(value), '') into v_cash
    from app_settings where tenant_id = v_tenant and entity_id = p_entity and kind = 'bar_cash_account' limit 1;

  select coalesce(is_vat, false) into v_is_vat
    from entities where tenant_id = v_tenant and entity_id = p_entity;

  for v_rec in
    select coalesce(nullif(trim(method), ''), 'ไม่ระบุ') as m,
           count(*) as bills, sum(grand_total) as total,
           min(rcpt_no) as first_doc, max(rcpt_no) as last_doc
      from bar_sale s
     where s.tenant_id = v_tenant and s.entity_id = p_entity
       and s.business_date = p_date and s.status = 'ปกติ'
       -- ★ 0132 (D224): บิลที่มีใบกำกับเต็มรูปปกติ ไม่อยู่ในแถวรวม — ลงเป็นแถวของตัวเองข้างล่าง
       --   🚨 เงื่อนไขเดียวกับ loop แถวเต็มรูปทุกตัวอักษร (บิลอยู่ได้ที่เดียว = VAT ไม่นับซ้ำ · I2)
       and not exists (select 1 from bar_tax_invoice t
                        where t.tenant_id = s.tenant_id and t.entity_id = s.entity_id
                          and t.sale_no = s.sale_no and t.status = 'ปกติ')
     group by 1 order by 1
  loop
    /**
     * ── ช่องภาษี (D96 เฟส F) ────────────────────────────────────────────────
     * 🚨 `taxReport()` ของ ภพ.30 ใช้ **`amount_after_discount` เป็นฐานก่อนภาษี**
     *    แล้วคิด 7% จากผลรวม · และ **ข้ามแถวที่ `vat_amount <= 0` ทิ้ง**
     *    ⇒ เดิมเขียนยอดรวมลงทุกช่องและไม่เซ็ต vat_amount
     *      = **ยอดขายบาร์หายจาก ภพ.30 ทั้งเดือนโดยไม่มีอะไรฟ้อง**
     * ★ ราคาหน้าบาร์รวม VAT อยู่แล้ว จึงต้อง **ถอดออก** ไม่ใช่บวกเข้า
     *   สูตรตรงกับ `lib/bar/vat.ts` (golden B11) และ base คิดด้วยการ **ลบ**
     *   เพื่อการันตี base + vat = ยอดที่รับจริงเป๊ะ
     */
    if (v_is_vat) then
      v_vat  := round(v_rec.total * 7 / 107, 2);
      v_base := round(v_rec.total - v_vat, 2);
    else
      v_vat  := 0;
      v_base := v_rec.total;
    end if;

    -- ช่วงเลขใบกำกับอย่างย่อของวันนั้น — ภพ.30 ต้องอ้างอิงเอกสารได้
    v_docs := case
                when not v_is_vat or v_rec.first_doc is null then null
                when v_rec.first_doc = v_rec.last_doc then v_rec.first_doc
                else v_rec.first_doc || ' ถึง ' || v_rec.last_doc
              end;
    v_acc := case when v_rec.m = 'เงินสด' and v_cash is not null then v_cash else p_account end;
    v_tx := 'TR-' || to_char(p_date, 'YYYYMMDD') || '-' ||
            lpad(next_serial('TR-' || to_char(p_date, 'YYYYMMDD'))::text, 4, '0');

    insert into transactions(tenant_id, tx_id, transaction_date, type, account_name, category,
                             description, base_amount, amount_after_discount, vat_amount, net_amount,
                             tax_invoice_no, tax_invoice_date, entity_id, source)
    values (v_tenant, v_tx, p_date, 'รายรับ', v_acc, p_category,
            'ยอดขายบาร์ ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || v_rec.m ||
            ' (' || v_rec.bills || ' บิล)',
            v_base, v_base, v_vat, v_rec.total,
            v_docs, case when v_docs is null then null else p_date end,
            p_entity, 'bar');

    v_ids := v_ids || v_tx;
    v_totals := v_totals || jsonb_build_object(v_rec.m,
                  jsonb_build_object('bills', v_rec.bills, 'total', v_rec.total, 'tx_id', v_tx, 'account', v_acc,
                                     'base', v_base, 'vat', v_vat, 'docs', v_docs));
    v_sum := v_sum + v_rec.total;
  end loop;

  -- ★ 0132 (D224): 1 แถว/ใบกำกับภาษีเต็มรูป — ผูกคู่ค้า (ภพ.30 อ่านเลขภาษี/สาขาผู้ซื้อ) + เลขใบ
  --   ยอด/VAT = ค่าที่แช่ไว้บนใบ (I4: ใบที่พิมพ์ = แถวในบัญชี) · บัญชีรับเงินตามวิธีรับเงินของบิล (กติกา D116 เดิม)
  --   ถอนบัญชี (fn_bar_unpost_day) ยกเลิกครบทุกแถวด้วยกลไกเดิม — ตาม tx_ids
  for v_inv in
    select t.tax_no, t.sale_no, t.issue_date, t.contact_id, t.buyer_name, t.gross, t.base, t.vat,
           s.grand_total, coalesce(nullif(trim(s.method), ''), 'ไม่ระบุ') as m
      from bar_sale s
      join bar_tax_invoice t on t.tenant_id = s.tenant_id and t.entity_id = s.entity_id
                            and t.sale_no = s.sale_no and t.status = 'ปกติ'
     where s.tenant_id = v_tenant and s.entity_id = p_entity
       and s.business_date = p_date and s.status = 'ปกติ'
     order by t.tax_no
  loop
    -- ยอดบิลถูกล็อกตั้งแต่ปิดบิล (มี rcpt_no) — ไม่ตรง = ข้อมูลเพี้ยน ห้ามลงยอดที่ไม่รู้ว่าถูกตัวไหน
    if v_inv.gross <> v_inv.grand_total then
      raise exception 'ใบกำกับภาษี % ยอด % ไม่ตรงกับบิล % (%) — ยกเลิกใบแล้วออกใหม่ก่อนลงบัญชี',
        v_inv.tax_no, v_inv.gross, v_inv.sale_no, v_inv.grand_total;
    end if;
    v_acc := case when v_inv.m = 'เงินสด' and v_cash is not null then v_cash else p_account end;
    v_tx := 'TR-' || to_char(p_date, 'YYYYMMDD') || '-' ||
            lpad(next_serial('TR-' || to_char(p_date, 'YYYYMMDD'))::text, 4, '0');

    insert into transactions(tenant_id, tx_id, transaction_date, type, account_name, category,
                             description, contact_id, contact_name,
                             base_amount, amount_after_discount, vat_amount, net_amount,
                             tax_invoice_no, tax_invoice_date, entity_id, source)
    values (v_tenant, v_tx, p_date, 'รายรับ', v_acc, p_category,
            'ยอดขายบาร์ ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || v_inv.m ||
            ' · ใบกำกับภาษีเต็มรูป ' || v_inv.tax_no || ' (บิล ' || v_inv.sale_no || ')',
            v_inv.contact_id, v_inv.buyer_name,
            v_inv.base, v_inv.base, v_inv.vat, v_inv.gross,
            v_inv.tax_no, v_inv.issue_date, p_entity, 'bar');

    v_ids := v_ids || v_tx;
    v_full := v_full || jsonb_build_array(jsonb_build_object(
                'tax_no', v_inv.tax_no, 'sale_no', v_inv.sale_no, 'tx_id', v_tx, 'method', v_inv.m,
                'account', v_acc, 'gross', v_inv.gross, 'base', v_inv.base, 'vat', v_inv.vat));
    v_sum := v_sum + v_inv.gross;
  end loop;
  -- คีย์ "full" แยกจากคีย์ตามวิธีรับเงิน (ของเดิมไม่ขยับ) · ไม่มีใบ = ไม่มีคีย์ (bar_post เดิมหน้าตาเดิมทุกตัวอักษร)
  if jsonb_array_length(v_full) > 0 then
    v_totals := v_totals || jsonb_build_object('full', v_full);
  end if;

  insert into bar_post(tenant_id, entity_id, post_date, tx_ids, totals, posted_by)
  values (v_tenant, p_entity, p_date, v_ids, v_totals, auth.uid());

  return jsonb_build_object('ok', true, 'post_date', p_date, 'tx_ids', v_ids, 'total', v_sum);
end $fn$;
revoke execute on function fn_bar_post_day(text, date, text, text) from public, anon;
grant execute on function fn_bar_post_day(text, date, text, text) to authenticated;

-- ── 7. ด่านบนฟังก์ชันบาร์เดิม ────────────────────────────────────────────────────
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

-- ── 8. ลบข้อมูลลูกค้าทั้งเจ้า (restore:tenant · เก็บกวาด test:tenant) ─────────────────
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
    'bar_sale_item','bar_tax_invoice','bar_sale','bar_post','bar_move','bar_receive',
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

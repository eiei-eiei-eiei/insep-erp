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

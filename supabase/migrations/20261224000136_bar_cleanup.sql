-- ============================================================================
-- 0136 บาร์ — เก็บตกหลัง D228 (D231)
--
-- 🔧 สร้างด้วย `node scripts/gen-0136.mjs` — ห้ามแก้ไฟล์ migration มือ
-- แผน: docs/plans/D231_BAR_CLEANUP_PLAN.md (ผู้คุมอนุมัติ 2026-12-24)
--
-- ทำอะไร
--   1. fn_bar_replace_tax_invoice — เปลี่ยนใบกำกับแล้ว transactions.description ชี้เลขใบใหม่
--      ('… ใบกำกับภาษีเต็มรูป <ใหม่> (ออกแทน <เดิม>) …') · ยอด/VAT/วันที่ไม่ขยับ (ตรวจซ้ำเดิม)
--      ไม่ซ่อมย้อนหลัง (มีแต่ข้อมูลเทส)
--   2. fn_bar_void_credit_note — ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน
--
-- 🚨 ไม่แตะ trg_bar_tx_guard / trg_system_tx_guard (0135) — RPC definer ของบาร์ข้ามล็อกด้วยกลไกเดิม
-- 🚨 ฝาแฝด TS: lib/bar/creditNote.ts (golden B33) — creditNote.test.ts อ่านไฟล์นี้มาเทียบข้อความ/เงื่อนไข
--
-- ส่วนที่ยกจากนิยามล่าสุด (แก้เฉพาะจุดที่มี ★ 0136)
--   fn_bar_replace_tax_invoice ← 20261223000134_bar_credit_note.sql
--   fn_bar_void_credit_note    ← 20261223000134_bar_credit_note.sql
-- ============================================================================

-- ── 1. เปลี่ยนใบกำกับภาษีเต็มรูป: description ชี้เลขใบใหม่ ─────────────────────────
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
  v_desc    text;
  v_pos     integer;
  v_head    text;
  v_tail    text;
  v_prev    text;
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

  -- ★ 0136 (D231 ข้อ 1): รายละเอียดของแถวบัญชีชี้เลขใบใหม่ — '… ใบกำกับภาษีเต็มรูป <ใหม่> (ออกแทน <เดิม>) (บิล …)'
  --   🚨 จับท่อนแบบตัวอักษรตรง (strpos/left/substr) ห้าม regex: รูปแบบเลขตั้งเองได้ (D100) มี . / ( + ได้
  --   · ต้องเจอ 'ใบกำกับภาษีเต็มรูป <เลขเดิม>' ตามด้วยช่องว่างหรือจบข้อความ (กัน BT-1 ไปเจอใน BT-10)
  --   · ตัดท่อน ' (ออกแทน <ใบที่ใบเดิมออกแทน>)' ของรอบก่อน (เปลี่ยนซ้ำไม่พอกวงเล็บ) — ใช้ replaces_no ที่แช่ไว้ ไม่เดาจากวงเล็บ
  --   · ไม่เจอ (คนแก้ผ่านปุ่ม "แก้หมวด" ไปแล้ว) = คงข้อความที่คนเขียน (ผู้คุม Q-a)
  --   ฝาแฝด replacedDescription() ใน lib/bar/creditNote.ts
  v_desc := v_before.description;
  v_pos := coalesce(strpos(v_desc, 'ใบกำกับภาษีเต็มรูป ' || p_tax_no), 0);
  if v_pos > 0 then
    v_head := left(v_desc, v_pos - 1);
    v_tail := substr(v_desc, v_pos + length('ใบกำกับภาษีเต็มรูป ' || p_tax_no));
    if v_tail = '' or left(v_tail, 1) = ' ' then
      v_prev := ' (ออกแทน ' || v_old.replaces_no || ')';
      if v_old.replaces_no is not null and left(v_tail, length(v_prev)) = v_prev then
        v_tail := substr(v_tail, length(v_prev) + 1);
      end if;
      v_desc := v_head || 'ใบกำกับภาษีเต็มรูป ' || v_new.tax_no || ' (ออกแทน ' || p_tax_no || ')' || v_tail;
    end if;
  end if;

  update transactions
     set contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no,
         description = v_desc
   where tenant_id = v_tenant and tx_id = v_tx;

  -- 🚨 ตรวจซ้ำ: นอกจากคู่ค้า/เลขใบ (+ รายละเอียด · 0136) ห้ามมีช่องไหนในแถวบัญชีขยับ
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

-- ── 2. ยกเลิกใบลดหนี้ได้เฉพาะใบล่าสุดของใบกำกับ ────────────────────────────────
create or replace function fn_bar_void_credit_note(p_entity text, p_cn_no text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.config');
  v_cn     bar_credit_note%rowtype;
  v_cust   text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_rec    record;
  v_later  text;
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

  -- ★ 0136 (D231 ข้อ 2): ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน
  --   ใบที่ออกทีหลังพิมพ์ "หัก ลดหนี้ครั้งก่อน" ด้วยยอดของใบนี้ไว้แล้ว — ยกเลิกใบนี้ก่อน = ใบหลังพิมพ์ยอดที่ไม่มีอยู่จริง
  --   "ล่าสุด" = id มากสุด: id เป็น bigserial = ลำดับที่ออกจริง
  --   🚨 ห้ามเปลี่ยนเป็นเรียง cn_no — เลขรันตามวันที่ใบ (cn_date เลือกย้อนได้) ⇒ ลำดับเลข ≠ ลำดับที่ออก
  --   ฝาแฝด laterLiveCnNos() + cnVoidBlockReason() ใน lib/bar/creditNote.ts (เรียงใบล่าสุดก่อน = ลำดับที่ต้องยกเลิก)
  select string_agg(cn_no, ', ' order by id desc) into v_later from bar_credit_note
   where tenant_id = v_tenant and entity_id = p_entity and tax_no = v_cn.tax_no
     and status = 'ปกติ' and id > v_cn.id;
  if v_later is not null then
    raise exception 'ยกเลิกใบลดหนี้เลขที่ % ก่อน — ใบนั้นหักยอดของใบนี้ไว้แล้ว (ยกเลิกจากใบล่าสุดย้อนลงมา)', v_later;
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

notify pgrst, 'reload schema';

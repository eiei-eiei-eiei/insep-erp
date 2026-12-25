-- 0141 — การ์ด Claude: เปิดซ้ำแล้วรู้ว่าบันทึกไปแล้ว + การ์ดลงบิลบันทึกได้ครั้งเดียว (D239)
-- ★ แก้/เพิ่มฟังก์ชันอย่างเดียว · ไม่มีตารางหรือคอลัมน์ใหม่ · ไม่แตะข้อมูลเดิม
-- ปัญหา: การ์ดลงบิลไม่มีรหัสประจำใบ (การ์ดบาร์มีตั้งแต่ 0140) — กันซ้ำด้วยการเทียบหน้าตาบิล
--   ⇒ บิลถูกยกเลิก/แก้ยอด/แก้คู่ค้าในแอป หรือกดพร้อมกันสองเครื่อง = การ์ดใบเดิมบันทึกซ้ำได้
-- ทางแก้: จดรหัสการ์ดลง transactions.idempotency_key (มีอยู่แล้ว · unique index tx_idem ต่อ tenant)
-- 🚨 ยกเลิกบิลแล้ว **ไม่ปล่อยคีย์** (ต่างจากเงินเดือน D195) — การ์ดใบเดิมต้องกดซ้ำไม่ได้ จะลงใหม่ให้เปิดการ์ดใหม่

-- ── 1. fn_save_transaction — ยกจาก 0112 ด้วยสคริปต์ + เก็บรหัสการ์ด (เฉพาะ source = 'claude') ─
--    signature เดิม ⇒ สิทธิ์เดิมคงอยู่ · ยังเป็น security invoker (RLS ของผู้ใช้)
create or replace function fn_save_transaction(
  p jsonb,
  p_items jsonb default '[]'::jsonb
) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_tx_id text := next_tx_id();
  it jsonb;
  idx int := 0;
  fwd_items jsonb;
  fwd jsonb;
  warning text := null;
begin
  insert into transactions(
    tx_id, transaction_date, type, account_name, category, contact_name, contact_id, description,
    base_amount, discount, amount_after_discount, vat_amount, wht_rate, wht_amount, wht_base, net_amount,
    tax_invoice_no, tax_invoice_date, receipt_image_url, status, entity_id,
    ap_ar_status, due_date, source,
    advance_for_entity, idempotency_key
  ) values (
    v_tx_id, _d(p,'transaction_date'), p->>'type', nullif(p->>'account_name',''), p->>'category',
    p->>'contact_name', nullif(p->>'contact_id',''), p->>'description',
    coalesce((p->>'base_amount')::numeric,0), coalesce((p->>'discount')::numeric,0),
    coalesce((p->>'amount_after_discount')::numeric,0), coalesce((p->>'vat_amount')::numeric,0),
    coalesce((p->>'wht_rate')::numeric,0), coalesce((p->>'wht_amount')::numeric,0),
    -- D179: ยอดที่ใช้คิดหัก ณ ที่จ่าย · ไม่หัก = null เสมอ
    case when coalesce((p->>'wht_amount')::numeric,0) > 0 then nullif(p->>'wht_base','')::numeric end,
    coalesce((p->>'net_amount')::numeric,0),
    nullif(p->>'tax_invoice_no',''), _d(p,'tax_invoice_date'), nullif(p->>'receipt_image_url',''),
    coalesce(nullif(p->>'status',''),'ปกติ'), p->>'entity_id',
    nullif(p->>'ap_ar_status',''), _d(p,'due_date'), coalesce(nullif(p->>'source',''),'ui'),
    -- D119: สำรองจ่ายให้กิจการไหน (advance_status ตั้งโดย trigger advance_guard)
    case when p->>'type' = 'สำรองจ่าย' then nullif(p->>'advance_for_entity','') end,
    -- D239: รหัสการ์ด Claude — unique index tx_idem ทำให้การ์ดใบเดียวลงบิลได้ใบเดียว (ทุกทางอื่น = null เหมือนเดิม)
    case when p->>'source' = 'claude' then nullif(p->>'idempotency_key','') end
  );

  for it in select value from jsonb_array_elements(p_items) loop
    idx := idx + 1;
    insert into transaction_items(
      item_id, tx_id, item_name, quantity, in_vat, ex_vat, total_price,
      discount_pct, discount_baht, item_category, item_job
    ) values (
      v_tx_id || '-' || lpad(idx::text,2,'0'), v_tx_id, it->>'item_name',
      coalesce((it->>'quantity')::numeric,1), coalesce((it->>'in_vat')::numeric,0),
      coalesce((it->>'ex_vat')::numeric,0), coalesce((it->>'total_price')::numeric,0),
      coalesce((it->>'discount_pct')::numeric,0), coalesce((it->>'discount_baht')::numeric,0),
      nullif(it->>'item_category',''), nullif(it->>'item_job','')
    );
  end loop;

  -- T6: forward ต้นทุนสุรา → รับวัตถุดิบเข้าสต็อกผลิต (idempotency = tx_id)
  -- คง "พฤติกรรม warning เดิม": forward พลาด → บัญชียัง commit + คืน warning (ไม่ roll back)
  -- 🚨 ทุกบรรทัดของ forward ต้องอยู่ **ใน** begin/exception นี้ รวมทั้งการประกอบ fwd_items
  --    (บั๊กเดิม: select ประกอบ items อยู่ข้างนอก → error หลุดออกไปล้มทั้งบิล)
  if coalesce((p->>'forward_material')::boolean,false)
     and jsonb_array_length(coalesce(p_items,'[]'::jsonb)) > 0 then
    begin
      -- 🪤 alias ต้องไม่ชื่อซ้ำกับตัวแปร plpgsql (`it`) ไม่งั้น 42702 ambiguous
      -- 🪤 ข้ามแถวที่ไม่ได้กรอกชื่อ (buildItemInputs ปล่อยแถวที่มีแต่ราคาผ่านมาได้)
      --    ไม่งั้นชื่อว่าง 1 แถวล้ม forward ทั้งใบ
      select coalesce(jsonb_agg(jsonb_build_object(
               'material_name', row_it.value ->> 'item_name',
               'amount', coalesce((row_it.value ->> 'quantity')::numeric, 0))), '[]'::jsonb)
        into fwd_items
        from jsonb_array_elements(p_items) as row_it
        where nullif(trim(coalesce(row_it.value ->> 'item_name', '')), '') is not null;

      fwd := fn_receive_material(
        v_tx_id, _d(p,'transaction_date'),
        case when coalesce(p->>'tax_invoice_no','') <> '' and p->>'tax_invoice_no' <> '-'
             then p->>'tax_invoice_no' else v_tx_id end,
        'รับจาก ' || coalesce(nullif(p->>'contact_name',''),'ไม่ระบุชื่อ') ||
          case when coalesce(p->>'description','') <> '' then ' (' || (p->>'description') || ')' else '' end,
        fwd_items,
        nullif(p->>'entity_id',''));
    exception when others then
      warning := 'บันทึกบัญชีสำเร็จ แต่รับวัตถุดิบเข้าสต็อกผลิตไม่ได้: ' || sqlerrm ||
                 ' — ตรวจชื่อวัตถุดิบ/เพิ่มใน master แล้วบันทึกรับเองในแอปผลิต';
    end;
  end if;

  return jsonb_build_object('ok', true, 'tx_id', v_tx_id, 'warning', warning);
end $$;

-- ── 2. fn_bar_card_status — การ์ดบาร์ใบนี้บันทึกแล้วหรือยัง ────────────────────────────────
--    แถว BAR_*_CARD ใน integration_log อ่านได้เฉพาะ main (0140) ⇒ ต้องถามผ่านฟังก์ชัน · คืนแค่ { state, ref }
--    0140 จดทะเบียนกับบันทึกของจริงในทรานแซกชันเดียวกัน ⇒ now() เท่ากันพอดี ใช้หาเลขที่รายการได้
create or replace function fn_bar_card_status(p_entity text, p_kind text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_at timestamptz;
  v_ref text;
  v_status text;
begin
  if p_kind is null or p_kind not in ('bar_receive', 'bar_prep', 'bar_count') then
    raise exception 'ไม่รู้จักการ์ดชนิด %', coalesce(p_kind, '(ว่าง)');
  end if;
  select created_at into v_at from integration_log
   where tenant_id = v_tenant and status = 'ok'
     and action = upper(p_kind) || '_CARD'
     and idempotency_key = p_entity || ':' || btrim(coalesce(p_key, ''));
  if not found then return jsonb_build_object('state', 'none', 'ref', null); end if;
  if p_kind = 'bar_receive' then
    select 'รับเข้า #' || min(id) || case when count(*) > 1 then '–' || max(id) else '' end into v_ref
      from bar_receive where tenant_id = v_tenant and entity_id = p_entity and created_at = v_at;
  elsif p_kind = 'bar_prep' then
    select batch_id, status into v_ref, v_status from bar_prep_batch
     where tenant_id = v_tenant and entity_id = p_entity and started_at = v_at limit 1;
  end if;
  return jsonb_build_object('state', case when v_status = 'ยกเลิก' then 'void' else 'saved' end, 'ref', v_ref);
end $fn$;
revoke execute on function fn_bar_card_status(text, text, text) from public, anon, authenticated;
grant execute on function fn_bar_card_status(text, text, text) to authenticated;

notify pgrst, 'reload schema';

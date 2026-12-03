-- ============================================================================
-- 0125 ทาง Y เฟส 8 — ถอนการลงบัญชีเงินเดือนแล้วลงขาเดิมซ้ำได้ (D195)
--
-- 🔧 สร้างด้วย `node scripts/gen-0125.mjs` — ยก fn_post_payroll จาก 20261203000121_entity_workspace_payroll.sql
--    และ fn_unpost_payroll จาก 20261203000121_entity_workspace_payroll.sql (นิยามล่าสุด) แก้จุดที่มี ★ 0125
-- 🐞 บั๊กเดิมตั้งแต่ D66/0040: ถอน → ลงซ้ำ ชน unique tx_idem (บิลที่ยกเลิกยังถือ idempotency_key)
-- ✅ บิลที่ยกเลิกได้คีย์ใหม่ <คีย์เดิม>#void-<tx_id> · บิลยังอยู่เป็น "ยกเลิก" ตรวจย้อนได้
--    · ลงครั้งถัดไปซ่อมบิลที่ยกเลิกก่อน 0125 ให้เอง (ไม่มีขั้นซ่อมข้อมูลแยก)
-- ★ ไม่แตะสูตรเงิน · ลายเซ็นไม่เปลี่ยน · สิทธิ์ตั้งซ้ำเหมือน 0121 (D99)
-- ============================================================================

create or replace function fn_post_payroll(
  -- ★ 0121: กิจการของจอ = กิจการของงวด (ต้องเป็นกิจการที่เลือกอยู่ · entity_guard)
  p_entity    text,
  p_period_id text,
  p_kind      text,      -- รหัสขา (pay_post_legs.code)
  p_date      date,
  p_payload   jsonb      -- { entityId, accountName, category, contactName, description,
                         --   amount, lines:[{empId, contactName, description, amount}] }
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_dup boolean := false;
  v_state jsonb;
  v_tx_id text;
  v_tx_ids text[] := '{}';
  v_legs int;
  ln jsonb;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('pay.write') then raise exception 'ไม่มีสิทธิ์ลงบัญชีเงินเดือน'; end if;
  -- ★ 0121 (ทาง Y เฟส 5): งวดเป็นของกิจการ — กิจการของจอต้องเป็นกิจการที่เลือกอยู่
  --   (แทนด่าน my_entities ของ D120: my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ)
  --   แท็บค้างจอกิจการเก่า = บล็อกพร้อมบอกให้รีเฟรช ไม่ลงบัญชี/ถอนผิดกิจการเงียบ ๆ
  perform entity_guard(p_entity, 'pay.write');
  if coalesce(p_kind,'') = '' then raise exception 'ต้องระบุขาที่จะลงบัญชี'; end if;
  if p_date is null then raise exception 'ต้องระบุวันที่ลงบัญชี'; end if;

  select post_state into v_state from payroll_periods
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;   -- ★ กันแตะงวดของลูกค้าเจ้าอื่น
  if not found then return jsonb_build_object('ok', false, 'error', 'ไม่พบงวด ' || p_period_id); end if;

  v_state := coalesce(v_state, '{}'::jsonb);
  if v_state ? p_kind then
    return jsonb_build_object('ok', false, 'error', 'งวดนี้ลงบัญชีขานี้ไปแล้ว — ต้องถอนก่อนถึงจะลงใหม่ได้');
  end if;

  -- idempotency: insert ก่อนแล้วจับ unique_violation (ปลอดภัยกับ race — แพตเทิร์นจาก 0029)
  begin
    insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
    values (v_tenant, 'POST_PAYROLL', p_entity || ':' || p_period_id || '-' || p_kind, 'ok',
            'ลงบัญชีเงินเดือน ' || p_period_id || ' (' || p_kind || ')', p_payload);
  exception when unique_violation then
    v_dup := true;
  end;

  if not v_dup then
    -- ★ 0125 (D195): บิลของขานี้ที่ "ยกเลิก" ไปแล้ว (ถอนก่อน 0125 — คีย์ยังค้าง) ปล่อยคีย์คืน ไม่งั้นชน tx_idem
    --   คีย์ใหม่ = <คีย์เดิม>#void-<tx_id> (กติกาเดียวกับ fn_unpost_payroll) · แตะเฉพาะแถว "ยกเลิก" ของ tenant นี้
    --   ที่คีย์ตรงขานี้ (ก้อนเดียว) หรือขึ้นต้นด้วยคีย์ขานี้ + '-' (แยกรายคน) และยังไม่เคยถูกเปลี่ยน
    update transactions
       set idempotency_key = idempotency_key || '#void-' || tx_id
     where tenant_id = v_tenant
       and status = 'ยกเลิก'
       and idempotency_key is not null
       and position('#void-' in idempotency_key) = 0
       and (idempotency_key = p_entity || ':' || p_period_id || '-' || p_kind
            or left(idempotency_key, length(p_entity || ':' || p_period_id || '-' || p_kind) + 1)
               = p_entity || ':' || p_period_id || '-' || p_kind || '-');

    if jsonb_array_length(coalesce(p_payload->'lines','[]'::jsonb)) > 0 then
      -- แยกรายคน → ตรวจกับสลิปได้ทีละใบ
      for ln in select value from jsonb_array_elements(p_payload->'lines') loop
        if coalesce((ln->>'amount')::numeric, 0) <> 0 then
          v_tx_id := next_tx_id();
          insert into transactions(
            tenant_id, tx_id, transaction_date, type, account_name, category, contact_name,
            description, base_amount, amount_after_discount, net_amount,
            status, entity_id, payment_date, idempotency_key, source
          ) values (
            v_tenant, v_tx_id, p_date, 'รายจ่าย',
            nullif(p_payload->>'accountName',''), p_payload->>'category', ln->>'contactName',
            ln->>'description',
            (ln->>'amount')::numeric, (ln->>'amount')::numeric, (ln->>'amount')::numeric,
            'ปกติ', p_entity, p_date,
            p_entity || ':' || p_period_id || '-' || p_kind || '-' || (ln->>'empId'), 'payroll'
          );
          v_tx_ids := v_tx_ids || v_tx_id;
          update payroll_items set tx_id = v_tx_id
           where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id and emp_id = ln->>'empId';
        end if;
      end loop;
    else
      if coalesce((p_payload->>'amount')::numeric, 0) = 0 then
        return jsonb_build_object('ok', false, 'error', 'ยอดเป็นศูนย์ ไม่ต้องลงบัญชี');
      end if;
      v_tx_id := next_tx_id();
      insert into transactions(
        tenant_id, tx_id, transaction_date, type, account_name, category, contact_name,
        description, base_amount, amount_after_discount, net_amount,
        status, entity_id, payment_date, idempotency_key, source
      ) values (
        v_tenant, v_tx_id, p_date, 'รายจ่าย',
        nullif(p_payload->>'accountName',''), p_payload->>'category', p_payload->>'contactName',
        p_payload->>'description',
        (p_payload->>'amount')::numeric, (p_payload->>'amount')::numeric, (p_payload->>'amount')::numeric,
        'ปกติ', p_entity, p_date,
        p_entity || ':' || p_period_id || '-' || p_kind, 'payroll'
      );
      v_tx_ids := array[v_tx_id];
    end if;

    v_state := v_state || jsonb_build_object(
      p_kind, jsonb_build_object('txIds', to_jsonb(v_tx_ids), 'date', p_date)
    );
    select count(*) into v_legs from pay_post_legs where tenant_id = v_tenant and entity_id = p_entity and active;
    update payroll_periods set
      post_state = v_state,
      status = case when (select count(*) from jsonb_object_keys(v_state)) >= greatest(v_legs, 1)
                    then 'posted' else 'partial' end
     where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;
  end if;

  return jsonb_build_object('ok', true, 'duplicate', v_dup, 'tx_ids', to_jsonb(v_tx_ids));
end $$;
revoke execute on function fn_post_payroll(text, text, text, date, jsonb) from public, anon;
grant execute on function fn_post_payroll(text, text, text, date, jsonb) to authenticated, service_role;

create or replace function fn_unpost_payroll(p_entity text, p_period_id text, p_kind text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := my_tenant();
  v_state jsonb;
  v_ids jsonb;
  v_n int := 0;
begin
  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;
  if not has_cap('pay.write') then raise exception 'ไม่มีสิทธิ์ถอนการลงบัญชีเงินเดือน'; end if;
  -- ★ 0121 (ทาง Y เฟส 5): งวดเป็นของกิจการ — กิจการของจอต้องเป็นกิจการที่เลือกอยู่
  --   (แทนด่าน my_entities ของ D120: my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ)
  --   แท็บค้างจอกิจการเก่า = บล็อกพร้อมบอกให้รีเฟรช ไม่ลงบัญชี/ถอนผิดกิจการเงียบ ๆ
  perform entity_guard(p_entity, 'pay.write');

  select post_state into v_state from payroll_periods
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;
  if v_state is null then return jsonb_build_object('ok', false, 'error', 'ไม่พบงวด ' || p_period_id); end if;
  if not (v_state ? p_kind) then
    return jsonb_build_object('ok', false, 'error', 'ขานี้ยังไม่ได้ลงบัญชี');
  end if;

  v_ids := v_state -> p_kind -> 'txIds';
  -- ★ 0125 (D195): ยกเลิกแล้วปล่อยคีย์กันซ้ำคืน (<คีย์เดิม>#void-<tx_id>) — ไม่งั้นลงขาเดิมซ้ำชน tx_idem
  update transactions set status = 'ยกเลิก',
         idempotency_key = case
           when idempotency_key is null or position('#void-' in idempotency_key) > 0 then idempotency_key
           else idempotency_key || '#void-' || tx_id end
   where tenant_id = v_tenant
     and tx_id in (select jsonb_array_elements_text(coalesce(v_ids, '[]'::jsonb)));
  get diagnostics v_n = row_count;

  update integration_log set status = 'duplicate', message = 'ถอนการลงบัญชีเงินเดือน'
   where tenant_id = v_tenant and action = 'POST_PAYROLL' and status = 'ok'
     and (idempotency_key = p_entity || ':' || p_period_id || '-' || p_kind
          -- ★ 0121: คีย์รูปแบบเดิม (ลงก่อน 0121 ไม่มีกิจการในคีย์) — เฉพาะแถวที่ลงไว้ให้กิจการนี้
          or (idempotency_key = p_period_id || '-' || p_kind
              and coalesce(nullif(payload->>'entityId', ''), p_entity) = p_entity));

  update payroll_items set tx_id = null
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id
     and tx_id in (select jsonb_array_elements_text(coalesce(v_ids, '[]'::jsonb)));

  v_state := v_state - p_kind;
  update payroll_periods set
    post_state = v_state,
    status = case when v_state = '{}'::jsonb then 'draft' else 'partial' end
   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;

  return jsonb_build_object('ok', true, 'voided', v_n);
end $$;
revoke execute on function fn_unpost_payroll(text, text, text) from public, anon;
grant execute on function fn_unpost_payroll(text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';

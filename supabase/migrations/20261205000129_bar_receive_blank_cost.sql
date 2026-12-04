-- ============================================================================
-- 0129 บาร์ — รับของไม่กรอกราคา = ทุนต่อหน่วยคงเดิม (D213)
--
-- 🔧 สร้างด้วย `node scripts/gen-0129.mjs` — ยก fn_bar_receive จาก 20260912000066_bar_amount_guard.sql
--    และ fn_bar_receive_batch จาก 20260929000080_bar_stock_batch.sql (นิยามล่าสุด) แก้จุดที่มี ★ 0129
-- 🐞 เดิม: ช่องราคาว่าง = 0 บาท ⇒ ทุนเฉลี่ยลดลง กำไรบาร์ดูดีเกินจริง (พนักงานที่มองไม่เห็นต้นทุนเว้นว่างโดยไม่รู้ผล)
-- ✅ ว่าง = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนคงเดิม · พิมพ์ 0 = ของฟรีจริง (ถัวตามเดิม)
--    · bar_receive.cost_total ยังเก็บ 0 (ไม่แตะตาราง · ประวัติราคาแสดง "ไม่ได้กรอกราคา" อยู่แล้ว)
-- ★ ลายเซ็นไม่เปลี่ยน · สิทธิ์ตั้งซ้ำแบบเดิม (D99)
-- ============================================================================

create or replace function fn_bar_receive(
  p_entity text, p_item text, p_qty numeric, p_cost_total numeric,
  p_qty_pack numeric default null, p_date date default null,
  p_source text default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_prev bar_item%rowtype;
  v_new_cost numeric;
  v_id bigint;
begin
  if coalesce(p_qty, 0) <= 0 then raise exception 'จำนวนที่รับต้องมากกว่า 0'; end if;
  if coalesce(p_cost_total, 0) < 0 then raise exception 'ราคาที่จ่ายติดลบไม่ได้'; end if;

  select * into v_prev from bar_item
   where tenant_id = v_tenant and entity_id = p_entity and item_id = p_item for update;
  if not found then raise exception 'ไม่พบวัตถุดิบ % ในบาร์', p_item; end if;

  -- 🚨 สต็อกเดิม ≤ 0 → ใช้ราคาล็อตใหม่ล้วน · เอาสูตรถัวเฉลี่ยไปใช้กับยอดติดลบ
  --    จะได้ต้นทุน**ติดลบ** แล้วกำไรพองมหาศาลโดยไม่มีอะไรฟ้อง (ตรงกับ golden B3)
  -- ★ 0129 (D213): ราคาว่าง (null) = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนต่อหน่วยคงเดิม (ไม่ถัวกับ 0)
  --   พิมพ์ 0 มา = ของฟรีจริง → ถัวตามสูตรเดิม (golden B3) · ฝาแฝด: receiveCost() ใน lib/bar/cost.ts
  if p_cost_total is null then
    v_new_cost := v_prev.cost_per_unit;
  elsif v_prev.qty > 0 then
    v_new_cost := round((v_prev.qty * v_prev.cost_per_unit + coalesce(p_cost_total, 0))
                        / (v_prev.qty + p_qty), 4);
  else
    v_new_cost := round(coalesce(p_cost_total, 0) / p_qty, 4);
  end if;

  insert into bar_receive(tenant_id, entity_id, doc_date, item_id, qty_pack, qty,
                          cost_total, source, note)
  values (v_tenant, p_entity,
          coalesce(p_date, (now() at time zone 'Asia/Bangkok')::date),
          p_item, p_qty_pack, p_qty, coalesce(p_cost_total, 0), p_source, p_note)
  returning id into v_id;

  update bar_item set cost_per_unit = v_new_cost
   where tenant_id = v_tenant and entity_id = p_entity and item_id = p_item;

  perform bar_apply_move(v_tenant, p_entity, p_item, p_qty, 'รับเข้า', v_id::text, p_source);

  return jsonb_build_object('ok', true, 'receive_id', v_id, 'cost_per_unit', v_new_cost);
end $fn$;
revoke execute on function fn_bar_receive(text, text, numeric, numeric, numeric, date, text, text) from public, anon;
grant execute on function fn_bar_receive(text, text, numeric, numeric, numeric, date, text, text) to authenticated;

create or replace function fn_bar_receive_batch(
  p_entity text, p_rows jsonb,
  p_date date default null, p_source text default null, p_note text default null
) returns jsonb
language plpgsql security invoker set search_path = public as $fn$
declare
  v_row jsonb;
  v_i int := 0;
  v_name text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'ไม่มีรายการให้รับเข้า';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    begin
      perform fn_bar_receive(
        p_entity,
        v_row->>'item',
        (v_row->>'qty')::numeric,
        -- ★ 0129 (D213): ว่าง = null ส่งต่อ (fn_bar_receive คงทุนเดิม) · เดิม coalesce เป็น 0 = ของฟรี
        nullif(v_row->>'cost_total', '')::numeric,
        (v_row->>'qty_pack')::numeric,
        p_date, p_source, p_note
      );
    exception when others then
      select name into v_name from bar_item where entity_id = p_entity and item_id = v_row->>'item';
      raise exception 'แถว % (%): %', coalesce((v_row->>'row')::int, v_i), coalesce(v_name, v_row->>'item'), sqlerrm;
    end;
  end loop;

  return jsonb_build_object('ok', true, 'count', v_i);
end $fn$;
revoke execute on function fn_bar_receive_batch(text, jsonb, date, text, text) from public, anon;
grant execute on function fn_bar_receive_batch(text, jsonb, date, text, text) to authenticated;

notify pgrst, 'reload schema';

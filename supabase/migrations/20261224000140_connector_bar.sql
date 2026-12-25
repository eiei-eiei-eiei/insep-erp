-- ─────────────────────────────────────────────────────────────────────────────
-- 0140 — บาร์ผ่าน Claude connector: กันการ์ดใบเดิมถูกกดซ้ำ (D236)
--
-- ปัญหา: fn_bar_receive_batch / fn_bar_prep_start ไม่มีตัวกันซ้ำ — ในแอปจอล้างฟอร์มหลังบันทึก
--   แต่การ์ดใน Claude ค้างอยู่ในแชท เปิดแชทกลับมาแล้วปุ่มยังอยู่ = กดซ้ำได้ (ของเข้าสองเท่า · ทุนเพี้ยน)
-- ทางแก้: การ์ดแต่ละใบมีรหัส (p_key) — จดลง integration_log (unique tenant+action+key ของแถว ok)
--   ใน transaction เดียวกับการเขียนสต็อก ⇒ กดพร้อมกันสองที่ก็เข้าครั้งเดียว · ล้มกลางทาง = คีย์ถูกถอยด้วย กดใหม่ได้
--
-- ★ ไม่มีสูตรใหม่: เรียก fn_bar_receive (ทุนถัวเฉลี่ย B3 · D213) และ fn_bar_prep_start (D130) ตัวเดิมทั้งก้อน
-- ⛓ ไม่แตะตารางฝั่งผลิต/ขาย · ไม่ลงบัญชี · ไม่มีตารางใหม่
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. cap ของ action ใหม่ (ยกจาก 20261222000131 · เติมเฉพาะบรรทัด ★ 0140) ───────
create or replace function integration_log_cap(p_action text) returns text
language sql immutable set search_path = public as $$
  select case
    -- เงินเดือน: ลงบัญชีรายขา (ชื่อ+ยอดรายคนใน payload) · 'POST_PAYROLL_<kind>' ของ 0040 ด้วย
    when left(p_action, 12) = 'POST_PAYROLL'                          then 'pay.read'
    -- ขาย: รับเงิน/ตัดสต็อกสุรา (หน้าประวัติเชื่อมระบบของฝ่ายขายอ่าน 2 ตัวนี้)
    when p_action in ('RECEIVE_REVENUE', 'SELL_PRODUCT')              then 'sales.read'
    -- บัญชี: ต้นทุนวัตถุดิบจากบิล (D79) · จ่าย/ถอนจ่ายภาษี (D88) · เตือนกำหนดยื่นภาษี
    when p_action in ('RECEIVE_MATERIAL', 'PAY_TAX', 'UNPAY_TAX', 'TAX_REMINDER') then 'acct.read'
    -- ผลิต: เตือนงบเดือนสรรพสามิต (D92)
    when p_action = 'EXCISE_REMINDER'                                 then 'prod.read'
    -- ผลิต: ตรวจสต็อกอัตโนมัติรายสัปดาห์ (D225) — สรุปต่อรอบ ไม่มียอดรายสินค้า
    when p_action = 'STOCK_CHECK'                                     then 'prod.read'
    -- ผลิต: หลักฐานสต็อกเพี้ยนรายสินค้า (D225) — main เท่านั้น: integration_log ไม่มี entity_id ให้ RLS กรอง (D120)
    when p_action = 'STOCK_DRIFT'                                     then 'admin'
    -- บาร์: เตือนลงบัญชีรายวัน (D96)
    when p_action = 'BAR_POST_REMINDER'                               then 'bar.read'
    -- ★ 0140 — การ์ดบาร์ใน Claude (D236): แถวมีไว้กันกดซ้ำอย่างเดียว ไม่มีจอไหนอ่าน ·
    --   integration_log ไม่มี entity_id ให้ RLS กรอง (D120) ⇒ main เท่านั้น
    when p_action = 'BAR_RECEIVE_CARD'                                then 'admin'
    when p_action = 'BAR_PREP_CARD'                                   then 'admin'
    when p_action = 'BAR_COUNT_CARD'                                  then 'admin'
    else 'admin'
  end
$$;

-- ── 2. จองรหัสการ์ด — true = ใบนี้ยังไม่เคยบันทึก · false = บันทึกไปแล้ว ─────────────
--    ★ ตัวช่วยภายใน: เรียกจาก 3 ฟังก์ชันข้างล่างเท่านั้น (ผู้ใช้เรียกตรงไม่ได้)
create or replace function bar_card_claim(p_tenant uuid, p_entity text, p_action text, p_key text)
returns boolean
language plpgsql security definer set search_path = public as $fn$
declare v_id bigint;
begin
  if length(btrim(coalesce(p_key, ''))) < 8 then
    raise exception 'การ์ดนี้ไม่มีรหัสกันกดซ้ำ — ให้ Claude เปิดการ์ดใหม่';
  end if;
  insert into integration_log(tenant_id, action, idempotency_key, status, message, payload)
  values (p_tenant, p_action, p_entity || ':' || btrim(p_key), 'ok', 'บันทึกจากการ์ด Claude',
          jsonb_build_object('entity_id', p_entity))
  on conflict (tenant_id, action, idempotency_key) where status = 'ok' and idempotency_key is not null
  do nothing
  returning id into v_id;
  return v_id is not null;
end $fn$;
revoke execute on function bar_card_claim(uuid, text, text, text) from public, anon, authenticated;

-- ── 3. รับของเข้าจากการ์ด — เพิ่มวัตถุดิบใหม่ + รับของ ในคำสั่งเดียว (เข้าหมดหรือไม่เข้าเลย) ──
--    p_new  = [{ ref, name, unit, pack_size?, pack_label? }]     ref = ชื่อชั่วคราวที่แถวใน p_rows อ้าง
--    p_rows = [{ row, item? | new_ref?, qty, qty_pack, cost_total? }]   cost_total ว่าง = ไม่รู้ราคา (D213)
create or replace function fn_bar_receive_card(
  p_entity text, p_key text, p_new jsonb, p_rows jsonb,
  p_date date default null, p_source text default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_row jsonb;
  v_i int := 0;
  v_added int := 0;
  v_ids jsonb := '{}'::jsonb;
  v_id text;
  v_name text;
  v_stamp text := upper(to_hex((extract(epoch from clock_timestamp()) * 1000)::bigint));
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'ไม่มีรายการให้รับเข้า';
  end if;
  if p_date is not null and p_date > (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'วันที่รับของเป็นวันในอนาคตไม่ได้';
  end if;
  if not bar_card_claim(v_tenant, p_entity, 'BAR_RECEIVE_CARD', p_key) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'count', 0, 'added', 0);
  end if;

  for v_row in select value from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) loop
    v_added := v_added + 1;
    v_name := btrim(coalesce(v_row->>'name', ''));
    if v_name = '' or btrim(coalesce(v_row->>'unit', '')) = '' then
      raise exception 'วัตถุดิบใหม่ต้องมีชื่อและหน่วย';
    end if;
    if nullif(v_row->>'pack_size', '')::numeric <= 0 then
      raise exception '%: ขนาดต่อหน่วยซื้อต้องมากกว่า 0', v_name;
    end if;
    if exists (select 1 from bar_item where tenant_id = v_tenant and entity_id = p_entity
                 and lower(btrim(name)) = lower(v_name)) then
      raise exception 'มีวัตถุดิบชื่อ % อยู่แล้ว — เลือกของเดิมแทน', v_name;
    end if;
    v_id := 'I-' || v_stamp || '-' || v_added;
    insert into bar_item(tenant_id, entity_id, item_id, name, unit, pack_size, pack_label, active)
    values (v_tenant, p_entity, v_id, v_name, btrim(v_row->>'unit'),
            nullif(v_row->>'pack_size', '')::numeric,
            nullif(btrim(coalesce(v_row->>'pack_label', '')), ''), true);
    v_ids := v_ids || jsonb_build_object(v_row->>'ref', v_id);
  end loop;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    v_id := coalesce(nullif(v_row->>'item', ''), v_ids->>(v_row->>'new_ref'));
    begin
      perform fn_bar_receive(
        p_entity, v_id, (v_row->>'qty')::numeric,
        nullif(v_row->>'cost_total', '')::numeric,
        (v_row->>'qty_pack')::numeric, p_date, p_source, p_note);
    exception when others then
      v_name := null;
      select name into v_name from bar_item
       where tenant_id = v_tenant and entity_id = p_entity and item_id = v_id;
      raise exception 'แถว % (%): %', coalesce((v_row->>'row')::int, v_i), coalesce(v_name, v_id, '?'), sqlerrm;
    end;
  end loop;

  return jsonb_build_object('ok', true, 'duplicate', false, 'count', v_i, 'added', v_added);
end $fn$;
revoke execute on function fn_bar_receive_card(text, text, jsonb, jsonb, date, text, text) from public, anon, authenticated;
grant execute on function fn_bar_receive_card(text, text, jsonb, jsonb, date, text, text) to authenticated;
comment on function fn_bar_receive_card(text, text, jsonb, jsonb, date, text, text) is
  'D236 — รับของเข้าบาร์จากการ์ด Claude: เพิ่มวัตถุดิบใหม่ + รับของในทรานแซกชันเดียว · การ์ดใบเดิมกดซ้ำ = duplicate ไม่เข้าซ้ำ';

-- ── 4. ทำของทำเองจากการ์ด — fn_bar_prep_start ตัวเดิม + กันกดซ้ำ ─────────────────
create or replace function fn_bar_prep_card(
  p_entity text, p_key text, p_item_id text, p_multiplier numeric, p_inputs jsonb,
  p_yield numeric, p_note text, p_business_date date
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
begin
  if p_business_date is null then raise exception 'ไม่รู้วันที่ทำ'; end if;
  if p_business_date > (now() at time zone 'Asia/Bangkok')::date then
    raise exception 'วันที่ทำเป็นวันในอนาคตไม่ได้';
  end if;
  if not bar_card_claim(v_tenant, p_entity, 'BAR_PREP_CARD', p_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  return fn_bar_prep_start(p_entity, p_item_id, p_multiplier, p_inputs, p_yield, p_note, p_business_date)
         || jsonb_build_object('duplicate', false);
end $fn$;
revoke execute on function fn_bar_prep_card(text, text, text, numeric, jsonb, numeric, text, date) from public, anon, authenticated;
grant execute on function fn_bar_prep_card(text, text, text, numeric, jsonb, numeric, text, date) to authenticated;
comment on function fn_bar_prep_card(text, text, text, numeric, jsonb, numeric, text, date) is
  'D236 — ทำล็อตของทำเองจากการ์ด Claude (เรียก fn_bar_prep_start) · การ์ดใบเดิมกดซ้ำ = duplicate ไม่ตัดของซ้ำ';

-- ── 5. นับสต็อกจากการ์ด — fn_bar_adjust ตัวเดิม + กันกดซ้ำ + กันยอดขยับระหว่างนับ ───────
--    p_rows = [{ row, item, qty_before, qty_after, note? }]
--    🚨 การ์ดนับเขียน "ยอดที่นับได้" ทับยอดในระบบ — ถ้ามีการขาย/รับของหลังเปิดการ์ด การเขียนทับ = ลบการขายนั้นทิ้งเงียบ ๆ
--       ⇒ ยอดในระบบ ณ ตอนกดต้องเท่ากับที่การ์ดแสดง (qty_before) ไม่งั้นหยุดทั้งชุด
--    ★ นับได้เท่ายอดในระบบ = ข้าม (fn_bar_adjust ถือว่าไม่มีอะไรต้องปรับ)
create or replace function fn_bar_count_card(p_entity text, p_key text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_row jsonb;
  v_cur numeric;
  v_name text;
  v_done int := 0;
  v_same int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'ไม่มีรายการที่นับ';
  end if;
  if not bar_card_claim(v_tenant, p_entity, 'BAR_COUNT_CARD', p_key) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'count', 0, 'same', 0);
  end if;
  for v_row in select value from jsonb_array_elements(p_rows) loop
    select qty, name into v_cur, v_name from bar_item
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_row->>'item' for update;
    if not found then raise exception 'ไม่พบวัตถุดิบ % ในบาร์', v_row->>'item'; end if;
    if (v_row->>'qty_after')::numeric is null or (v_row->>'qty_after')::numeric < 0 then
      raise exception '%: ยอดที่นับได้ต้องเป็น 0 ขึ้นไป', v_name;
    end if;
    -- เผื่อเศษทศนิยมจาก JSON (numeric ยาวกว่าเลขของ JavaScript)
    if (v_row->>'qty_before')::numeric is null or abs((v_row->>'qty_before')::numeric - v_cur) > 0.0001 then
      raise exception '%: ยอดในระบบเปลี่ยนจาก % เป็น % หลังเปิดการ์ด (มีการขาย/รับของ) — กดตรวจใหม่แล้วเช็คยอดนับอีกครั้ง',
        v_name, trim_scale((v_row->>'qty_before')::numeric), trim_scale(v_cur);
    end if;
    if v_cur = (v_row->>'qty_after')::numeric then
      v_same := v_same + 1;
    else
      perform fn_bar_adjust(p_entity, v_row->>'item', (v_row->>'qty_after')::numeric, 'ปรับยอด',
                            nullif(btrim(coalesce(v_row->>'note', '')), ''));
      v_done := v_done + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'duplicate', false, 'count', v_done, 'same', v_same);
end $fn$;
revoke execute on function fn_bar_count_card(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_bar_count_card(text, text, jsonb) to authenticated;
comment on function fn_bar_count_card(text, text, jsonb) is
  'D236 — นับสต็อกบาร์จากการ์ด Claude (เรียก fn_bar_adjust) · ยอดขยับหลังเปิดการ์ด = หยุด · การ์ดใบเดิมกดซ้ำ = duplicate';

notify pgrst, 'reload schema';

-- D248 — บาร์: นับสต็อกแบบไม่ทับยอดขาย · จุดเก็บ · จดว่านับแล้วแม้ยอดตรง · ของเสียจากมือถือ
--
-- 🚨 สร้างด้วย scripts/gen/gen-0145.mjs — ห้ามแก้ไฟล์ migration ตรง ๆ (แก้ที่ 0145-header.sql หรือสคริปต์)
--
-- ปัญหาเดิม
--   1. การนับเขียน "ยอดที่นับได้" ทับยอดในระบบตอนกดบันทึก ⇒ ของที่ขายไประหว่างนับจนถึงกดบันทึก หายจากการหักเงียบ ๆ
--      (นับจิน 700 ตอน 21:00 · ขายไป 90 · กดบันทึก 21:30 ⇒ ระบบได้ 700 ทั้งที่เหลือ 610)
--   2. นับแล้วตรงกับระบบ = ไม่มีอะไรถูกจด ⇒ ไม่มีทางรู้ว่าตัวไหนนับล่าสุดเมื่อไร / คืนนี้ควรนับตัวไหน
--
-- หลัก
--   · การนับ 1 ครั้ง = แถวใน bar_move ที่ `counted_at` ไม่ว่าง (= เวลาที่นับจริง) · ตรงกับระบบก็จด (delta 0)
--   · ยอดหลังบันทึก = ที่นับได้ + ของที่เข้า/ออกหลังเวลาที่นับ ⇒ ได้ผลเท่ากับกดบันทึกตั้งแต่วินาทีที่นับ
--     บันทึกซ้ำ (เน็ตหลุดก่อนได้คำตอบ) ก็ได้ยอดเดิม
--   · เวลาที่นับส่งมาเป็น "กี่วินาทีที่แล้ว" ไม่ใช่เวลาบนนาฬิกาเครื่อง (นาฬิกามือถือตั้งผิดแล้วยอดต้องไม่เพี้ยน)

-- ── 1. คอลัมน์ ────────────────────────────────────────────────────────────────
alter table bar_item add column if not exists place text;
alter table bar_item drop constraint if exists bar_item_place_check;
alter table bar_item add constraint bar_item_place_check
  check (place is null or (place = btrim(place) and length(place) between 1 and 40));
comment on column bar_item.place is
  'D248 — จุดเก็บของวัตถุดิบ (ชั้นเหล้า · ตู้เย็น …) ใช้เดินนับทีละจุด · null = ยังไม่ตั้ง · รายชื่อจุดเก็บ = ค่าที่มีใช้อยู่ ไม่มีตารางแยก';

alter table bar_move add column if not exists counted_at timestamptz;
comment on column bar_move.counted_at is
  'D248 — ไม่ว่าง = แถวนี้มาจากการนับของจริง ณ เวลานี้ (delta 0 = นับแล้วตรง) · ว่าง = ของเข้า/ออกจริง';
create index if not exists bar_move_counted_idx on bar_move (tenant_id, entity_id, item_id, counted_at desc)
  where counted_at is not null;

-- ── 2. จดการนับ 1 ตัว (ตัวช่วยภายใน) — แถวของวัตถุดิบต้องถูกล็อกมาก่อนแล้ว ─────────────
--    ★ delta 0 ไม่ผ่าน bar_apply_move: ยอดไม่ขยับ ไม่ต้องเขียน bar_item (audit จะได้แถวเปล่า ๆ ทุกคืน)
create or replace function bar_count_move(
  p_tenant uuid, p_entity text, p_item text, p_before numeric, p_after numeric,
  p_at timestamptz, p_reason text, p_note text
) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if p_after = p_before then
    insert into bar_move(tenant_id, entity_id, item_id, delta, qty_after, reason, note, counted_at)
    values (p_tenant, p_entity, p_item, 0, p_before, 'ปรับยอด', p_note, p_at);
    return;
  end if;
  perform bar_apply_move(p_tenant, p_entity, p_item, p_after - p_before, p_reason, null, p_note);
  update bar_move set counted_at = p_at
   where tenant_id = p_tenant and entity_id = p_entity
     and id = currval(pg_get_serial_sequence('public.bar_move', 'id'));
end $fn$;
revoke execute on function bar_count_move(uuid, text, text, numeric, numeric, timestamptz, text, text) from public, anon, authenticated;

-- ── 3. บันทึกการนับทั้งชุด ────────────────────────────────────────────────────
--    p_rows = [{ item, qty, ago, same?, base?, reason?, note? }]
--      qty  = ที่นับได้ (หน่วยที่สูตรใช้) · ago = นับไปกี่วินาทีแล้ว
--      same = แตะ "ตรงกับระบบ" (qty = ยอดที่จอแสดงตอนแตะ · base = เวลาที่จออ่านยอดนั้นมา)
--    p_dry  = true ⇒ คิดให้ดูว่าจะเปลี่ยนเป็นเท่าไร ไม่บันทึก (หน้าตรวจก่อนบันทึก)
--    คืน rows ต่อตัว: status same (ตรง) · adjusted (ปรับ) · newer (มีคนนับหลังจากนี้แล้ว — ไม่แตะ) · gone (ไม่มีวัตถุดิบนี้แล้ว)
create or replace function fn_bar_count(p_entity text, p_rows jsonb, p_dry boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_row jsonb;
  v_item text;
  v_name text;
  v_reason text;
  v_note text;
  v_qty numeric;
  v_ago numeric;
  v_at timestamptz;
  v_from timestamptz;
  v_last timestamptz;
  v_before numeric;
  v_after numeric;
  v_moved numeric;
  v_status text;
  v_out jsonb := '[]'::jsonb;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'ไม่มีรายการที่นับ';
  end if;
  if (select count(*) <> count(distinct value->>'item') from jsonb_array_elements(p_rows)) then
    raise exception 'มีวัตถุดิบซ้ำกันในชุดที่นับ — รีเฟรชหน้าแล้วลองใหม่';
  end if;

  -- เรียงตามรหัส: สองเครื่องบันทึกพร้อมกันล็อกลำดับเดียวกัน ไม่ค้างกันเอง
  for v_row in select value from jsonb_array_elements(p_rows) order by value->>'item' loop
    v_item := v_row->>'item';
    v_qty := (v_row->>'qty')::numeric;
    v_ago := greatest(0, coalesce((v_row->>'ago')::numeric, 0));
    v_reason := coalesce(nullif(v_row->>'reason', ''), 'ปรับยอด');
    v_note := nullif(btrim(coalesce(v_row->>'note', '')), '');

    select qty, name into v_before, v_name from bar_item
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_item for update;
    if not found then
      v_out := v_out || jsonb_build_object('item', v_item, 'status', 'gone');
      continue;
    end if;
    if v_reason not in ('ปรับยอด', 'เสียหาย', 'ชิม/เทสต์') then
      raise exception '%: เหตุผลไม่ถูกต้อง (ปรับยอด · เสียหาย · ชิม/เทสต์)', v_name;
    end if;
    if v_qty is null then raise exception '%: ต้องระบุยอดที่นับได้', v_name; end if;
    -- ทิ้งไว้เกินสัปดาห์ = ของขยับไปหลายรอบแล้ว (และรอบก่อนหน้านั้นอาจถูกนับใหม่ไปแล้ว) ให้นับใหม่
    if v_ago > 7 * 86400 then
      raise exception '%: นับไว้นานเกิน 7 วันแล้ว — นับตัวนี้ใหม่', v_name;
    end if;

    v_at := now() - make_interval(secs => v_ago::double precision);
    v_from := v_at;
    if coalesce((v_row->>'same')::boolean, false) and nullif(v_row->>'base', '') is not null then
      -- "ตรงกับระบบ" เทียบกับยอดที่จอแสดง ซึ่งอ่านมาก่อนหน้านั้น ⇒ นับของที่เข้า/ออกต่อจากตอนที่อ่าน
      v_from := least(v_at, (v_row->>'base')::timestamptz);
      if v_from < v_at - interval '7 days' then
        raise exception '%: ยอดบนจอเก่าเกินไป — รีเฟรชหน้าแล้วนับตัวนี้ใหม่', v_name;
      end if;
    elsif v_qty < 0 then
      raise exception '%: ยอดที่นับได้ต้องเป็น 0 ขึ้นไป', v_name;
    end if;

    select max(counted_at) into v_last from bar_move
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_item and counted_at is not null;
    select coalesce(sum(delta), 0) into v_moved from bar_move
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_item
       and moved_at > v_from and counted_at is null;
    v_after := v_qty + v_moved;

    -- "ตรงกับระบบ" และไม่มีใครนับแก้ยอดหลังจอนี้โหลด = ยอดเดิมเป๊ะ (ไม่บวกลบซ้ำ — ของที่เข้า/ออกพอดีตอนจอกำลังอ่านนับได้สองทาง)
    if coalesce((v_row->>'same')::boolean, false) and not exists (
      select 1 from bar_move
       where tenant_id = v_tenant and entity_id = p_entity and item_id = v_item
         and counted_at is not null and moved_at > v_from and delta <> 0
    ) then
      v_after := v_before;
    end if;
    -- เลขบนจอแสดงทศนิยม 2 ตำแหน่ง — ต่างกันน้อยกว่านั้นคือพิมพ์ตรงแล้ว
    if abs(v_after - v_before) < 0.005 then v_after := v_before; end if;

    if v_after = v_before then
      v_status := 'same';
    elsif v_last > v_at then
      v_status := 'newer';
      v_after := v_before;
    else
      v_status := 'adjusted';
    end if;

    -- กดบันทึกซ้ำ/เพิ่งมีคนนับ (ใน 2 นาที) แล้วยอดเท่าเดิม ⇒ ไม่ต้องจดซ้ำอีกแถว
    if not p_dry and (v_status = 'adjusted' or (v_status = 'same' and (v_last is null or v_last < v_at - interval '2 minutes'))) then
      perform bar_count_move(v_tenant, p_entity, v_item, v_before, v_after, v_at, v_reason, v_note);
    end if;
    v_out := v_out || jsonb_build_object('item', v_item, 'status', v_status, 'before', v_before, 'after', v_after,
                                         'moved', v_moved, 'last', v_last);
  end loop;
  return jsonb_build_object('ok', true, 'dry', p_dry, 'rows', v_out);
end $fn$;
revoke execute on function fn_bar_count(text, jsonb, boolean) from public, anon, authenticated;
grant execute on function fn_bar_count(text, jsonb, boolean) to authenticated;
comment on function fn_bar_count(text, jsonb, boolean) is
  'D248 — บันทึกการนับสต็อกบาร์ทั้งชุด: ยอดใหม่ = ที่นับได้ + ของที่เข้า/ออกหลังเวลาที่นับ · ตรงก็จดว่านับแล้ว · p_dry = คิดให้ดูอย่างเดียว';

-- ── 4. ของเสีย / ชิม — หักเท่าที่เสีย (ไม่ต้องนับทั้งขวด) ──────────────────────────
create or replace function fn_bar_waste(
  p_entity text, p_key text, p_item text, p_qty numeric,
  p_reason text default 'เสียหาย', p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_after numeric;
begin
  if p_reason not in ('เสียหาย', 'ชิม/เทสต์') then
    raise exception 'เหตุผลไม่ถูกต้อง (เสียหาย · ชิม/เทสต์)';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
  if not bar_card_claim(v_tenant, p_entity, 'BAR_WASTE', p_key) then
    select qty into v_after from bar_item
     where tenant_id = v_tenant and entity_id = p_entity and item_id = p_item;
    return jsonb_build_object('ok', true, 'duplicate', true, 'after', v_after);
  end if;
  v_after := bar_apply_move(v_tenant, p_entity, p_item, -p_qty, p_reason, null,
                            nullif(btrim(coalesce(p_note, '')), ''));
  return jsonb_build_object('ok', true, 'duplicate', false, 'after', v_after);
end $fn$;
revoke execute on function fn_bar_waste(text, text, text, numeric, text, text) from public, anon, authenticated;
grant execute on function fn_bar_waste(text, text, text, numeric, text, text) to authenticated;
comment on function fn_bar_waste(text, text, text, numeric, text, text) is
  'D248 — หักของเสีย/ชิม เท่าจำนวนที่กรอก · รหัสเดิมกดซ้ำ = duplicate ไม่หักซ้ำ';

-- ── 5. ข้อมูลเลือก "คืนนี้ควรนับตัวไหน" ─────────────────────────────────────────
--    p_since = เวลาเริ่มวันขายนี้ · ทุกค่าที่ใช้จัดลำดับคิดจากก่อนเวลานี้ ⇒ รายชื่อคงเดิมทั้งคืน ทุกเครื่องเห็นเหมือนกัน
--    ★ used = กติกาเดียวกับ usageByItem() ใน lib/bar/forecast.ts (เทสเทียบกันอยู่) · ตัวเลือก/เหตุผลตัดสินที่ lib/bar/countPlan.ts
--    invoker: อ่านตามสิทธิ์ผู้ใช้ (RLS) — ไม่มีราคาทุนในผลลัพธ์
create or replace function fn_bar_count_plan(p_entity text, p_since timestamptz)
returns table (item_id text, used numeric, last_before timestamptz, counted timestamptz, qty_start numeric)
language sql stable security invoker set search_path = public as $fn$
  select i.item_id, greatest(0, coalesce(u.used, 0)), c.last_before, c.counted, i.qty - coalesce(t.delta, 0)
  from bar_item i
  left join (
    select m.item_id, -sum(m.delta) as used from bar_move m
     where m.tenant_id = (select my_tenant()) and m.entity_id = p_entity
       and m.moved_at >= p_since - interval '30 days' and m.moved_at < p_since
       and m.reason not in ('รับเข้า', 'ปรับยอด')
       and not (m.reason = 'ทำของ' and coalesce(m.note, '') = 'ยกเลิกล็อต' and m.delta < 0)
     group by m.item_id
  ) u on u.item_id = i.item_id
  left join (
    select m.item_id,
           max(m.counted_at) filter (where m.counted_at < p_since) as last_before,
           max(m.counted_at) filter (where m.counted_at >= p_since) as counted
      from bar_move m
     where m.tenant_id = (select my_tenant()) and m.entity_id = p_entity and m.counted_at is not null
     group by m.item_id
  ) c on c.item_id = i.item_id
  left join (
    select m.item_id, sum(m.delta) as delta from bar_move m
     where m.tenant_id = (select my_tenant()) and m.entity_id = p_entity and m.moved_at >= p_since
     group by m.item_id
  ) t on t.item_id = i.item_id
  where i.tenant_id = (select my_tenant()) and i.entity_id = p_entity
$fn$;
revoke execute on function fn_bar_count_plan(text, timestamptz) from public, anon, authenticated;
grant execute on function fn_bar_count_plan(text, timestamptz) to authenticated;
comment on function fn_bar_count_plan(text, timestamptz) is
  'D248 — ต่อวัตถุดิบ: ใช้ไปเท่าไรใน 30 วันก่อนวันขายนี้ · นับล่าสุดก่อนวันนี้/ในวันนี้ · ยอดต้นวัน';

-- ── 6. สิทธิ์เห็นแถวกันกดซ้ำของ "ของเสีย" ──
--    ยกจาก 20261224000140_connector_bar.sql · เปลี่ยนเฉพาะจุดที่มี ★ 0145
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
    -- ★ 0145 — ของเสีย/ชิม จากหน้าบาร์ (D248): แถวกันกดซ้ำแบบเดียวกัน
    when p_action = 'BAR_WASTE'                                       then 'admin'
    else 'admin'
  end
$$;

-- ── 7. ปรับยอดทีละตัว = การนับ ⇒ จดเวลาที่นับ ──
--    ยกจาก 20260912000065_bar_rpc.sql · เปลี่ยนเฉพาะจุดที่มี ★ 0145
create or replace function fn_bar_adjust(
  p_entity text, p_item text, p_qty_after numeric,
  p_reason text default 'ปรับยอด', p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_prev numeric;
begin
  if p_reason not in ('ปรับยอด', 'เสียหาย', 'ชิม/เทสต์') then
    raise exception 'เหตุผลไม่ถูกต้อง (ปรับยอด · เสียหาย · ชิม/เทสต์)';
  end if;
  if p_qty_after is null then raise exception 'ต้องระบุยอดที่นับได้'; end if;

  select qty into v_prev from bar_item
   where tenant_id = v_tenant and entity_id = p_entity and item_id = p_item for update;
  if not found then raise exception 'ไม่พบวัตถุดิบ % ในบาร์', p_item; end if;
  if v_prev = p_qty_after then
    raise exception 'ยอดเท่าเดิม (%) ไม่มีอะไรต้องปรับ', v_prev;
  end if;

  -- ★ 0145 (D248): เดิม bar_apply_move ตรง ๆ — ไม่มีเวลาที่นับ
  perform bar_count_move(v_tenant, p_entity, p_item, v_prev, p_qty_after, now(), p_reason, p_note);
  return jsonb_build_object('ok', true, 'before', v_prev, 'after', p_qty_after);
end $fn$;

-- ── 8. การ์ดนับของ Claude: ตรงกับระบบ = จดว่านับแล้ว ──
--    ยกจาก 20261224000140_connector_bar.sql · เปลี่ยนเฉพาะจุดที่มี ★ 0145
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
      -- ★ 0145 (D248): นับแล้วตรงก็คือนับแล้ว
      perform bar_count_move(v_tenant, p_entity, v_row->>'item', v_cur, v_cur, now(), 'ปรับยอด',
                             nullif(btrim(coalesce(v_row->>'note', '')), ''));
    else
      perform fn_bar_adjust(p_entity, v_row->>'item', (v_row->>'qty_after')::numeric, 'ปรับยอด',
                            nullif(btrim(coalesce(v_row->>'note', '')), ''));
      v_done := v_done + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'duplicate', false, 'count', v_done, 'same', v_same);
end $fn$;

-- ── 9. ยกเลิกล็อตของทำเอง: "นับแล้วตรง" ไม่นับเป็นการเคลื่อนไหวตามหลัง ──
--    ยกจาก 20261025000092_bar_prep.sql · เปลี่ยนเฉพาะจุดที่มี ★ 0145
create or replace function fn_bar_prep_cancel(p_entity text, p_batch_id text)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tenant uuid := bar_guard(p_entity, 'bar.write');
  v_b bar_prep_batch%rowtype;
  v_in_id bigint;
  v_last bigint;
  v_rec record;
begin
  select * into v_b from bar_prep_batch
   where tenant_id = v_tenant and entity_id = p_entity and batch_id = p_batch_id for update;
  if not found then raise exception 'ไม่พบล็อต %', p_batch_id; end if;
  if v_b.status = 'ยกเลิก' then raise exception 'ล็อต % ถูกยกเลิกไปแล้ว', p_batch_id; end if;

  if v_b.status = 'เสร็จแล้ว' then
    select id into v_in_id from bar_move
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_b.item_id
       and reason = 'รับเข้า' and ref_no = v_b.receive_id::text;
    select max(id) into v_last from bar_move
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_b.item_id
       and delta <> 0;  -- ★ 0145 (D248)
    if v_in_id is null or v_last is distinct from v_in_id then
      raise exception 'ยกเลิกล็อต % ไม่ได้ — มีการใช้/รับ/นับ ของตัวนี้ตามหลังไปแล้ว ทุนเฉลี่ยย้อนกลับเป๊ะไม่ได้ · แก้ยอดด้วย นับสต็อก แทน', p_batch_id;
    end if;
    perform bar_apply_move(v_tenant, p_entity, v_b.item_id, -v_b.yield_qty, 'ทำของ', p_batch_id, 'ยกเลิกล็อต');
    update bar_item set cost_per_unit = v_b.prev_cpu
     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_b.item_id;
    delete from bar_receive where tenant_id = v_tenant and entity_id = p_entity and id = v_b.receive_id;
  end if;

  -- คืนวัตถุดิบตามที่ตัดไปจริง (ไม่ใช่ตามสูตรมาตรฐานปัจจุบัน · D127)
  for v_rec in
    select m.item_id, -sum(m.delta) as amt from bar_move m
     where m.tenant_id = v_tenant and m.entity_id = p_entity and m.ref_no = p_batch_id
       and m.reason = 'ทำของ' and m.item_id <> v_b.item_id
     group by m.item_id
  loop
    if v_rec.amt <> 0 then
      perform bar_apply_move(v_tenant, p_entity, v_rec.item_id, v_rec.amt, 'ทำของ', p_batch_id, 'ยกเลิกล็อต');
    end if;
  end loop;

  update bar_prep_batch set status = 'ยกเลิก', receive_id = null
   where tenant_id = v_tenant and entity_id = p_entity and batch_id = p_batch_id;
  return jsonb_build_object('ok', true);
end $fn$;

-- create or replace คงสิทธิ์เดิมไว้ — เขียนซ้ำให้เห็นชัด (D99)
revoke execute on function fn_bar_adjust(text, text, numeric, text, text) from public, anon;
grant  execute on function fn_bar_adjust(text, text, numeric, text, text) to authenticated;
revoke execute on function fn_bar_count_card(text, text, jsonb) from public, anon, authenticated;
grant  execute on function fn_bar_count_card(text, text, jsonb) to authenticated;
revoke execute on function fn_bar_prep_cancel(text, text) from public, anon;
grant  execute on function fn_bar_prep_cancel(text, text) to authenticated;

notify pgrst, 'reload schema';

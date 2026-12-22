-- ════════════════════════════════════════════════════════════════════════════
-- 0131 — D225: ตรวจ + ซ่อมสต็อกสินค้าผลิตอัตโนมัติสัปดาห์ละครั้ง (ตาข่ายของ trigger บน log_product)
--
-- 🔴 ที่มา: CLAUDE.md แถว Stock_Product บอก "pg_cron weekly ยังไม่ได้ติดตั้ง (D99)" — ตาข่ายของระบบเดิม
--    (`weeklyRecomputeStock` อา. 03:00) ไม่เคยถูกย้ายมาจริง · แผน `docs/plans/STOCK_RECOMPUTE_CRON_PLAN.md`
-- ★ ตัวตั้งเวลาไม่ใช่ pg_cron แต่เป็น Vercel Cron → `/api/cron/stock-recompute` (service role)
--   เพราะงานนี้ **ต้องแจ้งเมื่อสต็อกเพี้ยน** (สต็อกเพี้ยน = มีบั๊ก ห้ามกลบ) และ LINE อยู่ฝั่ง server ที่เดียว
--
-- ไฟล์นี้มีแค่ 2 อย่าง:
--   1. `fn_stock_drift(p_tenant)` — **อ่านอย่างเดียว** คืนแถวที่ `stock_product.balance` ≠ ยอดที่คิดจาก
--      `log_product` · security **invoker** (service role ข้าม RLS อยู่แล้ว ⇒ ไม่มี definer ใหม่ · D99)
--      · ปิดจาก public/anon/authenticated ในไฟล์เดียวกัน · `p_tenant` null = raise (ห้ามตรวจทั้งฐานโดยไม่ตั้งใจ)
--   2. `integration_log_cap()` เติม `STOCK_CHECK` (prod.read — บรรทัด "ตรวจล่าสุด" ในแท็บสต็อก) และ
--      `STOCK_DRIFT` (admin = main เท่านั้น — หลักฐานรายสินค้า: integration_log ไม่มี entity_id ให้ RLS กรอง
--      ⇒ ผู้ใช้ที่ถูกจำกัดกิจการ (D120) จะเห็นยอดสต็อกของกิจการอื่นถ้าเปิดให้ prod.read)
--
-- 🚨 **ไม่แตะ** `recompute_stock_product` / `trg_update_stock_product` / `apply_stock_delta` (กติกาเหล็ก P2)
--    route เรียก `recompute_stock_product(p_tenant)` ตัวเดิม (0074 · service role ผ่านด่าน D99)
-- ⚠️ สูตรรวมใน `fn_stock_drift` เป็น "สูตรแฝดตัวที่ 3" ของ trigger + recompute — ก๊อปคำต่อคำ
--    `case when trans_type = 'รับ' then amount else -amount end` · `lib/production/stockFormulaTwin.test.ts`
--    ล็อกว่า 3 ที่ตรงกันทุกตัวอักษร (ตัด alias new./old. ออกก่อนเทียบ)
-- ★ `integration_log_cap` ยกจาก 0105 (นิยามล่าสุด) ด้วย `scripts/gen/gen-0131.mjs` — เติม 2 บรรทัดเท่านั้น
--   ถ้าวันหน้ามีไฟล์หลัง 0131 แก้ฟังก์ชันนี้ ต้องยกจากไฟล์ล่าสุด (ไม่งั้น action ที่เติมไว้หาย)
-- ★ ไม่มีตารางใหม่ (D118) · ไม่แตะ fn_mig_truncate / TENANT_TABLES
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. fn_stock_drift ─────────────────────────────────────────────────────────
create or replace function fn_stock_drift(p_tenant uuid)
returns table (entity_id text, product_id text, stored numeric, expected numeric)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
begin
  if p_tenant is null then
    raise exception 'fn_stock_drift: ต้องระบุ tenant (ห้ามตรวจทั้งฐาน)';
  end if;
  return query
  with agg as (
    select lp.entity_id, lp.product_id,
           sum(case when trans_type = 'รับ' then amount else -amount end) as bal
    from log_product lp
    where lp.tenant_id = p_tenant
    group by lp.entity_id, lp.product_id
  ), st as (
    select s.entity_id, s.product_id, s.balance
    from stock_product s
    where s.tenant_id = p_tenant
  )
  -- ไม่มีแถวสต็อก + ยอด 0 = ไม่เพี้ยน (recompute จะสร้างแถว 0 ให้ทีหลังเอง)
  select coalesce(st.entity_id, agg.entity_id),
         coalesce(st.product_id, agg.product_id),
         coalesce(st.balance, 0::numeric),
         coalesce(agg.bal, 0::numeric)
  from st
  full outer join agg on agg.entity_id = st.entity_id and agg.product_id = st.product_id
  where coalesce(st.balance, 0::numeric) <> coalesce(agg.bal, 0::numeric)
  order by 1, 2;
end $$;

comment on function fn_stock_drift(uuid) is
  'D225 — แถวที่ stock_product ไม่ตรงกับยอดจาก log_product (อ่านอย่างเดียว · service role เท่านั้น · cron ตรวจสต็อกรายสัปดาห์)';

-- D99: revoke ต้องครอบ anon + authenticated เสมอ (default privileges ของ Supabase grant ให้ 2 role นั้นตรง ๆ)
revoke execute on function fn_stock_drift(uuid) from public, anon, authenticated;
grant  execute on function fn_stock_drift(uuid) to service_role;

-- ── 2. integration_log_cap — ยกจาก 0105 · เติม STOCK_CHECK / STOCK_DRIFT ─────────────
-- ยกจาก 20261105000105_integration_log_caps.sql (นิยามล่าสุด) · เติมเฉพาะ STOCK_CHECK / STOCK_DRIFT
-- signature เดิม ⇒ create or replace คงสิทธิ์เดิม (ไม่ต้อง grant ซ้ำ · D99) · policy integration_log_sel ไม่ต้องแตะ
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
    else 'admin'
  end
$$;

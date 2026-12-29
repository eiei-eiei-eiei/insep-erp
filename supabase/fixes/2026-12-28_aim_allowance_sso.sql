-- ════════════════════════════════════════════════════════════════════════════
-- แก้ข้อมูลครั้งเดียว (D242 · 2026-12-28) — ลดหย่อน "อื่น ๆ" ของพนักงานที่ย้ายมาจากแอปเดิม เป็นประกันสังคม
--
-- ปัญหา: ตัวย้ายข้อมูล (D121) ไม่มีช่องประกันสังคม จึงรวมยอดประกันสังคมทั้งปี 10,500 ไว้ในช่อง "อื่น ๆ"
--   สูตร D242 นับประกันสังคมจากยอดที่หักจริงให้เองแล้ว ⇒ ไม่แก้ = ลดหย่อนซ้ำ 10,500 ภาษีต่ำกว่าจริง
-- แก้: tenant aim · EMP-001 · ปี 2569 · ช่อง other จาก 10500 เป็น 0 (ช่องอื่นไม่แตะ)
--
-- 🚨 รันหลัง deploy โค้ด D242 เท่านั้น — โค้ดเก่าไม่นับประกันสังคม รันก่อน = ภาษีที่แอปเก่าคิดสูงขึ้น
-- 🚨 รันเฉพาะ DB ที่มี tenant aim (ก้อน proof-app) · DB อื่นไม่มีแถวให้แก้
-- 🪤 รันซ้ำได้ — แก้แล้วจะขึ้น 0 แถว
-- ════════════════════════════════════════════════════════════════════════════

-- 1) ดูก่อน — ต้องเห็น 1 แถว other = 10500
select e.emp_id, e.tax_allowances->'2569' as allowance_2569
  from employees e join tenants t on t.id = e.tenant_id
 where t.slug = 'aim' and e.emp_id = 'EMP-001';

-- 2) แก้ — ไม่ใช่ 1 แถวพอดี = ยกเลิกทั้งหมด
do $$
declare v_n int;
begin
  update employees e
     set tax_allowances = jsonb_set(e.tax_allowances, '{2569,other}', '0'::jsonb)
    from tenants t
   where t.id = e.tenant_id and t.slug = 'aim' and e.emp_id = 'EMP-001'
     and (e.tax_allowances->'2569'->>'other')::numeric = 10500;
  get diagnostics v_n = row_count;
  if v_n > 1 then raise exception 'เจอ % แถว (ต้องไม่เกิน 1) — ยกเลิก', v_n; end if;
  raise notice 'แก้แล้ว % แถว', v_n;
end $$;

-- 3) ตรวจผล — other ต้องเป็น 0
select e.emp_id, e.tax_allowances->'2569' as allowance_2569
  from employees e join tenants t on t.id = e.tenant_id
 where t.slug = 'aim' and e.emp_id = 'EMP-001';

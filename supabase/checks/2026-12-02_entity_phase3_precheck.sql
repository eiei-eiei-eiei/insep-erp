-- ============================================================================
-- ตรวจก่อนลง 0118 (ทาง Y เฟส 3 · ขาย · D190) — อ่านอย่างเดียว · รันใน SQL Editor ของแต่ละ DB
--
-- ทุกข้อ "ต้องเป็น 0" — ไม่ใช่ 0 = ห้ามลง ส่งผลให้ Claude ดู (0118 มีด่านเดียวกันในตัว จะหยุดทั้งไฟล์เองอยู่แล้ว)
-- ★ สคริปต์คู่กัน (ตรวจ + ถ่ายตัวเลขก่อน/หลัง): npx tsx scripts/sales-snapshot.ts --precheck …
-- ============================================================================
with main as (
  select t.id as tenant_id,
         coalesce((select e.entity_id from entities e where e.tenant_id = t.id and e.is_default limit 1),
                  (select e.entity_id from entities e where e.tenant_id = t.id order by e.entity_id limit 1)) as entity_id
    from tenants t
)
select '1. sales_doc_entity / sales_revenue_entity ≠ กิจการหลัก' as check_name, count(*) as n
  from app_settings s join main m on m.tenant_id = s.tenant_id
 where s.kind in ('sales_doc_entity', 'sales_revenue_entity') and coalesce(s.value, '') <> '' and s.value <> m.entity_id
union all
select '2. ใบลดหนี้อยู่คนละกิจการกับออเดอร์', count(*)
  from sales_credit_notes cn join sales_orders o on o.tenant_id = cn.tenant_id and o.qu_no = cn.qu_no
 where cn.entity_id <> o.entity_id
union all
select '3. ตัวนำหน้าเลขขายซ้ำข้ามกิจการ', count(*)
  from doc_numbering a join doc_numbering b
    on b.tenant_id = a.tenant_id and b.entity_id > a.entity_id and upper(b.prefix) = upper(a.prefix)
 where left(a.doc_type, 6) = 'sales_' and left(b.doc_type, 6) = 'sales_'
union all
select '4. ออเดอร์ไม่อยู่กิจการหลัก', count(*)
  from sales_orders o join main m on m.tenant_id = o.tenant_id where o.entity_id <> m.entity_id
union all
select '5. เมนูขายไม่อยู่กิจการหลัก', count(*)
  from sale_menu x join main m on m.tenant_id = x.tenant_id where x.entity_id <> m.entity_id
union all
select '6. สต็อกคลังไม่อยู่กิจการหลัก', count(*)
  from warehouse_stock x join main m on m.tenant_id = x.tenant_id where x.entity_id <> m.entity_id
union all
select '7. บิลรายรับขายอยู่คนละกิจการกับออเดอร์', count(*)
  from transactions t join sales_orders o
    on o.tenant_id = t.tenant_id
   and coalesce(nullif(o.order_no, ''), o.qu_no) = regexp_replace(regexp_replace(t.idempotency_key, '-balance$', ''), '^CN:', '')
 where t.source = 'sales' and t.entity_id <> o.entity_id
order by 1;

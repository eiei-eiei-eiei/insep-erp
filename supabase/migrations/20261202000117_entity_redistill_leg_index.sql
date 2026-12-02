-- ============================================================================
-- 0117 ทาง Y เฟส 2 (ต่อ) — unique ของแถว "ยกไปปรุง/ปรุงเสร็จ" ต้องพ่วงกิจการ (D189)
--
-- 🐞 เจอจาก test:tenant หลังลง 0116: เปิดล็อตกลั่นซ้ำเลขเดียวกันในกิจการที่ 2 ไม่ได้
--    ("เลขล็อต S1/69 ถูกใช้ไปแล้ว") ทั้งที่ Q5 ให้แต่ละโรงนับเลขล็อตเอง
--    ต้นเหตุ: index `log_dilute_lot_leg` (0061) = (tenant, redistill_lot, redistill_leg)
--    ไม่มี entity_id — 0116 ขยายคีย์ log_redistill แต่ตกตัวนี้ไป (อยู่คนละตาราง: log_dilute)
-- ★ ความหมายเดิมคงอยู่: 1 ล็อตมีได้ท่อนละ 1 แถว (กันกดปิดล็อตซ้อนจาก 2 แท็บ) — แค่ "ล็อต" = (กิจการ, เลขล็อต)
-- ★ ไม่มีตาราง/ฟังก์ชันใหม่ · ไม่แตะข้อมูล (ทุกแถวอยู่กิจการเดียวต่อเลขล็อตอยู่แล้ว ⇒ index ใหม่สร้างผ่านแน่)
-- ============================================================================

drop index if exists log_dilute_lot_leg;
create unique index log_dilute_lot_leg
  on log_dilute (tenant_id, entity_id, redistill_lot, redistill_leg)
  where redistill_lot is not null;

drop index if exists log_dilute_lot;
create index log_dilute_lot on log_dilute (tenant_id, entity_id, redistill_lot);

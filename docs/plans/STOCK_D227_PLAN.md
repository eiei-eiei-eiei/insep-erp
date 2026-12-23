# แผน D227 — งานแยกจาก NEXT_STEPS 0.-41 (ลบสินค้าที่ติดแถวสต็อก 0 · recompute แตะเฉพาะแถวที่ยอดเปลี่ยน · ปุ่มบอกจำนวนที่ไม่ตรง)

กิ่ง `claude/stock-recompute-cron-d58d1d` rebase บน main 039163c แล้ว (fast-forward) · migration **0133** ไฟล์เดียว · ยังไม่ได้ลงมือ

## สิ่งที่ตรวจในโค้ดและ DB แล้ว

- FK `stock_product_product_id_fkey (tenant_id, entity_id, product_id) → products` ไม่มี `on delete` (0116 · D137) · `stock_product` มีแค่ policy select ไม่มีทางเขียน (0116)
- แถวสต็อกยอด 0 ที่ไม่มีประวัติเกิดได้ 2 ทาง:
  1. `recompute_stock_product` (0074) insert แถว 0 ให้**ทุกสินค้า**ในทะเบียน แล้ว update ทุกแถวพร้อม `last_updated = now()` (คือข้อ 2 ด้วย)
  2. trigger ตอนลบ log_product แถวสุดท้าย — `apply_stock_delta` บวกลบจนยอดเป็น 0 แต่ไม่ลบแถว
- ปุ่มลบสินค้า `deleteMaster` (`app/(app)/production/master-actions.ts`) ลบตรงด้วย session ผู้ใช้ · FK ล้มแล้วขึ้นข้อความรวม "มีรายการ (log/สต็อก/เมนูขาย) ใช้อยู่" ซึ่งผู้ใช้แก้เองไม่ได้ เพราะลบแถวสต็อกจากแอปไม่ได้
- ตาราง products มี `audit_products` (0047) ⇒ ลบผ่าน RPC ก็ยังจด edit_log
- ใครเรียก `recompute_stock_product` บ้าง: ปุ่มบนจอ (`recomputeStockAction` · ไม่ส่ง p_tenant) · cron D225 (ส่ง p_tenant · ไม่อ่าน data) · `fn_mig_recompute_stock` (`perform` · รับได้ทุกชนิดค่าที่คืน)
- siamdist ตอนนี้: แถวสต็อก 1 แถว (EID01) · ไม่มีแถว 0 ที่ไม่มีประวัติ · ผูกเมนูขาย 1 ⇒ ตอนเทสต้องสร้างสภาพติดเอง (อ่านอย่างเดียว ไม่แตะ aim)

## ข้อ 1 — ลบสินค้าที่ไม่มีประวัติได้ (ไม่แตะสูตร)

**ทางที่เลือก: RPC `fn_delete_product(p_entity text, p_product_id text) returns void`** · security definer · `set search_path = public`

1. `v_t := entity_guard(p_entity, 'prod.write')` — ด่านกลางเดิมตรวจครบ 3 เรื่อง: tenant จาก `my_tenant()` (ไม่รับ tenant จากพารามิเตอร์) · cap `prod.write` · `p_entity` = กิจการที่เลือกอยู่ (แท็บค้างกิจการเก่า = บล็อกให้รีเฟรช)
2. `select … from products where tenant_id = v_t and entity_id = p_entity and product_id = p_product_id for update` → ไม่เจอ = raise "ไม่พบสินค้านี้ในกิจการ"
3. นับ log_product ของคีย์นี้ ถ้า > 0 → raise "ลบไม่ได้ — มีประวัติสินค้าเข้า/ออก N รายการ (ลบประวัติก่อน)"
4. นับ sale_menu ถ้า > 0 → raise "ลบไม่ได้ — ผูกกับเมนูขาย N รายการ"
5. มีแถวสต็อกที่ยอด ≠ 0 → raise "สต็อกค้าง X ขวด ทั้งที่ไม่มีประวัติ — กด 'คำนวณสต็อกใหม่' ก่อน" (สต็อกเพี้ยนต้องไม่หายไปเงียบ ๆ)
6. `delete from stock_product` (เฉพาะคีย์นี้ ยอด 0) → `delete from products` — อยู่ใน transaction เดียวกัน · FK อื่นที่ยังไม่รู้จัก = ล้มดังทั้งก้อน
- สิทธิ์: `revoke … from public, anon` · `grant … to authenticated, service_role` (แบบเดียวกับ recompute 0074 · มี `*_guard(` ใน body ⇒ ผ่านตัวตรวจ definerPolicy โดยไม่ต้องใส่ allowlist)
- `deleteMaster`: ถ้า `table === "products"` → `rpc("fn_delete_product")` · ตารางอื่นเหมือนเดิม · `guardScreenEntity` ก่อนเหมือนเดิม · ข้อความ error ส่งตรงจาก SQL ขึ้นจอ

**ทางที่ไม่เลือก**
- FK `on delete cascade` — ลบแถวสต็อกที่ยอด ≠ 0 ทิ้งเงียบ ๆ (หลักฐานเพี้ยนหาย)
- trigger `before delete on products` — ซ่อนอยู่ ข้อความ error ยังเป็นแบบรวม และต้องไล่เติมใน `fn_mig_set_triggers` / truncate

## ข้อ 2 — recompute แตะเฉพาะแถวที่ยอดเปลี่ยนจริง

ยกตัวเดิมจาก 0074 ด้วยสคริปต์ `scripts/gen/gen-0133.mjs` + assert diff (ทำแบบเดียวกับ gen-0074) · **ไม่แตะ** ด่าน D99 · นิพจน์ `case when trans_type = 'รับ' then amount else -amount end` คงตัวอักษรเดิม ⇒ `stockFormulaTwin.test.ts` ต้องเขียวโดยไม่แก้เทส

ข้อแตกต่างจากเดิม:
- เลิก "รีเซ็ตทุกแถวเป็น 0 แล้วค่อยเติม" เปลี่ยนเป็น:
  - (ก) จาก log: `insert … on conflict do update set balance = excluded.balance, last_updated = now() where stock_product.balance is distinct from excluded.balance` (ยอดตรงอยู่แล้ว = ไม่เขียน)
  - (ข) แถวที่ไม่มีประวัติเหลือแต่ยอด ≠ 0 → set 0
- **ไม่สร้างแถว 0 ให้สินค้าที่ไม่เคยมีประวัติแล้ว** (ต้นเหตุของข้อ 1 · ตรงกับนิยาม `fn_stock_drift` ที่ถือว่าไม่มีแถว + ยอด 0 = ไม่เพี้ยน)
  - ⚠️ ผลบนจอ: สินค้าใหม่ที่ยังไม่มีประวัติจะไม่ไปโผล่ในแท็บสต็อกหลังกดปุ่ม (เหมือนตอนที่ยังไม่เคยกดปุ่ม) · แถว 0 ที่มีอยู่แล้วยังอยู่
  - ทางเลือก ก: ยังสร้างแถว 0 ต่อ แต่ `on conflict do nothing` (จอเหมือนเดิม · ต้นเหตุข้อ 1 ยังอยู่ แต่ RPC ข้อ 1 ลบได้) — **ขอผู้คุม/เจ้าของเลือก** · ผมแนะนำ "ไม่สร้าง"
- คืนค่า `jsonb` แทน `void`: `{ before: n, fixed: m, after: k, by_entity: {EID01: n1, …} }` — before/after นับจาก `fn_stock_drift(v_t)` ที่เรียกในตัว (definer เห็นทุกกิจการของ tenant) · กรณี `v_t` null (ไม่มี JWT = ทั้งฐาน) คืน null
  - เปลี่ยนชนิดค่าที่คืน ⇒ ต้อง `drop function` ก่อน (D69) ⇒ ACL หายต้อง grant ใหม่ในไฟล์เดียวกัน: `revoke … from public, anon` + `grant … to authenticated, service_role` (เหมือน 0074 เป๊ะ) · `db:audit-grants` คุม
  - ทางเลือกถ้าไม่อยาก drop: คง void + ทำ `fn_recompute_stock_report` ตัวใหม่ · ผมว่า drop+grant ง่ายกว่าและ cron ไม่ต้องแก้

## ข้อ 3 — ปุ่ม "คำนวณสต็อกใหม่" บอกก่อน/หลัง (ไม่บานปลาย ทำในรอบนี้ได้)

- `recomputeStockAction` อ่าน jsonb ที่ RPC คืน → ป้าย toast
- ประโยคตัดสินใน `lib/production/stockCheck.ts` (`recomputeResultMessage` + เทส) ไม่แต่งในคอมโพเนนต์:
  - before 0 → เขียว "ตรวจแล้ว ตรงทุกรายการ — ไม่ได้แก้อะไร"
  - before n, after 0 → เขียว "เจอไม่ตรง n รายการ (EID01 2 · EID02 1) — คำนวณใหม่ให้แล้ว"
  - after > 0 → เหลือง "ยังไม่ตรง k รายการ" (สำเร็จบางส่วน · D79)
- ⚠️ ปุ่มซ่อมทั้ง tenant ทุกกิจการ ไม่ใช่แค่กิจการบนจอ (เป็นอย่างนี้มาตั้งแต่เดิม · 0074) ⇒ ข้อความต้องบอกรายกิจการ ไม่ให้เข้าใจว่าซ่อมแค่จอนี้
- ❓ ปุ่มกดเองต้องจดหลักฐาน STOCK_DRIFT แบบ cron ด้วยไหม — ผมเสนอ**ไม่จด** (ผู้ใช้กดเอง · จอเห็นตัวเลข) · ถ้าเจ้าของอยากให้จด = เพิ่มแถว integration_log คีย์ `manual:<uuid>` จาก server action

## กระทบ cron D225 ไหม

- route ไม่ต้องแก้ · ยังส่ง `p_tenant` และไม่อ่าน data (jsonb ที่คืนมาไม่ทำให้อะไรล้ม)
- ข้อดี: รอบที่เจอเพี้ยน cron แตะเฉพาะแถวที่เพี้ยน · `last_updated` ของสินค้าอื่นไม่ขยับ (ข้อสังเกต SC40 หายไป)
- ขั้นตรวจซ้ำ (`fn_stock_drift` หลังซ่อม) ยังต้องว่างเหมือนเดิม ⇒ เทส stock-drift a–h ต้องเขียวโดยไม่แก้
- เทสอ่านซอร์ส route ใน `stockFormulaTwin.test.ts` ไม่กระทบ

## test:tenant ที่จะเพิ่ม — `tests/tenant/stock-d227.test.ts`

1. สินค้าที่ไม่มีประวัติ + แถว 0 (ทำจากทาง trigger: รับ 10 แล้วลบ log) → `fn_delete_product` ลบได้ · แถวสต็อกและสินค้าหายทั้งคู่ · edit_log มีแถว delete
2. มี log_product → ปฏิเสธพร้อมจำนวน · ไม่มีอะไรถูกลบ
3. ผูก sale_menu → ปฏิเสธ
4. แถวสต็อกยอด ≠ 0 ที่ไม่มีประวัติ (บังคับด้วย service role) → ปฏิเสธ · แถวยังอยู่
5. viewer (ไม่มี prod.write) → ปฏิเสธ · ส่งกิจการที่ไม่ได้เลือกอยู่ → ปฏิเสธ · รหัสสินค้าเดียวกันใน tenant B ไม่ถูกแตะ · anon เรียกไม่ได้
6. recompute: เพี้ยน 1 + ตรง 1 → `last_updated` เปลี่ยนเฉพาะแถวที่เพี้ยน · คืน before 1 / fixed 1 / after 0 · เรียกซ้ำ → before 0 และไม่มีแถวไหนถูกแตะ
7. แถวที่ถูกแตะ = ชุดที่ `fn_stock_drift` รายงานพอดี (กันตัวซ่อมกับตัวตรวจคิดไม่ตรงกัน)
8. recompute ไม่สร้างแถวให้สินค้าที่ไม่มีประวัติ · สินค้าที่มี log แต่ไม่มีแถวสต็อก → สร้างให้ (ถ้าเจ้าของเลือก "ไม่สร้าง")
9. ด่าน D99 เดิม (ซ่อมข้าม tenant / viewer) ยังเขียว · `definer-grants` เห็นตัวใหม่ถูกต้อง

เทส vitest: `lib/production/stockCheck.test.ts` (ประโยค 3 แบบ) · `entityWorkspaceSql.test.ts` (fn_delete_product ต้องมี entity_guard · ไม่อยู่ EXEMPT) · `master-actions` ส่ง products ไป RPC (เทสอ่านซอร์ส)

## พิสูจน์ 2 ทิศบนจอ (siamdist · พอร์ต 3002 · ข้อมูล `T-D227-*`)

- **ลบได้เมื่อควรได้:** T-D227-01 รับ 10 → ลบ log → แท็บสต็อกมีแถว 0 → ลบสินค้า → หาย ทั้งทะเบียนและแท็บสต็อก
- **ลบไม่ได้เมื่อไม่ควร:** T-D227-02 มี log 1 → ลบ → ป้าย "มีประวัติสินค้าเข้า/ออก 1 รายการ" · สินค้ายังอยู่
- **recompute:** จด `last_updated` ของ SC40 → seed T-D227-02 ให้เพี้ยน (SQL เดียวกับ seed_stock_drift) → กดปุ่ม → "เจอไม่ตรง 1 รายการ (EID01 1) — คำนวณใหม่ให้แล้ว" · SC40 เวลาเดิม → กดซ้ำ → "ตรงทุกรายการ — ไม่ได้แก้อะไร"
- viewer: ปุ่มเทาเหมือนเดิม (ไม่ได้แตะ)
- seed/cleanup `supabase/seed/seed_d227.sql` / `cleanup_d227.sql` กรอง tenant ทุกคำสั่ง · ล้าง edit_log ของ T-D227-*

## ไฟล์ที่จะแตะ

- `supabase/migrations/20261223000133_stock_delete_and_quiet_recompute.sql`
- `scripts/gen/gen-0133.mjs` + `scripts/gen/0133-header.sql`
- `app/(app)/production/master-actions.ts` · `app/(app)/production/actions.ts` (recomputeStockAction) · `_components/StockTab.tsx` (ป้ายผล)
- `lib/production/stockCheck.ts` (+test) · `lib/production/entityWorkspaceSql.test.ts`
- `tests/tenant/stock-d227.test.ts` · seed/cleanup
- docs: DECISIONS D227 · TESTING 169 · NEXT_STEPS 0.-41 · PROGRESS_LOG · CLAUDE.md

## ขอบเขต / สิ่งที่จะไม่ทำ

- ไม่ลง DB เอง (dry-run ได้) · ไม่ push · ไม่ merge · ไม่แตะ aim
- ไม่แตะ trigger / `apply_stock_delta` (ทางที่ 2 ที่ทำให้เกิดแถว 0 ยังอยู่ — RPC ข้อ 1 รับมือได้)

## ขอการตัดสิน 2 ข้อ

1. recompute เลิกสร้างแถว 0 ให้สินค้าที่ไม่มีประวัติ (แนะนำ) หรือสร้างต่อแบบ `do nothing`
2. ปุ่มกดเองจดหลักฐาน STOCK_DRIFT ด้วยไหม (แนะนำ: ไม่จด)

---

## ✅ ผู้คุมอนุมัติ (2026-12-23)

1. **เลิกสร้างแถว 0** ให้สินค้าที่ไม่มีประวัติ — ตกลง · เงื่อนไข: ไล่ทุกตัวที่อ่าน `stock_product` (ผลอยู่ข้างล่าง) · แถว 0 เก่าไม่ลบรวดเดียว ให้ `fn_delete_product` จัดการตอนลบ
2. **ปุ่มที่ผู้ใช้กดเองไม่จด STOCK_DRIFT** — ตกลง
3. ข้อความตอนลบสินค้าที่ยังติด ต้องบอกว่าติดอะไรและไปแก้ที่ไหน (D83)
4. ยก `recompute_stock_product` ด้วยสคริปต์ + diff · drop function แล้ว `revoke … from public, anon, authenticated` → `grant … to authenticated, service_role` (D99)
5. ทำจนจบโค้ด + build/lint/test แล้ว**หยุดก่อนลง 0133** ส่งผล dry-run

## ผลไล่ตัวอ่าน `stock_product` — "ไม่มีแถว" ต้องไม่พังและไม่ซ่อนสินค้าที่ควรเห็น

| ตัวอ่าน | อ่านยังไง | ไม่มีแถวแล้วเป็นยังไง (ก่อนแก้) | ทำอะไรใน D227 |
|---|---|---|---|
| แท็บสต็อก ฝั่งผลิต (`getProductStock`) | ลิสต์จาก `stock_product` | สินค้าไม่โผล่ (โผล่เฉพาะถ้าเคยกดปุ่ม recompute) = **ซ่อน** | อ่านทะเบียนสินค้าคู่กัน → สินค้าที่ไม่มีแถวขึ้นยอด 0 · "อัปเดตล่าสุด" เป็น "—" (`fillMissingStock` ใน `lib/shared/productStock.ts` + เทส) |
| แท็บคลัง ฝั่งขาย + connector `stock_levels` (`warehouseStockFor`) | ลิสต์สุราจาก `stock_product` | สุราไม่โผล่ = **ซ่อน** | ใช้ `fillMissingStock` ตัวเดียวกัน → ขึ้น 0 |
| เมนูขาย / ใบเสนอราคา / POS / connector `sales_menu`, `pos_preview` (`menuWithStock`) | map product → ยอด | `stockQty = null` = "ไม่รู้" → ไม่มีป้าย · เลือกได้ · POS ไม่เตือน (`lib/sales/pos.ts` ตั้งใจไว้ "ไม่รู้ ≠ ไม่มี") | **ไม่แก้** — ถ้าเปลี่ยนเป็น 0 ใบเสนอราคาจะล็อก "หมด" สินค้าที่ยังไม่เคยบรรจุ (สั่งจองล่วงหน้าไม่ได้) · ไม่พัง ไม่ซ่อน · แถว 0 เก่ายังขึ้น "หมด" ตามเดิม |
| แท็บจัดการ / บรรจุ / จ่ายของ ฝั่งผลิต | ไม่อ่าน `stock_product` (ใช้ทะเบียน + log) | — | ไม่กระทบ |
| ฟอร์ม ภส. / งบเดือน (`excise-data.ts`, `lib/pdf/excise.ts`) | อ่าน `log_product` | — | ไม่กระทบ |
| cron D225 + `fn_stock_drift` | full outer join | ไม่มีแถว + ยอด 0 = ไม่เพี้ยน · ไม่มีแถว + ยอด ≠ 0 = เพี้ยน → recompute สร้างแถวให้ | ไม่กระทบ (ตรงกับนิยามใหม่ของ recompute พอดี) |
| SQL ฝั่ง DB อื่น ๆ | ไม่มีฟังก์ชันไหนอ่าน `stock_product` นอกจาก `fn_stock_drift` (grep ทุก migration) | — | — |
| ส่งออก/กู้คืน (`RESTORE_SKIP`) · นำเข้าจากอีกกิจการ (`FORBIDDEN_TABLES`) | ไม่คัดลอก · กู้คืนแล้วเรียก `fn_mig_recompute_stock` | กู้คืนแล้วได้แถวเฉพาะสินค้าที่มีประวัติ | ไม่กระทบ (`perform` รับค่าที่คืนเป็น jsonb ได้) |

**เทสเดิมที่ต้องแก้ เพราะพฤติกรรมเปลี่ยนตามที่ตั้งใจ:** `tests/tenant/stock-drift.test.ts` ข้อ e (เดิมอาศัย recompute ข้อ c สร้างแถว 0 ให้ P2) → เปลี่ยนเป็นใส่แถว 0 ตรง ๆ ด้วย service role (จำลองแถว 0 เก่า) · ข้อ h สุดท้าย (ลบตรงโดน FK) ยังใช้ได้กับแถวนั้น · `stockFormulaTwin.test.ts` ไม่แตะ

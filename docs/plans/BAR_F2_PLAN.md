# แผน D224 — ใบกำกับภาษีเต็มรูปในโมดูลบาร์ ("เฟส F2" ของ D96)

> สถานะ: ✅ **อนุมัติแล้ว 2026-12-22** (ผู้คุม) · Q11 = ทาง ก เฉพาะ `source='bar'` + เงื่อนไข 2 ข้อ (ข้อ 0.7) · ✅ ทำครบ F2-0…F2-6 (2026-12-22 · ผลจริง/สิ่งที่ต่างจากแผน ดู DECISIONS D224)
> เลขที่จองไว้: decision **D224** · migration **0132** (0131 = cron สต็อก — แตะแค่ `integration_log_cap` + `fn_stock_drift` ไม่ชนฟังก์ชันของงานนี้) ·
> TESTING ส่วนที่ **167** · golden **B31** (ตรวจแล้วว่าว่าง: grep ใน `lib/bar` + DECISIONS + PROGRESS_LOG เลขสูงสุดที่ใช้คือ **B30**)
> อ้างอิง: `docs/BAR_POS_PLAN.md` ข้อ 25.3-25.5 · `docs/NEXT_STEPS.md` ข้อ 0.-9 "ยังไม่ทำ" ก. ·
> D96 · D100 · D115 · D116 · D125 · D163 · D180 · D191 · D195 · D199 · D223
> 🔁 **ตอนลงมือ: rebase บน `main` ล่าสุดก่อน** แล้วค่อยยกฟังก์ชันทุกตัว (นิยามล่าสุดอาจเปลี่ยนหลัง 0131) · บิลทดสอบของงานนี้ชื่อขึ้นต้น **`ทดสอบ D224`**
> (เซสชันเทสเบราว์เซอร์ใช้ tenant `siamdist` บาร์ด้วย — บิล `ทดสอบ D226-QA` ห้ามแตะ · โทนสี/รูปแบบวันที่อาจถูกเปลี่ยนชั่วคราว ไม่ใช่บั๊กของงานนี้)

---

## 0. ผลไล่ตามรีวิวผู้คุมรอบ 1

### 0.1 `fn_bar_edit_sale` (0109 · D163) กับวันที่ลงบัญชีแล้ว — **บล็อก ไม่มีทางแก้แถวบัญชี**

ไล่จากนิยามเดียวที่มี (`20261108000109_bar_manager_edit_sale.sql` · ไม่มี migration หลังจากนั้นนิยามใหม่):
1. ถ้าวันขาย**และ**วิธีรับเงินไม่เปลี่ยน → คืน `changed:false` ทันที (ไม่แตะอะไร)
2. **เปลี่ยนอะไรก็ตาม** (วิธีรับเงินอย่างเดียวก็นับ) + วันขาย*เดิม*ของบิลมี `bar_post` ปกติ → `raise` *"ยอดวันที่ … ลงบัญชีไปแล้ว — ต้องถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วค่อยแก้บิล"*
3. ย้ายวันขายไปวันที่*ปลายทาง*ลงบัญชีแล้ว → `raise` เช่นกัน
4. ผ่านด่านแล้วแตะแค่ `bar_sale.business_date/method` + สถิติลูกค้า — **ไม่มี `transactions` ในฟังก์ชันนี้เลย**

ยืนยันทั้ง repo: ฟังก์ชันบาร์ที่เขียน `transactions` มี **2 ตัวเท่านั้น** — `fn_bar_post_day` (insert) และ `fn_bar_unpost_day` (update `status='ยกเลิก'` ตาม `bar_post.tx_ids`) · โค้ด TS ใน `lib/bar` / `app/(app)/bar` ไม่อ่าน/เขียน `transactions` ตรงสักจุด
⇒ **ไม่มีทางที่แถวรวมถูกแก้หลังลงบัญชีจากฝั่งบาร์** · แถวเต็มรูปอยู่ใน `tx_ids` ชุดเดียวกัน ถอน/ลงใหม่ไปพร้อมกันเสมอ
★ งานนี้เติมด่านใน `fn_bar_edit_sale` แค่ "ย้ายวันขายของบิลที่มีใบเต็มรูปปกติ" (ข้อ 4.4) — ด่านเดิมทั้ง 3 ข้อคงไว้ทุกตัวอักษร

### 0.2 🔴 ล็อกแถว `source='bar'` จากฝั่งบัญชี — **ตอนนี้ไม่มีล็อก (ยกเว้นย้ายกิจการ)**

ผู้คุมขอให้แถวเต็มรูป "ติดล็อกเดียวกับแถวรวมรายวันเดิม" — ไล่แล้ว **แถวรวมรายวันเดิมไม่ได้ถูกล็อก**:

| ทาง | ด่านที่มีจริง | แถว `source='bar'` |
|---|---|---|
| ค้นบิล → **แก้ไข** (`BillsTab` `canEdit` → `updateTransactionAction` → `fn_edit_transaction` นิยามล่าสุด 0113) | `canEdit` ดูแค่ สถานะ · กลุ่มงวด/โอน · ประเภท (รายรับ/รายจ่าย/ใบเช็คราคา/สำรองจ่าย) · DB ดู `source` **เฉพาะตอนย้ายกิจการ** (`not in ('ui','migration','claude')` → ปฏิเสธ) | ✏️ **แก้ยอด/VAT/คู่ค้า/วันที่ ได้** |
| ค้นบิล / ลูกหนี้-เจ้าหนี้ → **ยกเลิก** (`canVoid` → `voidTransactionAction` → `fn_void_transaction` 0011 · invoker + RLS) | ไม่ดู `source` เลย | 🗑️ **ยกเลิกได้** |
| ค้นบิล → ย้ายกิจการ (`entityMoveBlock` + DB 0094/0113) | `MOVABLE_SOURCES = ui/migration/claude` · ข้อความ `SOURCE_FIX.bar` | 🔒 ล็อก |
| connector `edit_bill` (`lib/connector/tools.ts:976`) | `source !== 'claude'` → ปฏิเสธ | 🔒 ล็อก · connector **ไม่มี** tool ยกเลิกบิล |

**ผลของช่องโหว่เดิม (ก่อน F2)**: ยกเลิกแถวรวมจากค้นบิล → `bar_post` ยังเป็น `ปกติ` → แดชบอร์ดบาร์บอกว่าลงแล้ว · ลงใหม่ไม่ได้ ("ลงบัญชีไปแล้ว") · ยอด+VAT ของวันนั้นหายจาก ภพ.30 เงียบ ๆ (ต้องถอนแล้วลงใหม่ถึงจะกลับ) · แก้ยอดแถวรวม = ตัวเลขบัญชีไม่ตรงกับบิลบาร์
**F2 ทำให้เดิมพันสูงขึ้น**: แถวเต็มรูปมีชื่อ/เลขภาษีผู้ซื้อ — แก้คู่ค้า/VAT จากค้นบิล = รายงานภาษีขายไม่ตรงกับใบที่อยู่ในมือลูกค้า

⇒ ไม่ใช่สิ่งที่ "ยืนยันว่าติดล็อกเดิม" ได้ · เสนอทางให้ผู้คุมตัดสิน (**Q11**):

- **ทาง ก (เสนอ)** — ล็อกแถว `source='bar'` ใน 0132 ทั้ง 2 ชั้น
  - DB: trigger `trg_bar_tx_guard` (BEFORE UPDATE OR DELETE on `transactions` · แพตเทิร์นเดียวกับ `trg_advance_guard` D119) — แถว `old.source='bar'` ห้ามเปลี่ยน `status` · ยอด/VAT/WHT · `contact_*` · `tax_invoice_*` · `transaction_date` · `entity_id` · ห้ามลบ — **ยกเว้น**มีธง `set_config('app.bar_tx', '1', true)` ที่ตั้งใน `fn_bar_post_day` / `fn_bar_unpost_day` เท่านั้น
    · 🪤 ต้องปล่อย `account_name` (เปลี่ยนชื่อบัญชี `fn_rename_bank_account` 0089 อัปเดตทุกแถว) และ `category`/`description` (แก้หมวดหลังลงบัญชีไม่กระทบภาษี — หรือจะล็อกด้วยก็ได้ ถามเจ้าของ)
    · ⇒ `fn_bar_unpost_day` (0065) ต้องถูกยกมาเติมธง 1 บรรทัด (แผนรอบ 1 บอกว่าไม่แตะ — เปลี่ยน)
  - จอ: `canEdit`/`canVoid` ใน `BillsTab`/`ApArTab` → ปุ่มเทา + เหตุผลบนจอใช้ข้อความ `SOURCE_FIX.bar` เดิม ("ถอนการลงบัญชีวันนั้นที่ บาร์ → แดชบอร์ด แล้วลงใหม่") · ประโยคตัดสินใน `lib/accounting/entityMove.ts` (หรือไฟล์ใหม่ `txLock.ts`) ที่มีเทสคุม
  - เทสคู่ตรงข้าม (`tests/tenant/bar-tax-invoice.test.ts`): หัวหน้าบัญชียกเลิก/แก้ยอด แถวรวม **และ** แถวเต็มรูป → error ไทย · ถอน/ลงใหม่จากบาร์ → ได้ · เปลี่ยนชื่อบัญชีที่แถวบาร์ใช้ → ได้ · แถว `source='ui'` แก้/ยกเลิกได้เหมือนเดิม
  - ⚠️ แตะไฟล์ฝั่งบัญชี (`BillsTab`/`ApArTab`/lib) แต่ **ไม่แตะสูตร ภพ.30** (`calc.ts`)
- **ทาง ข** — F2 ไม่แตะเรื่องล็อก (แถวเต็มรูปมีช่องโหว่เท่ากับแถวรวมเดิม) · แยกเป็นงานใหม่ "ล็อกบิลที่ระบบสร้างทุก source (bar · sales · payroll · tax)" — sales/payroll/tax น่าจะมีช่องเดียวกัน (ยังไม่ได้ไล่)
- ผมเสนอ **ทาง ก เฉพาะ `bar`** ในงานนี้ + จดงานแยกสำหรับ source อื่น — เพราะ F2 คือจุดที่แถวบาร์เริ่มมีข้อมูลผู้ซื้อที่ต้องตรงกับเอกสารในมือลูกค้า

### 0.3 ลบคู่ค้าที่ใบเต็มรูปอ้างอยู่ (D125 · D195)

ทางลบคู่ค้าในแอปมีทางเดียว: บัญชี → ตั้งค่า → คู่ค้า (`SettingsTab` → `deleteContactAction` → `.from("contacts").delete()` ตรง) → error ผ่าน `mapDbError()`
FK `bar_tax_invoice (tenant_id, contact_id) → contacts` (ไม่ใส่ `on delete`) ⇒ Postgres ตอบ `23503 … update or delete on table "contacts" … is still referenced` ⇒ ตัวแปลเดิม (D195) คืน **"ลบไม่ได้ — มีรายการอื่นอ้างอิงข้อมูลนี้อยู่"** — อ่านรู้เรื่อง ไม่ใช่ FK ดิบ · ใช้ตัวเดิม ไม่เพิ่มข้อความใหม่
★ พฤติกรรมเดียวกับคู่ค้าที่มีบิลบัญชีอยู่แล้ว (`transactions_contact_id_fkey` 0027) · และในทางปฏิบัติแถว `transactions` เต็มรูปที่ลงบัญชีแล้วก็อ้างคู่ค้าตัวเดียวกันอยู่ก่อนแล้ว
เทส: `bar-tax-invoice.test.ts` ลบคู่ค้าที่ใบอ้าง (ล็อกอินหัวหน้าบัญชี) → error code **23503** (FK ทำงาน) · ลบคู่ค้าที่ไม่มีใครอ้าง → ได้
🔁 **2026-12-22 ประสานกับเซสชัน QA (D226)**: QA เป็นเจ้าของการแก้ฝั่งจอ/ข้อความลบคู่ค้า + ตัวเช็คอ้างอิงที่ไล่ FK ไป `contacts` จาก DB (`bar_tax_invoice` ติดไปเอง)
⇒ F2 **ไม่แตะ** ไฟล์หน้าลบคู่ค้า/ข้อความลบคู่ค้า (`SettingsTab` · `deleteContactAction` · `mapDbError`) · เทสของ F2 ตรวจแค่ code 23503 ไม่ล็อกข้อความ — ข้อความบนจอยึดของ QA หลัง merge · ต้องแตะไฟล์ฝั่งคู่ค้า = บอกผู้คุมก่อน

### 0.4 RLS — ยกจาก policy ของ `bar_sale` ตัวจริง (หลัง 0120 + ห่อ 0126)

ของจริงบน DB ตอนนี้ (`20261204000126_rls_initplan_wrap.sql:144-149` · ต้นทาง 0120:200-204):

```sql
alter policy bar_sale_sel on public.bar_sale
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));
alter policy bar_sale_w on public.bar_sale
  using (… (select has_cap('bar.write'::text)) …) with check (… เหมือน using …);
```

ของ `bar_tax_invoice` = **`bar_sale_sel` คำต่อคำ** เปลี่ยนแค่ชื่อ policy/ตาราง:

```sql
alter table bar_tax_invoice enable row level security;
create policy bar_tax_invoice_sel on bar_tax_invoice for select
  using (((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (entity_id = ( SELECT my_current_entity() AS my_current_entity)) AND (select has_cap('bar.read'::text))));
```

- **ไม่ยก `bar_sale_w`** โดยตั้งใจ: `bar_sale` มี write policy เพราะจอแก้บางช่องตรง · `bar_tax_invoice` เขียนผ่าน RPC definer เท่านั้น — แบบเดียวกับ `bar_post` ซึ่งมีแค่ `bar_post_sel` (0126:101 · หน้าตาเดียวกับ `bar_sale_sel` ทุกตัวอักษร) ⇒ ไม่มี policy เขียน = ยิงตรงไม่ได้แม้มี grant
- grant: `revoke all on table bar_tax_invoice from public, anon, authenticated;` → `grant select … to authenticated;` → `grant all … to service_role;` + sequence ของ `id` (D99/D118 · ไฟล์เดียวกับ `create table`) · `db:audit-grants` + `fn_audit_rls_policies` (D199) ต้องผ่าน

### 0.5 ข้อมูลเดิมต้องไม่ขยับ — `scripts/bar-snapshot.ts` ก่อน/หลัง (แพตเทิร์น D191)

สคริปต์มีอยู่แล้ว (อ่านอย่างเดียว · service role) ครอบ: ทุกตารางบาร์ 23 ตัว · `transactions source='bar'` ต่อกิจการต่อเดือน · ค่าตั้ง `bar_*` · **เลขถัดไปของ `bar_bill`/`bar_rcpt`** (ตัวที่ 0132 แตะผ่าน `fn_doc_nos` ทะเบียนร่วม)
- ใช้โหมดปกติ + `--compare` (**ไม่ใช้** `--precheck`/`--verify-bound` — สองโหมดนั้นเป็นด่านของ 0120)
- 🚫 ไม่แก้สคริปต์ก่อนลง 0132 (เติมตารางใหม่ = คีย์แฮชเปลี่ยน เทียบก่อน/หลังไม่ได้) — เติม `bar_tax_invoice` + `bar_tax` ทีหลังใน F2-6
- ด่านเข้า F2-1/F2-2 อยู่ในตารางข้อ 11 · การรันกับ DB จริงทั้ง 2 ก้อน (`--env=.env.local.production-backup` ฯลฯ) **ผู้คุมขออนุญาตเจ้าของ** ก่อน — เวิร์กทรีนี้ไม่รันกับ DB จริงเอง

### 0.7 ✅ Q11 ตัดสินแล้ว — ล็อกแถว `source='bar'` (ทาง ก) + เงื่อนไขของผู้คุม

- ล็อกเฉพาะ `source='bar'` ใน 0132 · `category`/`description`/`account_name` แก้ได้ · source อื่น (sales/payroll/tax) = งานแยกใน NEXT_STEPS
- **ออกแบบ trigger** `trg_bar_tx_guard` (BEFORE UPDATE OR DELETE on `transactions` FOR EACH ROW · `when (old.source = 'bar')`):
  - บล็อกเมื่อ **`current_user` เป็น `authenticated` หรือ `anon`** เท่านั้น (= คนที่ล็อกอินยิงตรง หรือผ่าน RPC แบบ invoker เช่น `fn_void_transaction` · `fn_edit_transaction`)
  - UPDATE: บล็อกเมื่อช่องที่มีผลต่อเงิน/ภาษีเปลี่ยน (`IS DISTINCT FROM`): `status` `transaction_date` `type` `entity_id` `contact_id` `contact_name` `base_amount` `discount` `amount_after_discount` `vat_amount` `wht_rate` `wht_amount` `wht_base` `net_amount` `tax_invoice_no` `tax_invoice_date` `ap_ar_status` `source` · ช่องอื่น (`account_name` `category` `description` …) ผ่าน
  - DELETE: บล็อกทุกครั้ง (จากผู้ใช้)
  - 🔁 **เปลี่ยนจากแผนรอบ 2** (ธง `set_config`): ไม่ต้องใช้ธง เพราะทางที่ถูกต้องทุกทางรันเป็น role อื่นอยู่แล้ว ⇒ **ไม่ต้องยก `fn_bar_unpost_day`** และ `fn_bar_post_day` ไม่ต้องเติมธง
- **เงื่อนไข 1 — ทางลบ/แก้ที่ถูกต้องต้องไม่พัง** (ไล่ทั้ง repo · grep `delete from` / `.delete()` / `fn_mig_truncate`):

  | ทาง | รันเป็น | ผ่าน trigger เพราะ | เทสยืนยัน |
  |---|---|---|---|
  | `fn_bar_post_day` / `fn_bar_unpost_day` | definer (owner = postgres) | ไม่ใช่ authenticated | ลง → ถอน → ลงใหม่ ใน `bar-tax-invoice.test.ts` |
  | `fn_mig_truncate` (restore:tenant `scripts/restore-tenant.ts` · harness test:tenant) | definer | ไม่ใช่ authenticated | เทสเรียก `fn_mig_truncate` บน tenant ทดสอบที่มีแถวบาร์ลงบัญชีแล้ว → แถวหายครบ (+ harness cleanup ทุกรอบเป็นหลักฐานซ้ำ) |
  | เก็บกวาด tenant `zz-test-*` (`harness.ts` → `fn_mig_truncate` แล้ว `tenants.delete()` ด้วย service role) | service_role | ไม่ใช่ authenticated | ข้อบน + `test:tenant` ทั้งชุดจบโดย cleanup ไม่ error |
  | คืนข้อมูล D82 (`scripts/restore-tenant.ts`: `fn_mig_truncate` → insert) · ดาวน์โหลด (`settings/data` อ่านอย่างเดียว) | service_role | insert ไม่ถูกตรวจ · ลบผ่าน definer | ครอบโดยเทส `fn_mig_truncate` · insert แถว `source='bar'` ด้วย service role ได้ |
  | ลบ tenant/กิจการจาก `/platform` | — | **ไม่มีทางนี้ในแอป** (grep: `/platform` ลบแค่ `subscription_payments` · `connector_users`) | — |
  | เปลี่ยนชื่อบัญชี (`fn_rename_bank_account` 0089 · อัปเดต `account_name` ทุกแถว) | — | `account_name` ไม่อยู่ในช่องที่ล็อก | เปลี่ยนชื่อบัญชีที่แถวบาร์ใช้ → ได้ |
  | ลบ `transactions` แบบ bulk อื่น | — | ไม่มีใน migration/TS (grep) | — |
  | SQL Editor / สคริปต์ซ่อมด้วย service role | postgres / service_role | ไม่ใช่ authenticated | — (ไม่ล็อกคนที่มีกุญแจ DB อยู่แล้ว) |

  - ทางที่ต้อง **โดนบล็อก** (เทสคู่ตรงข้าม): หัวหน้าบัญชีเรียก `fn_void_transaction` / `fn_edit_transaction` (แก้ยอด) / `.from('transactions').update|delete` ตรง บนแถวบาร์ → error ไทย · แก้ `category` ผ่าน `fn_edit_transaction` → ผ่าน · แถว `source='ui'` → ทำได้เหมือนเดิมทุกทาง
  - 🪤 RPC แบบ definer ฝั่งบัญชีในอนาคตจะข้ามล็อกนี้ได้ — จดเป็นกติกาใน CLAUDE.md: RPC definer ที่แก้ `transactions` ต้องกรอง `source` เอง
- **เงื่อนไข 2 — หาแถวบาร์ที่ถูกแก้/ยกเลิกจากฝั่งบัญชีในอดีต ก่อนลง trigger**: `scripts/bar-tx-audit.ts` (อ่านอย่างเดียว · service role · `--env=`) ต่อ tenant/กิจการ:
  1. `bar_post` ปกติ ที่ `tx_ids` มีแถว `status <> 'ปกติ'` หรือหายไป
  2. ยอด `Σ net_amount` ของ `tx_ids` ≠ `Σ grand_total` ของบิลปกติในวันนั้น
  3. แถว `source='bar'` สถานะปกติ ที่ไม่อยู่ใน `tx_ids` ของ `bar_post` ปกติใด ๆ (กำพร้า)
  4. แถว `source='bar'` ที่ `edit_log` มีการแก้ (audit trigger `audit_transactions`) หลังสร้าง
  - รายงานเป็นรายการ (วัน · tx_id · ยอดต่าง) — **ไม่ซ่อม** · ผู้คุมรันกับ 2 DB ก่อนลง 0132

### 0.6 นอกขอบเขตงานนี้ (จดไว้ ไม่ทำ)

- ยกเลิก/ลดหนี้ใบเต็มรูป**ในเดือนที่ยื่น ภพ.30 แล้ว** (= ใบลดหนี้ · แบบ D159/D160 ฝั่งขาย) — งานนี้ยกเลิกใบได้เฉพาะวันที่ยังไม่ลงบัญชีเท่านั้น
- ล็อกบิลระบบ source อื่น (sales/payroll/tax) — ถ้าผู้คุมเลือก 0.2 ทาง ก

---

## 1. ปัญหาและเป้าหมาย

### ตอนนี้เป็นอย่างไร (ไล่จากโค้ดจริง)

| เรื่อง | ของจริงในโค้ด |
|---|---|
| ใบกำกับอย่างย่อ | กิจการจด VAT: `fn_bar_close_sale` (นิยามล่าสุด 0083) ออกเลข `bar_sale.rcpt_no` ชุด `bar_rcpt` (ค่าปริยาย `BRYYMMDD-001` · วันที่ในเลข = วัน**ปิดบิล** ไม่ใช่วันขาย — เทส F2-2 พบ) **ทุกบิลตอนปิดบิล** · ไม่จด VAT: ออกเมื่อกด "ลูกค้าขอใบเสร็จ" (`fn_bar_issue_receipt` · 0065) |
| ผู้ซื้อบนกระดาษ | `PosTab.tsx:365` · `HistoryTab.tsx:165` ส่ง `buyer` จาก **`bar_customer` ปัจจุบัน (สด)** ให้ `buildReceipt()` → บล็อก "ลูกค้า" บนสลิป 80 มม. — **ไม่ใช่ใบกำกับเต็มรูป** (หัวกระดาษยังเป็น "ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ" · ไม่มีสาขาผู้ซื้อ · ข้อมูลไม่ถูกแช่ แก้ลูกค้าแล้วใบพิมพ์ซ้ำเปลี่ยนตาม) |
| ลงบัญชี | `fn_bar_post_day` (นิยามล่าสุด **0120**) รวมบิล `status='ปกติ'` ของวันขายนั้น **group by วิธีรับเงิน** → `transactions` 1 แถว/วิธี (`type='รายรับ'` · `source='bar'` · ไม่มี `contact`) · VAT ถอดจากยอดรวมของกลุ่ม `round(total×7/107,2)` · `tax_invoice_no` = ช่วง `min(rcpt_no) ถึง max(rcpt_no)` · จด `bar_post.tx_ids` |
| ภพ.30 | `lib/accounting/calc.ts:taxReport()` — นับแถว `status='ปกติ'` · `vat_amount>0` · เดือนของ `transaction_date` · ชื่อผู้ซื้อ = `tx.contact_name` · **เลขภาษี/สาขาผู้ซื้อ = `contacts` (ผ่าน `contact_id` ก่อน แล้ว fallback ชื่อ)** · VAT รวม = `round2(Σ amount_after_discount × 7%)` |
| ลูกค้าบาร์ | `bar_customer` มี `name · tax_id · branch · address` ครบตั้งแต่ 0064 · **แยกจาก `contacts` โดยตั้งใจ** (คอมเมนต์ `CustomerTab.tsx:35`) · ลบได้ (PDPA) → FK บิล `on delete set null` (D137) |

### ช่องโหว่ที่ F2 ต้องปิด

1. ลูกค้าที่ขอใบกำกับเต็มรูป (นิติบุคคล/ผู้ประกอบการที่จะเอาไปเครดิตภาษีซื้อ) **ออกให้ไม่ได้**
2. 🚨 ถ้าออกเต็มรูปแล้ว**ไม่กันบิลนั้นออกจากยอดรวมรายวัน** → บิลเดียวถูกนับ 2 ครั้งใน ภพ.30 (ในแถวรวม + แถวเต็มรูป) = ภาษีขายเกิน
3. ถ้าลงแถวเต็มรูปโดย**ไม่ผูก `contacts`** → ภพ.30 ไม่มีเลขภาษีผู้ซื้อ หรือแย่กว่า: `resolveContact` fallback ด้วย**ชื่อ** ไปเจอคู่ค้าชื่อซ้ำ → **พิมพ์เลขภาษีของคนอื่น**ลงรายงานภาษีขายเงียบ ๆ

### เป้าหมาย

- กิจการจด VAT ออก **ใบกำกับภาษีเต็มรูป** ให้บิลบาร์ที่ปิดแล้วได้ — ข้อมูลผู้ซื้อ 4 อย่างครบ ถูกแช่ไว้กับใบ
- ใบเต็มรูปมีเลขชุดของตัวเอง ไม่ชนกับเลขอย่างย่อ/เลขบิล
- `fn_bar_post_day` กันบิลที่มีใบเต็มรูปออกจากแถวรวม แล้วลงเป็นแถวของตัวเอง (มี `contact_id` · เลขใบ) — **ยอดรวมของวันเท่าเดิมทุกสตางค์**, VAT ไม่นับซ้ำ
- ยกเลิกใบเต็มรูปได้ (ไม่ลบแถว · เลขไม่กลับมาใช้ซ้ำ — แบบ D180)
- **ไม่แตะ `lib/accounting/calc.ts` เลย** — ภพ.30 อ่านแถวใหม่ได้ด้วยกลไกเดิม (เหตุผลข้อ 5)
- กิจการไม่จด VAT: ออกไม่ได้ (ทั้งจอ + DB) — พฤติกรรมเดิมทุกตัวอักษร

---

## 2. โมเดลข้อมูล (migration 0132)

### 2.1 ตารางใหม่ `bar_tax_invoice` — 1 แถว = ใบเต็มรูป 1 ใบที่เคยออก (รวมใบที่ยกเลิก)

ทำไมไม่ใช่คอลัมน์บน `bar_sale`: ยกเลิกแล้วออกใหม่ได้ (แก้ที่อยู่ผิด) ⇒ บิลเดียวมีได้หลายใบในประวัติ
แต่ **ใบปกติได้ใบเดียว** · เก็บใบที่ยกเลิกไว้ให้ทะเบียนเลขเห็น (เลขไม่กลับมาใช้ซ้ำ — บทเรียน D180)

```sql
create table bar_tax_invoice (
  tenant_id    uuid not null references tenants(id),          -- 🚨 ไม่ cascade (แบบ tax_filings · ตาราง fn_mig_truncate จับได้)
  entity_id    text not null,
  id           bigserial,
  sale_no      text not null,
  tax_no       text not null,                                  -- เลขใบกำกับเต็มรูป (ชุด bar_tax)
  issue_date   date not null,                                  -- วันที่บนใบ = business_date ของบิลเสมอ (Q3 ✅)
  status       text not null default 'ปกติ' check (status in ('ปกติ','ยกเลิก')),
  -- ผู้ซื้อ — 🚨 แช่ ณ ตอนออก (D66/D75): แก้/ลบ bar_customer ทีหลัง ใบพิมพ์ซ้ำต้องไม่เปลี่ยน
  buyer_name     text not null,
  buyer_address  text not null,
  buyer_tax_id   text not null,
  buyer_branch   text not null default '',                     -- 'สำนักงานใหญ่' | '00012' | '' (= ไม่ระบุ D223)
  contact_id     text not null,                                -- คู่ค้าใน contacts ที่ ภพ.30 อ่านเลขภาษี (ข้อ 5)
  customer_id    text,                                         -- bar_customer ต้นทาง (ถ้ามี) — ลบลูกค้าได้ ใบไม่หาย
  -- ยอด — แช่ ณ ตอนออก (ต้องเท่ากับบิล — ด่านใน RPC)
  gross        numeric(14,2) not null,                         -- = bar_sale.grand_total
  base         numeric(14,2) not null,
  vat          numeric(14,2) not null,
  replaces_no  text,                                           -- ออกแทนใบเต็มรูปเลขที่ (ถ้ายกเลิกแล้วออกใหม่) — Q6 ✅ พิมพ์บนใบ
  abbr_no      text,                                           -- เลขใบกำกับอย่างย่อที่ใบนี้ออกแทน (rcpt_no ของบิล)
  issued_at    timestamptz not null default now(),
  issued_by    uuid,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  primary key (tenant_id, entity_id, id),
  foreign key (tenant_id, entity_id) references entities (tenant_id, entity_id),
  foreign key (tenant_id, entity_id, sale_no) references bar_sale (tenant_id, entity_id, sale_no),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, contact_id),
  -- ด่านข้อมูลผู้ซื้อชั้นสุดท้าย (ฝาแฝด lib/bar/taxInvoice.ts — ข้อ 3)
  constraint bar_tax_invoice_buyer_check check (
    btrim(buyer_name) <> '' and btrim(buyer_address) <> ''
    and buyer_tax_id ~ '^[0-9]{13}$'
    and (buyer_branch in ('', 'สำนักงานใหญ่') or buyer_branch ~ '^[0-9]{5}$')),
  constraint bar_tax_invoice_void_pair check ((status = 'ยกเลิก') = (voided_at is not null))
);
create unique index bar_tax_invoice_live on bar_tax_invoice (tenant_id, entity_id, sale_no) where status = 'ปกติ';
create unique index bar_tax_invoice_no   on bar_tax_invoice (tenant_id, entity_id, tax_no);   -- รวมใบที่ยกเลิก
```

- 🪤 FK `customer_id` → `bar_customer` **ไม่ใส่** (ลูกค้าลบได้ตาม PDPA · composite FK `set null` เปล่าล้าง tenant_id — D137) — เก็บเป็นค่าอ้างอิงเฉย ๆ
- `bar_sale` **ไม่เพิ่มคอลัมน์** — "บิลนี้มีใบเต็มรูปไหม" = `exists (… bar_tax_invoice where status='ปกติ')`

### 2.2 เลขใบกำกับเต็มรูป — ชุดใหม่ `bar_tax` (ระบบเลขเอกสาร D100)

- ค่าปริยาย **`BTYYMMDD-001`** (เช่น `BT261110-001` · ตัวนำหน้าติดวันที่ ไม่มีขีด — ตรงกับรูปจริงของ `B`/`BR` · 🔁 แผนรอบก่อนเขียน `BT-YYMMDD-001` ผิด ส่วนคอมเมนต์หัว 0132 ที่ลงไปแล้วยังเขียนแบบเดิม — ไม่แก้ไฟล์ migration ที่ลงแล้ว · D95) (prefix `BT` · รีเซ็ตรายวัน · 3 หลัก — รูปเดียวกับ `B`/`BR`) — **เป็นแค่ค่าเริ่มต้น** (Q5 ตัดสินแล้ว)
- ✅ **ตั้งรูปแบบเองได้ที่ ตั้งค่า → เลขเอกสาร** (ยืนยันจากโค้ด): `DocNumberingCard.tsx` วาดการ์ดจาก `DOC_GROUPS` ของ `lib/shared/docNumbering.ts` ⇒ เติม `bar_tax` ใน `DOC_TYPES` + `DOC_TYPE_INFO` (`Record<DocType,…>` — ลืม = build ไม่ผ่าน) + กลุ่ม **"บาร์"** (`types: ["bar_bill","bar_rcpt","bar_tax"]`) แล้วการ์ดขึ้นเอง แก้ prefix · รูปวันที่ · พ.ศ./ค.ศ. · รอบรีเซ็ต · จำนวนหลัก · ตัวคั่น · เลขถัดไป ได้เหมือนชุดอื่น (บันทึกผ่าน `fn_doc_numbering_save` ตัวกลาง — รับทุกชนิดที่ `fn_doc_default` รู้จัก ไม่ต้องแก้) · ป้าย "ใบกำกับภาษีเต็มรูป (บาร์)" · hint "ใช้เมื่อกิจการจด VAT · ทะเบียนเลขร่วมกับใบกำกับอย่างย่อ — ตั้งตัวนำหน้าซ้ำกันก็ไม่ได้เลขชน" · `docNumberingSql.test.ts` ตรวจว่าอยู่ครบทุกกลุ่ม/ทุกฟังก์ชัน
- นับ**ต่อกิจการ** (เหมือน bar_* ทุกชุด · `fn_doc_entity_for` คืนกิจการที่ส่งมาอยู่แล้ว)
- 🚨 **ชนกับเลขอย่างย่อไม่ได้ทั้งโดยค่าปริยายและโดยผู้ใช้ตั้งเอง**: ค่าปริยาย prefix ต่างกัน แต่ผู้ใช้ตั้ง prefix `bar_tax` = `BR` ได้ ⇒ ใน `fn_doc_nos` ให้ `bar_rcpt` กับ `bar_tax` **ใช้ทะเบียนร่วมกัน** (ทั้งคู่เห็น `rcpt_no` ∪ `tax_no`) แบบที่ชุด `sales_*` ใช้ทะเบียนร่วมกันทั้งหมด (D159) — ตัวนับ "ข้ามเลขที่ใช้แล้วเสมอ" (D100) จึงไม่มีวันออกเลขซ้ำ
- จุดที่ต้องเติม (ยกฟังก์ชันจากนิยามล่าสุดด้วย **สคริปต์ + diff** `scripts/gen-0132.mjs` — ห้ามพิมพ์มือ D79/D85):
  - `fn_doc_types()` (ล่าสุด 0106) · `fn_doc_default()` (0106) · `fn_doc_nos()` (0116)
  - `fn_doc_key()` ไม่ต้องแก้ (กิ่ง `bar_` ใช้ prefix+entity+วัน อยู่แล้ว — `BT-…` ไม่ชน `BR-…`)
  - `fn_doc_issue_guard()` ไม่ต้องแก้ (กิ่ง `bar_` → `bar_guard(…,'bar.write')` + `entity_guard`)
  - ฝาแฝด TS `lib/shared/docNumbering.ts` (รายชื่อชนิด · ป้าย "เลขใบกำกับภาษีเต็มรูป (บาร์)" · โมดูล bar · กลุ่มของหน้าตั้งค่า) + `docNumberingSql.test.ts` ตรวจครบทุกชนิด

### 2.3 คู่ค้าใน `contacts` สำหรับ ภพ.30 — ทำไมต้องแตะ `contacts`

ภพ.30 อ่านเลขภาษี/สาขาผู้ซื้อจาก `contacts` เท่านั้น (`loadContactMap`) ⇒ แถวเต็มรูปต้องมี `contact_id` จริง
**ทางที่เสนอ (ทาง ก)**: RPC ออกใบ หา/สร้างคู่ค้าให้เอง
1. หา `contacts` ใน tenant ที่ `tax_id` = เลขผู้ซื้อ **และ** สาขาตรงกัน (normalise `''`/`สำนักงานใหญ่`/`00000` แบบ `formatBranch`) → เจอ 1 แถวใช้ตัวนั้น
2. ไม่เจอ → สร้างใหม่ (`contact_id` จาก `next_serial('CONTACT')` → `C-0001` แบบเดียวกับ `addContactAction` · `roles {'ลูกค้า'}` · `contact_type 'ลูกค้า'`)
3. ชื่อ+สาขาชน unique `contacts_name_branch_norm` แต่เลขภาษีต่าง → **error ภาษาไทย** ("ชื่อนี้มีในทะเบียนคู่ค้าแล้วแต่เลขภาษีไม่ตรง — ตรวจเลขภาษีหรือแก้ชื่อ") ไม่เดา
4. เจอหลายแถว (ข้อมูลเก่าซ้ำ) → เอาแถวที่ `contact_id` น้อยสุด + จดในผลตอบ (ไม่ล้มการขาย)

ทางอื่นที่ไม่เลือก (เขียนไว้ให้ผู้คุมเห็น):
- *ทาง ข — เติม `buyer_tax_id/buyer_branch` ลง `transactions` แล้วสอน `resolveContact` ให้อ่านก่อน* → แตก `calc.ts` (สูตร ภพ.30 = กติกาเหล็ก) + `TX_COLS` + connector · ไม่คุ้ม
- *ทาง ค — ไม่ผูก contacts ใส่แค่ `contact_name`* → ภพ.30 ไม่มีเลขภาษี หรือ fallback ชื่อไปเจอคนอื่น = **ผิดเงียบ ๆ** ห้ามทำ

ผลข้างเคียง (Q2 ✅ เจ้าของยอมรับแล้ว): ลูกค้าบาร์ที่ขอใบเต็มรูปจะโผล่ในทะเบียนคู่ค้าของบัญชี/ขาย
(ส่วน "พนักงานบาร์เห็น contacts" — RLS `contacts_sel` ปัจจุบันเปิดให้ทุกคนใน tenant อ่านอยู่แล้ว ไม่ได้เปิดเพิ่ม · RPC เป็น definer สร้างได้โดยไม่ต้องแจก `contacts_w`)

---

## 3. ด่านข้อมูลผู้ซื้อครบ 4 อย่าง

ตัดสินที่ **`lib/bar/taxInvoice.ts`** (ใหม่ · golden **B31**) ที่เดียวบนจอ + ฝาแฝด SQL ใน RPC + CHECK ของตาราง

| ช่อง | กติกา | ที่มาตั้งต้น |
|---|---|---|
| ชื่อผู้ซื้อ | ไม่ว่าง (trim) | `bar_customer.name` ของบิล |
| ที่อยู่ | ไม่ว่าง | `bar_customer.address` |
| เลขประจำตัวผู้เสียภาษี | 13 หลักตัวเลขล้วน (ตัดขีด/ช่องว่างก่อน) — **ไม่ตรวจ checksum** (Q4 ✅) | `bar_customer.tax_id` |
| สาขา | **ต้องเลือก** 1 ใน 3 ทาง (สนญ. · สาขาที่ #####  · ไม่ระบุ) ผ่าน `BranchRadios` + `branchToSave()` ของ `lib/shared/taxCustomer` (D223) · ค่าตั้งต้นเดาจากเลขหลักแรก `defaultBranchModeFor()` — ห้ามตัดสินจากเลข | `bar_customer.branch` |

- จอ: ป๊อปอัพ "ออกใบกำกับภาษีเต็มรูป" เติมค่าจากลูกค้าของบิล แก้ได้ · ปุ่มยืนยัน**เทา + บอกว่าขาดอะไรบนจอ** (`missingText()` · D83/D173 ไม่ใช่ `title=`) · ติ๊ก "บันทึกข้อมูลนี้ลงทะเบียนลูกค้าบาร์ด้วย" (**ติ๊กไว้ตั้งแต่แรกเสมอ** — Q7 ✅ · บิลขาจร + ติ๊ก = สร้างลูกค้าบาร์ใหม่ผูกกับบิล)
- บิลไม่มีลูกค้า (ขาจร) ก็ออกได้ — กรอกในป๊อปอัพ
- DB: RPC เช็คซ้ำทุกข้อ (ยิง API ตรงต้องไม่ผ่าน) + CHECK ตารางเป็นชั้นสุดท้าย
- 🪤 "ไม่ระบุ" (สาขาว่าง) บน**ใบ**ไม่พิมพ์วงเล็บสาขา แต่บน **ภพ.30** `formatBranch('')` = ติ๊ก สนญ. (A12 ห้ามแตะ — D223 จดไว้แล้ว) — ต้องถามว่าผู้ซื้อบุคคลธรรมดาควรออกเต็มรูปแบบไหน (Q1)

---

## 4. RPC ใหม่/ที่แก้ (ทั้งหมด `security definer` · เช็ค cap + tenant + entity เอง — D85/D120)

### 4.1 `fn_bar_issue_tax_invoice(p_entity, p_sale_no, p_buyer jsonb, p_save_customer boolean)` — ใหม่

ลำดับด่าน (error ภาษาไทยทุกข้อ):
1. `bar_guard(p_entity, 'bar.write')` (มี `entity_guard` ในตัว — แท็บค้างกิจการเก่า = บล็อก) — Q8 ✅ พนักงานบาร์ออกได้
2. กิจการต้อง `is_vat = true` — ไม่งั้น *"กิจการนี้ไม่ได้จด VAT ออกใบกำกับภาษีไม่ได้ (ม.86/13) — ใช้ใบเสร็จรับเงินแทน"*
3. บิลต้อง `status='ปกติ'` (ปิดแล้ว) · ไม่มีใบเต็มรูปปกติอยู่แล้ว (unique index เป็นชั้นสุดท้าย) · `for update` ล็อกบิล
4. 🚨 **วันขายของบิลต้องยังไม่ลงบัญชี** (`bar_post` ปกติของ `business_date`) — ไม่งั้น *"ยอดวันที่ … ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วออกใบ แล้วลงบัญชีใหม่"* (แพตเทิร์นเดียวกับ D115/D163 · เหตุผลข้อ 6)
5. ข้อมูลผู้ซื้อผ่านกติกาข้อ 3
6. หา/สร้าง `contacts` (ข้อ 2.3) · `p_save_customer` → upsert `bar_customer` (บิลมีลูกค้า = อัปเดต 4 ช่อง · ไม่มี = สร้างใหม่ + ผูก `bar_sale.customer_id` — Q7 ✅)
7. ออกเลข `fn_next_doc_no('bar_tax', p_entity, <issue_date>)` · ยอด `gross = grand_total` · VAT ถอดสูตรเดียวกับ `fn_bar_post_day`/`vatFromGross()` (B11: `vat = round(gross×7/107,2)` · `base = gross − vat`)
8. insert `bar_tax_invoice` · คืน `{tax_no, contact_id, created_contact}`

### 4.2 `fn_bar_void_tax_invoice(p_entity, p_tax_no, p_reason)` — ใหม่

- `bar_guard(…,'bar.config')` · เหตุผลบังคับ · ใบต้อง `ปกติ`
- 🚨 วันขายของบิลต้องยังไม่ลงบัญชี (เหตุผลเดียวกับ 4.1-4)
- update `status='ยกเลิก'`, `voided_*` — **ไม่ลบแถว** (D180) · บิลกลับไปอยู่ในยอดรวมรายวัน · ออกใบใหม่ได้ (เลขใหม่ · `replaces_no` = เลขเดิม)

### 4.3 `fn_bar_post_day` — แก้ (ยกจาก **0120** ด้วยสคริปต์ + diff · signature เดิม · `create or replace` คงสิทธิ์ D99)

```
-- แถวรวมรายวัน: เพิ่มเงื่อนไขเดียวใน loop เดิม
   and not exists (select 1 from bar_tax_invoice t
                    where t.tenant_id = s.tenant_id and t.entity_id = s.entity_id
                      and t.sale_no = s.sale_no and t.status = 'ปกติ')
-- แถวเต็มรูป: loop ใหม่ 1 แถว/ใบ
   transaction_date = p_date · type 'รายรับ' · account = ตามวิธีรับเงินของบิล (กติกา D116 เดิม)
   category = p_category · contact_id/contact_name = ของใบ · tax_invoice_no = tax_no · tax_invoice_date = issue_date
   base_amount = amount_after_discount = ใบ.base · vat_amount = ใบ.vat · net_amount = ใบ.gross · source 'bar'
   description 'ยอดขายบาร์ … · ใบกำกับภาษีเต็มรูป BT-… (บิล B-…)'
   tx_ids += ทุกแถว (ถอนบัญชี fn_bar_unpost_day ยกเลิกครบทุกแถวด้วยกลไกเดิม — ตาม `tx_ids`)
   bar_post.totals เพิ่มคีย์ "full" = [{tax_no, sale_no, tx_id, gross, vat}] (แดชบอร์ดแสดงได้ · ของเดิมคีย์ตามวิธีไม่ขยับ)
```

- 🪤 ด่าน "วันนั้นไม่มีบิลที่ปิดแล้ว" เดิมยังถูก (นับบิลทั้งหมดของวัน ไม่ใช่เฉพาะแถวรวม)
- 🪤 วันที่**ทุกบิล**เป็นเต็มรูป → แถวรวมไม่มีสักแถว (loop ไม่วน) ไม่ใช่แถวยอด 0
- ช่วงเลขอย่างย่อในแถวรวม (`min/max rcpt_no`) คิดจาก**บิลที่เหลือ**เท่านั้น — ช่วงอาจคร่อมเลขที่ถูกแทนแล้ว — คงแบบเดิม (Q6 ✅ ใช้ค่าที่เสนอ · รอผู้ทำบัญชียืนยัน)
- `fn_bar_unpost_day` — ตรรกะไม่แก้ · ถ้าผู้คุมเลือก 0.2 ทาง ก ยกมาเติมธง `set_config('app.bar_tx','1',true)` บรรทัดเดียว (ฝั่ง `fn_bar_post_day` ก็เติมเหมือนกัน)

### 4.4 ด่านบนฟังก์ชันเดิม (ยกด้วยสคริปต์ทุกตัว)

| ฟังก์ชัน (นิยามล่าสุด) | ด่านที่เติม |
|---|---|
| `fn_bar_void_sale` (0090) | บิลมีใบเต็มรูปปกติ → *"ยกเลิกใบกำกับภาษีเต็มรูป BT-… ก่อน"* |
| `fn_bar_edit_sale` (0109) | เปลี่ยน**วันขาย**ของบิลที่มีใบเต็มรูปปกติ → บล็อก (วันที่ภาษีบนใบที่ออกไปแล้วต้องไม่ย้ายเดือนเงียบ ๆ) · เปลี่ยนวิธีรับเงินได้ตามเดิม |
| `fn_bar_void_line` (0120) | ไม่ต้องแก้ — กิจการจด VAT มี `rcpt_no` ทุกบิลที่ปิดแล้ว ด่านเดิมบล็อกอยู่แล้ว (เทสล็อกไว้) |
| `fn_bar_issue_receipt` (0065) | ไม่ต้องแก้ · พิมพ์ซ้ำอย่างย่อของบิลที่มีใบเต็มรูปปกติ = มีตรา "ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT-…" (Q6 ✅ · ตัดสินใน `receipt.ts` ไม่ใช่ RPC) |
| `fn_mig_truncate` | เติม `bar_tax_invoice` เรียงก่อน `bar_sale` และก่อน `contacts`/`entities` (D79/D82 · ยกด้วยสคริปต์) |

---

## 5. 🚨 ทำไม VAT ไม่นับซ้ำ — และพิสูจน์อย่างไร

**กลไก**: บิลหนึ่งใบอยู่ได้ที่เดียวต่อการลงบัญชีหนึ่งครั้ง — มีใบเต็มรูปปกติ ⇔ ไม่อยู่ในแถวรวม (เงื่อนไขเดียวกัน `exists … status='ปกติ'` ทั้งสองฝั่ง เขียนครั้งเดียวในฟังก์ชันเดียว) · ออก/ยกเลิกใบหลังลงบัญชีแล้ว**ทำไม่ได้** (ด่าน 4.1-4 · 4.2) ⇒ ไม่มีช่องที่สถานะใบเปลี่ยนระหว่าง "ลงแล้ว" กับ "ถอน" · ภพ.30 ไม่ถูกแก้แม้บรรทัดเดียว (แถวเต็มรูปเป็นแถว `รายรับ` ปกติที่มี `vat_amount>0` + `contact_id`)

**Invariant ที่เทสล็อก** (ต่อวันขาย D):
- (I1) `Σ net_amount` ของ tx ใน `bar_post.tx_ids` = `Σ grand_total` ของบิลปกติวัน D — เท่าเดิมทุกสตางค์ไม่ว่าออกเต็มรูปกี่ใบ
- (I2) แต่ละบิลถูกนับครั้งเดียว: จำนวนบิลในแถวรวม + จำนวนแถวเต็มรูป = จำนวนบิลปกติของวัน
- (I3) ภพ.30 ของเดือน: ยอดขาย (ฐาน) ต่างจากกรณีไม่มีใบเต็มรูป **ไม่เกิน 0.01 × จำนวนกลุ่มที่ถูกแยก** (เศษปัดจากการถอด VAT ทีละแถว — ระบุเป็นตัวเลขในเทส ไม่ใช่ "ประมาณ") · ถ้านับซ้ำ ยอดจะโตเท่าราคาบิลเต็ม ๆ — เทสแยกสองกรณีนี้ออกจากกันได้ชัด
- (I4) VAT บนใบที่พิมพ์ = `bar_tax_invoice.vat` = `vat_amount` ของแถวเต็มรูป = `vatFromGross(grand_total)` (สูตร 2 ฝั่ง TS/SQL ต้องตรงกันเป๊ะ — บทเรียน D79 ที่ BAR_POS_PLAN เฟส F จดไว้)

**ชั้นเทส**
1. `lib/bar/taxInvoice.test.ts` (B31) — กติกาผู้ซื้อ · ข้อความ "ยังขาด…" · ใบเต็มรูปประกอบจากค่าแช่ ไม่ใช่ลูกค้าสด
2. `tests/tenant/bar-tax-invoice.test.ts` (ใหม่ · DB จริง — ชั้นเดียวที่เห็น plpgsql D79) ทุกข้อมีคู่ตรงข้าม:
   - ปิด 3 บิล (EID จด VAT) → ออกเต็มรูป 1 → ลงบัญชี → tx 1 แถวรวม (2 บิล) + 1 แถวเต็มรูป · I1/I2/I4 · แถวเต็มรูปมี `contact_id` + `tax_invoice_no`
   - **ทิศกลับ**: ไม่ออกเต็มรูป → แถวรวม 3 บิล (พฤติกรรมเดิมเป๊ะ — เทียบ `transactions` ทีละช่องกับ snapshot)
   - ภพ.30: เรียก `taxReport()` ตัวจริงกับแถวจาก DB → I3 · แถวเต็มรูปมีชื่อ/เลขภาษี/สาขาผู้ซื้อ · ถอนบัญชี → ทั้งสองแถวหาย · ลงใหม่ → กลับมาเท่าเดิม
   - ออกใบหลังลงบัญชี → บล็อก · ยกเลิกใบหลังลงบัญชี → บล็อก · ถอนแล้วออก → ได้
   - ยกเลิกใบ → ลงบัญชี → บิลกลับเข้าแถวรวม · ออกใหม่ได้เลขใหม่ · เลขเก่าไม่ถูกใช้ซ้ำ
   - กิจการไม่จด VAT → ออกไม่ได้ · ข้อมูลผู้ซื้อขาดทีละช่อง 4 ช่อง → ไม่ได้ (ยิง RPC ตรง)
   - สิทธิ์: พนักงานบาร์ออกได้/ยกเลิกไม่ได้ (ตาม Q8) · หัวหน้าบาร์ยกเลิกได้ · คนนอกกิจการ/แท็บค้างกิจการเก่า → บล็อก
   - ยกเลิกบิล/ย้ายวันขาย ของบิลที่มีใบเต็มรูป → บล็อก · เปลี่ยนวิธีรับเงิน (วันยังไม่ลงบัญชี) → ได้ · วันลงบัญชีแล้ว → บล็อกตามด่านเดิม (ข้อ 0.1)
   - ล็อกฝั่งบัญชี (ถ้า Q11 = ทาง ก): ยกเลิก/แก้ยอด แถวรวม+แถวเต็มรูป จากค้นบิล → error ไทย · ถอน/ลงใหม่จากบาร์ → ได้ · เปลี่ยนชื่อบัญชี → ได้ · แถว `source='ui'` → แก้/ยกเลิกได้เหมือนเดิม
   - ลบคู่ค้าที่ใบอ้าง → `23503` (ไม่ล็อกข้อความ — ของ QA D226) · คู่ค้าที่ไม่มีใครอ้าง → ลบได้ (ข้อ 0.3)
   - ข้อมูลทดสอบทุกชิ้นชื่อขึ้นต้น `ทดสอบ D224` (ไม่ชนบิล `ทดสอบ D226-QA` ของเซสชันเทสเบราว์เซอร์)
   - `contacts`: เลขภาษี+สาขาตรงคู่ค้าเดิม → ใช้ตัวเดิม · ชื่อชนแต่เลขต่าง → error · ใหม่ → สร้าง
   - เลขชุด: ตั้ง prefix `bar_tax` = `BR` เอง → เลขไม่ชนกับอย่างย่อ (ทะเบียนร่วม)
3. `npm run test:tenant` ทั้งชุด (บาร์เดิม 55+ เทสต้องผ่านโดยไม่แก้ไฟล์เทส) · `npm run db:audit-grants`
4. เบราว์เซอร์ (`/browser-qa` · พอร์ต 3001) — ข้อ 9

---

## 6. ออกใบเต็มรูปย้อนหลังให้บิลอย่างย่อที่ปิดไปแล้ว

- **ทำได้** จากแท็บประวัติ (บิลปกติ · กิจการจด VAT) — วันขายยังไม่ลงบัญชีออกได้ทันที
- **วันนั้นลงบัญชีแล้ว** → ไม่ออกให้ตรง ๆ (D115: ห้ามให้บิลเปลี่ยนสถานะเข้าวันที่ลงแล้ว) · จอบอกขั้นตอนบนจอ: *ถอนการลงบัญชีวันนั้น (แดชบอร์ด) → ออกใบ → ลงบัญชีใหม่*
  - ทำไมไม่ทำให้อัตโนมัติ (ถอน-ออก-ลงใหม่ในคลิกเดียว): การถอนเปลี่ยนตัวเลขบัญชีของวันที่อาจอยู่ในเดือนที่ยื่น ภพ.30 แล้ว — ต้องเป็นการตัดสินใจของคน ไม่ใช่ผลข้างเคียงของปุ่ม
  - เดือนนั้น**ยื่น ภพ.30 แล้ว** (`tax_filings kind='vat'` ไม่ถูกถอน): ป๊อปอัพเตือนเหลืองบนจอ (ยอดรวมไม่เปลี่ยน แต่รายงานภาษีขายจะมีแถวผู้ซื้อเพิ่ม/แถวรวมลดลง) — **เตือนอย่างเดียว ไม่บล็อก** (Q3 ✅) · ประโยคจาก `filedMonthWarn()` ใน `taxInvoice.ts`
- ใบที่ออกย้อนหลังลงวันที่ = **วันขายของบิล** (Q3 ✅ · `issue_date = business_date` ไม่มีช่องให้เลือก · แถวบัญชีอยู่เดือนเดียวกับวันขายอยู่แล้ว) — ผู้ทำบัญชียืนยันทีหลัง (GOLIVE)

---

## 7. ใบพิมพ์

| แบบ | ทำอย่างไร |
|---|---|
| **A4** (ผ่าน `showDocWindow()` · D219) | `lib/bar/taxInvoiceDoc.ts` (ใหม่) ประกอบเนื้อหา (มีเทส) + HTML A4 แผ่นเดียว `data-doc-title`/`data-doc-no` · ปุ่มเปิดมีตัวหนังสือ "ใบกำกับภาษี (A4)" · 🚨 `lib/bar` import `lib/sales` ไม่ได้ ⇒ เขียนผัง A4 ของบาร์เอง (เรียบ ๆ) ไม่ยก `salesDocHtml` |
| **80 มม.** (ผ่าน `openPrint80` เดิม) | เพิ่ม `DocKind = "tax-full"` ใน `receipt.ts` (`Record<DocKind,…>` ทุกตัวต้องเติม — TS ฟ้องถ้าขาด) · หัว "ใบกำกับภาษี" · บล็อกผู้ซื้อ 4 อย่างจาก**ค่าแช่** · บล็อกบังคับตาม `resolveLayout` (ปิดไม่ได้) · ไม่มี QR |

เนื้อหาบังคับบนใบ (ทั้งสองแบบ — ตามที่ผมเข้าใจ ม.86/4 · Q1 ✅ ใช้ไปก่อน · ผู้ทำบัญชียืนยันทีหลัง):
คำว่า "ใบกำกับภาษี" เด่นชัด · ชื่อ/ที่อยู่/เลขภาษี/สาขาผู้ขาย (ชื่อตามทะเบียน ไม่ใช่ชื่อร้าน — `legalNameLine`) · ชื่อ/ที่อยู่/เลขภาษี/สาขาผู้ซื้อ · เลขที่ใบ · วันที่ · รายการ/จำนวน/ราคา · ยอดก่อนภาษี · VAT แยก · ยอดรวม ·
อ้างอิง "ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR-…" (ถ้ามี) · ใบที่ยกเลิกพิมพ์ซ้ำมีตรา "ยกเลิก" (แบบ `voidStamp`)

- ราคารายการบนใบ: ราคาหน้าบาร์ (รวม VAT) แล้วถอดภาษีจากยอดสุทธิท้ายใบ (B11) — ไม่ถอดต่อบรรทัด (ไม่งั้นเศษไม่ตรงกับบัญชี) — Q1 ✅
- ใบพิมพ์ซ้ำอ่านจาก `bar_tax_invoice` เท่านั้น (ผู้ซื้อ/ยอด/วันที่แช่) — ห้ามอ่าน `bar_customer` สด
- ทำ**ทั้ง A4 และ 80 มม.** (Q9 ✅) · A4 เป็นปุ่มแรก เพราะกระดาษความร้อนซีดก่อนครบอายุเก็บเอกสาร 5 ปี

---

## 8. จอ (`/bar`)

- **PosTab** หลังรับเงินสำเร็จ (กิจการจด VAT): ปุ่มรอง "ออกใบกำกับภาษีเต็มรูป" ข้างพิมพ์ซ้ำ → ป๊อปอัพข้อ 3
- **HistoryTab** แถวบิล: ป้าย `เต็มรูป BT-…` · ปุ่ม ออกใบเต็มรูป / พิมพ์ (A4 · 80 มม.) / ยกเลิกใบ (bar.config · `useConfirm` + เหตุผล) · ปุ่มเทาบอกเหตุผลบนจอ: "กิจการไม่ได้จด VAT" · "บิลยังไม่ปิด" · "วันที่ … ลงบัญชีแล้ว — ถอนก่อน"
- **แดชบอร์ด** (ตารางรายวัน D115): คอลัมน์/ป้าย "เต็มรูป n ใบ" ของวันนั้น · หลังลงบัญชีบอกว่าแยกแถวไป n แถว
- **ตั้งค่า → เลขเอกสาร**: ชุดใหม่ "เลขใบกำกับภาษีเต็มรูป (บาร์)" (ตามแถบบน D204)
- ทุกปุ่มส่ง `entityId` ของจอ (`useScreenEntity` · D191) · error ผ่าน toast · ไม่มี `window.confirm` (D134) · ปุ่มตาม `BTN_TONE` (D221)
- กิจการไม่จด VAT: **ไม่ซ่อน** ปุ่ม — เทา + เหตุผล (D86: ซ่อนแย่กว่าเทา) (Q10 ✅)

---

## 9. ความปลอดภัย / RLS / grant

- `bar_tax_invoice`: RLS + grant ตามข้อ **0.4** (ยก `bar_sale_sel` คำต่อคำ · ไม่มี policy เขียน แบบ `bar_post`)
- RPC ใหม่: `revoke execute … from public, anon, authenticated` แล้ว `grant execute … to authenticated` (D99) · `set search_path = public`
- "วันนี้" ใน SQL = `fn_today_th()` ห้าม `current_date`
- `lib/shared/tenantTables.ts` เติมตาราง + ป้าย "ใบกำกับภาษีเต็มรูป (บาร์)" + กลุ่ม audit (จะ audit ด้วย trigger `edit_log` ไหม: เสนอ **ไม่** — แถวเก็บผู้ออก/ผู้ยกเลิก/เหตุผลในตัวเองแบบ `bar_post` · ★ แต่ upsert `bar_customer`/insert `contacts` ผ่าน trigger audit เดิมของตารางนั้นถ้ามี)
- `lib/bar/isolation.test.ts`: `contacts` ไม่อยู่ใน FORBIDDEN (ตารางกลาง) — เติมคอมเมนต์เหตุผลในเทสว่าทำไมบาร์เขียน contacts ได้ทางเดียวคือ RPC นี้ (เทสอ่านซอร์ส: `lib/bar`/`app/(app)/bar` ห้าม `.from("contacts")` ตรง)
- `fn_audit_rls_policies` / `rlsWrap.test.ts` ต้องผ่าน · `entityWorkspaceSql.test.ts` ของบาร์: ตารางใหม่ไม่มี default `entity_id`

---

## 10. ไฟล์ที่จะแตะ

| ไฟล์ | อะไร |
|---|---|
| `scripts/gen-0132.mjs` + `scripts/gen/0132-header.sql` | สร้าง migration: DDL ตาราง/RLS/grant + ยกฟังก์ชันจากนิยามล่าสุด**หลัง rebase** + diff + นับวงเล็บก่อนเขียน (บทเรียน 0070) — `fn_doc_types` `fn_doc_default` `fn_doc_nos` `fn_mig_truncate` `fn_bar_post_day` `fn_bar_void_sale` `fn_bar_edit_sale` (+ `fn_bar_unpost_day` + trigger `trg_bar_tx_guard` ถ้า 0.2 ทาง ก) |
| `supabase/migrations/2026122x000132_bar_tax_invoice.sql` | ผลจากสคริปต์ (ห้ามแก้มือ) |
| `lib/bar/taxInvoice.ts` (+test B31) | **ที่เดียวของกติกา Q1/Q3/Q4/Q6** (ช่องบังคับ · regex เลขภาษี · วันที่บนใบ · ข้อความ "ออกแทน…"/"ถูกแทนด้วย…" · `filedMonthWarn()`) · ข้อความขาด · เหตุผลปุ่มเทา · ประกอบเนื้อหาใบจากค่าแช่ · เทสอ่านซอร์สเทียบ regex/ช่องบังคับกับ SQL ของ 0132 (ฝาแฝดหลุดกัน = แดง) |
| `lib/bar/taxInvoiceDoc.ts` (+test) | HTML A4 สำหรับ `showDocWindow` |
| `lib/bar/receipt.ts` · `print80.ts` · `layout.ts` (+tests เดิมต้องผ่านไม่แก้) | DocKind `tax-full` |
| `lib/bar/types.ts` | type ใบ |
| `lib/shared/docNumbering.ts` (+`docNumberingSql.test.ts`) | ชนิด `bar_tax` |
| `lib/shared/tenantTables.ts` (+test) | ตารางใหม่ |
| `app/(app)/bar/actions.ts` · `data.ts` | action ออก/ยกเลิก/อ่านใบ (ผ่าน `guardScreenEntity` ไม่ต้อง — RPC มี `entity_guard` · ส่ง entityId ของจอ) |
| `app/(app)/bar/_components/` `PosTab` · `HistoryTab` · แดชบอร์ด · ป๊อปอัพใหม่ `TaxInvoiceDialog.tsx` | จอ |
| `tests/tenant/bar-tax-invoice.test.ts` (ใหม่) · `bar-rpc.test.ts` (ไม่แก้ — ต้องผ่านเดิม) | DB จริง |
| `docs/DECISIONS.md` D224 · `docs/PROGRESS_LOG.md` · `CLAUDE.md` (แถวย่อ + กติกา) · `docs/TESTING.md` ส่วนที่ 167 · `docs/GOLIVE_CHECKLIST.md` · `docs/NEXT_STEPS.md` (ปิดข้อ ก.) · `docs/BAR_POS_PLAN.md` 25.4 | DoD |
| `supabase/seed/seed_bar.sql` หรือ seed ใหม่ `seed_bar_f2.sql` + cleanup (marker `T-`/"ทดสอบ"/EID99 · ลบแถว `integration_log` ไม่เกี่ยว · ลบ contacts ที่สร้างในรอบเทส) | ชุดเทสผู้ใช้ |

ถ้า 0.2 ทาง ก เพิ่ม: `app/(app)/accounting/_components/BillsTab.tsx` · `ApArTab.tsx` (`canEdit`/`canVoid` + เหตุผลบนจอ) · `lib/accounting/entityMove.ts` (ใช้ `SOURCE_FIX.bar` เดิม · ส่งออกตัวตัดสิน + เทส)

ไม่แตะ: `lib/accounting/calc.ts` และสูตร/รายงาน ภพ.30 ทั้งหมด · ตารางผลิต/ขาย · `scripts/bar-snapshot.ts` จนกว่าจะลง 0132 เสร็จ (ข้อ 0.5)

---

## 11. ลำดับเฟสย่อย (1 เฟสย่อย = 1 commit บนกิ่งนี้ · ไม่ push · ไม่ merge)

| # | เฟสย่อย | ผ่านเมื่อ |
|---|---|---|
| F2-0 | `lib/bar/taxInvoice.ts` + golden B31 (กติกาผู้ซื้อ · ข้อความ · สูตรยอดใช้ `vatFromGross` เดิม) | `npm run test` |
| F2-1 | rebase บน `main` · `gen-0132.mjs` + migration 0132 (ตาราง · RLS · grant · เลข `bar_tax` · RPC ใหม่ 2 · ยกฟังก์ชันเดิม + `fn_mig_truncate` · ล็อก 0.2 ถ้าได้รับเลือก) + `docNumbering.ts`/`tenantTables.ts` + เทสอ่านซอร์ส | `test` ผ่าน · `db:push:all` **dry-run** ผ่าน → 🛑 **หยุดรายงานผู้คุม** (ห้าม `--apply`) · ส่งคำสั่ง snapshot **ก่อนลง** ให้ผู้คุม: `npx tsx scripts/bar-snapshot.ts --env=<ไฟล์ env ของ DB นั้น> --out=<นอก repo>/bar-before-0132-<db>.json` ทั้ง 2 DB |
| F2-2 | (ผู้คุม/เจ้าของลง 0132 แล้ว) snapshot **หลังลง** `--out=…after… --compare=…before…` ทั้ง 2 DB ต้องขึ้น **✅ เหมือนกันทุกกิจการ** (ตารางบาร์ · แถวบัญชี source=bar · ค่าตั้ง · เลขบิล/อย่างย่อถัดไป) — ❌ = หยุด ไม่ทำต่อ · แล้ว `tests/tenant/bar-tax-invoice.test.ts` | snapshot เท่าเดิม · `test:tenant` ทั้งชุดเขียว (เทสบาร์เดิมไม่แก้ไฟล์) · `db:audit-grants` |
| F2-3 | ใบพิมพ์ A4 + 80 มม. (`taxInvoiceDoc.ts` · DocKind `tax-full`) + เทส | `test` |
| F2-4 | จอ: ป๊อปอัพ · PosTab · HistoryTab · แดชบอร์ด · ตั้งค่าเลข · actions/data | `build` (หยุด dev server ก่อน D96) · `lint` · `test` |
| F2-5 | เบราว์เซอร์ (พอร์ต 3001 · `/browser-qa`): ออกใบบิลวันนี้ → พิมพ์ A4/80 → ลงบัญชี → ภพ.30 เห็นแถวผู้ซื้อ + ยอดรวมเท่าเดิม → ถอน → ยกเลิกใบ → ลงใหม่ → แถวรวมกลับ · ออกย้อนหลังวันที่ลงแล้ว (ปุ่มเทา+เหตุผล) · กิจการไม่จด VAT (เทา) · จอมือถือ 360px · พิสูจน์ 2 ทิศ | ภาพหลักฐาน |
| F2-6 | เอกสาร DoD + seed/cleanup + TESTING 167 + GOLIVE (รวมหัวข้อ **"ผู้ทำบัญชีต้องยืนยัน 4 ข้อ (Q1/Q3/Q4/Q6) ก่อนเปิดใช้จริง"** · ขออนุมัติสรรพากรออกใบกำกับด้วย POS) · เติม `bar_tax_invoice`/`bar_tax` ใน `bar-snapshot.ts` | ครบ DoD |

---

## 12. ✅ คำถาม Q1–Q10 — ตัดสินแล้ว 2026-12-22 (เจ้าของ ผ่านผู้คุม)

> ⚖️ Q1/Q3/Q4/Q6 (เรื่องกฎหมาย) เจ้าของสั่ง **"ใช้ค่าที่เสนอไปก่อน"** แล้วให้ผู้ทำบัญชียืนยันทีหลัง
> ⇒ กติกาทุกข้อของ 4 คำถามนี้ต้องอยู่ **ที่เดียว**: `lib/bar/taxInvoice.ts` (ค่าคงที่ + ฟังก์ชัน มีเทส B31) + ฝาแฝด SQL ใน RPC/CHECK ของ 0132
>   (เทสอ่านซอร์สเทียบสองฝั่ง แบบ `accountForMethod` D116) — ผู้ทำบัญชีตอบต่าง = แก้ 2 จุดนี้ + migration ใหม่ ไม่ต้องไล่ทั้งโมดูล
> ⇒ GOLIVE: **"ผู้ทำบัญชีต้องยืนยัน 4 ข้อนี้ก่อนเปิดใช้จริง"** (F2-6)

| # | คำตัดสิน | ผลต่อแผน |
|---|---|---|
| **Q1** ⚖️ | บังคับข้อมูลผู้ซื้อ **4 ช่องเสมอ** (สาขาเลือก "ไม่ระบุ" ได้ — บุคคลธรรมดาก็ต้องมีเลข 13 หลัก) · เนื้อหาบนใบตามข้อ 7 · ราคาบรรทัด**รวม VAT** แล้วถอดภาษีท้ายใบจากยอดสุทธิ (B11) | ด่านข้อ 3 ตามเดิม · ใบพิมพ์ข้อ 7 ตามเดิม |
| **Q2** | ✅ เพิ่มผู้ซื้อเข้าทะเบียนคู่ค้า (`contacts`) อัตโนมัติ | ข้อ 2.3 ทาง ก |
| **Q3** ⚖️ | ใบย้อนหลัง **ลงวันที่ = วันขายของบิล** (`issue_date = business_date` — ไม่มีช่องให้เลือก) · วันที่ลงบัญชีแล้ว **ต้องถอนก่อน** (บล็อก) · เดือนที่ยื่น ภพ.30 แล้ว (`tax_filings kind='vat'` ที่ยังไม่ถอน) = **เตือนเหลืองบนจอ ไม่บล็อก** · ไม่มีกรอบเวลา | ข้อ 6 · ประโยคเตือนตัดสินใน `taxInvoice.ts` (`filedMonthWarn()`) · RPC ไม่ตรวจ tax_filings (เตือนอย่างเดียว) |
| **Q4** ⚖️ | ตรวจเลขภาษี**แค่ 13 หลักตัวเลข** ไม่ตรวจ checksum | `^[0-9]{13}$` ทั้ง TS/RPC/CHECK |
| **Q5** | ตั้งรูปแบบเลขได้ที่ **ตั้งค่า → เลขเอกสาร** · `BTYYMMDD-001` เป็นแค่ค่าเริ่มต้น · ทะเบียนร่วมกับ `bar_rcpt` กันเลขชน | ข้อ 2.2 (ยืนยันจากโค้ดแล้ว) |
| **Q6** ⚖️ | ใบเต็มรูปพิมพ์ **"ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR-…"** (`abbr_no`) · พิมพ์ซ้ำใบอย่างย่อของบิลนั้นมีตรา **"ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT-…"** · ใบที่ออกใหม่หลังยกเลิกอ้าง **`replaces_no`** ("ออกแทนฉบับเลขที่ …") · แถวรวมรายวันอ้างช่วงเลขอย่างย่อแบบเดิม | ข้อ 7 · `receipt.ts` เติมตรา `replacedStamp` (บล็อกบังคับ ปิดไม่ได้ใน `resolveLayout` แบบ `voidStamp`) |
| **Q7** | ✅ ติ๊ก "บันทึกลงทะเบียนลูกค้าบาร์" **ไว้ตั้งแต่แรก** | ข้อ 3 · บิลขาจร + ติ๊ก = สร้างลูกค้าบาร์ใหม่และผูก `bar_sale.customer_id` |
| **Q8** | ✅ ออกใบ = พนักงานบาร์ (`bar.write`) · ยกเลิกใบ = หัวหน้าบาร์ + เจ้าของ (`bar.config`) | ข้อ 4.1 / 4.2 ตามเดิม |
| **Q9** | ✅ ทั้ง **A4 และ 80 มม.** | ข้อ 7 |
| **Q10** | ✅ กิจการไม่จด VAT: ปุ่ม**เทา + เหตุผลบนจอ** (ไม่ซ่อน) | ข้อ 8 |

**ยังค้าง (ผู้คุมตัดสิน)**

- **Q11 — ล็อกแถว `source='bar'` จากฝั่งบัญชี** (ข้อ 0.2): ทาง ก ทำใน 0132 เฉพาะ bar (เสนอ) · หรือทาง ข แยกงานใหม่ทุก source · ถ้า ก: ล็อก `category`/`description` ด้วยไหม (ผมเสนอปล่อย — ไม่กระทบภาษี)

---

## 13. ความเสี่ยงที่รู้อยู่แล้ว

- **เศษสตางค์ ภพ.30**: แยกบิลออกจากกลุ่ม = ถอด VAT 2 ครั้งแทน 1 → ฐานรวมของเดือนอาจต่างจากเดิม ≤ 0.01 ต่อแถวที่แยก (ทิศใดก็ได้) · ยอดเงินรับจริง (`net_amount`) ไม่ต่าง · เทสล็อกขอบเขตเป็นตัวเลข
- **คู่ค้าซ้ำในทะเบียน**: ข้อมูลเก่ามีคู่ค้าเลขภาษีเดียวกันหลายแถว → RPC เลือกแถวแรก (ไม่ล้ม) · อาจไม่ใช่แถวที่ผู้ใช้คิด — รายงานใน toast ว่าผูกกับ C-xxxx
- **ลบลูกค้าบาร์ (PDPA)**: ใบเต็มรูปยังเก็บชื่อ/ที่อยู่/เลขภาษีของผู้ซื้อ (เป็นเอกสารภาษีที่ต้องเก็บ 5 ปี) · `contacts` ก็ยังมี — เขียนในป๊อปอัพลบลูกค้าว่าใบกำกับที่ออกไปแล้ว + คู่ค้าในทะเบียนบัญชีไม่ถูกลบ (ประโยคตัดสินใน lib)
- **ใบแช่เลขภาษี แต่ ภพ.30 อ่าน `contacts` สด**: แก้เลขภาษี/สาขาของคู่ค้าทีหลัง (บัญชี → ตั้งค่า → คู่ค้า) ⇒ ภพ.30 เดือนนั้นพิมพ์ค่าใหม่ แต่ใบที่ออกไปแล้ว (และ `bar_tax_invoice`) ยังเป็นค่าเดิม = รายงานกับใบไม่ตรงกัน · **พฤติกรรมเดียวกับบิลบัญชีทั่วไปทั้งแอป** (`loadContactMap` อ่านสดทุกครั้ง) — ไม่แก้ในงานนี้ แค่จด
- **การอนุมัติจากสรรพากร**: การออกใบกำกับภาษี (อย่างย่อ/เต็มรูป) ด้วยเครื่อง POS อาจต้องขออนุมัติ — ลง `GOLIVE_CHECKLIST` เพิ่มจากข้อเดิมของ 25.6

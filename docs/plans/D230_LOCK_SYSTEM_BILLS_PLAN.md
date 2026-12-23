# D230 — ล็อกบิลที่ระบบขาย / เงินเดือน / ภาษี สร้าง ไม่ให้แก้ยอด/ยกเลิกจากฝั่งบัญชี

> สถานะ: **อนุมัติแล้ว (2026-12-23) — คำตอบ Q1–Q5 ข้อ 11.1** · P1 ✅ · P2 ✅ (ข้อ 11.4 + 11.5) · 0135 ลงครบ 2 DB ✅ (ผู้คุม) · P3 ✅ · P4 ✅ · P5 ✅ (ข้อ 11.6) · P6 ✅ · 🛑 รอผู้คุม merge
> ต้นแบบ: D224 (`trg_bar_tx_guard` ใน 0132 · `lib/accounting/txLock.ts` · `docs/plans/BAR_F2_PLAN.md` ข้อ 0.2)
> migration ที่จองไว้: **0135** (0133 = สต็อก D227 · 0134 = ใบลดหนี้บาร์ D228)
> กิ่ง: `claude/distracted-robinson-e0ead7` (เริ่มจาก `main` 039163c)

---

## 0. สรุปสั้น

1. **กลไกล็อก = แบบเดียวกับบาร์ (ใช้ role ไม่ใช้ธง)** — ไล่ครบแล้ว ฟังก์ชันของต้นทางที่เขียน `transactions` source `sales`/`payroll`/`tax` เป็น `security definer` **ทุกตัว** (ข้อ 2) ⇒ trigger บล็อกเฉพาะ `current_user in ('authenticated','anon')` ก็พอ **ไม่ต้องยกฟังก์ชันเดิมมาเติมธง**
2. trigger ใหม่ของตัวเอง `trg_system_tx_guard` (แยกจาก `trg_bar_tx_guard` — ไม่ชน D228) · ใช้ **whitelist ช่องที่แก้ได้** (คอลัมน์ใหม่ในอนาคตถูกล็อกเอง) แทน blacklist แบบบาร์
3. 🪤 **ช่องว่างจริงที่เจอ: แอปขายไม่มีทาง "ยกเลิก/แก้การรับเงินครั้งเดียว"** — วันนี้คนใช้ค้นบิลยกเลิกบิลรายรับแทน (ตาราง `sales_payments` ออกแบบให้อ่านสถานะจากบิลด้วยซ้ำ) แต่ออเดอร์ไม่ถอยตาม = ต้นเหตุที่เจ้าของเจอ ⇒ เสนอ RPC ใหม่ **`fn_sales_void_payment`** (ยกเลิกการรับเงินครั้งล่าสุด แล้วรับใหม่ด้วยยอด/วันที่ที่ถูก) ลงพร้อมกันใน 0135 (**Q1**)
4. บั๊กข้างทาง (รายงานก่อนแก้): แถวบาร์แก้ **รายการสินค้า** ได้ผ่าน `fn_edit_transaction` ถ้าส่งยอดเดิม — trigger บาร์ไม่ดู `transaction_items` (**Q4**)
5. งานแบ่ง 6 ขั้น · มี 🛑 หยุดให้ผู้คุม 3 จุด (ก่อนรันสคริปต์ตรวจ · ก่อน `--apply` · ก่อน merge)

---

## 1. คำตัดสินของเจ้าของ (ตายตัว — แผนนี้ยึด)

1. แก้/ยกเลิกที่ต้นทางเท่านั้น · ค้นบิลแก้ได้แค่ **หมวด · คำอธิบาย · ชื่อบัญชีเงิน · ช่องเคลียค้างรับ/ค้างจ่าย** · ปุ่มที่กดไม่ได้ = เทา + บอกบนจอว่าไปแก้ที่ไหน (D83)
2. สคริปต์ตรวจแบบอ่านอย่างเดียว — รายงาน ไม่ซ่อม
3. ไม่มีทางหนีฉุกเฉินให้ main (คนที่แก้ได้คือคนถือกุญแจ DB: SQL Editor / service role เท่านั้น — เหมือนบาร์)

---

## 2. ทุกฟังก์ชันที่เขียน `transactions` — ยกจากนิยามล่าสุดด้วยสคริปต์

สแกนด้วยสคริปต์ (นิยามล่าสุดของทุกฟังก์ชัน 174 ตัวใน `supabase/migrations/*.sql` · จับ `insert into / update / delete from transactions`) — สคริปต์นี้จะถูกทำเป็นเทสอ่านซอร์สถาวรในขั้น P2 (ข้อ 8.2) ไม่ใช่แค่ตาราง:

| ฟังก์ชัน | นิยามล่าสุด | สิทธิ์ | เขียน | source ที่ใส่/แตะ | ผ่าน trigger ใหม่? |
|---|---|---|---|---|---|
| `fn_apply_order_action` | 0118 | **DEFINER** | I | `sales` | ✅ ไม่ใช่ authenticated |
| `fn_cancel_order` | 0118 | **DEFINER** | I U | `sales` (void บิลรับเงิน + insert ใบลดหนี้) | ✅ |
| `fn_sales_credit_note` | 0118 | **DEFINER** | I | `sales` | ✅ |
| `fn_sales_edit_payment` | 0118 | **DEFINER** | U | (บิลรายรับของการรับเงิน: account_name + description) | ✅ |
| `fn_post_payroll` | 0125 | **DEFINER** | I U | `payroll` (+ ปล่อยคีย์ `#void-` ของแถวยกเลิก) | ✅ |
| `fn_unpost_payroll` | 0125 | **DEFINER** | U | `payroll` | ✅ |
| `fn_pay_tax` | 0087 | **DEFINER** | I | `tax` | ✅ |
| `fn_unpay_tax` | 0087 | **DEFINER** | U | `tax` | ✅ |
| `fn_bar_post_day` / `fn_bar_unpost_day` | 0132 / 0065 | DEFINER | I / U | `bar` | ไม่เกี่ยว (ไม่อยู่ใน WHEN) |
| `fn_rename_bank_account` | 0089 | DEFINER | U | ทุกแถว (account_name) | ✅ (และ account_name อยู่ใน whitelist อยู่แล้ว) |
| `fn_settle_apar` | 0088 | invoker | U | ทุกแถวที่ค้าง | ✅ **ต้องผ่าน** — ช่องเคลียอยู่ใน whitelist (ข้อ 4.2) |
| `fn_issue_wht` | 0114 | invoker | U | `payment_date` ของ tx ที่ส่งมา | ✅ `payment_date` อยู่ใน whitelist (ดูหมายเหตุ) |
| `fn_void_transaction` | 0011 | invoker | U | ทุกแถว | ❌ **ต้องโดนบล็อก** (เป้าหมาย) |
| `fn_edit_transaction` | 0113 | invoker | U + items | ทุกแถว | ❌ **ต้องโดนบล็อก** |
| `fn_save_transaction` / `fn_save_installments` / `fn_save_transfer` | 0112 / 0017 / 0114 | invoker | I | `ui` | ไม่เกี่ยว (INSERT · source ui) |
| `fn_clear_advances` / `fn_unclear_advances` / `fn_advance_to_personal` | 0112 / 0086 | invoker | I U | `advance` / `ui` | ไม่เกี่ยว (มี `trg_advance_guard` ของตัวเอง) |

- TS ที่เขียน `transactions` ตรง: มี **จุดเดียว** `app/(app)/accounting/actions.ts:141` `updateLockedTxMetaAction` (ปุ่ม "แก้หมวด" · patch แค่ category/description) — ผ่าน whitelist
- connector `edit_bill` (`lib/connector/tools.ts:976`) ปฏิเสธทุก source ที่ไม่ใช่ `claude` อยู่แล้ว · connector **ไม่มี** tool ยกเลิกบิล ⇒ ไม่ต้องแตะ
- หมายเหตุ `payment_date`: CLAUDE.md ห้ามรายงานอ่านช่องนี้ (ถูกเขียนตอนออก 50ทวิ) ⇒ ไม่กระทบเงิน/ภาษี · คิว 50ทวิ ฝั่งบัญชีเลือกเฉพาะ `รายจ่าย` ที่มี WHT (`calc.ts:864`) และแถว payroll/tax ลง `wht_amount = 0` เสมอ · 50ทวิ พนักงาน (`payroll/actions.ts:728`) ส่ง `p_tx_ids: []` ⇒ ในทางปฏิบัติไม่มีใครเขียนช่องนี้บนแถวที่ล็อก แต่ปล่อยไว้ดีกว่าทำให้ `fn_issue_wht` ล้มทั้งใบถ้าวันหนึ่งมีคนเลือกได้
- ⇒ **ไม่มีฟังก์ชันต้นทางไหนต้องยกมาเติมธง** · การ "ยกด้วยสคริปต์ + diff" ในงานนี้เหลือแค่ `fn_apply_order_action` ถ้าผู้คุมเลือก Q1 ทาง ก (เก็บ snapshot ก่อนรับเงิน · ข้อ 5)

---

## 3. ตารางครบทุกกรณี — หลังล็อก ผู้ใช้ไปแก้ที่ไหน (ยืนยันจากโค้ดแล้ว)

สัญลักษณ์: ✅ มีทางบนจอแล้ว · 🆕 ทางใหม่ในงานนี้ · ⚠️ มีทางแต่หนักกว่าเดิม · ❌ ไม่มีทาง (ต้องตัดสิน)

### 3.1 แอปขาย (`source='sales'`) — 3 แบบแถว: บิลรายรับต่อการรับเงิน 1 ครั้ง · ใบลดหนี้เต็ม (`CN:<ref>`) · ใบลดหนี้บางส่วน

| เคยทำจากค้นบิล | หลังล็อก ทำที่ | ฟังก์ชัน / ไฟล์ | สถานะ |
|---|---|---|---|
| แก้หมวด / คำอธิบาย | ค้นบิล → ปุ่ม **แก้หมวด** | `updateLockedTxMetaAction` | ✅ |
| แก้บัญชีเงินที่รับเข้า | ขาย → จัดการออเดอร์ → **แก้วิธีชำระ** (เปลี่ยนบัญชีได้) · หรือ ค้นบิล → แก้หมวด (เติมช่องบัญชี ข้อ 6.2) | `EditPaymentDialog` → `fn_sales_edit_payment` (`p_account`) | ✅ |
| แก้วิธีชำระ / รายละเอียดเช็ค | แก้วิธีชำระ | `fn_sales_edit_payment` | ✅ |
| **แก้ "ยอด" ของการรับเงินครั้งหนึ่ง** (พิมพ์ผิด / ลูกค้าหัก ณ ที่จ่ายต่างจากที่กรอก) | 🆕 **ยกเลิกการรับเงินครั้งนี้** แล้วรับใหม่ (ข้อ 5) · เดือนที่ยื่น ภพ.30 แล้ว/เดือนก่อน + รับเกิน → **ใบลดหนี้บางส่วน** (`CreditNoteDialog` · เหตุ "ราคาผิด") | 🆕 `fn_sales_void_payment` · ✅ `fn_sales_credit_note` | 🆕 / ✅ |
| **แก้ "วันที่" ของการรับเงิน** | 🆕 ยกเลิกการรับเงินครั้งนี้ แล้วรับใหม่ด้วยวันที่ที่ถูก (ใบกำกับออกเลขใหม่ — เลขเดิมคงอยู่ในทะเบียน ไม่ถูกใช้ซ้ำ: `fn_doc_nos` อ่าน `sales_payments.doc_no`) | 🆕 `fn_sales_void_payment` | 🆕 |
| ยกเลิกการรับเงินครั้งเดียว (เช็คเด้ง · กดรับซ้ำ) | 🆕 ยกเลิกการรับเงินครั้งนี้ | 🆕 | 🆕 |
| ยกเลิกทุกบิลของออเดอร์ | ขาย → **ยกเลิกออเดอร์** (เดือนปัจจุบันยังไม่ยื่น = void · ไม่งั้นออกใบลดหนี้) | `CancelOrderDialog` → `fn_cancel_order` | ✅ |
| แก้คู่ค้า (ลูกค้า) ของบิลรายรับ | ยกเลิกออเดอร์แล้วออกใหม่ (ใบกำกับออกในนามลูกค้าผิด ต้องยกเลิก-ออกใหม่อยู่แล้วตามกฎหมาย) | `fn_cancel_order` | ⚠️ หนักขึ้นแต่ถูกต้องตามกฎหมาย |
| แก้เลข/วันที่ใบกำกับบนบิล | เลขมาจากระบบเลขเอกสาร · วันที่ = ยกเลิกการรับเงิน แล้วรับใหม่ | 🆕 | 🆕 |
| ย้ายกิจการ | ปิดอยู่แล้วตั้งแต่ D132 (`SOURCE_FIX.sales`) | — | ✅ (เหมือนเดิม) |
| เคลียใบลดหนี้ที่ยังไม่คืนเงิน (`ap_ar_status='AP'`) | บัญชี → ลูกหนี้-เจ้าหนี้ → **ชำระ** (เหมือนเดิม) | `ApArTab` → `fn_settle_apar` | ✅ **ต้องยังทำได้** — เทสยืนยัน |
| ยกเลิกใบลดหนี้ที่ออกผิด | ❌ ต้นทางไม่มีปุ่ม · ⚠️ **วันนี้ยกเลิกจากค้นบิลได้ แต่ก็ผิดอยู่แล้ว**: `sales_credit_notes` ยังเป็นปกติ · สต็อกที่คืนไม่ถอย · ยกเลิกออเดอร์ต่อไม่ได้ (ด่าน D160) | — | ❌ **Q2** |
| ยกเลิกใบแจ้งหนี้รายงวด | ไม่ใช่บิลบัญชี (ไม่มีแถว `transactions`) | `PlanPanel` → `fn_sales_void_installment_invoice` | ไม่เกี่ยว |

### 3.2 เงินเดือน (`source='payroll'`) — 1 แถวต่อพนักงานต่อขา (ขา split) หรือ 1 แถวต่อขา

| เคยทำจากค้นบิล | หลังล็อก ทำที่ | ฟังก์ชัน / ไฟล์ | สถานะ |
|---|---|---|---|
| แก้หมวด / คำอธิบาย / บัญชีเงิน | ค้นบิล → แก้หมวด (เติมช่องบัญชี) | `updateLockedTxMetaAction` | ✅ / 🆕 ช่องบัญชี |
| แก้ยอดของพนักงานคนหนึ่ง | เงินเดือน → งวดจ่าย → **ถอนการลงบัญชี** ทุกขาที่ลงแล้ว → งวดกลับเป็น "ร่าง" (`status='draft'` เมื่อ `post_state = {}`) → แก้ → คำนวณ → ลงใหม่ | `PeriodTab.doUnpost` → `fn_unpost_payroll` · `savePeriodLinesAction` (แก้ได้เฉพาะงวดร่าง `payroll/actions.ts:514`) · `fn_post_payroll` | ✅ (ลงซ้ำได้แล้วตั้งแต่ D195) |
| แก้วันที่ลงบัญชี | ถอนขานั้น → ลงใหม่เลือกวันที่ (`postDate` บนจอ) | `fn_unpost_payroll` → `fn_post_payroll(p_date)` | ✅ |
| ยกเลิก | ถอนการลงบัญชี | `fn_unpost_payroll` | ✅ |
| ย้ายกิจการ | ปิดอยู่แล้ว D132 | — | ✅ |
| ⚠️ สิทธิ์เปลี่ยน | เดิมคนมี `acct.write` ยกเลิกบิลเงินเดือนได้ · หลังล็อกต้องมี **`pay.write`** | — | แจ้งเจ้าของ (ข้อ 9) |

### 3.3 ภาษี (`source='tax'`) — บิลตัวภาษี + บิลเบี้ยปรับ (ถ้ามี) ต่อการกดจ่าย 1 ครั้ง

| เคยทำจากค้นบิล | หลังล็อก ทำที่ | ฟังก์ชัน / ไฟล์ | สถานะ |
|---|---|---|---|
| แก้หมวด / คำอธิบาย / บัญชีเงิน | ค้นบิล → แก้หมวด | `updateLockedTxMetaAction` | ✅ / 🆕 ช่องบัญชี |
| แก้ยอด / เบี้ยปรับ / วันที่ / บัญชีที่จ่าย | บัญชี → เอกสารสรรพากร → การ์ดจ่ายภาษี → **ถอนการบันทึกจ่าย** → บันทึกจ่ายใหม่ (ฟอร์มมียอด/เบี้ยปรับ/วันที่/บัญชี) | `TaxPayCard` → `fn_unpay_tax` → `fn_pay_tax` | ✅ (ถอนยกเลิกทั้ง 2 บิลพร้อมกัน) |
| ยกเลิก | ถอนการบันทึกจ่าย | `fn_unpay_tax` | ✅ |
| ⚠️ สิทธิ์เปลี่ยน | ถอนต้องมี **`acct.config`** (เดิมยกเลิกบิลได้ด้วย `acct.write`) | — | แจ้งเจ้าของ |

### 3.4 ที่ไม่เปลี่ยน
- `ui` · `claude` · `migration` (รวมข้อมูลย้ายจาก GAS/aim — `migration/aim/transform.ts:222`, `migration/lib/transform.ts:314` ใส่ `migration`) แก้/ยกเลิก/ลบได้เหมือนเดิมทุกทาง — พิสูจน์ใน test:tenant
- `advance` (ผลการเคลียสำรองจ่าย) — ด่านเดิม `trg_advance_guard` ไม่แตะ
- `bar` — ด่านเดิม `trg_bar_tx_guard` ไม่แตะ (ยกเว้นถ้า Q3/Q4 = ใช่ เฉพาะฝั่งจอ/items)

---

## 4. ออกแบบด่าน DB (migration 0135 · ส่วน A)

### 4.1 trigger บน `transactions`

```sql
create or replace function trg_system_tx_guard() returns trigger
language plpgsql set search_path = public as $fn$
declare
  -- ★ whitelist — ฝาแฝด TS: LOCK_FREE_FIELDS / LOCK_SETTLE_FIELDS ใน lib/accounting/txLock.ts (เทสอ่านซอร์สเทียบ)
  v_free text[] := array['category', 'description', 'account_name', 'payment_date'];  -- ฝาแฝด LOCK_FREE_FIELDS
begin
  if current_user not in ('authenticated', 'anon') then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    raise exception '%', fn_system_tx_lock_text(old.source);
  end if;
  -- ช่องเคลียค้าง: ปล่อยเฉพาะ "ค้าง → เคลียแล้ว" (fn_settle_apar) · ห้ามตั้งค้างใหม่ / สลับ AP↔AR
  if old.ap_ar_status is not null and new.ap_ar_status is null then
    v_free := v_free || array['ap_ar_status', 'settled_on'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception '%', fn_system_tx_lock_text(old.source);
  end if;
  return new;
end $fn$;

create trigger trg_system_tx_guard before update or delete on transactions
  for each row when (old.source in ('sales', 'payroll', 'tax'))
  execute function trg_system_tx_guard();
```

- **ทำไม whitelist ไม่ใช่ blacklist แบบบาร์**: คอลัมน์ที่ต้องล็อกเพิ่มจากบาร์ที่ blacklist ไม่ครอบ — `idempotency_key` (เปลี่ยน = `fn_cancel_order`/`fn_post_payroll` หาบิลไม่เจอ) · `tx_id` (`sales_payments.tx_id` / `payroll_items.tx_id` / `tax_payments.tx_id` ชี้ไม่ถึง) · `tenant_id` · `settled_on` (ย้ายเดือนเงินสด) · คอลัมน์ที่จะเพิ่มในอนาคต ⇒ whitelist ปลอดภัยกว่าและอ่านง่ายกว่า (ช่องที่แก้ได้มี 4+2 ตัว)
- ข้อความ error ต่อ source มาจาก `fn_system_tx_lock_text(src)` (ฟังก์ชัน `immutable` ธรรมดา ไม่ใช่ definer) — ประโยคตรงกับ `LOCK_FIX` ใน TS (เทสอ่านซอร์สเทียบทุกตัวอักษร)
- ไม่บล็อก INSERT (เหมือนบาร์) — คนล็อกอินยิง insert `source='sales'` ปลอมได้ แต่ผลคือบิลที่ตัวเองแก้ไม่ได้ ไม่มีช่องโหว่เงิน · บันทึกไว้ในหัวไฟล์ migration
- `fn_settle_apar` ส่ง `tax_invoice_no/date` ผ่าน `coalesce(nullif())` — ApArTab ไม่ส่งสองช่องนี้ (`ApArTab.tsx:47`) ⇒ ค่าเดิมคงที่ ผ่าน trigger · ถ้าวันหนึ่งมีคนส่งมาเปลี่ยนเลขใบกำกับของใบลดหนี้ = โดนบล็อก (ถูกต้อง)

### 4.2 trigger บน `transaction_items` (ปิดช่อง "แก้รายการสินค้า")

`fn_edit_transaction` อัปเดตหัวบิลก่อน แล้ว `delete from transaction_items` + insert ใหม่ (0113 บรรทัด 90-93) ⇒ ถ้าส่งยอดเดิมกลับ หัวบิลผ่านด่าน แต่**รายการสินค้าถูกเขียนใหม่ได้** · policy `ti_w` (0087) ให้ authenticated เขียนตรงได้ด้วย

```sql
create or replace function trg_system_tx_items_guard() returns trigger ...
  -- current_user ไม่ใช่ authenticated/anon → ผ่าน
  -- หาแถวแม่ (tenant_id, tx_id) ของ old/new · source อยู่ในชุดที่ล็อก → raise ข้อความเดียวกัน
create trigger trg_system_tx_items_guard before insert or update or delete on transaction_items
  for each row execute function trg_system_tx_items_guard();
```

- ผล: ปุ่ม "แก้ไข" ของแถวที่ล็อกถูกบล็อกทั้งก้อนที่ DB (ตรงกับจอที่เทาปุ่ม) · ปุ่ม "แก้หมวด" ไม่แตะ items จึงผ่าน
- ชุด source: `('sales','payroll','tax')` หรือ **รวม `'bar'`** ด้วย — 🪤 แถวบาร์มีช่องเดียวกันวันนี้ (บั๊กข้างทาง ข้อ 0.4) ⇒ **Q4**
- ทุกทางที่ถูกต้องที่เขียน items ของ source พวกนี้เป็น definer (`fn_apply_order_action` · `fn_bar_post_day`) · payroll/tax ไม่มี items

### 4.3 source ที่ไม่รู้จัก / source ใหม่ในอนาคต

- **ไม่ใช้ "ล็อกทุกอย่างที่ไม่ใช่ ui/claude/migration"** — เพราะ `advance` เขียนโดย RPC **invoker** (`fn_clear_advances`/`fn_unclear_advances`) จะโดนบล็อกพัง · ใช้รายชื่อชัด `in ('sales','payroll','tax')`
- กันลืมด้วยเทส: `TX_SOURCES` ใน `lib/accounting/txLock.ts` จัดกลุ่มทุก source ที่รู้จัก — `editable: ui/claude/migration` · `ownGuard: advance (trg_advance_guard) / bar (trg_bar_tx_guard)` · `locked: sales/payroll/tax`
  - เทสสแกน migration: literal source ทุกตัวที่ถูก `insert into transactions` ต้องอยู่ใน `TX_SOURCES` — เพิ่ม source ใหม่โดยไม่จัดกลุ่ม = เทสแดง บังคับให้ตัดสินว่าล็อกไหม
  - เทสสแกน: ทุกฟังก์ชัน (นิยามล่าสุด) ที่เขียน `transactions` ด้วย source กลุ่ม `locked`/`bar` ต้องเป็น `security definer` — ไม่งั้นล็อกบล็อกเจ้าของเอง
- จอ: source ที่ไม่อยู่ใน `DB_LOCKED_SOURCES` = แก้ได้ตามกติกาเดิม (ไม่เดาล็อก · กติกา "จอบอกล็อกแต่ DB ไม่ล็อก = จอโกหก")

### 4.4 ประสานกับ D228 (0134 แตะ `fn_bar_tx_guard` + `txLock.ts`)

- ชื่อฟังก์ชัน/trigger ของงานนี้ไม่ซ้ำของบาร์ (`trg_system_tx_guard` · `trg_system_tx_items_guard` · `fn_system_tx_lock_text`) — 0135 **ไม่แตะ** `trg_bar_tx_guard`
- `txLock.ts`: แก้แบบเติม (ขยาย `DB_LOCKED_SOURCES`, เพิ่ม `LOCK_FIX`/`TX_SOURCES`) · ทำ P4 หลัง D228 merge แล้ว rebase ก่อนเริ่ม ⇒ ถ้าชน แก้ที่ไฟล์ TS ไฟล์เดียว
- ถ้า Q4 = รวม bar: ฟังก์ชันใหม่ของ D228 ที่เขียน items ของแถวบาร์ต้องเป็น definer — เทสสแกนข้อ 4.3 จับให้

---

## 5. 🆕 ยกเลิกการรับเงินครั้งล่าสุด — `fn_sales_void_payment` (0135 ส่วน B · ถ้า Q1 = ก)

### 5.1 ทำไมต้องมี
- วันนี้: ผิดยอด/วันที่ของการรับเงิน 1 ครั้ง → คนไปยกเลิกบิลในค้นบิล → `sales_payments` อ่านสถานะจากบิล (ออกแบบไว้แบบนั้น `lib/sales/payments.ts:9` · `sales_installment_paid()` ก็นับแบบนั้น) แต่ **`sales_orders.deposit/outstanding_balance/status` ไม่ถอย** = ออเดอร์ขึ้นว่าจ่ายแล้ว (อาการที่เจ้าของเจอ)
- หลังล็อก ถ้าไม่มีทางนี้ เหลือแค่ยกเลิกทั้งออเดอร์ (คืนสต็อก · ออกเอกสารใหม่หมด) — หนักเกินกับ "พิมพ์ยอดผิดหลักเดียว"

### 5.2 ความยาก: การรับเงินผูกกับการเปลี่ยนสถานะออเดอร์
`processOrder` (`lib/sales/orders.ts:277`) — การรับเงินบางแบบพาออเดอร์ไปคลังด้วย (`DEPOSIT_AND_SEND` · `FULL_PAYMENT_AND_SEND` · งวดที่มีจุดส่งของ) · เขียนเลขลงช่อง `tax_no1/2` `rcpt_no1/2` `inv_no` `doc_date1/2` `due_date` `doc_to_print` `next_status` ⇒ "ถอยกลับ" ด้วยกติกาย้อนทีละ action เสี่ยงเดาผิด

### 5.3 แบบที่เสนอ: snapshot ก่อนรับเงิน + "ไม่มีอะไรเกิดหลังจากนั้น"
1. **ยก `fn_apply_order_action` ด้วยสคริปต์ + diff** (`scripts/gen-0135.mjs`) เติมบรรทัดเดียวในส่วนรับเงิน: เก็บ `order_before jsonb` (ทุกช่องที่ฟังก์ชันนี้แตะบน `sales_orders` + `sales_installments` ของออเดอร์) และ `order_after jsonb` ลงแถว `sales_payments` ของครั้งนั้น (คอลัมน์ใหม่ 2 ตัว · nullable)
2. `fn_sales_void_payment(p_entity, p_qu_no, p_seq, p_reason)` · `security definer` · `sales.config` + `entity_guard` (ระดับเดียวกับยกเลิกออเดอร์/แก้วิธีชำระ) — ด่านตามลำดับ:
   - ออเดอร์ไม่ได้ยกเลิก · ไม่มีใบลดหนี้ใด ๆ ของออเดอร์ (ใบลดหนี้อ้างบิลพวกนี้)
   - `p_seq` = การรับเงินครั้ง**ล่าสุด**ที่บิลยังปกติ (รับตามลำดับ — กติกาเดียวกับงวด D145)
   - แถวนั้นมี snapshot (รับเงินหลัง 0135) — ไม่มี = ข้อความ "การรับเงินก่อนวันที่ … ยกเลิกรายครั้งไม่ได้ — ยกเลิกออเดอร์ หรือออกใบลดหนี้"
   - **สถานะออเดอร์ตอนนี้ = `order_after`** (ช่อง status/deposit/outstanding/next_status) — คลังตัดของ / ออกใบอื่น / รับเงินครั้งถัดไปไปแล้ว = ยกเลิกไม่ได้ (บอกว่าเพราะอะไร)
   - บิลมี VAT และ (เดือนใบกำกับ ≠ เดือนนี้ หรือ ภพ.30 เดือนนั้นยื่นแล้วไม่ได้เปิดใหม่) = ยกเลิกไม่ได้ ต้องใบลดหนี้ — **ยกด่านเดียวกับ `fn_cancel_order` (D159)** · ฝาแฝด TS `cancelMode()` ใช้ร่วม
3. ผ่านด่านแล้ว:
   - บิล: `status='ยกเลิก'` + ปล่อยคีย์ `idempotency_key || '#void-' || tx_id` (กติกา D195)
   - `integration_log` RECEIVE_REVENUE ของคีย์นั้น: `status='duplicate', message='reversed by void payment'` (unique index นับเฉพาะ `status='ok'` — แพตเทิร์นเดียวกับ SELL_PRODUCT ใน `fn_cancel_order`) ⇒ รับใหม่ด้วยคีย์เดิมได้
   - `sales_orders` + `sales_installments` คืนค่าจาก `order_before`
   - แถว `sales_payments` **คงไว้** (ประวัติ · สถานะอ่านจากบิลตามดีไซน์เดิม) + เก็บ `void_reason/voided_at/voided_by`
   - เลขใบกำกับ/ใบเสร็จของครั้งนั้น **ไม่ถูกใช้ซ้ำ**: `fn_doc_nos` อ่าน `sales_payments.doc_no` (0132 บรรทัด 326) ⇒ รับใหม่ได้เลขถัดไป · ใบเดิมพิมพ์ซ้ำต้องมีตรา "ยกเลิก" (`lib/sales/cancelledDocs.ts` — ขยายให้รู้จักการรับเงินที่ยกเลิก)
4. จอ: ขาย → จัดการออเดอร์ → รายการรับเงิน → ปุ่ม **ยกเลิกการรับเงินครั้งนี้** (ปุ่ม danger · ถามยืนยัน `useConfirm` · ช่องเหตุผล) · ปุ่มเทา + เหตุผลบนจอเมื่อไม่ผ่านด่าน (ประโยคตัดสินใน `lib/sales/voidPayment.ts` มีเทสคุม · D83/D84)
5. ไม่แตะสูตรเงิน (ไม่คำนวณ VAT ใหม่ — แค่ void แล้วรับใหม่ผ่านโฟลว์เดิม) ⇒ golden S-series ไม่ขยับ

### 5.4 ทางเลือกที่ไม่เสนอ
- **"แก้ยอด/วันที่ในที่"** (แก้บิลรายรับ + sales_payments ตรง ๆ) — ต้องคิด VAT/WHT ใหม่ (สูตรที่สอง = ผิดกติกา "สูตรเงินมีที่เดียว") · ใบกำกับที่พิมพ์ไปแล้วเลขเดิมยอดใหม่ = ผิดหลักออกใบแทน
- **ย้อนทีละ action ไม่ใช้ snapshot** — ครอบการรับเงินเก่าได้ แต่ต้องเดาสถานะก่อนหน้า (เช่น งวดที่มีจุดส่งของ) · ถ้าผู้คุมอยากให้การรับเงินเก่ายกเลิกได้ด้วย ทำได้เฉพาะ `PAY_BALANCE`/`FULL_PAYMENT_LATER` (สถานะก่อนหน้าอ่านจาก `next_status` เดิมได้แน่นอน) — แจ้งเป็นตัวเลือกใน Q1

---

## 6. จอ (P4)

1. `lib/accounting/txLock.ts`
   - `DB_LOCKED_SOURCES = ["bar", "sales", "payroll", "tax"]` (ฝาแฝด WHEN ของ 0132 + 0135 · เทสอ่านซอร์สเทียบ)
   - `LOCK_FIX: Record<"bar"|"sales"|"payroll"|"tax", string>` — ประโยค "ไปแก้ที่ไหน" สำหรับ**การล็อก** (คนละประโยคกับ `SOURCE_FIX` ที่พูดเรื่องย้ายกิจการ) เช่น
     - sales: "บิลจากแอปขาย — แก้ยอด/วันที่/ยกเลิกที่ ขาย → จัดการออเดอร์ (แก้วิธีชำระ · ยกเลิกการรับเงินครั้งนี้ · ยกเลิกออเดอร์ · ออกใบลดหนี้)"
     - payroll: "บิลจากการลงบัญชีเงินเดือน — ถอนการลงบัญชีที่ เงินเดือน → งวดจ่าย แล้วแก้งวดและลงใหม่"
     - tax: "บิลจ่ายภาษี — ถอนการบันทึกจ่ายที่ บัญชี → เอกสารสรรพากร แล้วบันทึกจ่ายใหม่"
   - `LOCK_EDITABLE_FIELDS` / `LOCK_SETTLE_FIELDS` (ฝาแฝด whitelist SQL) · `TX_SOURCES` (ข้อ 4.3)
2. ปุ่ม **แก้หมวด** → เติมช่อง **บัญชีเงิน** (เจ้าของตัดสินให้แก้ได้) · บิลที่ยังค้าง (`ap_ar_status` ไม่ว่าง) ซ่อนช่องบัญชี + บอก "บัญชีตั้งตอนกดชำระในแท็บลูกหนี้-เจ้าหนี้" (กติกาเดียวกับ connector) · ชื่อปุ่มอาจเปลี่ยนเป็น "แก้หมวด/บัญชี" — ถ้า Q3 = ใช้กับบาร์ด้วย ทำทีเดียวทุก source
3. `BillsTab` — ใช้ `systemTxLock` เดิม (ขยายชุดแล้วติดเอง) · แถว `ลดหนี้ขาย` (canEdit เป็น false อยู่แล้ว) ปุ่มยกเลิกเทา + เหตุผล
4. `ApArTab` — ปุ่ม **ยกเลิก** ของแถวที่ล็อกเทา + เหตุผลบนจอ · ปุ่ม **ชำระ** คงเดิม (ใบลดหนี้ขายที่ยังไม่คืนเงิน) · `getApAr` ต้องส่ง `source` มาใน `ApArRow` (วันนี้ไม่มี)
5. ขาย → จัดการออเดอร์: ปุ่มยกเลิกการรับเงินครั้งนี้ (ข้อ 5.3 ข้อ 4) · รายการรับเงินที่ยกเลิกแล้วแสดงป้าย "ยกเลิก" (วันนี้ `EditPaymentDialog` แค่ error)
6. ห้าม `window.confirm` · ปุ่มตาม `BTN_TONE` · ประโยคทุกตัวใน lib (CLAUDE.md หน้าจอ)

---

## 7. สคริปต์ตรวจย้อนหลัง (P1 · อ่านอย่างเดียว) — `scripts/system-tx-audit.ts`

แบบเดียวกับ `scripts/bar-tx-audit.ts` (service role · `--env=` · อ่านครบทุกหน้า `readAll` + order ปิดท้ายคีย์ · ข้าม tenant `zz-test-*` · ไม่มีคำสั่งเขียนสักบรรทัด · เทสอ่านซอร์สกันคำสั่งเขียน) · รายงานต่อ tenant/กิจการ:

**ขาย**
1. การรับเงินที่บิลถูกยกเลิก แต่ออเดอร์ไม่ได้ยกเลิก (= ยกเลิกจากค้นบิล) + ยอดที่ออเดอร์ควรค้าง (`net − Σ การรับเงินที่บิลปกติ`) เทียบ `outstanding_balance` / `deposit`
2. บิลรายรับปกติที่ `net_amount ≠ sales_payments.amount` · วันที่ ≠ `doc_date` · เลขใบกำกับ ≠ `doc_no` · กิจการ ≠ ออเดอร์
3. ออเดอร์ยกเลิก (ไม่มีใบลดหนี้เต็ม) ที่ยังมีบิลรายรับปกติ
4. ใบลดหนี้: `sales_credit_notes` ปกติแต่บิลถูกยกเลิก/หาย · ยอดบิล ≠ ใบ
5. บิล sales ปกติที่ไม่ผูกกับ `sales_payments` / `sales_credit_notes` / คีย์ของออเดอร์ใด ๆ (กำพร้า — หลังล็อกแก้ไม่ได้จากที่ไหนเลย)

**เงินเดือน**
6. ขาที่ `post_state` บอกว่าลงแล้ว แต่ `txIds` มีบิลยกเลิก/หาย · Σ ยอดบิล ≠ ยอดขาของงวด (ค่าที่แช่ใน `payroll_items`)
7. บิล payroll ปกติที่ไม่อยู่ใน `post_state` ของงวดใด (กำพร้า)

**ภาษี**
8. `tax_payments` ปกติที่ `tx_id`/`surcharge_tx_id` ยกเลิก/หาย · ยอด ≠ `amount`/`surcharge` · วันที่ ≠ `pay_date`
9. บิล tax ปกติที่ `tax_payments` ของมันยกเลิกแล้ว/ไม่มี (กำพร้า)

**ทุก source**
10. `edit_log` ของแถว sales/payroll/tax: ลบ · หรือ update ที่ช่องนอก whitelist เปลี่ยน — **ยกเว้นทางที่ถูกต้อง** (status→ยกเลิก ที่ต้นทางรับรู้: ออเดอร์ยกเลิก / ขาถูกถอน / `tax_payments` ยกเลิก · ปล่อยคีย์ `#void-`) · แก้ช่องใน whitelist (หมวด/บัญชี/คำอธิบาย) = แจ้งเฉย ๆ · `tax_payments.account_name ≠ บิล` = แจ้งเฉย ๆ

ผลลัพธ์: "✅ ไม่พบความผิดปกติ" หรือรายการ (วัน · tx_id · เลขเอกสาร · ยอดต่าง · ข้อไหน) — 🛑 ผู้คุมรันกับ 2 DB **ก่อนลง 0135** (ล็อกจะแช่สภาพที่เพี้ยนไว้ — แก้ทีหลังได้แค่ทาง SQL Editor)

---

## 8. เทส

### 8.1 test:tenant — `tests/tenant/system-tx-lock.test.ts` (ใหม่)
ต่อ source (บิลรายรับขาย · ใบลดหนี้ขายแบบ AP · ขา NET แบบ split + ขาไม่ split · จ่ายภาษี + เบี้ยปรับ) ล็อกอิน main / หัวหน้าบัญชี:

- ❌ ทำไม่ได้จากบัญชี (error ไทย + ค่าไม่ขยับ): `fn_void_transaction` · `fn_edit_transaction` (แก้ยอด) · `fn_edit_transaction` (ส่งยอดเดิม — โดนด่าน items) · update ตรงทีละช่องนอก whitelist (`net_amount` `status` `transaction_date` `entity_id` `contact_id` `tax_invoice_no` `idempotency_key` `settled_on` `source`→`ui`) · delete ตรง · insert/update/delete `transaction_items` · ตั้งค้างใหม่ (`ap_ar_status` null→AP) · สลับ AP→AR
- ✅ ทำได้จากต้นทาง: `fn_cancel_order` (void + แบบใบลดหนี้) · `fn_sales_edit_payment` (บัญชี/คำอธิบาย) · `fn_sales_credit_note` · 🆕 `fn_sales_void_payment` แล้วรับใหม่คีย์เดิมได้ · `fn_unpost_payroll` → `fn_post_payroll` ซ้ำ · `fn_unpay_tax` → `fn_pay_tax` ซ้ำ
- ✅ ช่องที่ยังแก้ได้: update ตรง `category` `description` `account_name` · `fn_settle_apar` บนใบลดหนี้ AP (ap_ar_status → null · settled_on ตั้ง) · `fn_rename_bank_account` ที่แถวพวกนี้ใช้ · `fn_issue_wht` ที่ส่ง tx_id ของแถวที่ล็อก (payment_date)
- ✅ ทางที่ไม่ควรเปลี่ยน: แถว `ui`/`claude`/`migration` void/edit/delete ได้ · `advance.test.ts` · `bar-tax-invoice.test.ts` · `sales-*.test.ts` · `payroll*.test.ts` · `tax*.test.ts` เขียวทั้งชุด
- ✅ ทางลบ: `fn_mig_truncate` บน tenant ทดสอบที่มีแถวทั้ง 3 source + items → หายครบ (harness cleanup ทุกรอบเป็นหลักฐานซ้ำ)

`tests/tenant/sales-void-payment.test.ts` (ใหม่ ถ้า Q1 = ก): ครั้งล่าสุดเท่านั้น · หลังคลังตัดของ = ไม่ได้ · มีใบลดหนี้ = ไม่ได้ · เดือนยื่นแล้ว/เดือนก่อน + VAT = ไม่ได้ · รับเงินก่อน 0135 (ไม่มี snapshot) = ไม่ได้ · ผ่าน = ออเดอร์/งวดคืนค่าเป๊ะทุกช่อง · เลขเอกสารไม่ซ้ำ · `sales.write` อย่างเดียว = ไม่ได้ · กิจการอื่น = ไม่ได้ (entity_guard) · tenant อื่น = ไม่ได้

### 8.2 unit / อ่านซอร์ส (`npm run test`)
- `DB_LOCKED_SOURCES` = ยูเนียนของ WHEN ใน 0132 (`old.source = 'bar'`) + 0135 (`old.source in (…)`) — อ่านไฟล์มาเทียบ
- whitelist SQL = `LOCK_EDITABLE_FIELDS` + `LOCK_SETTLE_FIELDS` · ข้อความ `fn_system_tx_lock_text` = `LOCK_FIX`
- สแกน migration: ทุก source literal ที่ insert เข้า transactions อยู่ใน `TX_SOURCES` · ฟังก์ชันที่เขียน source กลุ่ม locked/bar เป็น definer ทุกตัว (ข้อ 4.3)
- `system-tx-audit.ts` ไม่มีคำสั่งเขียน
- `lib/sales/voidPayment.ts` ประโยค/ปุ่มเทาทุกกรณี · `cancelMode` ใช้ร่วม

### 8.3 เบราว์เซอร์ (`/browser-qa` · siamdist เท่านั้น · พอร์ต 3003) — 2 ทิศ
- ค้นบิล: แถว sales/payroll/tax ปุ่มแก้ไข/ยกเลิกเทา + เหตุผลบนจอ · แก้หมวด (หมวด/คำอธิบาย/บัญชี) บันทึกได้ · แถว ui แก้/ยกเลิกได้
- ลูกหนี้-เจ้าหนี้: ใบลดหนี้ขาย AP → ชำระได้ · ยกเลิกเทา
- ต้นทาง: ยกเลิกการรับเงินครั้งล่าสุด → รับใหม่ยอด/วันที่ใหม่ → ออเดอร์/ค้นบิลตรงกัน · ปุ่มเทาเมื่อไม่ใช่ครั้งล่าสุด/คลังตัดแล้ว · แก้วิธีชำระ · ยกเลิกออเดอร์ · ถอน/ลงเงินเดือนใหม่ · ถอน/จ่ายภาษีใหม่
- มือถือ 375 + คอม
- ข้อมูลเทสชื่อ "ทดสอบ D230" · เก็บกวาดรวม `integration_log` สถานะ ok · ห้ามแตะ `aim`

---

## 9. ผลข้างเคียงที่ต้องบอกเจ้าของ (ไม่ใช่บั๊ก — ผลของคำตัดสินข้อ 1)

| ใคร | เดิม | หลังล็อก |
|---|---|---|
| ผู้ทำบัญชี (มีแต่สิทธิ์บัญชี) | ยกเลิก/แก้บิลขาย-เงินเดือน-ภาษีได้ | ต้องให้คนที่มี `sales.config` / `pay.write` / `acct.config` ทำที่ต้นทาง |
| ข้อมูลที่เพี้ยนอยู่แล้ว (ถ้าสคริปต์เจอ) | แก้จากค้นบิลได้ | แก้ได้แค่ SQL Editor (ไม่มีทางหนีในแอป — คำตัดสินข้อ 3) |
| บิล sales กำพร้า (ไม่มีต้นทางรองรับ) | แก้ได้ | แก้ยอดไม่ได้จากที่ไหน — สคริปต์ข้อ 7.5 นับให้ก่อน |

---

## 10. ขั้นงาน + จุดหยุด

| ขั้น | งาน | จบเมื่อ |
|---|---|---|
| **P0** | แผนนี้ | 🛑 **ผู้คุมอนุมัติ + ตอบ Q1–Q5** |
| P1 | `scripts/system-tx-audit.ts` + เทสอ่านซอร์ส | 🛑 ผู้คุมรันกับ 2 DB (คำสั่งในรายงาน) · ตัดสินผลก่อนไป P2 |
| P2 | rebase `main` (หลัง D227/D228 ถ้า merge แล้ว) · `scripts/gen-0135.mjs` + `scripts/gen/0135-header.sql` → migration 0135 (ส่วน A ล็อก · ส่วน B `fn_sales_void_payment` + ยก `fn_apply_order_action` + คอลัมน์ `sales_payments`) · grant/revoke ตาม D99/D118 · เทสอ่านซอร์สข้อ 8.2 | `test` ผ่าน · `db:push:all` **dry-run** ค้างแค่ 0135 → 🛑 **ผู้คุม `--apply`** + `db:audit-grants` + `test:tenant` |
| P3 | `system-tx-lock.test.ts` + `sales-void-payment.test.ts` | `test:tenant` ทั้งชุดเขียว |
| P4 | จอ (ข้อ 6) | build/lint/test ผ่าน (dev server ปิดตอน build) |
| P5 | เบราว์เซอร์ siamdist 2 ทิศ + เก็บกวาด | รายงานผล + ภาพ |
| P6 | DoD: `DECISIONS.md` D230 · `PROGRESS_LOG.md` · แถวย่อ CLAUDE.md + กติกาใหม่ (หมวดฐานข้อมูล: "source ใหม่ต้องเข้า `TX_SOURCES` · writer ของ source ที่ล็อกต้องเป็น definer") · `TESTING.md` ส่วนถัดไป + seed/cleanup marker · `GOLIVE_CHECKLIST` (แจ้งเรื่องสิทธิ์ข้อ 9) · `NEXT_STEPS` | commit บนกิ่ง · 🛑 ผู้คุม merge (ไม่ push เอง) |

---

## 11. คำถามให้ผู้คุมตัดสิน

- **Q1 — ช่องว่าง "ผิดยอด/วันที่ของการรับเงินครั้งเดียว" ในแอปขาย**
  - **ก (เสนอ)** ทำ `fn_sales_void_payment` (snapshot · ครั้งล่าสุด · ยังไม่มีอะไรเกิดหลังจากนั้น) ใน 0135 พร้อมล็อก · การรับเงินก่อน 0135 ยกเลิกรายครั้งไม่ได้ (ทางออก = ยกเลิกออเดอร์/ใบลดหนี้)
  - ก+ เหมือน ก แต่การรับเงินเก่าแบบ `PAY_BALANCE`/`FULL_PAYMENT_LATER` ยกเลิกได้ด้วยกติกาย้อน (สถานะก่อนหน้าอ่านจาก `next_status` ได้แน่นอน)
  - ข ล็อก payroll/tax ก่อน · ล็อก sales รอ void-payment เป็นงานถัดไป
  - ค ล็อกทั้งหมดเลย ยอมช่องว่าง (ไม่เสนอ — ขัดเงื่อนไข "ทุกกรณีต้องมีทางแก้ที่ต้นทาง")
- **Q2 — ยกเลิกใบลดหนี้ขายที่ออกผิด**: ต้นทางไม่มีปุ่ม (ค้นบิลยกเลิกได้วันนี้แต่ทิ้ง `sales_credit_notes`/สต็อกค้างอยู่แล้ว) — เสนอ **ไม่ทำในงานนี้** จดเป็นงานแยก (ต้องถอยสต็อกที่คืน + ด่านเดือนยื่น) · หรือให้ทำ `fn_sales_void_credit_note` (ใบล่าสุด · เดือนเดียวกัน · ยังไม่ยื่น) เพิ่มใน 0135
- **Q3 — ช่องบัญชีเงินในปุ่ม "แก้หมวด" ใช้กับแถวบาร์ด้วยไหม** (DB บาร์ปล่อย `account_name` อยู่แล้ว · บาร์มีบัญชีเงินสด/โอนแยก D116) — เสนอ **ใช่** (ป๊อปอัพเดียวทุก source) · ทำหลัง D228 merge
- **Q4 — trigger `transaction_items` รวมแถวบาร์ไหม** (ปิดบั๊กข้างทาง: แก้รายการสินค้าของแถวบาร์ได้ผ่าน `fn_edit_transaction` ส่งยอดเดิม / เขียน items ตรง) — เสนอ **ใช่** · ไม่แตะ `trg_bar_tx_guard` · บอก D228 ว่าฟังก์ชันใหม่ที่เขียน items แถวบาร์ต้องเป็น definer
- **Q5 — `payment_date` อยู่ใน whitelist ตลอด** (ไม่ใช่แค่ตอนเคลีย) เพื่อไม่ให้ `fn_issue_wht` ล้ม — เสนอ **ใช่** (รายงานไม่อ่านช่องนี้)

### 11.1 คำตอบผู้คุม (2026-12-23 · เจ้าของยืนยัน) — แผนอนุมัติ

- **Q1 = ก** `fn_sales_void_payment` ลงพร้อมการล็อกใน 0135
- **Q2 = แยกงาน** จดใน `NEXT_STEPS` เป็นงานลำดับต้น: "หลังล็อก ใบลดหนี้ขายที่ออกผิดไม่มีทางยกเลิก"
- **Q3 = ใช่** ช่องบัญชีเงินใน "แก้หมวด" ใช้กับแถวบาร์ด้วย
- **Q4 = ใช่** trigger บน `transaction_items` ครอบแถวบาร์ · 🪤 D228 (0134) เพิ่ม RPC บาร์ที่เขียนแถว `ลดหนี้ขาย` source='bar' + `fn_bar_replace_tax_invoice` — ทุกตัวเป็น definer ⇒ ต้องผ่าน — เทสใน test:tenant
- **Q5 = ใช่แบบมีเงื่อนไข** — ไล่ก่อนว่ารายงาน/คิวไหนอ่าน `payment_date` ของแถว sales/payroll/tax · ถ้ามีรายงานภาษีใช้ ให้ล็อกแทน · ผลไล่ข้อ 11.2
- ลำดับ migration: 0133/0134 ลง DB + merge วันนี้ → 0135 ของงานนี้ · **rebase บน main ล่าสุดก่อนสร้างไฟล์ migration** (รอผู้คุมแจ้ง) · 0134 ยก `fn_mig_truncate` / `fn_doc_types` / `fn_doc_default` / `fn_doc_nos` — ถ้าต้องยกตัวไหน ยกจากนิยามล่าสุด

### 11.2 ผลไล่ Q5 — ใครอ่าน `transactions.payment_date` (2026-12-23)

| ผู้อ่าน | ที่อยู่ | ถึงแถว sales/payroll/tax ได้ไหม |
|---|---|---|
| ฟังก์ชัน SQL ทุกตัว (นิยามทุกรุ่นใน migrations) | — | **ไม่มีตัวไหนอ่าน** — มีแต่เขียน (`fn_settle_apar` · `fn_issue_wht` · ตอน insert ของ payroll/tax/advance) |
| ภพ.30 · ภงด.3/53 · แดชบอร์ด · statement · ยอดเงิน | `lib/accounting/calc.ts` | **ไม่อ่าน** — ใช้ `settled_on` / `transaction_date` (คอมเมนต์ 🚨 `calc.ts:505` · 0088) |
| คิว "รอออก 50ทวิ" (D175) | `calc.ts:864` | **ไม่อ่าน** — ค่าตั้งต้น "วันที่จ่าย" ใช้ `settled_on ‖ transaction_date` · และคิวรับเฉพาะ `รายจ่าย` ที่ `wht_amount > 0` |
| พิมพ์ซ้ำ 50ทวิ (ช่อง "วันที่จ่าย" บนฟอร์ม) | `accounting/actions.ts:390` `getWhtPaymentDate` → `TaxDocsTab.tsx:220` | **ไม่ถึง** — ใบ 50ทวิ ฝั่งบัญชีออกได้เฉพาะแถวในคิวข้างบน: payroll/tax ลง `wht_amount = 0` ตายตัว (0125 / 0087 "vat/wht = 0 เสมอ") · sales เป็น `รายรับ`/`ลดหนี้ขาย` · 50ทวิ พนักงานส่ง `p_tx_ids: []` (`payroll/actions.ts:739`) |
| แผนผ่อนชำระ (`paymentDate` ของงวด) | `accounting/data.ts:601` | **ไม่ถึง** — อ่านแถว `po_group_id` (บิลผ่อนจากหน้าบันทึก · source `ui`) |
| `reportLoaders.ts:19` | select รวมคอลัมน์ | โหลดมาแต่ไม่มีโค้ดรายงานใช้ (grep `payment_date` ใน `lib/` = คอมเมนต์อย่างเดียว) |

⇒ **ไม่มีรายงาน/คิว/เอกสารภาษีใดอ่าน `payment_date` ของแถวที่ล็อก** → เงื่อนไข "ล็อกแทน" ไม่เข้า · **คง `payment_date` ใน whitelist ตามคำตอบ Q5** · เทสอ่านซอร์สกันถอย: ถ้า `calc.ts`/`reportLoaders.ts`/`reportHtml.ts` เริ่มอ่าน `payment_date` (นอกคอมเมนต์) = เทสแดง ให้กลับมาตัดสินใหม่

### 11.3 ผลสคริปต์ตรวจ P1 (2026-12-23)

- DB เจ้าของ: ข้อ 10 × 4 (service role ยุค D44/D100 แก้ `contact_id` / `tax_invoice_no`) — ผู้คุมตัดสิน **ไม่ซ่อม**
- DB ลูกค้า siamdist: ข้อ 10 × 8 (service role ลบข้อมูลเทสทาง Y) — **ไม่ซ่อม**
- DB ลูกค้า aim: รอบแรก ข้อ 6 × 39 = **บั๊กของสคริปต์ ไม่ใช่ข้อมูลผิด** — สคริปต์โหลดแค่บิล 3 source ที่ล็อก แต่บิลเงินเดือน มิ.ย.–ก.ย. + ประกันสังคม พ.ค. ที่ย้ายจาก GAS ลงเป็น `source='migration'` (D121) ⇒ ขึ้นว่า "หาย" · ตรวจอ่านอย่างเดียว: บิล 59 ใบที่ `post_state`/`payroll_items` อ้างอยู่ครบ (migration 39 · payroll 20) สถานะปกติทุกใบ · Σ บิลของทุกขาที่มีบิล = Σ `payroll_items` ตรงทุกงวด · แก้สคริปต์ให้โหลดบิลที่ต้นทางอ้างจากทุก source (เทียบยอด/วันที่เฉพาะ source ที่ล็อก) → รันซ้ำ DB ลูกค้า: aim ✅ · siamdist 8 เดิม
- ผลต่อ 0135: บิลเงินเดือนของ aim ที่เป็น `migration` **ไม่ถูกล็อก** (ค้นบิลยังแก้/ยกเลิกได้เหมือนวันนี้) · `fn_unpost_payroll` (definer) ถอนงวดพวกนี้ได้เหมือนเดิม — 0135 ไม่เปลี่ยนพฤติกรรม
- คำเตือนบนจอสำหรับขาที่ย้ายมาแบบไม่มีบิล (aim ม.ค.–เม.ย.: ถอนแล้ว ภ.ง.ด.1ก ขาด · ลงใหม่ = รายจ่ายซ้ำกับที่จ่ายนอกระบบ) — **ผู้ใช้ตัดสินไม่ทำ (มีแค่ aim)** · ไม่อยู่ใน D230 และไม่เปิดเป็นงานแยก

### 11.4 P2 ส่วน TS (2026-12-23 · rebase บน main 30ad919 · ยังไม่มีไฟล์ 0135)

| ชิ้น | ไฟล์ | หมายเหตุ |
|---|---|---|
| ตัวตัดสินล็อก | `lib/accounting/txLock.ts` | `TX_SOURCES` · `BAR_LOCK_SOURCES`/`SYSTEM_LOCK_SOURCES` → `DB_LOCKED_SOURCES` · `LOCK_FIX` (Record) · ใบลดหนี้ขายมีประโยคของตัวเอง `SALES_CN_FIX` (Q2 ยังไม่มีทางยกเลิก — ไม่ชี้ไปหน้าที่ทำไม่ได้) · `LOCK_FREE_FIELDS`/`LOCK_SETTLE_FIELDS` (แผนเดิมเรียก `LOCK_EDITABLE_FIELDS`) · `apArVoidLock` |
| แก้หมวด/บัญชี (Q3) | `BillsTab.tsx` `LockedMetaModal` · `updateLockedTxMetaAction` | ปุ่มชื่อ **แก้หมวด/บัญชี** ใช้กับบาร์ด้วย · ส่ง `accountName` เฉพาะเมื่อเปลี่ยน · บิลค้าง = ไม่มีตัวเลือกบัญชี + ประโยค (action อ่าน `ap_ar_status` จาก DB ซ้ำ) |
| ลูกหนี้-เจ้าหนี้ | `ApArTab.tsx` · `getApAr` (+`source`/`type`) | ยกเลิก = เทา + เหตุผล · ชำระคงเดิม |
| ปุ่ม D229 | `BillsTab.tsx` (ปุ่มแถว → `<Button size="sm">` · ✕/+ เพิ่มรายการ/แก้ยอดเอง → `TextBtn`) | ออกจาก `PENDING` · BillsTab + ApArTab เข้า `MIGRATED` (`touch.test.ts`) |
| ยกเลิกการรับเงิน (Q1) | `lib/sales/voidPayment.ts` (+เทส) · `getVoidPaymentPlan` · `voidSalesPaymentAction` · `EditPaymentDialog.tsx` | ปุ่มบนออเดอร์เปลี่ยนชื่อเป็น **แก้/ยกเลิกการรับเงิน** · ตัวอ่านแยก (คอลัมน์ snapshot มากับ 0135 — พังเฉพาะหน้าต่างนี้ + แถบแดง) · ด่าน VAT ใช้ `cancelMode` (D159) ตัวเดียวกัน |
| เทสสแกน | `lib/accounting/txSourcesSql.test.ts` | literal source ทุกตัวใน `insert into transactions` ∈ `TX_SOURCES` · ผู้เขียนแถวล็อก = definer · Q5 รายงานไม่อ่าน `payment_date` |
| ฝาแฝด 0135 | `txLock.test.ts` (`describe.skipIf` จนไฟล์มา) | WHEN · v_free · ประโยค `LOCK_FIX` |

✅ ~~รอ 0135~~ → ข้อ 11.5 · ✅ ~~ยังค้าง: พิมพ์ใบของการรับเงินที่ยกเลิกพร้อมตรา~~ → ข้อ 11.6 · (`cancelledDocs.ts` — เลขเอกสารของครั้งนั้นอยู่แถว `sales_payments` แต่ช่องเลขของออเดอร์ถูกคืนค่า ⇒ ต้องแก้ `print.ts` ให้อ่านเลขจากแถวการรับเงิน · ทำพร้อมเทสเบราว์เซอร์ P5 เพราะต้องมีข้อมูลจริง)
🪤 **ห้าม merge/push กิ่งนี้ก่อน 0135 ลง DB** — จอบอกว่าบิลขาย/เงินเดือน/ภาษีล็อก แต่ DB ยังไม่ล็อก (จอโกหก) · หน้าต่างรับเงินอ่านคอลัมน์ที่ยังไม่มี (แถบแดงในหน้าต่างนั้น)

---

## 12. หลักฐานที่ใช้ (อ่านแล้ว)

`supabase/migrations/20261222000132_bar_tax_invoice.sql` (trigger บาร์ · ไม่มีธง `app.bar_tx` จริง — แผนบาร์รอบ 3 เปลี่ยนเป็นตรวจ role) · `lib/accounting/txLock.ts` · `lib/accounting/entityMove.ts` · `docs/plans/BAR_F2_PLAN.md` 0.2 + เงื่อนไข 1-2 · `scripts/bar-tx-audit.ts` · `20261202000118_entity_workspace_sales.sql` (`fn_apply_order_action` `fn_sales_edit_payment` `fn_cancel_order` `fn_sales_credit_note`) · `20261203000125_payroll_repost_fix.sql` · `20261022000087_entity_scope_gaps.sql` (`fn_pay_tax` `fn_unpay_tax`) · `20261023000088_settled_on.sql` (`fn_settle_apar`) · `20261121000113_wht_cancel.sql` (`fn_edit_transaction`) · `20261022000086_advance_payment.sql` (`trg_advance_guard`) · `20260811000027_tenant_keys.sql` (`integration_ok_key`) · `lib/sales/payments.ts` · `lib/sales/orders.ts` (`processOrder`) · `BillsTab.tsx` · `ApArTab.tsx` · `PeriodTab.tsx` · `TaxPayCard.tsx` · `accounting/actions.ts` · `payroll/actions.ts` · `lib/connector/tools.ts` · `supabase/seed/*.sql` (รันใน SQL Editor = postgres ⇒ ไม่โดนล็อก) · เทสเดิมที่แก้แถว sales ใช้ `admin()` (service role) ⇒ ไม่พัง

### 11.5 P2 ส่วน DB — migration 0135 (2026-12-23 · หลัง rebase main d34a107)

| ชิ้น | ที่อยู่ |
|---|---|
| สคริปต์ยก + header | `scripts/gen/gen-0135.mjs` (assert: ถอด 3 ท่อนแล้วได้ 0118 เป๊ะ · ด่านสิทธิ์/insert คงตัวอักษร) · `scripts/gen/0135-header.sql` |
| migration | `supabase/migrations/20261223000135_system_tx_lock.sql` — ยกแค่ `fn_apply_order_action` (ไม่มีตารางใหม่ ⇒ ไม่แตะ `fn_mig_truncate` · ไม่แตะฟังก์ชันที่ 0134 นิยามใหม่ — ไม่มีตัวไหนต้องเปลี่ยน) |
| ด่าน | `trg_system_tx_guard` (whitelist jsonb เทียบทั้งแถว) · `trg_system_tx_items_guard` (Q4 รวมบาร์ · อ่านบิลแม่ด้วยสิทธิ์ผู้ใช้ — ti_w บังคับให้มองเห็นบิลแม่อยู่แล้ว ไม่ต้องมี definer ช่วย) · `fn_system_tx_lock_text` (ฝาแฝด `lockFixOf`) |
| ยกเลิกรายครั้ง | `fn_sales_order_snapshot` (revoke จาก authenticated) · `fn_sales_void_payment` · `SNAPSHOT_MATCH_FIELDS` ขยายเป็นทุกช่องที่ fn_apply_order_action เขียน (ยกเว้นวิธีชำระ/เช็ค) + แผนงวด — จอกับ SQL ตัดสินชุดเดียวกัน |
| D228 ตามงาน (NEXT_STEPS 0.-45) | `BAR_CN_FIX` + `lockFixOf()` ใน `txLock.ts` — แถวใบลดหนี้บาร์ชี้ไป บาร์ → ประวัติ → ยกเลิกใบลดหนี้ |
| เทส | `txLock.test.ts` (ฝาแฝด 0135 เลิก skip) · `voidPaymentSql.test.ts` (ใหม่) · `txSourcesSql.test.ts` (+ writers ใหม่) · `entityWorkspaceSql.test.ts` (+ ลิสต์) · test:tenant `system-tx-lock.test.ts` + `sales-void-payment.test.ts` (ใหม่) · `edit-tx-entity.test.ts` แก้ (หน้าแก้บิลแก้บิลขายไม่ได้แล้ว — ทางแก้รายละเอียด = ช่องที่ปล่อย) · D228 definer ผ่านด่านรายการ = `bar-credit-note.test.ts` ต้องเขียวหลัง apply |

### 11.6 P5 เบราว์เซอร์ + พิมพ์ใบที่ยกเลิก (2026-12-23 · siamdist EID01 · พอร์ต 3003)

- ลง 0135 แล้ว test:tenant 1111/1112 — ข้อที่แดงคือ fixture ของ `sales-void-payment.test.ts` seed งวดไม่ใส่ `entity_id` (NOT NULL ตั้งแต่ 0118) · ตรวจแล้วจอ/SQL ไม่มีช่องเดียวกัน (`fn_sales_set_plan` ใส่ `entity_id` · 0135 แค่ update งวด) ⇒ แก้เทส ไม่ต้องมี 0136 · รันซ้ำ 18/18
- เบราว์เซอร์ 2 ทิศ (ข้อมูล "ทดสอบ D230" · เก็บกวาดครบด้วยสคริปต์กรอง tenant): ค้นบิลแถวขาย/บาร์/ภาษี เทา + ประโยค · แถว ui ปกติ · แก้หมวด/บัญชีบันทึกได้ · ลูกหนี้-เจ้าหนี้ ใบลดหนี้ขาย ยกเลิกเทา ชำระได้ (คืนค่าแถวเดิมแล้ว) · ยกเลิกการรับเงิน: ครั้งก่อนหน้าเทา · เหตุผล < 3 ตัวเทา · ยกเลิกครั้งล่าสุด → ออเดอร์ถอย · คีย์ `#void-` · log `duplicate` · รับใหม่ได้เลขถัดไป · คลังส่งแล้ว = เทา "ออเดอร์เปลี่ยนไป…" · ภาษี: ถอนการบันทึกจ่าย/ยื่น ผ่านด่าน (definer)
- **พิมพ์ใบที่ยกเลิก** (ข้อ 11.4 ที่ค้าง): `getVoidedPaymentPrint` อ่านภาพ `order_before/after` → `mapOrder` ตัวเดียวกับรายการออเดอร์ · `voidedPaymentDocTypes` (ใบที่มีเลขหลังรับแต่ไม่มีก่อน) · เทสจริง: รับงวด 1 (จุดส่งของ) → ยกเลิก → พิมพ์ได้ใบเสร็จงวด + ใบแจ้งหนี้/ใบส่งสินค้า เลขเดิมพร้อมตรา · รับใหม่แล้วพิมพ์ใบที่ยกเลิกซ้ำยังได้เลขเดิม (ไม่ใช่เลขใหม่ของออเดอร์)
- 🔴 เจอระหว่างเทส: รับงวดเดิมใหม่หลังยกเลิก ⇒ `paymentForDoc` ได้แถวที่ยกเลิก (พิมพ์ซ้ำใบเสร็จงวดได้เลขใบที่ยกเลิก) → `SalesPayment.voided` (จาก `voided_at`) + ข้ามใน `paymentForDoc`/`cancelledDocTypes` · พิสูจน์แล้ว: พิมพ์ซ้ำได้เลขใหม่ ไม่มีตรา
- เจอระหว่างเทส: ยกเลิกการรับเงินครั้งเดียวที่มี ⇒ ยอดรับ = 0 ⇒ ปุ่ม แก้/ยกเลิกการรับเงิน หาย = พิมพ์ใบที่ยกเลิกไม่ได้อีก → `hasVoidedPayment` (ไม่รวมออเดอร์ยกเลิกทั้งใบ — แก้วิธีชำระไม่ได้อยู่แล้ว) · พิสูจน์ 2 ทิศ: ออเดอร์นั้นมีปุ่ม · ออเดอร์ที่ไม่เคยรับไม่มี
- เทสไม่ได้ใน siamdist: บิลเงินเดือน (ไม่มีพนักงาน/งวด) · ประโยคใบลดหนี้บาร์ (ไม่มีใบปกติ) — test:tenant + unit คุมแล้ว

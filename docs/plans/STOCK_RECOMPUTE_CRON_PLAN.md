# แผน D225 — ตรวจ + ซ่อมสต็อกสินค้าผลิตอัตโนมัติสัปดาห์ละครั้ง

> สถานะ: **แผน (รอบ 1) — ยังไม่แตะโค้ด/migration** · รอข้อความ "อนุมัติแผน cron" จากผู้คุมงาน
> เลขที่จองไว้: **D225** · migration **0132** · TESTING ส่วนที่ **168**

---

## 0. สรุปสั้น

- **ทางที่เสนอ: Vercel Cron → route ในแอป `/api/cron/stock-recompute`** (แบบเดียวกับ `/api/cron/tax-reminder`)
  ไม่ใช่ pg_cron และไม่ใช่ GitHub Actions — เหตุผลข้อ 2
- **ไม่ซ่อมเงียบ ๆ**: ตรวจก่อนว่าสต็อกที่เก็บไว้ ≠ ยอดที่คิดจากประวัติไหม → ถ้าต่าง: **จดหลักฐานก่อน**
  (`integration_log`) → สั่ง `recompute_stock_product(tenant)` ตัวเดิม (ไม่แตะสูตร) → ตรวจซ้ำ → แจ้ง LINE
- ถ้าไม่ต่าง: ไม่เขียนอะไรลง `stock_product` เลย (แค่จดว่า "ตรวจแล้ว ตรง")
- migration 0132 มีแค่: ฟังก์ชันตรวจอ่านอย่างเดียว 1 ตัว (invoker · ปิดจาก anon/authenticated) +
  เติม action ใหม่ใน `integration_log_cap()` · **ไม่แก้ `recompute_stock_product` / trigger / สูตร P2**

---

## 1. สภาพปัจจุบัน (อ่านจากโค้ดจริง)

| เรื่อง | สิ่งที่เจอ |
|---|---|
| ตัวคำนวณใหม่ | `recompute_stock_product(p_tenant uuid default null)` นิยามล่าสุด **0074** (`definer_guards`) · `security definer` · ด่าน D99: `auth.role()` เป็น `service_role` หรือ **ไม่มี JWT** → ผ่าน · นอกนั้นต้องมี tenant + `prod.write` + `p_tenant` = ของตัวเอง |
| สิทธิ์ | `revoke … from public, anon` + `grant … to authenticated, service_role` (0074) — ตรง D99 (authenticated ต้องเรียกได้เพราะปุ่ม "คำนวณสต็อกใหม่" ใน `StockTab` → `recomputeStockAction()`) |
| ถูกต้องหลังทาง Y เฟส 2 (0116) ไหม | ✅ — reset ทุกแถวจาก `products (tenant_id, entity_id, product_id)` แล้วรวมจาก `log_product` group by **(tenant, entity, product)** · 0116 ทำ FK 3 คอลัมน์ให้ `log_product`/`stock_product` → `products` แล้ว ⇒ ไม่มีแถวสต็อกกำพร้า · ไม่มีอะไรต้องแก้ (สเปก `ENTITY_WORKSPACE_SPEC.md:87` ก็บอก "ไม่ต้องแก้") |
| trigger | `trg_update_stock_product` (0029 · พลิกเป็น definer ใน 0074 ด้วย `alter`) · สูตรเดียวกับ recompute: `case when trans_type = 'รับ' then amount else -amount end` — `'อื่นๆ'`/`'อื่น ๆ'` ตกขาลบทั้งคู่ ✓ · `amount not null` ⇒ ไม่มีกับดัก null |
| audit | `stock_product` **ไม่มี** audit trigger ⇒ recompute ไม่ท่วม `edit_log` |
| pg_cron | ไม่ได้ติดตั้งทั้ง 2 DB (D99 ข้อ 8 · `cron.job` ไม่มี) · คอมเมนต์ 0002:170 เป็นแค่คำแนะนำ |
| ฝูง DB | `supabase/fleet.json` = 2 ก้อน (เจ้าของ ↔ Vercel `insep-erp` · ลูกค้าทุกเจ้า ↔ Vercel `proof-app`) — **1 Vercel project ต่อ 1 DB** |
| cron ที่มีอยู่ | `vercel.json` มี `/api/cron/tax-reminder` วันละครั้ง (service role จาก env ของ Vercel · `CRON_SECRET` · วนทุก tenant จากตาราง `tenants` · ส่ง LINE ด้วย `sendLineToTenant`) · ปิง DB ใช้ GitHub Actions + anon key + `public.ping()` |

---

## 2. เลือกทาง — เทียบ 3 ทาง

| | A. pg_cron ในแต่ละ DB | B. GitHub Actions + fleet | **C. Vercel Cron → route ในแอป (เสนอ)** |
|---|---|---|---|
| แผนฟรีใช้ได้ไหม | ได้ (pg_cron เปิดได้ทุกแผน · `create extension pg_cron` ใน migration) | ได้ | ได้ (Hobby: cron ได้วันละครั้งเป็นอย่างถี่ · สัปดาห์ละครั้งผ่าน · เวลาคลาดได้ในชั่วโมงนั้น) |
| กุญแจ | ไม่ต้องใช้ (รันเป็น postgres ไม่มี JWT → ผ่านด่าน) | 🔴 anon key เรียกไม่ได้ (D99 ปิด anon ไว้) ⇒ ต้อง (1) เปิดฟังก์ชันให้ anon = ใครถือ anon key (อยู่ใน bundle + `fleet.json` สาธารณะ) ก็สั่งคำนวณทั้งฐานได้ ขัด D99 หรือ (2) เอา **service role key ทุก DB ไปไว้ใน GitHub secrets** = จุดรั่วใหม่ที่เปิดได้ทุกตาราง + DB ใหม่ต้องจำไปเติม secret เอง (`fleet:sync` ทำให้ไม่ได้ เพราะ fleet.json สาธารณะ) | ใช้ service role ที่อยู่ใน env ของ Vercel **อยู่แล้ว** (tax-reminder ใช้) — ไม่มีที่อยู่ใหม่ให้กุญแจ |
| DB ลูกค้าใหม่ได้เองไหม | ได้ — migration ไปทุกก้อนผ่าน `db:push:all` | ไม่ — ต้องเติม secret มือ (ลืม = เงียบ) | ได้ — DB ใหม่ = Vercel project ใหม่ที่ deploy จาก repo เดียวกัน ⇒ `vercel.json` ติดไปเอง · ต้องมี `CRON_SECRET` (เป็นข้อบังคับของ tax-reminder ใน GOLIVE อยู่แล้ว) + migration 0132 ผ่าน `db:push:all` |
| **แจ้งเมื่อสต็อกเพี้ยน** (หัวใจของงาน) | 🔴 ยาก — LINE อยู่ที่ `lib/line.ts` ฝั่ง server + ค่าลับใน `app_settings` ⇒ ต้องเขียนส่ง LINE ซ้ำใน SQL ผ่าน `pg_net` (ขัด "LINE อยู่ server-side ที่เดียว") หรือจดลงตารางแล้วรอใครมาอ่าน | ได้ แต่ต้องมีกุญแจข้างบน | ✅ ใช้ `sendLineToTenant` + `lineTargetsOfTenant` ตัวเดิม (D193 เลือกกลุ่มต่อกิจการ) |
| รู้ไหมว่างานตายไปแล้ว | 🔴 มีแค่ `cron.job_run_details` ไม่มีใครเปิดดู | ✅ job แดง = GitHub เมล | 🟡 Vercel Hobby เก็บ log 1 ชม. ไม่เมล → **แก้ด้วยการจด "ตรวจล่าสุด" ลง `integration_log` ทุกรอบ แล้วโชว์บนจอแท็บสต็อก** (ข้อ 3.5) — คนใช้เห็นเองว่าหยุดไปกี่วัน |
| ตรรกะเทสได้ | plpgsql (มีแค่ test:tenant) | TS | TS (vitest) + SQL ตรวจ (test:tenant) |

**ตัดสิน: C.** เหตุผลหลัก 2 ข้อ — (1) ไม่เพิ่มที่อยู่ให้กุญแจ/ไม่เปิดประตูที่ D99 ปิด (2) เป็นทางเดียวที่แจ้งผู้ใช้ได้
ด้วยโค้ด LINE ตัวเดิม · A ดีเรื่อง "ติดตัว DB" แต่ทำได้แค่ซ่อมเงียบ ซึ่งงานนี้ไม่ต้องการ

> ทางสำรองถ้า Vercel Hobby จำกัดจำนวน cron ต่อ project (ต้องเช็คตอนลงจริง — เอกสารปัจจุบันบอกได้หลายตัว
> แต่ต้องไม่เกินวันละครั้ง): ยุบเป็น `stockPart` อีกส่วนใน `tax-reminder` ที่รันเฉพาะวันอาทิตย์ — แยกเป็น
> ฟังก์ชันตามกติกาหัวไฟล์นั้น (ห้ามต่อท้ายในลูปที่มี `continue`)

---

## 3. การออกแบบ

### 3.1 migration 0132 `20261222000132_stock_drift_check.sql`

1. **`fn_stock_drift(p_tenant uuid)`** returns `table(entity_id text, product_id text, stored numeric, expected numeric)`
   - `security invoker` (service role ข้าม RLS อยู่แล้ว ⇒ **ไม่มี definer ใหม่** ไม่ต้องเข้า allowlist D99)
   - `revoke execute … from public, anon, authenticated` + `grant … to service_role` ในไฟล์เดียวกัน
   - อ่านอย่างเดียว: full outer join ระหว่าง `stock_product` (ของ tenant) กับยอดรวมจาก `log_product`
     group by (tenant, entity, product) · คืนเฉพาะแถวที่ `coalesce(stored,0) is distinct from coalesce(expected,0)`
     (ไม่มีแถวสต็อก + ยอด 0 = ไม่นับว่าเพี้ยน)
   - สูตรรวม **ก๊อปนิพจน์เดิมคำต่อคำ** `case when trans_type = 'รับ' then amount else -amount end`
     — ⚠️ นี่คือ "สูตรตัวที่ 3" (trigger · recompute · ตัวตรวจ) ⇒ คุมด้วยเทสอ่านซอร์สข้อ 4.1 ว่าทั้ง 3 ที่
     ตรงกันทุกตัวอักษร (หลังบีบช่องว่าง) — ถ้าวันหนึ่งใครแก้ที่เดียว เทสแดง
   - 🔒 `p_tenant` ห้าม null (raise) — กันเรียกแล้วได้ทั้งฐานโดยไม่ตั้งใจ
   - ทำไมไม่ refactor recompute ให้ใช้ฟังก์ชันร่วม: กติกาเหล็ก "ห้ามแตะสูตรสต็อก" + D82/D99 ที่เลือก `alter`
     แทนการยกตัวฟังก์ชัน · ราคาของการมีนิพจน์ซ้ำ = เทสข้อ 4.1 ซึ่งถูกกว่าความเสี่ยงแตะเส้นทางสต็อก
2. **`integration_log_cap()`** เติม `'STOCK_CHECK'` → `'prod.read'` (D158) · ยกฟังก์ชันจาก**นิยามล่าสุด**
   ด้วยสคริปต์ + diff (ไม่พิมพ์มือ) — 🪤 ต้องดูก่อนว่า **0131 ของ F2 บาร์แก้ฟังก์ชันนี้ด้วยไหม**
   ถ้าแก้ ต้องยกจาก 0131 (ไม่งั้น 0132 ทับ action ของ F2 หาย) ⇒ ลงมือหลัง F2 merge เข้า main แล้ว rebase
3. ไม่มีตารางใหม่ (ไม่ต้อง grant ตาราง D118) · ไม่แตะ `fn_mig_truncate` / `TENANT_TABLES`

### 3.2 route `app/api/cron/stock-recompute/route.ts`

```
GET  (Authorization: Bearer CRON_SECRET · ไม่ตั้ง = 503 ปิดตาย · แบบ tax-reminder)
  ?dry=1   → ตรวจอย่างเดียว คืนรายงาน JSON · ไม่จด ไม่ซ่อม ไม่ส่ง LINE
  for t in tenants (อ่านจากตาราง ห้ามรับจาก query):
     ข้าม tenant ที่ไม่มีโมดูล production (hasModule) — ไม่มีสต็อกผลิตให้ตรวจ
     drift = rpc fn_stock_drift(t.id)
       error → จด STOCK_CHECK status 'failed' + รายงาน ERROR (อ่านไม่ได้ ≠ ไม่เพี้ยน · D89) → tenant ถัดไป
     drift ว่าง → จด STOCK_CHECK 'ok' payload {drift: 0} → จบ
     drift มี →
       1) จด STOCK_CHECK 'ok' payload {drift: n, rows: [...stored/expected...]}   ← หลักฐานก่อนซ่อม
       2) rpc recompute_stock_product(p_tenant = t.id)   (service role ผ่านด่าน D99 · ตัวเดิม ไม่แตะ)
       3) drift2 = fn_stock_drift(t.id) — ต้องว่าง · ไม่ว่าง = "ซ่อมแล้วยังไม่ตรง" (สูตรแฝดเพี้ยน) → แจ้งแรงกว่า
       4) LINE ต่อกลุ่มปลายทาง (จัดกลุ่มกิจการด้วย lineTargetFor/lineTargetKey แบบ tax-reminder)
```

- **idempotency**: `idempotency_key = 'STOCK_CHECK:<วันที่ไทย>'` ต่อ tenant — Vercel ยิงซ้ำได้ (มีจริง)
  (ตรวจแล้ว: unique index `integration_ok_key` ของ 0027 เป็น `(tenant_id, action, idempotency_key) where status='ok'`
  ⇒ คีย์วันเดียวกันของคนละ tenant ไม่ชนกัน · แถว `failed` ไม่ติด unique ⇒ รอบซ้ำหลังพลาดยังจด/ลองใหม่ได้)
- **ลำดับ "จดก่อน ซ่อมทีหลัง"** — ตรงข้ามกับ tax-reminder โดยตั้งใจ: ที่นั่นจด = ตัวปิดเสียง · ที่นี่จด = หลักฐาน
  ถ้าซ่อมก่อนแล้วจดพลาด ค่าที่เพี้ยนหายไปพร้อมเบาะแสว่าเพี้ยนตรงไหน
- เวลา: `"0 20 * * 6"` = อาทิตย์ 03:00 น. ไทย (ตรง `weeklyRecomputeStock` เดิม อา. 03:00)
- ทำงานข้ามทุก tenant: service role ข้าม RLS · `my_tenant()` ไม่ถูกใช้ (ส่ง `p_tenant` ตรง ๆ ทุกคำสั่ง) ·
  ไม่เรียก recompute แบบไม่ส่งพารามิเตอร์ (= ซ่อมทั้งฐาน) เด็ดขาด — ทีละ tenant เพื่อให้รายงาน/LINE แยกเจ้า

### 3.3 ตรรกะ/ข้อความอยู่ใน `lib/` (มีเทส) ไม่แต่งใน route

`lib/production/stockCheck.ts` — ฟังก์ชันบริสุทธิ์: สรุปผลต่อ tenant → ข้อความ LINE ต่อกลุ่ม ·
ป้ายชื่อสินค้า (อ่าน `products.name` มาประกอบ) · เพดานบรรทัด (เกิน 15 รายการ = "และอีก N รายการ")
ตัวอย่างข้อความ:

```
[กิจการ A] ⚠️ สต็อกสินค้าในระบบไม่ตรงกับประวัติรับ-จ่าย 2 รายการ — ระบบคำนวณใหม่ให้แล้ว
• เหล้าขาว 40 ดีกรี 700 มล.: ในระบบ 118 → ที่ถูก 120 ขวด
• ...
แปลว่ามีการบันทึกที่ไม่ผ่านตัวนับสต็อก — แจ้งผู้ดูแลระบบพร้อมเวลานี้ (ตรวจ 2026-12-27)
```

### 3.4 ทำไมการซ่อมปลอดภัยแม้มีคนกำลังบันทึก (ไล่แล้ว)
recompute เป็น 2 คำสั่งใน transaction เดียว · READ COMMITTED snapshot ต่อคำสั่ง:
คำสั่งแรก (`insert … on conflict do update set balance = 0`) ล็อกแถวสต็อกของ tenant · trigger ของคนที่บันทึกพร้อมกัน
รอล็อก → ได้ทำหลัง recompute commit (ยอดรวมของ recompute ไม่เห็นแถวนั้น ⇒ ไม่นับซ้ำ) · ถ้าคนนั้น
ล็อกก่อน recompute รอจนเขา commit แล้วคำสั่งที่สองได้ snapshot ใหม่ที่เห็นแถวของเขา ⇒ ไม่หาย ·
ตัวตรวจเป็นคำสั่งเดียว อ่าน `stock_product` กับ `log_product` จาก snapshot เดียวกัน และ trigger เขียนทั้งคู่ใน
transaction เดียว ⇒ **ไม่มีผลบวกลวง** จากจังหวะบันทึก
(ทั้งหมดนี้ต้องยืนยันด้วยเทส ไม่ใช่เชื่อเหตุผล — ดู 4.2 ข้อ f)

### 3.5 บนจอ — "ตรวจล่าสุด" ในแท็บสต็อก (เสนอ · ให้เจ้าของตัดสิน Q3)
บรรทัดเล็กใต้ปุ่ม "คำนวณสต็อกใหม่": *"ระบบตรวจอัตโนมัติล่าสุด 27 ธ.ค. — ตรงทุกรายการ"* /
*"…เจอไม่ตรง 2 รายการ ซ่อมแล้ว"* / ไม่มีแถวเกิน 8 วัน → เหลือง *"ตรวจอัตโนมัติไม่ได้ทำงานมา N วัน"*
(ประโยคตัดสินใน `lib/` มีเทส · อ่านด้วย `useRead` — อ่านไม่ได้ต้องฟ้อง) — คือตัวแทน "เมลเตือนเมื่อ job แดง"
ของ GitHub ที่ Vercel Hobby ไม่มี

---

## 4. เทส

### 4.1 `npm run test` (vitest)
- **เทสอ่านซอร์ส — สูตรแฝด 3 ที่**: หานิยาม `create [or replace] function` ล่าสุดของ
  `trg_update_stock_product` / `recompute_stock_product` / `fn_stock_drift` (กับดัก D99 ข้อ 7: จับ `create … function`
  ไม่ใช่คำว่า `function X` ที่ไปโดนบรรทัด revoke) · ดึงนิพจน์ `case when trans_type …` → ต้องเท่ากันหลังบีบช่องว่าง ·
  ตรวจโค้ดจริง ไม่ใช่คอมเมนต์ (D92/D95) · **พิสูจน์ว่าแดงได้**: แก้สำเนาในเทสให้ต่าง 1 ตัวอักษร
- `lib/production/stockCheck.test.ts`: สรุป/ข้อความ/จัดกลุ่ม LINE/เพดานบรรทัด/วันที่ไทย/ประโยค "ตรวจล่าสุด"
- `definerGrantsSql.test.ts` เดิมคุม revoke ครอบ anon อยู่แล้ว · `tableGrantsSql` ไม่เกี่ยว (ไม่มีตาราง)
- เทสอ่านซอร์ส route: ไม่มี `searchParams` ใดไหลเข้า tenantId · เรียก recompute ต้องส่ง `p_tenant` เสมอ

### 4.2 `npm run test:tenant` — `tests/tenant/stock-drift.test.ts`
a. log ครบทุก `trans_type` (รวม `'อื่นๆ'` และ `'อื่น ๆ'`) ผ่าน trigger → drift ว่าง
b. ทำสต็อกเพี้ยนด้วย service role (update `stock_product` ตรง) → drift คืนแถวนั้น stored/expected ถูก
c. recompute(p_tenant) → drift ว่าง · **tenant อื่นที่ทำเพี้ยนไว้ยังเพี้ยนอยู่** (ไม่ลามข้าม tenant)
d. product_id เดียวกันใน 2 กิจการ (ทาง Y) → แยกกันถูก ไม่รวมกัน
e. แถวสต็อกไม่มี log เลย ยอด ≠ 0 → เพี้ยน · ไม่มีแถวสต็อก + ไม่มี log → ไม่เพี้ยน
f. สิทธิ์ 2 ทิศ: authenticated (main) / anon เรียก `fn_stock_drift` → permission denied · service role → ได้ ·
   `p_tenant` null → raise
g. `integration_log` action `STOCK_CHECK`: ผู้ใช้ `prod.read` อ่านได้ · บทบาทที่ไม่มี → ไม่เห็น (D158)
- 🚨 เก็บกวาดแถว `integration_log` ของรอบเทส (D195)

### 4.3 หลังลง DB (ผู้คุมขออนุญาตเจ้าของ — ผมไม่รันเอง)
`npm run db:push:all` (dry-run ผมรันได้) → เจ้าของสั่ง `-- --apply` → `npm run db:audit-grants` ทั้ง 2 ก้อน
(ฟังก์ชันใหม่ต้องขึ้นว่าปิดจาก anon/authenticated) → `npm run test:tenant`

### 4.4 เบราว์เซอร์/ของจริง (port 3002)
- `curl -H "Authorization: Bearer <CRON_SECRET>" "http://localhost:3002/api/cron/stock-recompute?dry=1"` → JSON รายงาน ไม่มีอะไรเปลี่ยน
- ไม่ใส่ header → 401 · ไม่ตั้ง CRON_SECRET → 503
- ทำสต็อก EID99 เพี้ยนด้วย SQL (กรอง tenant ทุกคำสั่ง · D136) → ยิงแบบไม่ dry → ยอดกลับถูก · มีแถว integration_log ·
  LINE ขึ้นข้อความ (ถ้าตั้งกลุ่มไว้) · ยิงซ้ำวันเดียวกัน → ไม่ส่งซ้ำ · แท็บสต็อกขึ้น "ตรวจล่าสุด"
- 2 ทิศ: สต็อกปกติ → ไม่มี LINE ไม่มีการเขียน `stock_product` (`last_updated` ไม่ขยับ)

---

## 5. เอกสารที่ต้องเติม (DoD)
- `docs/DECISIONS.md` **D225** (เหตุผลเลือกทาง C · จดก่อนซ่อม · สูตรแฝด 3 ที่ · ทำไมไม่ refactor recompute)
- `docs/PROGRESS_LOG.md` แถวเต็ม · `CLAUDE.md` แถวย่อ + แก้บรรทัด mapping `Stock_Product`
  *"pg_cron weekly ยังไม่ได้ติดตั้ง — D99"* → *"Vercel Cron ตรวจ+ซ่อมรายสัปดาห์ (D225)"*
- `docs/GOLIVE_CHECKLIST.md`: แทนบรรทัด 29 "pg_cron recompute stock" ด้วย: ตั้ง `CRON_SECRET` ทุก Vercel project
  (มีแล้วสำหรับ tax-reminder — ตรวจว่ามีจริง) · ลง 0132 ทุก DB · หลังอาทิตย์แรกดู "ตรวจล่าสุด" ในแท็บสต็อก
- `docs/MIGRATION_PLAN.md:649` เติมหมายเหตุชี้ D225 (ไม่เขียนทับของเดิม) · คอมเมนต์ใน 0002:170 ไม่แตะ (migration ที่ลงแล้ว · D95)
- `docs/TESTING.md` ส่วนที่ **168** ตาม 4.4 (ทุกคำสั่งแยกบรรทัด + "ควรเห็นอะไร") + seed/cleanup ใน
  `supabase/seed/` (`seed_stock_drift.sql` ทำเพี้ยนเฉพาะ product `T-*` ของ EID99 · `cleanup` คืนค่าด้วย recompute +
  ลบ `integration_log` action `STOCK_CHECK` ของรอบเทส)

---

## 6. ❓ คำถามที่ต้องให้เจ้าของตัดสิน

- **Q1 — แจ้งเมื่อเจอสต็อกเพี้ยน ส่งไปที่ไหน?**
  (ก) กลุ่ม LINE ของลูกค้าเจ้านั้น (ต่อกิจการตาม D193) ← เสนอ: เขาเป็นคนที่ต้องรู้ว่ายอดในจอเปลี่ยน
  (ข) เจ้าของระบบอย่างเดียว (ยังไม่มีช่อง LINE ระดับแพลตฟอร์ม — ต้องสร้างเพิ่ม = ขยายงาน)
  (ค) ทั้งสอง
- **Q2 — เจอเพี้ยนแล้ว ซ่อมเลย หรือแจ้งอย่างเดียวรอคนกด?**
  เสนอ "ซ่อมเลย + จดค่าเดิม/ค่าใหม่ + แจ้ง" (สต็อกผิดค้างไว้ทั้งสัปดาห์อันตรายกว่า เพราะฝ่ายขายตัดของจากยอดนี้ ·
  ประวัติ `log_product` ไม่ถูกแตะ = ข้อมูลต้นทางไม่หาย) — ถ้าเลือก "แจ้งอย่างเดียว" route จะข้ามขั้นซ่อม
- **Q3 — เอาบรรทัด "ตรวจอัตโนมัติล่าสุด" บนแท็บสต็อก (3.5) ไหม?** เสนอเอา — เป็นทางเดียวที่จะรู้ว่า cron ตาย
  (Vercel Hobby ไม่เมลเตือน) · ไม่เอา = งานเล็กลง แต่ cron ตายเงียบได้
- **Q4 — วัน/เวลา**: อาทิตย์ 03:00 น. ไทย ตามระบบเดิม โอเคไหม (Hobby อาจยิงคลาดได้ในชั่วโมงนั้น)
- **Q5 — tenant ที่ถูกระงับ (D59)**: ตรวจ/ซ่อมด้วยไหม · เสนอ ตรวจ+ซ่อม (ข้อมูลถูกไว้ก่อน) แต่ **ไม่ส่ง LINE**

## 7. นอกขอบเขต (follow-up ที่เห็นระหว่างอ่าน — ไม่ทำในงานนี้)
- ปุ่ม "คำนวณสต็อกใหม่" ในแท็บสต็อกก็**ซ่อมเงียบ**เหมือนกัน — ควรใช้ `fn_stock_drift` บอกก่อน/หลังว่าเปลี่ยนอะไร
  (ต้องเปิดให้ authenticated + ด่าน tenant/cap = definer หรือ invoker ที่อ่านผ่าน RLS — เป็นการออกแบบแยก)
- คลังฝั่งขาย `warehouse_stock` / สต็อกบาร์ ไม่มีตาข่ายแบบนี้ — ถ้าอยากได้ต้องเป็นงานแยก
- `CRON_SECRET` ที่ไม่ได้ตั้งทำให้ cron ทั้งหมด (รวม tax-reminder) ตายเงียบ — ข้อ 3.5 ช่วยเฉพาะงานนี้

## 8. ขั้นตอนลงมือ (หลังได้ "อนุมัติแผน cron")
1. rebase บน main ล่าสุด · ดู 0131 ว่าแตะ `integration_log_cap` ไหม
2. 0132 (สคริปต์ยก `integration_log_cap` + diff) · `fn_stock_drift`
3. `lib/production/stockCheck.ts` + เทส · route · `vercel.json`
4. (ถ้า Q3 = เอา) บรรทัดในแท็บสต็อก
5. เทสอ่านซอร์สสูตรแฝด (พิสูจน์ว่าแดงได้) · `tests/tenant/stock-drift.test.ts`
6. `npm run build` (ไม่ขณะ dev server รัน) · `lint` · `test` · `db:push:all` dry-run → **หยุด รายงานผู้คุม** (ไม่ apply)
7. หลังผู้คุม/เจ้าของลง DB: `db:audit-grants` + `test:tenant` + เทสเบราว์เซอร์ 4.4 → เอกสาร DoD → commit ลงกิ่งนี้ (ไม่ push/merge)

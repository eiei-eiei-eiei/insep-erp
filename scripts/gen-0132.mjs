// scripts/gen-0132.mjs — สร้าง migration 0132 (D224 · ใบกำกับภาษีเต็มรูปในโมดูลบาร์ · แผน docs/plans/BAR_F2_PLAN.md)
//
// ส่วนหัว (ตาราง · RLS · grant · trigger ล็อกแถวบาร์ · RPC ใหม่ 2 ตัว) = scripts/gen/0132-header.sql
// ส่วนท้าย = ยกนิยามล่าสุดของฟังก์ชันเดิมมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85)
//   fn_doc_types · fn_doc_default · fn_doc_nos  → ชนิดเลข bar_tax (ทะเบียนร่วมกับ bar_rcpt)
//   fn_bar_post_day                             → บิลที่มีใบเต็มรูปปกติ ออกจากแถวรวม → แถวของตัวเอง
//   fn_bar_void_sale · fn_bar_edit_sale         → ด่านบิลที่มีใบเต็มรูปปกติ
//   fn_mig_truncate                             → เติม bar_tax_invoice (ก่อน bar_sale/contacts/entities)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำแบบเดิม (D99)
// ★ ตรวจวงเล็บ/ $fn$ ให้สมดุลก่อนเขียน (บทเรียน 0070)
//
// usage: node scripts/gen-0132.mjs   → เขียน supabase/migrations/20261222000132_bar_tax_invoice.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261222000132";
const OUT = path.join(MIG, `${STAMP}_bar_tax_invoice.sql`);
const HEADER = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0132-header.sql"), "utf8").replace(/\r\n/g, "\n");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < STAMP).sort();
  const re = new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+(public\\.)?${name}\\s*\\(`, "ig");
  let last = null;
  for (const f of files) {
    const s = fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n");
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(s))) last = { f, s, idx: m.index };
  }
  if (!last) throw new Error(`ไม่พบฟังก์ชัน ${name}`);
  const after = last.s.slice(last.idx);
  const tag = after.match(/\$([a-z_]*)\$/i)[0];
  const st = after.indexOf(tag);
  const en = after.indexOf(tag, st + tag.length);
  const semi = after.indexOf(";", en);
  return { from: last.f, text: after.slice(0, semi + 1) };
}
function sub(text, find, repl, label) {
  const n = text.split(find).length - 1;
  if (n !== 1) throw new Error(`[${label}] เจอ ${n} ครั้ง (ต้อง 1): ${find.slice(0, 90)}`);
  return text.replace(find, () => repl);
}

// ── เลขชุด bar_tax ───────────────────────────────────────────────────────────
const types = latestDef("fn_doc_types");
const typesNext = sub(types.text, "'bar_bill','bar_rcpt',", "'bar_bill','bar_rcpt','bar_tax',", "fn_doc_types");

const def = latestDef("fn_doc_default");
let defNext = sub(def.text, "'sales_cn','bar_bill','bar_rcpt') then", "'sales_cn','bar_bill','bar_rcpt','bar_tax') then", "fn_doc_default/in");
defNext = sub(
  defNext,
  "when 'bar_bill' then 'B' when 'bar_rcpt' then 'BR' end,",
  "when 'bar_bill' then 'B' when 'bar_rcpt' then 'BR' when 'bar_tax' then 'BT' end,",
  "fn_doc_default/prefix",
);

const nos = latestDef("fn_doc_nos");
const nosNext = sub(
  nos.text,
  "    select rcpt_no from bar_sale where p_type = 'bar_rcpt' and tenant_id = p_tenant and entity_id = p_entity\n",
  "    -- ★ 0132 (D224): ใบกำกับอย่างย่อ (bar_rcpt) กับเต็มรูป (bar_tax) ใช้ทะเบียนเลขร่วมกัน\n" +
    "    --   ผู้ใช้ตั้งตัวนำหน้าซ้ำกันเองก็ไม่ได้เลขชน (ตัวนับข้ามเลขที่ใช้แล้วเสมอ · D100) · รวมใบเต็มรูปที่ยกเลิก (D180)\n" +
    "    select rcpt_no from bar_sale where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity\n" +
    "    union all\n" +
    "    select tax_no from bar_tax_invoice where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity\n",
  "fn_doc_nos",
);

// ── fn_bar_post_day ──────────────────────────────────────────────────────────
const post = latestDef("fn_bar_post_day");
let postNext = sub(
  post.text,
  "  v_acc text;\nbegin\n",
  "  v_acc text;\n" +
    "  -- ★ 0132 (D224) ใบกำกับภาษีเต็มรูป\n" +
    "  v_inv record;\n" +
    "  v_full jsonb := '[]'::jsonb;\n" +
    "begin\n",
  "post_day/declare",
);
postNext = sub(
  postNext,
  "      from bar_sale\n     where tenant_id = v_tenant and entity_id = p_entity\n       and business_date = p_date and status = 'ปกติ'\n     group by 1 order by 1\n",
  "      from bar_sale s\n     where s.tenant_id = v_tenant and s.entity_id = p_entity\n       and s.business_date = p_date and s.status = 'ปกติ'\n" +
    "       -- ★ 0132 (D224): บิลที่มีใบกำกับเต็มรูปปกติ ไม่อยู่ในแถวรวม — ลงเป็นแถวของตัวเองข้างล่าง\n" +
    "       --   🚨 เงื่อนไขเดียวกับ loop แถวเต็มรูปทุกตัวอักษร (บิลอยู่ได้ที่เดียว = VAT ไม่นับซ้ำ · I2)\n" +
    "       and not exists (select 1 from bar_tax_invoice t\n" +
    "                        where t.tenant_id = s.tenant_id and t.entity_id = s.entity_id\n" +
    "                          and t.sale_no = s.sale_no and t.status = 'ปกติ')\n" +
    "     group by 1 order by 1\n",
  "post_day/aggregate",
);
postNext = sub(
  postNext,
  "  insert into bar_post(tenant_id, entity_id, post_date, tx_ids, totals, posted_by)\n",
  `  -- ★ 0132 (D224): 1 แถว/ใบกำกับภาษีเต็มรูป — ผูกคู่ค้า (ภพ.30 อ่านเลขภาษี/สาขาผู้ซื้อ) + เลขใบ
  --   ยอด/VAT = ค่าที่แช่ไว้บนใบ (I4: ใบที่พิมพ์ = แถวในบัญชี) · บัญชีรับเงินตามวิธีรับเงินของบิล (กติกา D116 เดิม)
  --   ถอนบัญชี (fn_bar_unpost_day) ยกเลิกครบทุกแถวด้วยกลไกเดิม — ตาม tx_ids
  for v_inv in
    select t.tax_no, t.sale_no, t.issue_date, t.contact_id, t.buyer_name, t.gross, t.base, t.vat,
           s.grand_total, coalesce(nullif(trim(s.method), ''), 'ไม่ระบุ') as m
      from bar_sale s
      join bar_tax_invoice t on t.tenant_id = s.tenant_id and t.entity_id = s.entity_id
                            and t.sale_no = s.sale_no and t.status = 'ปกติ'
     where s.tenant_id = v_tenant and s.entity_id = p_entity
       and s.business_date = p_date and s.status = 'ปกติ'
     order by t.tax_no
  loop
    -- ยอดบิลถูกล็อกตั้งแต่ปิดบิล (มี rcpt_no) — ไม่ตรง = ข้อมูลเพี้ยน ห้ามลงยอดที่ไม่รู้ว่าถูกตัวไหน
    if v_inv.gross <> v_inv.grand_total then
      raise exception 'ใบกำกับภาษี % ยอด % ไม่ตรงกับบิล % (%) — ยกเลิกใบแล้วออกใหม่ก่อนลงบัญชี',
        v_inv.tax_no, v_inv.gross, v_inv.sale_no, v_inv.grand_total;
    end if;
    v_acc := case when v_inv.m = 'เงินสด' and v_cash is not null then v_cash else p_account end;
    v_tx := 'TR-' || to_char(p_date, 'YYYYMMDD') || '-' ||
            lpad(next_serial('TR-' || to_char(p_date, 'YYYYMMDD'))::text, 4, '0');

    insert into transactions(tenant_id, tx_id, transaction_date, type, account_name, category,
                             description, contact_id, contact_name,
                             base_amount, amount_after_discount, vat_amount, net_amount,
                             tax_invoice_no, tax_invoice_date, entity_id, source)
    values (v_tenant, v_tx, p_date, 'รายรับ', v_acc, p_category,
            'ยอดขายบาร์ ' || to_char(p_date, 'DD/MM/YYYY') || ' · ' || v_inv.m ||
            ' · ใบกำกับภาษีเต็มรูป ' || v_inv.tax_no || ' (บิล ' || v_inv.sale_no || ')',
            v_inv.contact_id, v_inv.buyer_name,
            v_inv.base, v_inv.base, v_inv.vat, v_inv.gross,
            v_inv.tax_no, v_inv.issue_date, p_entity, 'bar');

    v_ids := v_ids || v_tx;
    v_full := v_full || jsonb_build_array(jsonb_build_object(
                'tax_no', v_inv.tax_no, 'sale_no', v_inv.sale_no, 'tx_id', v_tx, 'method', v_inv.m,
                'account', v_acc, 'gross', v_inv.gross, 'base', v_inv.base, 'vat', v_inv.vat));
    v_sum := v_sum + v_inv.gross;
  end loop;
  -- คีย์ "full" แยกจากคีย์ตามวิธีรับเงิน (ของเดิมไม่ขยับ) · ไม่มีใบ = ไม่มีคีย์ (bar_post เดิมหน้าตาเดิมทุกตัวอักษร)
  if jsonb_array_length(v_full) > 0 then
    v_totals := v_totals || jsonb_build_object('full', v_full);
  end if;

  insert into bar_post(tenant_id, entity_id, post_date, tx_ids, totals, posted_by)
`,
  "post_day/full",
);

// ── fn_bar_void_sale ─────────────────────────────────────────────────────────
const voidSale = latestDef("fn_bar_void_sale");
const voidSaleNext = sub(
  voidSale.text,
  "  -- คืนสต็อก — D127",
  `  -- ★ 0132 (D224): บิลที่มีใบกำกับภาษีเต็มรูปปกติ (อยู่ในมือลูกค้าแล้ว) ต้องยกเลิกใบก่อน
  if exists (select 1 from bar_tax_invoice
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิล % มีใบกำกับภาษีเต็มรูปเลขที่ % — ยกเลิกใบกำกับภาษีก่อนแล้วจึงยกเลิกบิล',
      p_sale_no,
      (select tax_no from bar_tax_invoice
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = p_sale_no and status = 'ปกติ');
  end if;

  -- คืนสต็อก — D127`,
  "fn_bar_void_sale",
);

// ── fn_bar_edit_sale ─────────────────────────────────────────────────────────
const editSale = latestDef("fn_bar_edit_sale");
const editSaleNext = sub(
  editSale.text,
  "  if exists (select 1 from bar_post\n              where tenant_id = v_tenant and entity_id = p_entity\n                and post_date = v_sale.business_date and status = 'ปกติ') then\n",
  `  -- ★ 0132 (D224): วันที่บนใบกำกับภาษีเต็มรูป = วันขาย — ย้ายวันขายแล้วใบที่อยู่ในมือลูกค้าจะผิดเดือนเงียบ ๆ
  --   (เปลี่ยนวิธีรับเงินได้ตามเดิม — ไม่มีบนใบ)
  if p_business_date <> v_sale.business_date and exists (
    select 1 from bar_tax_invoice
     where tenant_id = v_tenant and entity_id = p_entity
       and sale_no = p_sale_no and status = 'ปกติ') then
    raise exception 'บิล % มีใบกำกับภาษีเต็มรูปแล้ว — ย้ายวันขายไม่ได้ (ยกเลิกใบกำกับภาษีก่อน แล้วย้ายวัน แล้วออกใบใหม่)', p_sale_no;
  end if;

  if exists (select 1 from bar_post
              where tenant_id = v_tenant and entity_id = p_entity
                and post_date = v_sale.business_date and status = 'ปกติ') then
`,
  "fn_bar_edit_sale",
);

// ── fn_mig_truncate ──────────────────────────────────────────────────────────
const trunc = latestDef("fn_mig_truncate");
const truncNext = sub(
  trunc.text,
  "    'bar_sale_item','bar_sale','bar_post','bar_move','bar_receive',\n",
  "    -- ★ 0132 (D224) — ใบกำกับเต็มรูปมี FK ไป bar_sale + contacts + entities → ต้องมาก่อนทั้งสาม\n" +
    "    'bar_sale_item','bar_tax_invoice','bar_sale','bar_post','bar_move','bar_receive',\n",
  "fn_mig_truncate",
);

// ── ตรวจความสมดุลก่อนเขียน (บทเรียน 0070) ─────────────────────────────────────
function check(label, text) {
  const code = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const open = (code.match(/\(/g) || []).length;
  const close = (code.match(/\)/g) || []).length;
  if (open !== close) throw new Error(`[${label}] วงเล็บไม่สมดุล ( ${open} ) ${close}`);
  const tags = text.match(/\$[a-z_]*\$/gi) || [];
  if (tags.length % 2) throw new Error(`[${label}] dollar-quote ไม่ครบคู่`);
}
const parts = [
  ["header", HEADER],
  ["fn_doc_types", typesNext],
  ["fn_doc_default", defNext],
  ["fn_doc_nos", nosNext],
  ["fn_bar_post_day", postNext],
  ["fn_bar_void_sale", voidSaleNext],
  ["fn_bar_edit_sale", editSaleNext],
  ["fn_mig_truncate", truncNext],
];
for (const [l, t] of parts) check(l, t);

const sql = `${HEADER}
-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0132)
--   fn_doc_types   ← ${types.from}
--   fn_doc_default ← ${def.from}
--   fn_doc_nos     ← ${nos.from}
--   fn_bar_post_day  ← ${post.from}
--   fn_bar_void_sale ← ${voidSale.from}
--   fn_bar_edit_sale ← ${editSale.from}
--   fn_mig_truncate  ← ${trunc.from}
-- ============================================================================

-- ── 5. เลขชุด bar_tax ─────────────────────────────────────────────────────────
${typesNext}

${defNext}

${nosNext}

-- ── 6. ลงบัญชีรายวัน — แยกบิลที่มีใบเต็มรูปออกเป็นแถวของตัวเอง ────────────────────
${postNext}
revoke execute on function fn_bar_post_day(text, date, text, text) from public, anon;
grant execute on function fn_bar_post_day(text, date, text, text) to authenticated;

-- ── 7. ด่านบนฟังก์ชันบาร์เดิม ────────────────────────────────────────────────────
${voidSaleNext}
revoke execute on function fn_bar_void_sale(text, text, text) from public, anon;
grant execute on function fn_bar_void_sale(text, text, text) to authenticated;

${editSaleNext}
revoke execute on function fn_bar_edit_sale(text, text, date, text) from public, anon;
grant execute on function fn_bar_edit_sale(text, text, date, text) to authenticated;

-- ── 8. ลบข้อมูลลูกค้าทั้งเจ้า (restore:tenant · เก็บกวาด test:tenant) ─────────────────
${truncNext}
-- 🚨 D99: นิยามใหม่ → revoke ซ้ำ (revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;
grant execute on function fn_mig_truncate(uuid) to service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)}`);
for (const [l, t] of parts.slice(1)) console.log(`  ${l}: ${t.split("\n").length} บรรทัด`);

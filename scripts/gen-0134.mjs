// scripts/gen-0134.mjs — สร้าง migration 0134 (D228 · ใบลดหนี้/เปลี่ยนใบกำกับเต็มรูปบาร์ · แผน docs/plans/BAR_CN_PLAN.md)
//
// ส่วนหัว (ตาราง · RLS · grant · bar_move reason · RPC ใหม่ 3 ตัว) = scripts/gen/0134-header.sql
// ส่วนท้าย = ยกนิยามล่าสุดของฟังก์ชันเดิมมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85)
//   fn_bar_unpost_day                     → ★ ส่วน ค: เดือนที่ยื่น ภพ.30 แล้วถอนไม่ได้ (บั๊กจริงบน main)
//   fn_doc_types · fn_doc_default · fn_doc_nos → ชนิดเลข bar_cn (ทะเบียนร่วม bar_rcpt/bar_tax)
//   fn_bar_void_sale · fn_bar_edit_sale · fn_bar_void_tax_invoice → ด่านใบลดหนี้ปกติบนบิล
//   fn_mig_truncate                       → เติม bar_credit_note (ก่อน bar_tax_invoice/contacts/entities)
// 🚨 ไม่แตะ trg_bar_tx_guard (งาน 0135 ล็อก source อื่นทำคู่ขนาน)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำ (D99)
// ★ ตรวจวงเล็บ/ $fn$ ให้สมดุล + ตัวแปรไม่ประกาศซ้ำ ก่อนเขียน (บทเรียน 0070 · D159)
//
// usage: node scripts/gen-0134.mjs   → เขียน supabase/migrations/20261223000134_bar_credit_note.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261223000134";
const OUT = path.join(MIG, `${STAMP}_bar_credit_note.sql`);
const HEADER = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0134-header.sql"), "utf8").replace(/\r\n/g, "\n");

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

const CN_LOCK = (saleExpr, extraCond = "") => `  -- ★ 0134 (D228): บิลที่มีใบลดหนี้ปกติ — คืนสต็อก/ภาษีซ้ำ (ฝาแฝด cnLiveLockText ใน lib/bar/creditNote.ts)
  if ${extraCond}exists (select 1 from bar_credit_note
              where tenant_id = v_tenant and entity_id = p_entity
                and sale_no = ${saleExpr} and status = 'ปกติ') then
    raise exception 'บิลนี้มีใบลดหนี้เลขที่ % — ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน',
      (select string_agg(cn_no, ', ' order by cn_no) from bar_credit_note
        where tenant_id = v_tenant and entity_id = p_entity and sale_no = ${saleExpr} and status = 'ปกติ');
  end if;

`;

// ── ส่วน ค: fn_bar_unpost_day ────────────────────────────────────────────────
const UNPOST_TAIL =
  "ยื่นแล้ว — ถอนการลงบัญชีไม่ได้ (ภาษีขายของงวดที่ยื่นไปแล้วจะหายย้อนหลัง) · " +
  "ยอดลด ให้ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้เปลี่ยนใบกำกับภาษี (แท็บประวัติ) · " +
  "ถ้าต้องแก้วันนั้นจริง ให้ถอนการบันทึกยื่นที่การ์ด ยื่นและชำระภาษี ฝั่งบัญชีก่อน";
const CN_UNPOST_TAIL = "— ถอนการลงบัญชีไม่ได้ (ใบลดหนี้จะค้างในบัญชีโดยไม่มีใบกำกับภาษีเดิม) · ต้องยกเลิกใบลดหนี้ก่อน";
const unpost = latestDef("fn_bar_unpost_day");
const unpostNext = sub(
  unpost.text,
  "  if not found then\n    raise exception 'วันที่ % ยังไม่ได้ลงบัญชี ไม่มีอะไรให้ถอน', to_char(p_date, 'DD/MM/YYYY');\n  end if;\n",
  "  if not found then\n    raise exception 'วันที่ % ยังไม่ได้ลงบัญชี ไม่มีอะไรให้ถอน', to_char(p_date, 'DD/MM/YYYY');\n  end if;\n\n" +
    "  -- ★ 0134 (D228 ส่วน ค): เดือนที่ยื่น ภพ.30 แล้ว ถอนไม่ได้\n" +
    "  --   🔴 เดิมถอนได้ → แถวรายรับของวันนั้นเป็น 'ยกเลิก' = ภาษีขายของงวดที่ยื่นไปแล้วหายย้อนหลังเงียบ ๆ (แบบ D159 ฝั่งขาย)\n" +
    "  --   ทางหนีเดิมยังอยู่: ถอนการบันทึกยื่น (reopened_at) ที่การ์ด ยื่นและชำระภาษี · ฝาแฝด unpostBlockReason (lib/bar/creditNote.ts)\n" +
    "  if exists (select 1 from tax_filings f\n" +
    "              where f.tenant_id = v_tenant and f.entity_id = p_entity and f.kind = 'vat'\n" +
    "                and f.period = to_char(p_date, 'YYYY-MM') and f.reopened_at is null) then\n" +
    `    raise exception 'ภพ.30 เดือน % ${UNPOST_TAIL}', to_char(p_date, 'MM/YYYY');\n` +
    "  end if;\n" +
    "  -- ★ 0134 (D228): ใบเต็มรูปของวันนั้นมีใบลดหนี้ปกติ = ถอนไม่ได้ (แถวใบเดิมถูกยกเลิก แต่แถวลดหนี้ค้าง = VAT ติดลบไม่มีต้นทาง)\n" +
    "  --   ฝาแฝด cnUnpostLockText (lib/bar/creditNote.ts)\n" +
    "  if exists (select 1 from bar_credit_note c\n" +
    "              join bar_tax_invoice i on i.tenant_id = c.tenant_id and i.entity_id = c.entity_id and i.tax_no = c.tax_no\n" +
    "             where c.tenant_id = v_tenant and c.entity_id = p_entity and i.issue_date = p_date and c.status = 'ปกติ') then\n" +
    `    raise exception 'ยอดวันที่ % มีใบลดหนี้เลขที่ % ${CN_UNPOST_TAIL}', to_char(p_date, 'DD/MM/YYYY'),\n` +
    "      (select string_agg(c.cn_no, ', ' order by c.cn_no) from bar_credit_note c\n" +
    "         join bar_tax_invoice i on i.tenant_id = c.tenant_id and i.entity_id = c.entity_id and i.tax_no = c.tax_no\n" +
    "        where c.tenant_id = v_tenant and c.entity_id = p_entity and i.issue_date = p_date and c.status = 'ปกติ');\n" +
    "  end if;\n",
  "fn_bar_unpost_day",
);

// ── เลขชุด bar_cn ────────────────────────────────────────────────────────────
const types = latestDef("fn_doc_types");
const typesNext = sub(types.text, "'bar_bill','bar_rcpt','bar_tax',", "'bar_bill','bar_rcpt','bar_tax','bar_cn',", "fn_doc_types");

const def = latestDef("fn_doc_default");
let defNext = sub(def.text, "'bar_bill','bar_rcpt','bar_tax') then", "'bar_bill','bar_rcpt','bar_tax','bar_cn') then", "fn_doc_default/in");
defNext = sub(
  defNext,
  "when 'bar_tax' then 'BT' end,",
  "when 'bar_tax' then 'BT' when 'bar_cn' then 'BCN' end,",
  "fn_doc_default/prefix",
);

const nos = latestDef("fn_doc_nos");
let nosNext = sub(
  nos.text,
  "    select rcpt_no from bar_sale where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity\n",
  "    -- ★ 0134 (D228): ใบลดหนี้บาร์ (bar_cn) อยู่ทะเบียนเลขเดียวกับใบกำกับอย่างย่อ/เต็มรูป · รวมใบที่ยกเลิก (D180)\n" +
    "    select rcpt_no from bar_sale where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity\n",
  "fn_doc_nos/rcpt",
);
nosNext = sub(
  nosNext,
  "    select tax_no from bar_tax_invoice where p_type in ('bar_rcpt', 'bar_tax') and tenant_id = p_tenant and entity_id = p_entity\n",
  "    select tax_no from bar_tax_invoice where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity\n" +
    "    union all\n" +
    "    select cn_no from bar_credit_note where p_type in ('bar_rcpt', 'bar_tax', 'bar_cn') and tenant_id = p_tenant and entity_id = p_entity\n",
  "fn_doc_nos/tax",
);

// ── ด่านใบลดหนี้ปกติบนบิล ─────────────────────────────────────────────────────
const voidSale = latestDef("fn_bar_void_sale");
const voidSaleNext = sub(
  voidSale.text,
  "  -- ★ 0132 (D224): บิลที่มีใบกำกับภาษีเต็มรูปปกติ (อยู่ในมือลูกค้าแล้ว) ต้องยกเลิกใบก่อน\n",
  CN_LOCK("p_sale_no") + "  -- ★ 0132 (D224): บิลที่มีใบกำกับภาษีเต็มรูปปกติ (อยู่ในมือลูกค้าแล้ว) ต้องยกเลิกใบก่อน\n",
  "fn_bar_void_sale",
);

const editSale = latestDef("fn_bar_edit_sale");
const editSaleNext = sub(
  editSale.text,
  "  -- ★ 0132 (D224): วันที่บนใบกำกับภาษีเต็มรูป = วันขาย",
  CN_LOCK("p_sale_no", "p_business_date <> v_sale.business_date and ") + "  -- ★ 0132 (D224): วันที่บนใบกำกับภาษีเต็มรูป = วันขาย",
  "fn_bar_edit_sale",
);

const voidInv = latestDef("fn_bar_void_tax_invoice");
const voidInvNext = sub(
  voidInv.text,
  "  -- 🚨 วันที่ลงบัญชีแล้ว = ห้าม",
  CN_LOCK("v_inv.sale_no") + "  -- 🚨 วันที่ลงบัญชีแล้ว = ห้าม",
  "fn_bar_void_tax_invoice",
);

// ── fn_mig_truncate ──────────────────────────────────────────────────────────
const trunc = latestDef("fn_mig_truncate");
const truncNext = sub(
  trunc.text,
  "    'bar_sale_item','bar_tax_invoice','bar_sale',",
  "    -- ★ 0134 (D228) — ใบลดหนี้มี FK ไป bar_tax_invoice + contacts + entities → ต้องมาก่อนทั้งสาม\n" +
    "    'bar_sale_item','bar_credit_note','bar_tax_invoice','bar_sale',",
  "fn_mig_truncate",
);

// ── ตรวจก่อนเขียน (บทเรียน 0070 · D159) ───────────────────────────────────────
function check(label, text) {
  const code = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const open = (code.match(/\(/g) || []).length;
  const close = (code.match(/\)/g) || []).length;
  if (open !== close) throw new Error(`[${label}] วงเล็บไม่สมดุล ( ${open} ) ${close}`);
  const tags = text.match(/\$[a-z_]*\$/gi) || [];
  if (tags.length % 2) throw new Error(`[${label}] dollar-quote ไม่ครบคู่`);
}
// ตัวแปรประกาศซ้ำใน declare ของฟังก์ชันเดียวกัน (plpgsql ล้มตอนลง — เทส TS มองไม่เห็น · D159)
function checkDeclares(label, text) {
  const re = /create or replace function [\s\S]*?\bdeclare\b([\s\S]*?)\nbegin\n/g;
  let m;
  while ((m = re.exec(text))) {
    const names = m[1]
      .replace(/--[^\n]*/g, "")
      .split(";")
      .map((l) => l.trim().split(/\s+/)[0])
      .filter(Boolean)
      .flatMap((n) => n.split(","));
    const seen = new Set();
    for (const n of names) {
      const k = n.toLowerCase();
      if (seen.has(k)) throw new Error(`[${label}] ตัวแปร ${n} ประกาศซ้ำ`);
      seen.add(k);
    }
  }
}
const parts = [
  ["header", HEADER],
  ["fn_bar_unpost_day", unpostNext],
  ["fn_doc_types", typesNext],
  ["fn_doc_default", defNext],
  ["fn_doc_nos", nosNext],
  ["fn_bar_void_sale", voidSaleNext],
  ["fn_bar_edit_sale", editSaleNext],
  ["fn_bar_void_tax_invoice", voidInvNext],
  ["fn_mig_truncate", truncNext],
];
for (const [l, t] of parts) {
  check(l, t);
  checkDeclares(l, t);
}

const sql = `${HEADER}
-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0134)
--   fn_bar_unpost_day       ← ${unpost.from}
--   fn_doc_types            ← ${types.from}
--   fn_doc_default          ← ${def.from}
--   fn_doc_nos              ← ${nos.from}
--   fn_bar_void_sale        ← ${voidSale.from}
--   fn_bar_edit_sale        ← ${editSale.from}
--   fn_bar_void_tax_invoice ← ${voidInv.from}
--   fn_mig_truncate         ← ${trunc.from}
-- ============================================================================

-- ── 6. ส่วน ค — ถอนการลงบัญชีในเดือนที่ยื่น ภพ.30 แล้ว ─────────────────────────────
${unpostNext}
revoke execute on function fn_bar_unpost_day(text, date) from public, anon;
grant execute on function fn_bar_unpost_day(text, date) to authenticated;

-- ── 7. เลขชุด bar_cn ──────────────────────────────────────────────────────────
${typesNext}

${defNext}

${nosNext}

-- ── 8. ด่านใบลดหนี้ปกติบนฟังก์ชันบาร์เดิม ─────────────────────────────────────────
${voidSaleNext}
revoke execute on function fn_bar_void_sale(text, text, text) from public, anon;
grant execute on function fn_bar_void_sale(text, text, text) to authenticated;

${editSaleNext}
revoke execute on function fn_bar_edit_sale(text, text, date, text) from public, anon;
grant execute on function fn_bar_edit_sale(text, text, date, text) to authenticated;

${voidInvNext}
revoke execute on function fn_bar_void_tax_invoice(text, text, text) from public, anon, authenticated;
grant execute on function fn_bar_void_tax_invoice(text, text, text) to authenticated;

-- ── 9. ลบข้อมูลลูกค้าทั้งเจ้า (restore:tenant · เก็บกวาด test:tenant) ─────────────────
${truncNext}
-- 🚨 D99: นิยามใหม่ → revoke ซ้ำ (revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;
grant execute on function fn_mig_truncate(uuid) to service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)}`);
for (const [l, t] of parts.slice(1)) console.log(`  ${l}: ${t.split("\n").length} บรรทัด`);

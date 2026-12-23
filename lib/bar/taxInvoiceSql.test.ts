/**
 * D224 — ฝาแฝด TS ↔ SQL ของใบกำกับภาษีเต็มรูป (ชั้นอ่านไฟล์ · ชั้นที่พิสูจน์จริงคือ tests/tenant/bar-tax-invoice.test.ts)
 *
 * ทำไมต้องอ่าน SQL: กติกาผู้ซื้อ/สูตร VAT/เงื่อนไขกันนับซ้ำ อยู่ 2 ฝั่ง (จอ = lib/bar/taxInvoice.ts ·
 * ตัวจริง = migration 0132) แก้ข้างเดียวแล้ว build/lint/test ผ่านหมด — จอบอก "ครบ" แต่ DB ปฏิเสธ
 * หรือแย่กว่า: บิลอยู่ทั้งในแถวรวมและแถวเต็มรูป = ภาษีขายเกิน (D79)
 * 🪤 ตรวจโค้ดจริงที่ตัดคอมเมนต์แล้ว ไม่ใช่คำในคอมเมนต์ (D92/D95)
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { BRANCH_HQ, BRANCH_NO_PATTERN, TAX_ID_PATTERN, buyerError, postedDayText } from "./taxInvoice";

const DIR = path.resolve(__dirname, "../../supabase/migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const read = (f: string) => readFileSync(path.join(DIR, f), "utf8").replace(/\r\n/g, "\n");
const noComments = (s: string) => s.replace(/--[^\n]*/g, " ");

function latestDef(fn: string): string {
  const re = new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+${fn}\\s*\\(`, "i");
  const f = [...files].reverse().find((x) => re.test(noComments(read(x))));
  expect(f, `ไม่พบนิยามของ ${fn}`).toBeTruthy();
  const s = noComments(read(f!));
  const head = s.search(re);
  const tag = s.slice(head).match(/as\s+(\$[a-z]*\$)/i)![1];
  const open = s.indexOf(tag, head);
  return s.slice(head, s.indexOf(tag, open + tag.length) + tag.length);
}
const MIG = noComments(read(files.find((f) => f.includes("000132_bar_tax_invoice"))!));
const tableDdl = MIG.slice(MIG.indexOf("create table bar_tax_invoice"), MIG.indexOf("create unique index bar_tax_invoice_live"));

describe("กติกาผู้ซื้อ (Q1/Q4) — จอ ↔ RPC ↔ CHECK", () => {
  const issue = latestDef("fn_bar_issue_tax_invoice");

  it("regex เลขภาษี/สาขา ตรงกันทั้ง 3 ชั้น", () => {
    for (const body of [issue, tableDdl]) {
      expect(body).toContain(`'${TAX_ID_PATTERN}'`);
      expect(body).toContain(`'${BRANCH_NO_PATTERN}'`);
      expect(body).toContain(`'${BRANCH_HQ}'`);
    }
  });

  it("ข้อความ error ของ RPC = ข้อความบนจอ (buyerError) ทุกข้อ", () => {
    const base = { name: "ก", address: "ข", taxId: "0105558123456", branch: "" };
    for (const bad of [
      { ...base, name: "" },
      { ...base, address: "" },
      { ...base, taxId: "1" },
      { ...base, branch: "x" },
    ]) {
      expect(issue).toContain(`'${buyerError(bad)}'`);
    }
  });

  it("ตัดขีด/ช่องว่างก่อนตรวจ (normalizeTaxId) · ไม่มี checksum", () => {
    expect(issue).toMatch(/regexp_replace\(coalesce\(p_buyer->>'tax_id', ''\), '\[\[:space:\]-\]', '', 'g'\)/);
    expect(issue).not.toMatch(/checksum|mod\s*\(/i);
  });

  it("ด่านวันลงบัญชีแล้ว ใช้ประโยคเดียวกับจอ (postedDayText)", () => {
    const tail = postedDayText("2026-12-20", "ออกใบกำกับภาษีเต็มรูป").replace(/^ยอดวันที่ 20\/12\/2026/, "");
    expect(issue).toContain(tail);
    const voidTail = postedDayText("2026-12-20", "ยกเลิกใบกำกับภาษีเต็มรูป").replace(/^ยอดวันที่ 20\/12\/2026/, "");
    expect(latestDef("fn_bar_void_tax_invoice")).toContain(voidTail);
  });

  it("Q3 วันที่ใบ = วันขาย · เลขออกลงวันขาย", () => {
    expect(issue).toMatch(/fn_next_doc_no\('bar_tax', p_entity, v_sale\.business_date\)/);
  });

  it("Q8 สิทธิ์: ออก = bar.write · ยกเลิก = bar.config", () => {
    expect(issue).toMatch(/bar_guard\(p_entity, 'bar\.write'\)/);
    expect(latestDef("fn_bar_void_tax_invoice")).toMatch(/bar_guard\(p_entity, 'bar\.config'\)/);
  });
});

describe("🚨 VAT ไม่นับซ้ำ — fn_bar_post_day (I2/I4)", () => {
  const post = latestDef("fn_bar_post_day");
  const live = /t\.tenant_id = s\.tenant_id and t\.entity_id = s\.entity_id\s+and t\.sale_no = s\.sale_no and t\.status = 'ปกติ'/g;

  it("แถวรวมกันบิลที่มีใบเต็มรูปปกติออก (not exists) · แถวเต็มรูปเอาบิลชุดเดียวกัน (join) — เงื่อนไขเดียวกันเป๊ะ", () => {
    expect(post.match(live)?.length).toBe(2);
    expect(post).toMatch(/and not exists \(select 1 from bar_tax_invoice t/);
    expect(post).toMatch(/join bar_tax_invoice t on t\.tenant_id = s\.tenant_id/);
  });

  it("ยอด/VAT ของแถวเต็มรูป = ค่าที่แช่บนใบ (ไม่คิดใหม่)", () => {
    expect(post).toMatch(/v_inv\.base, v_inv\.base, v_inv\.vat, v_inv\.gross,/);
    expect(post).toMatch(/v_inv\.contact_id, v_inv\.buyer_name/);
  });

  it("B11 สูตรเดียวกันทั้ง RPC ออกใบ และแถวรวม: round(x*7/107,2) แล้ว base = ยอด − VAT", () => {
    expect(latestDef("fn_bar_issue_tax_invoice")).toMatch(/round\(v_sale\.grand_total \* 7 \/ 107, 2\)/);
    expect(latestDef("fn_bar_issue_tax_invoice")).toMatch(/round\(v_sale\.grand_total - v_vat, 2\)/);
    expect(post).toMatch(/round\(v_rec\.total \* 7 \/ 107, 2\)/);
  });

  it("ทุกแถวเข้า tx_ids (ถอนบัญชียกเลิกครบด้วยกลไกเดิม)", () => {
    expect(post.match(/v_ids := v_ids \|\| v_tx;/g)?.length).toBe(2);
  });
});

describe("ด่านบนฟังก์ชันบาร์เดิม + ทะเบียนเลข", () => {
  it("ยกเลิกบิลที่มีใบเต็มรูปปกติไม่ได้", () => {
    expect(latestDef("fn_bar_void_sale")).toMatch(/from bar_tax_invoice[\s\S]*status = 'ปกติ'\) then\s+raise exception 'บิล % มีใบกำกับภาษีเต็มรูป/);
  });
  it("ย้ายวันขายของบิลที่มีใบเต็มรูปปกติไม่ได้ (เปลี่ยนวิธีรับเงินได้)", () => {
    expect(latestDef("fn_bar_edit_sale")).toMatch(/p_business_date <> v_sale\.business_date and exists \(\s*select 1 from bar_tax_invoice/);
  });
  it("bar_rcpt กับ bar_tax ใช้ทะเบียนเลขร่วมกัน", () => {
    const nos = latestDef("fn_doc_nos");
    expect(nos).toMatch(/select rcpt_no from bar_sale where p_type in \('bar_rcpt', 'bar_tax'(, 'bar_cn')?\)/);
    expect(nos).toMatch(/select tax_no from bar_tax_invoice where p_type in \('bar_rcpt', 'bar_tax'(, 'bar_cn')?\)/);
  });
  it("fn_mig_truncate ลบ bar_tax_invoice ก่อน bar_sale (FK)", () => {
    const t = latestDef("fn_mig_truncate");
    expect(t.indexOf("'bar_tax_invoice'")).toBeGreaterThan(0);
    expect(t.indexOf("'bar_tax_invoice'")).toBeLessThan(t.indexOf("'bar_sale'"));
    expect(t.indexOf("'bar_tax_invoice'")).toBeLessThan(t.indexOf("'contacts'"));
  });
});

describe("Q11 ทาง ก — ล็อกแถว source='bar' จากฝั่งบัญชี", () => {
  const trg = latestDef("trg_bar_tx_guard");

  it("ยกเว้นเฉพาะ role ที่ไม่ใช่ผู้ใช้ (definer ของบาร์ · fn_mig_truncate · service_role)", () => {
    expect(trg).toMatch(/if current_user not in \('authenticated', 'anon'\) then\s+return coalesce\(new, old\);/);
  });

  it("ช่องเงิน/ภาษี/สถานะ/วันที่ อยู่ในรายการที่ล็อกครบ · หมวด/รายละเอียด/บัญชี ไม่ล็อก", () => {
    for (const c of [
      "status", "transaction_date", "type", "entity_id", "contact_id", "contact_name",
      "base_amount", "discount", "amount_after_discount", "vat_amount",
      "wht_rate", "wht_amount", "wht_base", "net_amount",
      "tax_invoice_no", "tax_invoice_date", "ap_ar_status", "source",
    ]) {
      expect(trg, c).toContain(`new.${c}`);
      expect(trg, c).toContain(`old.${c}`);
    }
    for (const c of ["category", "description", "account_name"]) expect(trg, c).not.toContain(`new.${c}`);
  });

  it("trigger ผูกเฉพาะแถวบาร์ · ไม่ใช่ security definer", () => {
    expect(MIG).toMatch(/create trigger trg_bar_tx_guard before update or delete on transactions\s+for each row when \(old\.source = 'bar'\)/);
    expect(trg).not.toMatch(/security definer/i);
  });
});

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildWht50Pdf, type Wht50Doc } from "./wht50";

/**
 * D251 — เติมลงแบบจริง (docs/form/approve_wh3_081156.pdf) แล้วอ่านกลับว่าตัวหนังสือไปอยู่แถวไหน
 * แอปเดิมเอายอดข้อ 6 ไปลงแถวรวม และข้อ 1-5 ไม่มียอดรวม — เจ้าของให้แก้ทั้งสองอย่าง
 */
const tpl = new Uint8Array(readFileSync("docs/form/approve_wh3_081156.pdf"));
const font = new Uint8Array(readFileSync("docs/form/THSARABUNNEW.TTF"));
const DATE = { 1: "date1", 2: "date2", 3: "date3", 4: "date4", 5: "date14.0", 6: "date14.1" } as const;
const PAY = { 1: "pay1.0", 2: "pay1.1", 3: "pay1.2", 4: "pay1.3", 5: "pay1.13.0", 6: "pay1.13.1" } as const;
type Seq = keyof typeof DATE;
const SEQS = [1, 2, 3, 4, 5, 6] as const;

const doc = (seq: number): Wht50Doc => ({
  docNo: "7001", entInfo: { name: "ผู้จ่ายทดสอบ", address: "ที่อยู่", taxId: "1234567890123" },
  payeeName: "ผู้รับทดสอบ", payeeAddress: "ที่อยู่", payeeTaxId: "3210987654321", pndType: "ภ.ง.ด.3", seq,
  dateText: "15/12/2569", amount: 4321.75, whtAmount: 129.65, otherDesc: "ค่าขนส่ง", bahtText: "หนึ่งร้อยยี่สิบเก้าบาทหกสิบห้าสตางค์", issueDateISO: "2026-12-20",
});
/** บาท กับ สตางค์ วาดแยกกัน — ตัวอ่านต่อให้เป็นคำเดียวบ้าง แยกบ้าง (ตามช่องไฟ) */
const MONEY = /^(4,321|75|129|65|4,321 75|129 65)$/;
type Word = { s: string; x: number; y: number };
async function words(seq: number): Promise<Word[]> {
  const bytes = await buildWht50Pdf([doc(seq)], tpl.slice(), font.slice());
  const page = await (await getDocument({ data: bytes, useSystemFonts: false, verbosity: 0 }).promise).getPage(1);
  return (await page.getTextContent()).items.flatMap((i) => ("str" in i && i.str.trim() ? [{ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }] : []));
}

describe("50ทวิ — แถวเงินได้ + แถวรวม (D251)", () => {
  const box: Record<string, { lo: number; hi: number }> = {};
  const out = {} as Record<Seq, Word[]>;
  beforeAll(async () => {
    const form = (await PDFDocument.load(tpl)).getForm();
    for (const n of [...Object.values(DATE), ...Object.values(PAY), "pay1.14"]) {
      const r = form.getTextField(n).acroField.getWidgets()[0].getRectangle();
      box[n] = { lo: r.y - 1, hi: r.y + r.height + 1 };
    }
    for (const q of SEQS) out[q] = await words(q);
  }, 60_000);
  const inRow = (w: Word, field: string) => w.y >= box[field].lo && w.y <= box[field].hi;
  const find = (q: Seq, s: string) => out[q].filter((w) => w.s === s);

  it.each(SEQS)("ข้อ %i: ยอดกับภาษีขึ้น 2 ที่เท่านั้น = แถวของข้อนั้น + แถวรวม", (q) => {
    const money = out[q].filter((w) => MONEY.test(w.s)).sort((a, b) => a.x - b.x);
    const own = money.filter((w) => inRow(w, PAY[q])), total = money.filter((w) => inRow(w, "pay1.14"));
    const text = (l: Word[]) => l.map((w) => w.s).join(" ");
    expect(text(own), `แถวข้อ ${q}`).toBe("4,321 75 129 65");
    expect(text(total), "แถวรวม").toBe("4,321 75 129 65");
    expect(money, "ต้องไม่ไปโผล่แถวอื่น").toHaveLength(own.length + total.length);
    // สองแถวต้องตรงคอลัมน์กัน (บาทชิดเส้นแบ่งเดียวกัน)
    own.forEach((w, i) => expect(Math.abs(w.x - total[i].x)).toBeLessThan(0.01));
  });
  it.each(SEQS)("ข้อ %i: วันที่จ่ายอยู่แถวเดียวกับยอด", (q) => {
    const hit = find(q, "15/12/2569");
    expect(hit).toHaveLength(1);
    expect(inRow(hit[0], DATE[q])).toBe(true);
  });
  it("คำ \"ระบุ\" พิมพ์เฉพาะข้อ 6 · ส่วนหัว/ผู้รับ/ตัวอักษรเท่ากันทุกข้อ", () => {
    for (const q of SEQS) expect(find(q, "ค่าขนส่ง"), `ข้อ ${q}`).toHaveLength(q === 6 ? 1 : 0);
    const rest = (q: Seq) => out[q].filter((w) => !MONEY.test(w.s) && !["15/12/2569", "ค่าขนส่ง"].includes(w.s)).map((w) => `${w.s}@${w.x.toFixed(2)},${w.y.toFixed(2)}`);
    for (const q of SEQS) expect(rest(q)).toEqual(rest(1));
    expect(rest(1).length).toBeGreaterThan(20);
  });
});

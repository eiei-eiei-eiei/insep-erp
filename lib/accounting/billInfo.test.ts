import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { billCardText, billInfoRows, billSheetRows, type BillInfoTx } from "./billInfo";

/** D243 — ดูบิลจาก statement · statement ไม่ปิดเมื่อสลับแท็บ · ค้นบิลบอกบัญชี */
const ctx = { money: (n: number) => n.toFixed(2), date: (s: string | null | undefined) => (s ? `d:${s}` : "") };
const val = (tx: BillInfoTx, k: string, c = ctx as Parameters<typeof billInfoRows>[1]) => billInfoRows(tx, c).find((r) => r.k === k)?.v;

const bill: BillInfoTx = {
  type: "รายจ่าย", transaction_date: "2026-12-01", category: "ค่าของ", account_name: "กสิกร", contact_name: "ร้าน ก",
  description: "ซื้อของ", tax_invoice_no: "IV1", tax_invoice_date: "2026-12-02",
  amount_after_discount: "1000", vat_amount: 70, wht_amount: 0, net_amount: 1070,
};
const transfer: BillInfoTx = {
  type: "โอนระหว่างบัญชี", transaction_date: "2026-12-12", category: "โอนระหว่างบัญชี", account_name: "กรุงไทย", contact_name: "",
  description: "โอนออกไป [เงินสด]", net_amount: -3434, amount_after_discount: 0, vat_amount: 0, transfer_id: "TRF-1", tax_invoice_date: "2026-12-12",
};

describe("D243 — รายละเอียดบิล", () => {
  it("บิลปกติ: บอกบัญชี + ยอดที่บันทึกไว้ (ไม่คำนวณใหม่)", () => {
    expect(val(bill, "บัญชี")).toBe("กสิกร");
    expect(val(bill, "ยอดก่อนหัก")).toBe("1000.00");
    expect(val(bill, "สุทธิ")).toBe("1070.00");
    expect(val(bill, "วันที่ใบกำกับ")).toBe("d:2026-12-02");
  });
  it("แผ่นดูบิลบนมือถือ (D251): หัวข้อครบเท่าเดิม แค่แยกกลุ่ม — หายได้เฉพาะที่อยู่หัวแผ่นแล้ว หรือไม่มีค่า", () => {
    const all = billInfoRows({ ...bill, wht_amount: "30", settled_on: "2026-12-20" }, { ...ctx, entityText: "EID01 · ก" });
    const { money, info } = billSheetRows(all);
    expect(money.map((r) => r.k)).toEqual(["ยอดก่อนหัก", "VAT", "หัก ณ ที่จ่าย", "สุทธิ"]);
    const lost = all.filter((r) => !money.includes(r) && !info.includes(r));
    expect(lost.filter((r) => r.v !== "-").map((r) => r.k).sort()).toEqual(["คู่ค้า", "ประเภท", "วันที่รายการ"].sort());
    expect(billSheetRows(billInfoRows(transfer, ctx)).money.map((r) => r.k)).toContain("ยอดโอน");
  });
  it("หัก ณ ที่จ่าย / วันที่ชำระ / กิจการ / สำรองจ่ายให้ ขึ้นเฉพาะเมื่อมี", () => {
    for (const k of ["หัก ณ ที่จ่าย", "วันที่ชำระ", "กิจการ", "สำรองจ่ายให้"]) expect(val(bill, k), k).toBeUndefined();
    expect(val({ ...bill, wht_amount: "30" }, "หัก ณ ที่จ่าย")).toBe("30.00");
    expect(val({ ...bill, settled_on: "2026-12-20" }, "วันที่ชำระ")).toBe("d:2026-12-20");
    expect(val(bill, "กิจการ", { ...ctx, entityText: "EID01 · ก" })).toBe("EID01 · ก");
    expect(val({ ...bill, type: "สำรองจ่าย", advance_for_entity: "EID02", advance_status: "รอเบิกคืน" }, "สำรองจ่ายให้")).toBe("EID02 · รอเบิกคืน");
  });
  it("โอนระหว่างบัญชี: ยอดเป็นบวก + เลขที่โอน · ไม่โชว์ VAT/ใบกำกับที่เป็น 0", () => {
    expect(val(transfer, "ยอดโอน")).toBe("3434.00");
    expect(val(transfer, "เลขที่โอน")).toBe("TRF-1");
    expect(val(transfer, "บัญชี")).toBe("กรุงไทย");
    expect(val(transfer, "รายละเอียด")).toBe("โอนออกไป [เงินสด]");
    for (const k of ["VAT", "ใบกำกับ", "วันที่ใบกำกับ", "ยอดก่อนหัก", "สุทธิ", "คู่ค้า"]) expect(val(transfer, k), k).toBeUndefined();
  });
  it("ค่าว่าง = '-' ไม่ใช่ช่องว่าง", () => {
    expect(val({ ...bill, account_name: null, tax_invoice_no: " ", tax_invoice_date: null }, "บัญชี")).toBe("-");
    expect(val({ ...bill, tax_invoice_date: null }, "วันที่ใบกำกับ")).toBe("-");
  });
});

describe("D243 — การ์ดค้นบิลบนมือถือ", () => {
  it("มีคู่ค้า = หัวเป็นคู่ค้า + บรรทัดบัญชี", () => {
    expect(billCardText(bill)).toEqual({ title: "ร้าน ก", accountLine: "บัญชี กสิกร" });
  });
  it("ไม่มีคู่ค้า (โอน) = หัวเป็นชื่อบัญชี ไม่พิมพ์ซ้ำ · ไม่มีทั้งคู่ = —", () => {
    expect(billCardText(transfer)).toEqual({ title: "กรุงไทย", accountLine: "" });
    expect(billCardText({ contact_name: null, account_name: null })).toEqual({ title: "—", accountLine: "" });
    expect(billCardText({ contact_name: "ก", account_name: null })).toEqual({ title: "ก", accountLine: "" });
  });
});

describe("D243 — กันถอยหลัง (อ่านโค้ดจริง ตัดคอมเมนต์)", () => {
  const code = (p: string) =>
    readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const acc = code("app/(app)/accounting/_components/AccountsTab.tsx");
  const accPhone = code("app/(app)/accounting/_components/AccountsPhone.tsx");
  const bills = code("app/(app)/accounting/_components/BillsTab.tsx");

  it("🚨 statement ปิดเฉพาะตอนเปลี่ยนกิจการ — effect ที่ setOpenAcc(null) ห้ามขึ้นกับ active", () => {
    const effects = [...acc.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\}, \[([^\]]*)\]\)/g)].filter((m) => m[1].includes("setOpenAcc(null)"));
    expect(effects).toHaveLength(1);
    expect(effects[0][2].trim()).toBe("entityId");
  });
  it("ทุกแถวของ statement กดดูบิลได้ทั้งจอคอมและมือถือ · โอนเงินแล้ว statement ที่เปิดอยู่โหลดใหม่", () => {
    expect(acc.match(/setViewTx\(r\.txId\)/g)).toHaveLength(1); // ตารางจอคอม
    expect(accPhone).toContain("onOpen={() => p.onView(r.txId)}"); // แผ่น statement มือถือ (D251)
    expect(acc).toContain("onView={setViewTx}");
    expect(acc).toContain("<BillDetailModal");
    expect(acc).toMatch(/reload\(\); stmtReload\(\);/);
  });
  it("ค้นบิล: ตารางมีคอลัมน์บัญชี · การ์ดใช้ billCardText · รายละเอียดใช้ชิ้นเดียวกับ statement", () => {
    expect(bills).toContain("<th>บัญชี</th>");
    expect(bills).toContain("<td>{r.account_name}</td>");
    expect(code("app/(app)/accounting/_components/BillsPhone.tsx")).toContain("billCardText(r)"); // การ์ดมือถือย้ายไป BillsPhone (D251)
    expect(bills).toContain("<BillDetailBody");
  });
  it("อ่านบิล/รายการไม่ได้ = throw ไม่ใช่ 'ไม่พบบิล' (D89)", () => {
    const fn = code("app/(app)/accounting/data.ts").match(/export async function getBillDetail[\s\S]*?\n\}/)?.[0] ?? "";
    expect(fn).toMatch(/mustRead\(tx,/);
    expect(fn).toMatch(/mustRead\(items,/);
  });
});

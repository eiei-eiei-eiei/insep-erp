import { describe, it, expect } from "vitest";
import { billCapNote, billTextOrFilter, checkIsoRange, BILL_LIST_CAP } from "./billSearch";
import { dashboardData, dashboardDataRange, type Tx } from "./calc";

describe("D201 — ค้นบิลฝั่ง server", () => {
  it("ข้อความค้น → ตัวกรอง .or() ครอบ 4 คอลัมน์ · ตัด \" \\ ทิ้ง · ว่าง = ไม่กรอง", () => {
    expect(billTextOrFilter("  ")).toBeNull();
    expect(billTextOrFilter(undefined)).toBeNull();
    const f = billTextOrFilter('ค่าไฟ, (ส.ค.) "x"\\')!;
    expect(f.split(",description").length).toBe(1);
    expect(f).toContain('description.ilike."%ค่าไฟ, (ส.ค.) x%"');
    expect(f).toContain('contact_name.ilike."%');
    expect(f).toContain('tax_invoice_no.ilike."%');
    expect(f).toContain('tx_id.ilike."%');
    expect(f).not.toContain('\\');
  });

  it("ตรวจช่วงวันที่", () => {
    expect(() => checkIsoRange("2026-12-01", "2026-12-31")).not.toThrow();
    expect(() => checkIsoRange(null, null)).not.toThrow();
    expect(() => checkIsoRange("2026-12", null)).toThrow();
    expect(() => checkIsoRange("2026-12-02", "2026-12-01")).toThrow();
  });

  it("ประโยคเพดาน: ไม่เกิน = ว่าง · เกิน = บอกจำนวนจริง + ยอดรวมครบ", () => {
    expect(billCapNote(10, 10)).toBe("");
    const n = billCapNote(BILL_LIST_CAP, 1234);
    expect(n).toContain("1,234");
    expect(n).toContain("ยอดรวมด้านบนนับครบ");
  });
});

describe("D201 — แดชบอร์ดบัญชีตามช่วง", () => {
  const t = (id: string, type: string, date: string, net: number, extra: Partial<Tx> = {}): Tx => ({
    tx_id: id, type, transaction_date: date, tax_invoice_date: null, entity_id: "EID01", status: "ปกติ",
    amount_after_discount: net, net_amount: net, vat_amount: 0, wht_amount: 0, wht_rate: 0, ap_ar_status: null,
    ...extra,
  }) as unknown as Tx;
  const txs = [
    t("A", "รายรับ", "2026-06-30", 100),
    t("B", "รายรับ", "2026-07-01", 200),
    t("C", "รายจ่าย", "2026-07-31", 50),
    t("D", "รายจ่าย", "2026-08-01", 70, { tax_invoice_date: "2026-07-15" }),
  ];
  it("ทั้งเดือน = dashboardData เดิม", () => {
    expect(dashboardDataRange({ from: "2026-07-01", to: "2026-07-31" }, "EID01", txs, new Set())).toEqual(dashboardData("2026-07", "EID01", txs, new Set()));
  });
  it("ปี / ทั้งหมด", () => {
    expect(dashboardDataRange({ from: "2026-01-01", to: "2026-12-31" }, "EID01", txs, new Set()).dash.netIncome).toBe(300);
    expect(dashboardDataRange({ from: null, to: null }, "EID01", txs, new Set()).dash.netExpense).toBe(120);
  });
});

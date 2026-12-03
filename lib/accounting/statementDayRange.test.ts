import { describe, it, expect } from "vitest";
import { accountBalances, accountStatementRange, type LedgerTx } from "./ledger";

/**
 * D201 — statement รับช่วงเป็น "วันที่" (ตัวเลือกช่วงเวลาตัวกลาง)
 * ★ ไฟล์เทสเดิม (A8 · A27 statementRange.test.ts) ห้ามแก้ — ช่วงแบบ yyyy-MM ต้องได้ผลเดิมทุกตัวอักษร
 */
const tx = (id: string, date: string, type: string, net: number): LedgerTx => ({
  tx_id: id, transaction_date: date, type, account_name: "กสิกร", category: "", contact_name: "", description: "",
  net_amount: net, transfer_id: null, status: "ปกติ", ap_ar_status: null,
});

const txs: LedgerTx[] = [
  tx("T1", "2026-05-20", "รายรับ", 1000),
  tx("T2", "2026-06-10", "รายจ่าย", 200),
  tx("T3", "2026-06-15", "รายรับ", 50),
  tx("T4", "2026-06-30", "รายจ่าย", 100),
  tx("T5", "2026-07-01", "รายรับ", 400),
];

describe("D201 — ยอดคงเหลือ ณ วันที่ / ทุกรายการ", () => {
  const acc = [{ accountName: "กสิกร", openingBalance: 500, entityIds: [] }];
  it("ณ สิ้นเดือนแบบวันที่ = แบบ yyyy-MM", () => {
    const a = accountBalances("2026-06", txs, acc, "ALL");
    const b = accountBalances("2026-06-30", txs, acc, "ALL");
    expect(b.balances).toEqual(a.balances);
  });
  it("ณ กลางเดือน · ไม่จำกัด", () => {
    expect(accountBalances("2026-06-12", txs, acc, "ALL").balances[0].balance).toBe(1300);
    expect(accountBalances("", txs, acc, "ALL").balances[0].balance).toBe(1650);
  });
});

describe("D201 — statement ช่วงเป็นวันที่", () => {
  it("ทั้งเดือนแบบวันที่ = ทั้งเดือนแบบ yyyy-MM ทุกตัวเลข", () => {
    const a = accountStatementRange("กสิกร", { from: "2026-06", to: "2026-06" }, txs, 500);
    const b = accountStatementRange("กสิกร", { from: "2026-06-01", to: "2026-06-30" }, txs, 500);
    expect({ ...b, range: null }).toEqual({ ...a, range: null });
  });

  it("ตัดกลางเดือน: ยอดยกมานับถึงวันก่อนวันเริ่ม · หลังวันสุดท้ายไม่นับ", () => {
    const s = accountStatementRange("กสิกร", { from: "2026-06-12", to: "2026-06-29" }, txs, 500);
    expect(s.openingBalance).toBe(500 + 1000 - 200);
    expect(s.rows.map((r) => r.txId)).toEqual(["T3"]);
    expect(s.closingBalance).toBe(1350);
  });

  it("ปีนี้ (1 ม.ค.–31 ธ.ค.) · เปิดด้านเดียว", () => {
    expect(accountStatementRange("กสิกร", { from: "2026-01-01", to: "2026-12-31" }, txs, 0).rows).toHaveLength(5);
    expect(accountStatementRange("กสิกร", { from: null, to: "2026-06-10" }, txs, 0).rows.map((r) => r.txId)).toEqual(["T1", "T2"]);
    expect(accountStatementRange("กสิกร", { from: "2026-07-01", to: null }, txs, 0).openingBalance).toBe(750);
  });
});

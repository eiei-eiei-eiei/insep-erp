import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * D202 — กันถอยหลัง: ทุกรายการที่มีเพดานการแสดง ต้องมีปุ่ม "โหลดเพิ่ม" (ผู้ใช้สั่ง "ครบทุกจุดทั้งแอป")
 * ★ อ่านโค้ดจริง (ตัดคอมเมนต์ทิ้ง) ไม่ใช่คำในคอมเมนต์ (D92/D95)
 */
const code = (p: string) =>
  readFileSync(p, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const SCREENS = [
  "app/(app)/accounting/_components/BillsTab.tsx",
  "app/(app)/accounting/_components/HistoryTab.tsx",
  "app/(app)/bar/_components/HistoryTab.tsx",
  "app/(app)/bar/_components/ItemHistoryModal.tsx",
  "app/(app)/bar/_components/CustomerTab.tsx",
  "app/(app)/sales/_components/SyncHistoryTab.tsx",
  "app/(app)/settings/_components/HistoryCard.tsx",
  "app/(app)/production/_components/MaterialTab.tsx",
  "app/(app)/production/_components/DiluteTab.tsx",
  "app/(app)/production/_components/ProductTab.tsx",
  "app/(app)/production/_components/DrawTab.tsx",
  "app/(app)/production/_components/FermentTab.tsx",
  "app/(app)/production/_components/DistillTab.tsx",
  "app/(app)/production/_components/BoardTab.tsx",
  "app/(app)/production/_components/RedistillTab.tsx",
];

describe("D202 — ปุ่มโหลดเพิ่มครบทุกรายการที่มีเพดาน", () => {
  it.each(SCREENS)("%s มี <LoadMore", (f) => {
    expect(code(f)).toContain("<LoadMore");
  });

  it("ตัวอ่านรายการไม่มี .limit(ตัวเลข) ตายตัวเหลือ (ใช้ fetchUpTo / topRows + limit จากจอ)", () => {
    const loaders: [string, RegExp][] = [
      ["app/(app)/accounting/data.ts", /\.limit\(BILL_LIST_CAP\)|\.limit\(500\)/],
      ["app/(app)/production/data.ts", /\.limit\((30|80|50|400)\)/],
      ["app/(app)/sales/data.ts", /\.limit\(200\)/],
      ["app/(app)/settings/settings-data.ts", /\.limit\(limit\)/],
      ["app/(app)/bar/actions.ts", /\.limit\((SALE_SEARCH_CAP|100|50)\)/],
    ];
    for (const [f, re] of loaders) expect(code(f), f).not.toMatch(re);
  });

  it("การ์ดลูกค้าบาร์: จำนวนครั้ง/ยอดสะสมมาจาก server (ทุกบิล) ไม่ใช่นับบิลที่โหลดมา", () => {
    const c = code("app/(app)/bar/_components/CustomerTab.tsx");
    expect(c).toContain("card.visits");
    expect(c).toContain("card.spend");
    expect(c).not.toMatch(/card\.sales\.reduce\(/);
    expect(c).not.toMatch(/มา <b className="text-ink">\{card\.sales\.length\}/);
  });
});

describe("D202 — จำนวนต่อครั้ง server = จอ (ไม่งั้นปุ่มบอกจำนวนผิด)", () => {
  const num = (f: string, re: RegExp) => Number(readFileSync(f, "utf8").match(re)?.[1]);
  it("บาร์ประวัติบิล 300 · ประวัติราคา 10,000", () => {
    expect(num("app/(app)/bar/actions.ts", /const SALE_SEARCH_CAP = (\d+);/)).toBe(num("app/(app)/bar/_components/HistoryTab.tsx", /const SALE_STEP = (\d+);/));
    expect(num("app/(app)/accounting/data.ts", /const PRICE_HISTORY_MAX = (\d+);/)).toBe(num("app/(app)/accounting/_components/HistoryTab.tsx", /const PRICE_STEP = (\d+);/));
  });
  it("ค่าเริ่มเท่าก่อน D202 (หน้าแรกโชว์เท่าเดิม แค่กดดูต่อได้) · ไม่มี TEMP-QA หลงเหลือ", () => {
    expect(num("lib/accounting/billSearch.ts", /BILL_LIST_CAP = (\d+);/)).toBe(500);
    expect(num("app/(app)/bar/actions.ts", /const SALE_SEARCH_CAP = (\d+);/)).toBe(300);
    expect(num("lib/shared/editLog.ts", /EDIT_HISTORY_STEP = (\d+);/)).toBe(200);
    for (const f of ["lib/shared/loadMore.ts", "lib/accounting/billSearch.ts", "app/(app)/bar/actions.ts", "lib/shared/editLog.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toContain("TEMP-QA");
    }
  });
});

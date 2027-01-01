"use client";

import { can, capHolderText, type Role } from "@/lib/shared/roles";
import { recomputeStockAction } from "../actions";
import { Card, useSaver } from "./ui";
import type { Product, StockRow } from "./types";
import { Faces } from "./ProdBits";
import { StockPhone } from "./StockPhone";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { Button } from "@/lib/shared/page";
import { recomputeResultMessage, stockCheckLine, type StatusTone, type StockCheckRead } from "@/lib/production/stockCheck";

// D225 — สีของบรรทัดตรวจอัตโนมัติ (token สถานะเท่านั้น · DESIGN_SYSTEM)
const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-ok",
  info: "text-faint",
  warn: "text-warn",
  danger: "text-crit font-semibold",
};

/** สมองของแท็บสต็อก — จอคอมกับมือถือใช้ก้อนเดียวกัน (D251) */
function useStock(stockCheck: StockCheckRead, role: Role) {
  const d = useDateFmt();
  const { entityId } = useScreenEntity();
  // D225 (Q3) — ตัวแทนเมลเตือนเมื่อ cron แดง ที่ Vercel Hobby ไม่มี: ไม่ได้ทำงาน/ล้ม/เจอเพี้ยน เห็นบนจอนี้
  const auto = stockCheckLine(stockCheck, entityId, new Date(), (iso) => d.dateTime(iso));
  const { pending, run, setMsg } = useSaver();
  // ด่านจริงอยู่ใน recompute_stock_product (0074 · D99) — ตรงนี้แค่ไม่ปล่อยให้กดแล้วค่อยเจอ error
  const mayRepair = can(role, "prod.write");
  return {
    auto, toneClass: TONE_CLASS[auto.tone], pending, mayRepair,
    // D227 — บอกก่อน/หลังว่าเจอไม่ตรงกี่รายการ (ประโยคตัดสินใน lib · เหลืองเมื่อยังเหลือ)
    recompute: () => run(() => recomputeStockAction(), "", (data) => setMsg(recomputeResultMessage(data))),
    why: mayRepair ? null : `คำนวณสต็อกใหม่ได้เฉพาะ ${capHolderText("prod.write")} — บทบาทนี้ดูยอดได้อย่างเดียว`,
  };
}
export type Stock = ReturnType<typeof useStock>;

export function StockTab({ active, stock, products, stockCheck, role }: { active: boolean; stock: StockRow[]; products: Product[]; stockCheck: StockCheckRead; role: Role }) {
  const f = useStock(stockCheck, role);
  return <Faces phone={<StockPhone active={active} stock={stock} products={products} canWrite={f.mayRepair} f={f} />} desk={<StockDesk stock={stock} f={f} />} />;
}

function StockDesk({ stock, f }: { stock: StockRow[]; f: Stock }) {
  const d = useDateFmt();
  const { auto, pending, mayRepair } = f;
  return (
    <Card title="สต็อกขวดคงเหลือ">
      <p className={`mb-3 text-sm ${f.toneClass}`}>{auto.text}</p>
      <div className="mb-3">
        <Button tone="secondary"
          type="button"
          disabled={pending || !mayRepair}
          onClick={f.recompute}>
          {pending ? "กำลังคำนวณ…" : "คำนวณสต็อกใหม่ (recompute)"}
        </Button>
        {f.why && <p className="mt-2 text-sm text-warn">{f.why}</p>}
      </div>
      {stock.length === 0 ? (
        <p className="text-sm text-faint">ยังไม่มีข้อมูลสต็อก</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th className="px-3">รหัสสินค้า</th>
                <th className="px-3">ชื่อสุรา</th>
                <th className="px-3 num">คงเหลือ (ขวด)</th>
                <th className="px-3">อัปเดตล่าสุด</th>
              </tr>
            </thead>
            <tbody>
              {stock.map((s) => (
                <tr key={s.product_id}>
                  <td className="c-s md:px-3 md:font-medium md:text-muted">{s.product_id}</td>
                  <td className="c-t md:px-3">{s.products?.name ?? "—"}</td>
                  <td className="c-a md:px-3 font-semibold num">{Number(s.balance).toLocaleString()}<span className="font-normal text-muted md:hidden"> ขวด</span></td>
                  <td className="c-s md:px-3 md:text-faint">
                    <span className="md:hidden">อัปเดต </span>{s.last_updated ? d.dateTime(s.last_updated) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

"use client";

import { can, capHolderText, type Role } from "@/lib/shared/roles";
import { recomputeStockAction } from "../actions";
import { Card, useSaver } from "./ui";
import type { StockRow } from "./types";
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

export function StockTab({ stock, stockCheck, role }: { stock: StockRow[]; stockCheck: StockCheckRead; role: Role }) {
  const d = useDateFmt();
  const { entityId } = useScreenEntity();
  // D225 (Q3) — ตัวแทนเมลเตือนเมื่อ cron แดง ที่ Vercel Hobby ไม่มี: ไม่ได้ทำงาน/ล้ม/เจอเพี้ยน เห็นบนจอนี้
  const auto = stockCheckLine(stockCheck, entityId, new Date(), (iso) => d.dateTime(iso));
  const { pending, run, setMsg } = useSaver();
  // ด่านจริงอยู่ใน recompute_stock_product (0074 · D99) — ตรงนี้แค่ไม่ปล่อยให้กดแล้วค่อยเจอ error
  const mayRepair = can(role, "prod.write");

  return (
    <Card title="สต็อกขวดคงเหลือ">
      <p className={`mb-3 text-sm ${TONE_CLASS[auto.tone]}`}>{auto.text}</p>
      <div className="mb-3">
        <Button tone="secondary"
          type="button"
          disabled={pending || !mayRepair}
          onClick={() =>
            // D227 — บอกก่อน/หลังว่าเจอไม่ตรงกี่รายการ (ประโยคตัดสินใน lib · เหลืองเมื่อยังเหลือ)
            run(() => recomputeStockAction(), "", (data) => setMsg(recomputeResultMessage(data)))
          }>
          {pending ? "กำลังคำนวณ…" : "คำนวณสต็อกใหม่ (recompute)"}
        </Button>
        {!mayRepair && (
          <p className="mt-2 text-sm text-warn">
            คำนวณสต็อกใหม่ได้เฉพาะ {capHolderText("prod.write")} — บทบาทนี้ดูยอดได้อย่างเดียว
          </p>
        )}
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

"use client";

/**
 * แผ่นรายละเอียดออเดอร์ (D244 รอบ 2) — แตะการ์ดออเดอร์บนมือถือ
 *
 * จอคอมเห็นเลขเอกสาร/ยอดบนแถวอยู่แล้วและมีปุ่มพิมพ์ครบ · มือถือไม่มีทางดู "ในใบนี้มีอะไร รับเงินไปกี่ครั้ง" นอกจากกดพิมพ์
 * ดูอย่างเดียว — ปุ่มทำรายการอยู่บนการ์ด/หลังการปัด/⋮ (ตัดสินที่ lib/sales/rowActions)
 */
import { Modal, ModalCancel } from "@/lib/shared/ui";
import { SkeletonText } from "@/lib/shared/page";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { orderInfoRows, orderMoneyRows } from "@/lib/sales/orderInfo";
import { getOrderItemsAction, getOrderPaymentsAction } from "../actions";
import type { OrderRow } from "./types";
import { Badge, LoadError, StatusBadge, fmt, useRead } from "./ui";

export function OrderDetailModal({ order: o, onClose, onPrintQuotation }: { order: OrderRow; onClose: () => void; onPrintQuotation: () => void }) {
  const d = useDateFmt();
  const { data, err, reload } = useRead(
    async () => {
      const [items, payments] = await Promise.all([getOrderItemsAction(o.quNo), getOrderPaymentsAction(o.quNo)]);
      return { items, payments };
    },
    [o.quNo],
  );
  return (
    <Modal
      title={o.quNo}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <ModalCancel onClick={onPrintQuotation}>พิมพ์ใบเสนอราคา</ModalCancel>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
        </>
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 break-words font-medium text-ink">{o.customerName}</div>
        <StatusBadge status={o.status} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {orderInfoRows(o, { money: fmt, date: d.date }).map((r) => (
          <div key={r.k} className={`min-w-0 break-words ${r.wide ? "col-span-full whitespace-pre-wrap" : ""}`}>
            <span className="text-faint">{r.k}: </span><span className="text-ink">{r.v}</span>
          </div>
        ))}
      </div>

      <LoadError err={err} onRetry={reload} what="รายละเอียดออเดอร์" />
      {!data && !err && <div className="mt-3"><SkeletonText lines={4} what="รายละเอียดออเดอร์" /></div>}
      {data && (
        <>
          <h3 className="mt-4 text-sm font-semibold text-ink">
            รายการสินค้า{o.vatAmount > 0 && <span className="ml-1 text-xs font-normal text-faint">ราคารวม VAT</span>}
          </h3>
          {data.items.map((it, i) => (
            <div key={i} className="flex items-start justify-between gap-3 border-t border-line-soft py-1.5 text-sm first-of-type:border-t-0">
              <div className="min-w-0 break-words text-ink">
                <span className="whitespace-pre-wrap">{it.name}</span>
                <div className="tnum text-xs text-faint">{it.qty} × {fmt(it.price)}</div>
              </div>
              <span className="tnum shrink-0 text-ink">{fmt(it.qty * it.price)}</span>
            </div>
          ))}
          <div className="mt-1 border-t border-line pt-2 text-sm">
            {orderMoneyRows(o, fmt).map((r) => (
              <div key={r.k} className={`flex justify-between gap-3 py-0.5 ${r.strong ? "font-semibold" : ""} ${r.due ? "text-crit" : r.strong ? "text-ink" : "text-muted"}`}>
                <span>{r.k}</span><span className="tnum">{r.v}</span>
              </div>
            ))}
          </div>

          {data.payments.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-semibold text-ink">การรับเงิน</h3>
              {data.payments.map((p) => (
                <div key={p.seq} className="flex items-start justify-between gap-3 border-t border-line-soft py-1.5 text-sm first-of-type:border-t-0">
                  <div className={`min-w-0 break-words ${p.voided ? "text-faint line-through" : "text-ink"}`}>
                    {p.label}
                    <div className="text-xs text-faint">
                      {[p.docDate && d.date(p.docDate), p.method, p.docNo].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-2">
                    {p.voided && <Badge tone="crit">ยกเลิก</Badge>}
                    <span className={`tnum ${p.voided ? "text-faint line-through" : "text-ink"}`}>{fmt(p.amount)}</span>
                  </span>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

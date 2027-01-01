"use client";

/**
 * แผ่นออเดอร์บนมือถือ (D244 · D251) — แตะการ์ดแล้วเห็นว่าเดินมาถึงขั้นไหน มีอะไรในใบ รับเงินไปกี่ครั้ง
 *
 * ปุ่มล่าง = งานขั้นถัดไป (ตัวเดียวกับบนการ์ด) + เอกสาร · ของแผนงวด (ใบแจ้งหนี้งวด · ปรับงวด · ส่งคลัง) อยู่ใน `plan`
 * ตัดสินที่ lib: ขั้นถัดไป/เส้นเวลา `orderBoard` · หัวข้อ `orderInfo` — ที่นี่แค่วาง
 */
import { Modal, ModalCancel } from "@/lib/shared/ui";
import { Button, SkeletonText } from "@/lib/shared/page";
import { BIG } from "@/lib/shared/phoneBits";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { orderInfoRows, orderMoneyRows } from "@/lib/sales/orderInfo";
import { orderTimeline, type OrderStep, type TimelineStep } from "@/lib/sales/orderBoard";
import { getOrderItemsAction, getOrderPaymentsAction } from "../actions";
import type { OrderRow } from "./types";
import { BigMoney } from "./phoneParts";
import { Badge, LoadError, StatusBadge, fmt, useRead } from "./ui";

export function OrderSheet({ order: o, steps, hint, overdue, onStep, onDocs, plan, onClose }: {
  order: OrderRow;
  /** งานขั้นถัดไปทุกทางที่กดได้ (ตัวแรก = ตัวบนการ์ด) */
  steps: OrderStep[];
  /** ประโยคใต้ปุ่ม เช่น เก็บมัดจำต้องไปทำที่ไหน (D170) */
  hint?: string;
  overdue: number;
  onStep: (s: OrderStep) => void;
  onDocs: () => void;
  /** แผนงวด — ปุ่มรายงวดครบเหมือนจอคอม */
  plan?: React.ReactNode;
  onClose: () => void;
}) {
  const d = useDateFmt();
  const { data, err, reload } = useRead(
    async () => {
      const [items, payments] = await Promise.all([getOrderItemsAction(o.quNo), getOrderPaymentsAction(o.quNo)]);
      return { items, payments };
    },
    // รับเงิน/ส่งของแล้วแผ่นยังเปิดอยู่ — ต้องอ่านการรับเงินชุดใหม่
    [o.quNo, o.status, o.outstandingBalance],
  );
  const [next, ...others] = steps;
  return (
    <Modal
      title={o.customerName || o.quNo}
      size="lg"
      onClose={onClose}
      footer={
        <>
          {next ? <Button className="min-h-[48px]" onClick={onDocs}>เอกสาร</Button> : <ModalCancel onClick={onClose}>ปิด</ModalCancel>}
          {next
            ? <Button tone="primary" className={BIG} onClick={() => onStep(next)}>{stepText(next)}</Button>
            : <Button tone="primary" className={BIG} onClick={onDocs}>เปิดเอกสาร</Button>}
        </>
      }
    >
      <BigMoney
        top={o.quNo}
        value={fmt(o.netPayable || o.grandTotal)}
        bottom={<span className="flex flex-wrap items-center justify-center gap-2">
          <StatusBadge status={o.status} />
          {o.outstandingBalance > 0 && o.status !== "ยกเลิก" && <span className="font-semibold text-crit">ค้าง {fmt(o.outstandingBalance)}</span>}
          {overdue > 0 && <span className="font-semibold text-crit">เกินกำหนด {overdue} วัน</span>}
        </span>}
      />
      <LoadError err={err} onRetry={reload} what="รายละเอียดออเดอร์" />
      <Timeline steps={orderTimeline(o, { money: fmt, date: d.date })} />

      {(others.length > 0 || hint) && (
        <div className="mt-3 space-y-2">
          {others.map((s) => <Button key={s.key} className="min-h-[48px] w-full" onClick={() => onStep(s)}>{stepText(s)}</Button>)}
          {hint && <p className="text-center text-sm text-muted">{hint}</p>}
        </div>
      )}
      {plan && <div className="mt-4">{plan}</div>}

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
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-3 text-sm">
        {orderInfoRows(o, { money: fmt, date: d.date }).map((r) => (
          <div key={r.k} className={`min-w-0 break-words ${r.wide ? "col-span-full whitespace-pre-wrap" : ""}`}>
            <span className="text-faint">{r.k}: </span><span className="text-ink">{r.v}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** ข้อความบนปุ่มขั้นถัดไป (การ์ด + แผ่น) */
export const stepText = (s: OrderStep) => (s.amount === undefined ? s.label : `${s.label} ${fmt(s.amount)}`);

const DOT: Record<TimelineStep["state"], string> = {
  done: "bg-ok",
  now: "bg-brand ring-4 ring-brand-soft",
  todo: "bg-line",
  void: "bg-crit",
};
const TEXT: Record<TimelineStep["state"], string> = { done: "text-ink", now: "font-semibold text-ink", todo: "text-faint", void: "font-semibold text-crit" };
const SAY: Record<TimelineStep["state"], string> = { done: "เสร็จแล้ว", now: "ขั้นถัดไป", todo: "ยังไม่ถึง", void: "" };

function Timeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="mt-3 rounded-xl bg-raised px-3 py-2">
      {steps.map((s, i) => (
        <li key={i} className="relative flex items-baseline gap-3 py-1.5 text-sm">
          {i < steps.length - 1 && <span aria-hidden="true" className="absolute bottom-[-0.6rem] left-[5px] top-[1.35rem] w-px bg-line" />}
          <span aria-hidden="true" className={`relative top-[1px] h-[11px] w-[11px] shrink-0 rounded-full ${DOT[s.state]}`} />
          <span className={`min-w-0 flex-1 break-words ${TEXT[s.state]}`}>{s.label}<span className="sr-only"> {SAY[s.state]}</span></span>
          {s.note && <span className={`tnum shrink-0 max-w-[50%] break-words text-right ${s.state === "todo" ? "text-faint" : "text-muted"}`}>{s.note}</span>}
        </li>
      ))}
    </ol>
  );
}

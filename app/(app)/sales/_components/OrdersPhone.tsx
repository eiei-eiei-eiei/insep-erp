"use client";

/**
 * ออเดอร์บนมือถือ (D251) — แยกตามงานที่ต้องทำ · การ์ดละปุ่มเดียว (ขั้นถัดไป)
 *
 * · แตะ = แผ่นออเดอร์ (เส้นเวลา · รายการ · รับเงิน/งวด) · ปัดขวา = เอกสารทุกใบ · ปัดซ้าย/⋮ = ปุ่มอื่น (ปุ่มเทา + เหตุผลครบใน ⋮)
 * · ค้น = หาทุกออเดอร์ ไม่ติดชิป/ช่วงเวลา · "ปิด / ยกเลิก" ดูตามช่วงเวลาเหมือนจอคอม (งานค้างไม่กรองเวลา)
 * ข้อมูล/ปุ่ม/การบันทึกอยู่ `OrdersTab` — ไฟล์นี้แค่วาง
 */
import { useRef, useState } from "react";
import { Empty, Modal, ModalCancel } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { FilterStrip, Group } from "@/lib/shared/phoneBits";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { ORDER_LEAD, orderSwipeKeys, type OrderRowAction } from "@/lib/sales/rowActions";
import { groupOrders, isOpenOrder, matchOrder, orderChips, orderGroup, overdueDays, planProgress, type OrderChip, type OrderStep } from "@/lib/sales/orderBoard";
import type { OrderDoc } from "@/lib/sales/orderDocs";
import { revisionLabel } from "@/lib/sales/quotationRevision";
import { IconDoc } from "@/lib/shared/icons";
import type { OrderRow } from "./types";
import { stepText } from "./OrderSheet";
import { Badge, StatusBadge, fmt } from "./ui";

const MARK = { paid: "bg-ok", next: "bg-brand", later: "bg-line" } as const;

export function OrdersPhone({ orders, ended, today, periodPicker, actionsOf, stepsOf, onStep, onOpen, onDocs, onRefresh }: {
  /** ทุกออเดอร์ */
  orders: OrderRow[];
  /** ปิด/ยกเลิก ในช่วงเวลาที่เลือก */
  ended: OrderRow[];
  today: string;
  /** ตัวเลือกช่วงเวลาของชิป "ปิด / ยกเลิก" */
  periodPicker: React.ReactNode;
  actionsOf: (o: OrderRow) => (CardAction & OrderRowAction)[];
  stepsOf: (o: OrderRow) => OrderStep[];
  onStep: (o: OrderRow, s: OrderStep) => void;
  onOpen: (o: OrderRow) => void;
  onDocs: (o: OrderRow) => void;
  onRefresh: () => Promise<void>;
}) {
  const d = useDateFmt();
  const [chip, setChip] = useState<OrderChip>("todo");
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const list = useRef<HTMLDivElement>(null);

  const open = orders.filter(isOpenOrder);
  const shown = finding ? orders.filter((o) => matchOrder(o, q.trim())) : chip === "end" ? ended : chip === "todo" ? open : open.filter((o) => orderGroup(o) === chip);
  const groups = groupOrders(shown);

  return (
    <PullRefresh onRefresh={onRefresh}>
      <FilterStrip what="ออเดอร์" placeholder="ค้นลูกค้า หรือเลขเอกสาร" chips={orderChips(open, ended.length)} on={chip} onPick={setChip}
        finding={finding} onFinding={setFinding} q={q} onQuery={setQ} list={list} />
      {chip === "end" && !finding && <div className="py-2">{periodPicker}</div>}
      <div ref={list}>
        {groups.map((g, gi) => (
          <Group key={g.group} label={<span className="flex items-baseline justify-between gap-3"><span>{g.label} {g.orders.length}</span>{g.owe > 0 && <span className="tnum font-normal">{fmt(g.owe)}</span>}</span>}>
            {g.orders.map((o, i) => {
              const acts = actionsOf(o);
              const steps = stepsOf(o);
              const [step] = steps;
              // ⋮ มีครบทุกทาง: งานของแผนงวด/คลังไม่อยู่ในลิสต์ปุ่มของแถวจอคอม จึงเติมให้
              const more: CardAction[] = [
                { key: ORDER_LEAD, label: "เปิดเอกสาร", icon: <IconDoc size={16} />, onClick: () => onDocs(o) },
                ...steps.filter((s) => s.key === "receive" || s.key === "warehouse").map((s) => ({ key: s.key, label: stepText(s), onClick: () => onStep(o, s) })),
                ...acts,
              ];
              const late = overdueDays(o, today);
              const plan = o.installments?.length && o.status !== "ยกเลิก" ? planProgress(o.installments) : null;
              return (
                <ListCard
                  key={o.quNo}
                  flat
                  hint={gi === 0 && i === 0}
                  title={o.customerName || o.quNo}
                  menuTitle={`${o.quNo} · ${o.customerName}`}
                  amount={fmt(o.netPayable || o.grandTotal)}
                  sub={<>{o.quNo} · {d.date(o.createdOn)}{o.quRev > 0 && <span className="text-warn"> · {revisionLabel(o.quRev)}</span>}</>}
                  meta={o.outstandingBalance > 0 && o.outstandingBalance !== (o.netPayable || o.grandTotal) && o.status !== "ยกเลิก" ? <span className="text-crit">ค้าง {fmt(o.outstandingBalance)}</span> : undefined}
                  faded={o.status === "ยกเลิก"}
                  onOpen={() => onOpen(o)}
                  openLabel={`ดูออเดอร์ ${o.quNo}`}
                  actions={more}
                  swipe={orderSwipeKeys(acts)}
                  lead={ORDER_LEAD}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={o.status} />
                    {late > 0 && <Badge tone="crit">เกินกำหนด {late} วัน</Badge>}
                  </div>
                  {plan && (
                    <div className="mt-2 flex items-center gap-2">
                      <span aria-hidden="true" className="flex flex-1 gap-1">{plan.marks.map((m, k) => <i key={k} className={`h-1.5 flex-1 rounded-full ${MARK[m]}`} />)}</span>
                      <span className="shrink-0 text-xs text-muted">รับแล้ว {plan.paid}/{plan.total} งวด</span>
                    </div>
                  )}
                  {step && <Button tone="primary" className="mt-2 min-h-[48px] w-full text-base" onClick={() => onStep(o, step)}>{stepText(step)}</Button>}
                </ListCard>
              );
            })}
          </Group>
        ))}
      </div>
      {shown.length === 0 && <Empty>{finding && q.trim() ? "ไม่พบออเดอร์" : chip === "end" ? "ไม่มีออเดอร์ที่ปิด/ยกเลิกในช่วงนี้" : "ไม่มีออเดอร์ในกลุ่มนี้"}</Empty>}
    </PullRefresh>
  );
}

/** เอกสารทุกใบของออเดอร์ — ใบที่ยังไม่ถึงขั้นเป็นปุ่มเทาพร้อมเหตุผล (`lib/sales/orderDocs`) */
export function OrderDocsSheet({ order, docs, onPick, onClose }: { order: OrderRow; docs: OrderDoc[]; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Modal title={`เอกสารของ ${order.quNo}`} onClose={onClose} footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}>
      <p className="mb-1 break-words text-sm text-muted">{order.customerName}</p>
      {docs.map((x) => (
        <button key={x.id} type="button" disabled={Boolean(x.reason)} onClick={() => onPick(x.id)}
          className="flex min-h-[52px] w-full flex-col justify-center border-t border-line-soft py-2 text-left first-of-type:border-t-0 active:bg-raised disabled:opacity-60">
          <span className="break-words text-ink">{x.label}</span>
          {(x.reason || x.sub) && <span className="mt-0.5 break-words text-sm text-muted">{x.reason || x.sub}</span>}
        </button>
      ))}
    </Modal>
  );
}

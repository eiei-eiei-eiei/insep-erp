"use client";

/**
 * คลังบนมือถือ (D251) — ติ๊กของที่หยิบทีละตัว → ส่ง · ดู/ปรับของในคลัง
 *
 * · ติ๊กไม่ครบ/ของไม่พอ = เตือนในแผ่นยืนยัน **ไม่บล็อก** (ระบบจริงให้ติดลบได้) · ที่ติ๊กไว้ไม่ถูกบันทึก เป็นตัวช่วยหยิบเฉย ๆ
 * ข้อมูล/การบันทึกอยู่ `WarehouseTab` — ไฟล์นี้แค่วาง
 */
import { useRef, useState } from "react";
import { Empty, Modal, ModalCancel, TextBtn } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BIG, FilterStrip, Group, InfoLine, Stepper } from "@/lib/shared/phoneBits";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { stockAfterMove, type ShipLine } from "@/lib/sales/shipCheck";
import type { StockItem, WarehouseOrder } from "./types";
import { BigMoney, Chips, Lab } from "./phoneParts";
import { Badge, TextInput, fmt } from "./ui";

const n0 = (n: number) => n.toLocaleString("th-TH", { maximumFractionDigits: 3 });
/** "ในคลัง 14 → 2 ขวด" — หลังส่งใบนี้ทั้งใบ */
const stockText = (l: ShipLine) => (l.stock ? `${l.short ? "ของไม่พอ" : "ในคลัง"} ${n0(l.stock.before)} → ${n0(l.stock.after)} ${l.stock.unit}` : null);

export function PendingPhone({ orders, linesOf, stockNote, canWrite, busy, onShip, onPrint, onRefresh }: {
  orders: WarehouseOrder[];
  linesOf: (o: WarehouseOrder) => ShipLine[];
  /** อ่านยอดคลังไม่ได้ — ยังส่งของได้ แต่ไม่มีคำเตือนของไม่พอ */
  stockNote: string | null;
  canWrite: boolean;
  busy: string | null;
  onShip: (o: WarehouseOrder, ticked: number[]) => void;
  onPrint: (o: WarehouseOrder) => void;
  onRefresh: () => Promise<void>;
}) {
  const d = useDateFmt();
  const [ticks, setTicks] = useState<Record<string, number[]>>({});
  const flip = (qu: string, i: number) => setTicks((t) => {
    const on = t[qu] ?? [];
    return { ...t, [qu]: on.includes(i) ? on.filter((x) => x !== i) : [...on, i] };
  });
  return (
    <PullRefresh onRefresh={onRefresh}>
      {stockNote && orders.length > 0 && <p className="mb-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">{stockNote}</p>}
      {orders.length === 0 && <Empty>ไม่มีออเดอร์รอจัดส่ง</Empty>}
      <div className="space-y-3">
        {orders.map((o) => {
          const lines = linesOf(o), on = ticks[o.quNo] ?? [];
          return (
            <section key={o.quNo} aria-label={`ใบส่งของ ${o.orderNo}`} className="rounded-xl border border-line bg-card px-3 pb-3 pt-2.5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 break-words font-semibold text-ink">{o.customerName}</h2>
                <span className="tnum shrink-0 font-semibold text-ink">{fmt(o.netPayable)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 text-sm text-muted">
                <span className="min-w-0 break-words">{o.orderNo} · {o.quNo} · {d.date(o.createdOn)}</span>
                {o.outstandingBalance > 0 && <span className="tnum shrink-0 text-crit">ค้าง {fmt(o.outstandingBalance)}</span>}
              </div>
              {o.customerAddress && <p className="mt-0.5 break-words text-sm text-faint">{o.customerAddress}</p>}

              <div className="mt-2 border-y border-line-soft">
                {lines.map((l, i) => {
                  const picked = on.includes(i), note = stockText(l);
                  const body = (
                    <>
                      <span className="min-w-0 flex-1 break-words">
                        <span className={`block ${picked ? "text-muted line-through" : "text-ink"}`}>{l.name}</span>
                        {note && <span className={`tnum block text-xs ${l.short ? "font-semibold text-crit" : "text-faint"}`}>{note}</span>}
                      </span>
                      <span className="tnum shrink-0 text-lg font-bold text-ink">{n0(l.qty)}</span>
                    </>
                  );
                  return canWrite ? (
                    <TextBtn key={i} tone="inherit" role="checkbox" aria-checked={picked} aria-label={`หยิบแล้ว ${l.name} ${n0(l.qty)}`} onClick={() => flip(o.quNo, i)}
                      className="flex min-h-[52px] w-full items-center gap-3 border-t border-line-soft py-2 text-left first:border-t-0">
                      <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 text-base font-bold ${picked ? "border-ok bg-ok text-on-brand" : "border-line"}`}>{picked ? "✓" : ""}</span>
                      {body}
                    </TextBtn>
                  ) : <div key={i} className="flex min-h-[44px] items-center gap-3 border-t border-line-soft py-2 first:border-t-0">{body}</div>;
                })}
              </div>
              {canWrite && <p className={`mt-2 text-sm ${on.length >= lines.length ? "text-ok" : "text-muted"}`}>หยิบแล้ว {on.length}/{lines.length}</p>}
              <div className="mt-2 flex gap-2">
                <Button className="min-h-[48px] shrink-0" onClick={() => onPrint(o)}>พิมพ์เอกสาร</Button>
                {canWrite && (
                  <Button tone="primary" className={BIG} disabled={busy === o.quNo} onClick={() => onShip(o, on)}>
                    {busy === o.quNo ? "กำลังตัดสต็อก…" : "ส่งของ & ตัดสต็อก"}
                  </Button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </PullRefresh>
  );
}

export type MoveForm = { itemCode: string; actionType: "IN" | "OUT" | "ADJUST"; qty: number; refNo: string; remarks: string };
const MOVE_LABEL: Record<MoveForm["actionType"], string> = { IN: "รับเข้า", OUT: "เบิกออก", ADJUST: "ปรับยอด" };

export function StockPhone({ stock, canWrite, note, pending, active, onMove, onRefresh }: {
  stock: StockItem[];
  canWrite: boolean;
  /** ทำไมบางตัวปรับมือไม่ได้ (`salesProductionText`) */
  note: string | null;
  pending: boolean;
  active: boolean;
  /** บันทึก — คืน true เมื่อสำเร็จ (แผ่นปิดเอง · ไม่สำเร็จแผ่นยังอยู่ ของที่กรอกไม่หาย) */
  onMove: (f: MoveForm) => Promise<boolean>;
  onRefresh: () => Promise<void>;
}) {
  const [chip, setChip] = useState("");
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [viewId, setViewId] = useState<string | null>(null);
  const [move, setMove] = useState<{ id: string; type: MoveForm["actionType"] } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const text = q.trim().toLowerCase();
  const out = stock.filter((s) => s.currentStock <= 0);
  const cats = [...new Set(stock.map((s) => s.category).filter(Boolean))];
  const shown = finding ? stock.filter((s) => `${s.itemCode}${s.itemName}${s.category}`.toLowerCase().includes(text))
    : chip === OUT ? out : stock.filter((s) => !chip || s.category === chip);
  const by = (id?: string | null) => (id ? stock.find((s) => idOf(s) === id) : undefined);
  const view = by(viewId), moving = by(move?.id);
  const start = (s: StockItem, type: MoveForm["actionType"]) => { setViewId(null); setMove({ id: idOf(s), type }); };
  const actionsOf = (s: StockItem): CardAction[] =>
    canWrite && !s.isLive ? (Object.keys(MOVE_LABEL) as MoveForm["actionType"][]).map((t) => ({ key: t, label: MOVE_LABEL[t], onClick: () => start(s, t) })) : [];

  return (
    <PullRefresh onRefresh={onRefresh}>
      <FilterStrip what="สินค้า" placeholder="ค้นชื่อ รหัส หรือประเภท" list={list} on={chip} onPick={setChip} finding={finding} onFinding={setFinding} q={q} onQuery={setQ}
        chips={[{ value: "", label: "ทั้งหมด", n: stock.length }, ...(out.length ? [{ value: OUT, label: "หมด / ติดลบ", n: out.length }] : []), ...cats.map((c) => ({ value: c, label: c, n: stock.filter((s) => s.category === c).length }))]} />
      <div ref={list} className="pt-2">
        <Group>
          {shown.map((s) => (
            <ListCard
              key={idOf(s)}
              flat
              title={<>{s.itemName} {s.isLive && <Badge tone="brand">สด</Badge>}</>}
              menuTitle={s.itemName}
              amount={<span className={s.currentStock <= 0 ? "text-crit" : undefined}>{fmt(s.currentStock)}</span>}
              sub={`${s.itemCode} · ${s.category}`}
              meta={s.unit}
              onOpen={() => setViewId(idOf(s))}
              openLabel={`ดู ${s.itemName}`}
              actions={actionsOf(s)}
              swipe={["IN", "OUT", "ADJUST"]}
            />
          ))}
        </Group>
        {shown.length === 0 && <Empty>ไม่พบสินค้า</Empty>}
      </div>

      {active && view && (
        <Modal title={view.itemName} onClose={() => setViewId(null)} footer={<ModalCancel onClick={() => setViewId(null)}>ปิด</ModalCancel>}>
          <BigMoney top="คงเหลือ" value={<span className={view.currentStock <= 0 ? "text-crit" : undefined}>{fmt(view.currentStock)}</span>} bottom={view.unit} />
          <InfoLine label="รหัส">{view.itemCode}</InfoLine>
          <InfoLine label="ประเภท">{view.category}</InfoLine>
          {view.isLive
            ? note && <p className="mt-3 text-sm text-muted">{note}</p>
            : canWrite && <div className="mt-3 grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">{actionsOf(view).map((a) => <Button key={a.key} className="min-h-[48px]" onClick={a.onClick}>{a.label}</Button>)}</div>}
        </Modal>
      )}
      {active && move && moving && (
        <MoveSheet key={move.id} item={moving} type={move.type} pending={pending} onClose={() => setMove(null)}
          onType={(type) => setMove({ id: move.id, type })}
          onSave={(f) => void onMove(f).then((ok) => { if (ok) setMove(null); })} />
      )}
    </PullRefresh>
  );
}
const OUT = "@out";
/** รหัสซ้ำข้ามประเภทได้ (สุรา/ทั่วไป คนละตาราง) */
const idOf = (s: StockItem) => `${s.category}|${s.itemCode}`;

function MoveSheet({ item, type, pending, onType, onSave, onClose }: {
  item: StockItem; type: MoveForm["actionType"]; pending: boolean;
  onType: (t: MoveForm["actionType"]) => void; onSave: (f: MoveForm) => void; onClose: () => void;
}) {
  const [qty, setQty] = useState<number | "">(1);
  const [down, setDown] = useState(false);
  const [refNo, setRefNo] = useState("");
  // แป้นตัวเลขมือถือบางเครื่องไม่มีเครื่องหมายลบ — เลือกเพิ่ม/ลดเป็นปุ่ม แล้วส่งเป็นเลขมีเครื่องหมายเหมือนจอคอม
  const signed = type === "ADJUST" && down ? -Number(qty) : Number(qty);
  const after = stockAfterMove(item.currentStock, type, signed);
  const bad = qty === "" || qty <= 0;
  return (
    <Modal title={item.itemName} onClose={onClose} backdropClose={false} busy={pending}
      footer={<><ModalCancel onClick={onClose} /><Button tone="primary" className={BIG} disabled={pending || bad} onClick={() => onSave({ itemCode: item.itemCode, actionType: type, qty: signed, refNo, remarks: "" })}>{pending ? "กำลังบันทึก…" : `บันทึก${MOVE_LABEL[type]}`}</Button></>}>
      <div className="space-y-4">
        <Chips label="ประเภทการปรับ" options={(Object.keys(MOVE_LABEL) as MoveForm["actionType"][]).map((t) => ({ value: t, label: MOVE_LABEL[t] }))} value={type} onChange={onType} />
        {type === "ADJUST" && <Chips label="เพิ่มหรือลด" options={[{ value: 0, label: "เพิ่มขึ้น" }, { value: 1, label: "ลดลง" }]} value={down ? 1 : 0} onChange={(v) => setDown(v === 1)} />}
        <Stepper label="จำนวน" value={qty} onChange={setQty} min={0} unit={item.unit} />
        <div className="text-center">
          <div className="text-sm text-muted">คงเหลือ</div>
          <div className="tnum text-xl font-semibold text-ink">{n0(item.currentStock)} → <span className={after < 0 ? "text-crit" : undefined}>{n0(after)}</span></div>
          {after < 0 && <p className="mt-1 text-sm text-warn">ยอดจะติดลบ — บันทึกได้</p>}
          {bad && <p className="mt-1 text-sm text-warn">ใส่จำนวนมากกว่า 0</p>}
        </div>
        <label className="block"><Lab>อ้างอิง (ไม่ใส่ก็ได้)</Lab><TextInput value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="เช่น เลขใบรับของ" /></label>
      </div>
    </Modal>
  );
}

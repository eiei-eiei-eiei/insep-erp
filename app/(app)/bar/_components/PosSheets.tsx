"use client";

/**
 * แผ่นล่างของหน้าขายบาร์บนมือถือ (D247): บิล · ตัวเลือกของเมนู (กดค้าง) · เปิดบิล · รับเงินแล้ว
 * ★ ทุกแผ่นใช้ `Modal` ตัวกลาง — ลากหัวขึ้นดูเต็มจอ ลากลง/ปุ่มย้อนกลับ = ปิด ได้มาเอง
 */
import { useState } from "react";
import type { BarMenu, CartLine } from "@/lib/bar/types";
import { customerLabel } from "@/lib/bar/customerName";
import { resolveLine } from "@/lib/bar/discount";
import { lineAmount } from "@/lib/bar/totals";
import { refsOf } from "@/lib/bar/houseSlot";
import { quickNames, servingsLeft } from "@/lib/bar/tray";
import { Combobox, Modal, ModalCancel, NumBox, SegmentedToggle, Select, TextBtn, TextInput, fmt } from "@/lib/shared/ui";
import { IconCheck, IconMoney, IconPlus } from "@/lib/shared/icons";
import { Button } from "@/lib/shared/page";
import { BilledLineRow, EditBillCustomer } from "./BilledLines";
import { RecipeCard, TrayRow } from "./PosParts";
import { ClosedInfo } from "./PosDialogs";
import { FlyingRows, ShortageNote, TotalRows } from "./PosNotes";
import type { Pos } from "./usePos";

const BIG = "min-h-[48px] flex-1 text-base";

/** แผ่นบิล — ตรวจของก่อนส่ง · แก้ส่วนลด · ยกเลิกรายการ · ยอด */
export function BillSheet({ p, onClose }: { p: Pos; onClose: () => void }) {
  const { sale, booth, tray, data, canWrite, busy } = p;
  const billed = !booth && sale ? sale.lines.filter((l) => !l.voidedAt) : [];
  const empty = tray.length + billed.length + p.flying.length === 0;
  const failed = p.flying.some((b) => b.state === "failed");
  const sending = p.flying.some((b) => b.state === "sending");
  return (
    <Modal
      title={booth ? "ขายเร็ว (บูธ)" : `บิล ${sale?.tabName || sale?.saleNo || ""}`}
      onClose={onClose}
      footer={canWrite && !empty && (
        booth || tray.length === 0 ? (
          <Button tone="primary" className={BIG} disabled={busy || failed || sending} onClick={p.startPay}>
            <IconMoney size={18} /> {sending ? "กำลังส่ง…" : `เก็บเงิน ${fmt(p.totals.grandTotal)}`}
          </Button>
        ) : (
          <Button tone="primary" className={BIG} disabled={busy || !p.canSend} onClick={() => void p.sendTray()}>
            {sending ? "กำลังส่ง…" : `ส่งเข้าบิล ${p.trayQty} — ตัดสต็อก`}
          </Button>
        )
      )}
    >
      {booth ? (
        canWrite && (
          <div className="mb-3 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Combobox
                value={p.boothCustomer}
                onChange={p.setBoothCustomer}
                options={[
                  { value: "", label: "— ไม่ระบุลูกค้า —" },
                  ...data.customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
                ]}
              />
            </div>
            <Button size="sm" disabled={busy} onClick={() => p.setAddCust({ pick: (id) => p.setBoothCustomer(id) })}>
              <IconPlus size={15} /> ลูกค้าใหม่
            </Button>
          </div>
        )
      ) : sale && canWrite && (
        p.editBill ? (
          <EditBillCustomer
            key={sale.saleNo}
            saleNo={sale.saleNo}
            tabName={sale.tabName}
            customerId={sale.customerId}
            customers={data.customers}
            busy={busy}
            onCancel={() => p.setEditBill(false)}
            onSave={(customerId, tabName) => p.saveBill(sale, customerId, tabName)}
          />
        ) : (
          <TextBtn tone="muted" onClick={() => p.setEditBill(true)} className="mb-1 text-left text-sm underline">
            แก้ชื่อบิล / ลูกค้า{sale.customerId ? ` (ตอนนี้: ${p.custOf(sale.customerId)})` : " (ยังไม่ระบุลูกค้า)"}
          </TextBtn>
        )
      )}

      {p.dropped && p.dropped.key === p.trayKey && (
        <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-raised px-3 py-1 text-sm text-muted">
          <span className="min-w-0 break-words">เอา {p.dropped.line.menuName} ออกแล้ว</span>
          <TextBtn onClick={p.undoDrop} className="shrink-0 text-sm font-semibold">เลิกทำ</TextBtn>
        </div>
      )}
      {tray.length > 0 && (
        <div className="mb-3 rounded-lg bg-raised p-2">
          <div className="mb-1 text-sm font-medium text-muted">{booth ? "รายการที่จะขาย" : "รอส่งเข้าบิล"} · {p.trayQty} รายการ</div>
          {tray.map((l, i) => (
            <TrayRow
              key={p.trayKeys[i]}
              line={l}
              canWrite={canWrite}
              hint={i === 0}
              pct={p.rawTray[i]?.lineDiscountPct ?? null}
              onBump={(by) => p.bump(i, by)}
              onQty={(v) => p.setQty(i, v)}
              onPatch={(x) => p.patchLine(i, x)}
              onDrop={() => p.dropLine(i)}
            />
          ))}
          <ShortageNote p={p} />
        </div>
      )}
      <FlyingRows p={p} />
      {sale && billed.length > 0 && (
        <div className="mb-3">
          <div className="mb-1 text-sm font-medium text-muted">ในบิลแล้ว</div>
          {billed.map((l) => (
            <BilledLineRow
              key={`${l.lineNo}:${l.amount}:${l.isComp}:${l.lineDiscountPct ?? ""}`}
              line={l}
              canWrite={canWrite}
              busy={busy}
              onSave={(patch) => p.saveLine(sale, l, patch)}
              onVoid={() => void p.voidLine(sale, l)}
            />
          ))}
        </div>
      )}
      {empty ? (
        <p className="py-6 text-center text-sm text-muted">ยังไม่มีรายการ — ปิดแผ่นนี้แล้วแตะเมนูได้เลย</p>
      ) : <TotalRows p={p} />}
      {sale && !booth && canWrite && (
        <div className="mt-6 border-t border-line-soft pt-3">
          <Button size="sm" tone="danger" disabled={busy} onClick={() => void p.voidTab(sale)}>ปิดบิลทิ้ง (ไม่รับเงิน)</Button>
        </div>
      )}
    </Modal>
  );
}

type DiscMode = "none" | "baht" | "pct" | "comp";
const DISC: readonly { value: DiscMode; label: string }[] = [
  { value: "none", label: "ไม่ลด" }, { value: "baht", label: "บาท" }, { value: "pct", label: "%" }, { value: "comp", label: "แถม" },
];

/** กดค้างที่เมนู (หรือปุ่ม ⋯) — จำนวน · ส่วนลด · แถม · สูตร · ทำได้อีกกี่ที่ */
export function MenuSheet({ p, menu, onClose, onAdd }: {
  p: Pos;
  menu: BarMenu;
  onClose: () => void;
  onAdd: (line: Partial<CartLine>) => void;
}) {
  const [qty, setQty] = useState(1);
  const [mode, setMode] = useState<DiscMode>("none");
  const [val, setVal] = useState<number | "">("");
  const n = val === "" ? 0 : Math.max(0, val);
  const line: Partial<CartLine> = {
    qty,
    isComp: mode === "comp",
    lineDiscount: mode === "baht" ? n : 0,
    lineDiscountPct: mode === "pct" && n > 0 ? n : null,
  };
  const amount = lineAmount(resolveLine({ menuId: menu.menuId, menuName: menu.name, qty, price: menu.price, ...line }));
  const left = servingsLeft(menu, p.data.items, refsOf(p.data));
  const waiting = p.pendingByMenu.get(menu.menuId) ?? 0;
  const step = "grid h-12 w-14 place-items-center text-2xl text-ink disabled:opacity-40";
  return (
    <Modal
      title={menu.name}
      onClose={onClose}
      footer={p.canWrite ? (
        <Button tone="primary" className={BIG} onClick={() => onAdd(line)}><IconPlus size={18} /> เพิ่ม {qty} · {fmt(amount)}</Button>
      ) : <ModalCancel onClick={onClose}>ปิด</ModalCancel>}
    >
      <p className="mb-3 text-sm text-muted">
        {fmt(menu.price)} บาท
        {left !== null && (
          <span className={qty + waiting > left ? "text-warn" : ""}> · ของในร้านพอทำอีกราว {left} ที่ (ตามสต็อกในระบบ)</span>
        )}
      </p>
      {p.canWrite && (
        <>
          <div className="mb-4 flex items-center gap-3">
            <span className="flex-1 text-sm text-muted">จำนวน</span>
            <div className="flex items-center rounded-xl border border-line">
              <TextBtn tone="inherit" aria-label="ลดจำนวน" disabled={qty <= 1} onClick={() => setQty((v) => Math.max(1, v - 1))} className={step}>−</TextBtn>
              <span className="tnum w-10 text-center text-xl font-bold text-ink">{qty}</span>
              <TextBtn tone="inherit" aria-label="เพิ่มจำนวน" onClick={() => setQty((v) => v + 1)} className={step}>＋</TextBtn>
            </div>
          </div>
          <div className="mb-4">
            <div className="mb-1 text-sm text-muted">ส่วนลดของรายการนี้</div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedToggle label="ส่วนลดของรายการนี้" options={DISC} value={mode} onChange={(m) => { setMode(m); setVal(""); }} />
              {(mode === "baht" || mode === "pct") && (
                <div className="w-24"><NumBox value={val} onChange={setVal} placeholder="0" /></div>
              )}
            </div>
            {mode === "baht" && qty > 1 && <p className="mt-1 text-xs text-muted">ลด {fmt(n)} บาท รวมทั้ง {qty} ที่ (ไม่ใช่ต่อที่)</p>}
            {mode === "comp" && <p className="mt-1 text-xs text-muted">ยอด 0 แต่ยังตัดสต็อกและนับต้นทุน</p>}
          </div>
        </>
      )}
      <div className="text-sm text-muted">สูตร</div>
      <RecipeCard boot={p.data} menuId={menu.menuId} />
    </Modal>
  );
}

/** เปิดบิล — แตะชื่อที่ใช้บ่อยหรือลูกค้าแล้วเปิดเลย ไม่ต้องพิมพ์ */
export function NewBillSheet({ p, reason, onOpened, onClose }: {
  p: Pos;
  /** แตะเมนูทั้งที่ยังไม่มีบิล — บอกว่าทำไมแผ่นนี้โผล่มา */
  reason: string | null;
  onOpened: (saleNo: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("บาร์");
  const { data, busy } = p;
  const typed = name.trim().toLowerCase();
  const people = data.customers.map((c) => ({ id: c.customerId, label: customerLabel(c) })).filter((c) => !typed || c.label.toLowerCase().includes(typed));
  const quick = quickNames(p.names, data.openSales.map((s) => s.tabName));
  const open = async (tab: string, cust: string | null) => {
    if (busy) return;
    const no = await p.openTab(tab, channel, cust);
    if (no) onOpened(no);
  };
  return (
    <Modal
      title="เปิดบิลใหม่"
      onClose={onClose}
      onSubmit={() => void open(name, null)}
      busy={busy}
      footer={
        <Button tone="primary" className={BIG} pending={busy} pendingText="กำลังเปิด…" onClick={() => void open(name, null)}>
          เปิดบิล{name.trim() ? ` "${name.trim()}"` : " (ไม่ใส่ชื่อ)"}
        </Button>
      }
    >
      {reason && <p className="mb-3 text-sm text-muted">{reason}</p>}
      <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="โต๊ะ 3 / พี่โอ๊ต" aria-label="ชื่อบิล" className="w-full" />
      {quick.length > 0 && !typed && (
        <div className="mt-3">
          <div className="mb-1 text-sm text-muted">ใช้บ่อยในเครื่องนี้ — แตะแล้วเปิดเลย</div>
          <div className="flex flex-wrap gap-2">
            {quick.map((q) => <Button key={q} size="sm" disabled={busy} onClick={() => void open(q, null)}>{q}</Button>)}
          </div>
        </div>
      )}
      <div className="mt-3">
        <div className="mb-1 flex items-center text-sm text-muted">
          <span className="flex-1">ลูกค้า — แตะแล้วเปิดในชื่อนั้น</span>
          <TextBtn disabled={busy} onClick={() => p.setAddCust({ pick: (id, label) => void open(name.trim() || label, id) })} className="text-sm">＋ ลูกค้าใหม่</TextBtn>
        </div>
        {people.slice(0, 8).map((c) => (
          <TextBtn key={c.id} tone="ink" disabled={busy} onClick={() => void open(name.trim() && !c.label.toLowerCase().includes(typed) ? name : c.label, c.id)} className="block w-full border-b border-line-soft py-2 text-left text-sm">
            {c.label}
          </TextBtn>
        ))}
        {people.length > 8 && <p className="py-2 text-xs text-muted">อีก {people.length - 8} คน — พิมพ์ชื่อด้านบนเพื่อค้น</p>}
        {people.length === 0 && <p className="py-2 text-xs text-muted">ไม่พบลูกค้าชื่อนี้ — เปิดบิลด้วยชื่อที่พิมพ์ได้เลย</p>}
      </div>
      {data.settings.channels.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-sm text-muted">ช่องทาง</div>
          <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option>บาร์</option>
            {data.settings.channels.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </div>
      )}
    </Modal>
  );
}

/** รับเงินแล้ว — ใบเสร็จ/ใบกำกับที่ลูกค้ามักขอหลังจ่าย */
export function ClosedSheet({ p }: { p: Pos }) {
  const { justClosed } = p;
  if (!justClosed) return null;
  const close = () => { p.setJustClosed(null); p.setTaxIssuing(false); };
  return (
    <Modal title="รับเงินแล้ว" onClose={close} busy={p.busy} footer={<Button tone="primary" className={BIG} onClick={close}>เสร็จ</Button>}>
      <div className="mb-3 text-center">
        <span className="mx-auto mb-1 grid h-12 w-12 place-items-center rounded-full bg-ok-bg text-ok"><IconCheck size={26} /></span>
        <div className="tnum text-3xl font-bold text-ink">{fmt(p.billOf(justClosed.sale, justClosed.discount).totals.grandTotal)}</div>
        <div className="text-sm text-muted">{justClosed.method}</div>
      </div>
      <ClosedInfo p={p} />
    </Modal>
  );
}

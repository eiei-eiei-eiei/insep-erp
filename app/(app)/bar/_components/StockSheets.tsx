"use client";

/** แผ่นงานของวัตถุดิบหนึ่งตัวบนมือถือ (D248): รับของเข้า · ของเสีย/ชิม · จุดเก็บ */
import { useState } from "react";
import type { BarBoot } from "../data";
import type { BarItem } from "@/lib/bar/types";
import { packToBase, numText } from "@/lib/bar/units";
import { bottleSize, qtyText } from "@/lib/bar/countDraft";
import { lowToBase, planReceive, receivePriceNotes, unitLabel, type QtyUnit } from "@/lib/bar/stockBatch";
import { cleanPlace, placeOptions, PLACE_MAX } from "@/lib/bar/places";
import { Field, Modal, ModalCancel, NumBox, SegmentedToggle, TextBtn, TextInput, fmt, useConfirm } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { showToast } from "@/lib/shared/toast";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { receiveBatchAction, setPlaceAction, wasteAction } from "../actions";
import { thrownText } from "@/lib/shared/dbError";
import { UnsureNote, useKeyedSave } from "./useKeyedSave";

const BIG = "min-h-[48px] w-full text-base";
type Done = () => Promise<void>;

/** ช่องจำนวนมีปุ่ม − / + ขนาดนิ้ว */
function Stepper({ value, onChange, label, step = 1 }: { value: number | ""; onChange: (v: number | "") => void; label: string; step?: number }) {
  const by = (d: number) => {
    const n = Math.max(0, Math.round(((value === "" ? 0 : value) + d) * 1e6) / 1e6);
    onChange(n === 0 ? "" : n);
  };
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1 text-xs font-medium text-muted">{label}</div>
      <div className="flex items-center gap-2">
      <Button aria-label="ลด" disabled={value === ""} onClick={() => by(-step)} className="h-12 w-12 shrink-0 text-xl">−</Button>
      <NumBox value={value} onChange={onChange} blankZero placeholder="0" className="min-h-[48px] min-w-0 flex-1 text-center text-xl font-semibold" />
      <Button aria-label="เพิ่ม" onClick={() => by(step)} className="h-12 w-12 shrink-0 text-xl">+</Button>
      </div>
    </div>
  );
}

/** บรรทัด "เหลือ เดิม → ใหม่" */
function AfterLine({ item, after }: { item: BarItem; after: number }) {
  return (
    <p className="tnum rounded-lg bg-raised px-3 py-2 text-sm text-muted">
      เหลือ {qtyText(item, item.qty)} → <b className={after < 0 ? "text-crit" : "text-ink"}>{qtyText(item, after)}</b>
    </p>
  );
}

function useSheetSave(onSaved: Done, onClose: () => void) {
  const saver = useKeyedSave();
  const { ask, confirmNode } = useConfirm();
  const [busy, setBusy] = useState(false);
  async function run(fn: (key: string) => Promise<{ ok: boolean; error?: string; data?: unknown }>, okText: string) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await saver.send(fn);
      showToast({ ok: r.ok, tag: "bar-item", text: r.ok ? okText : r.error ?? "บันทึกไม่สำเร็จ" });
      if (r.ok) onClose();
      await onSaved();
    } finally {
      setBusy(false);
    }
  }
  /** ปิดทั้งที่ยังไม่รู้ผล = ถามก่อน (กรอกใหม่อาจซ้ำ) */
  async function close() {
    if (saver.unsure && !(await ask(UNSURE_CLOSE))) return;
    onClose();
  }
  return { ...saver, busy, run, close, confirmNode };
}
export const UNSURE_CLOSE = {
  title: "ยังไม่รู้ว่าบันทึกเข้าไปแล้วหรือยัง",
  detail: "ถ้าปิดแล้วกรอกใหม่อาจซ้ำ — ดูยอดคงเหลือหรือประวัติของวัตถุดิบก่อนกรอกใหม่",
  confirmText: "ปิดแผ่นนี้",
  cancelText: "กลับไปส่งอีกครั้ง",
};

export function ReceiveSheet({ boot, item, onSaved, onClose }: { boot: BarBoot; item: BarItem; onSaved: Done; onClose: () => void }) {
  const { entityId } = useScreenEntity();
  const s = useSheetSave(onSaved, onClose);
  const [qty, setQty] = useState<number | "">(1);
  const [cost, setCost] = useState<number | "">("");
  const [source, setSource] = useState("");
  const plan = planReceive([{ itemId: item.itemId, qtyPack: qty, costTotal: cost }], boot.items);
  const base = qty === "" ? 0 : packToBase(qty, item.packSize);
  const last = Math.round(item.costPerUnit * base * 100) / 100;
  const notes = receivePriceNotes(plan.rows, boot.items);
  const pack = unitLabel(item, "pack");
  return (
    <Modal
      title={`รับของเข้า — ${item.name}`}
      onClose={() => void s.close()}
      busy={s.busy}
      footer={
        <Button
          tone="primary"
          className={BIG}
          pending={s.busy}
          pendingText="กำลังบันทึก…"
          disabled={plan.rows.length === 0}
          onClick={() => void s.run((key) => receiveBatchAction(entityId, { key, rows: plan.rows, source }), `รับ ${item.name} เข้าแล้ว ${numText(Number(qty))} ${pack}`)}
        >
          {s.unsure ? "ส่งอีกครั้ง" : "บันทึกรับของ"}
        </Button>
      }
    >
      <fieldset disabled={s.unsure || s.busy} className="min-w-0 space-y-3">
        <Stepper value={qty} onChange={setQty} label={`จำนวนที่รับ (${pack})`} />
        <Field label="ราคารวมที่จ่าย (เว้นว่างได้ ทุนคงเดิม)">
          <NumBox value={cost} onChange={setCost} placeholder="บาท" />
        </Field>
        {boot.canSeeCost && last > 0 && cost === "" && (
          <TextBtn tone="muted" onClick={() => setCost(last)} className="text-left text-sm underline">ใช้ราคาล็อตก่อน ({fmt(last)})</TextBtn>
        )}
        <Field label="ซื้อจาก (ไม่บังคับ)"><TextInput value={source} onChange={(e) => setSource(e.target.value)} placeholder="โรงกลั่น / 7-11" /></Field>
        <AfterLine item={item} after={item.qty + base} />
        {notes.free.length > 0 && <p className="text-sm text-warn">ราคาเป็น 0 = ได้ฟรี — ต้นทุนเฉลี่ยจะลดลง กำไรจะดูดีกว่าความจริง</p>}
        {boot.canSeeCost && notes.noCost.length > 0 && <p className="text-sm text-warn">ยังไม่เคยมีต้นทุน — ควรกรอกราคาที่จ่ายจริง ไม่งั้นต้นทุนเป็น 0</p>}
        {plan.errors.map((e) => <p key={e.text} className="text-sm text-warn">{e.text}</p>)}
      </fieldset>
      {s.unsure && <UnsureNote />}
      {s.confirmNode}
    </Modal>
  );
}

const WASTE_REASONS = [{ value: "เสียหาย", label: "เสีย / แตก / หมดอายุ" }, { value: "ชิม/เทสต์", label: "ชิม / เทสต์" }] as const;
export function WasteSheet({ item, onSaved, onClose }: { item: BarItem; onSaved: Done; onClose: () => void }) {
  const { entityId } = useScreenEntity();
  const s = useSheetSave(onSaved, onClose);
  const hasPack = (item.packSize ?? 0) > 0;
  // ของเป็นขวดมักเสียเป็น ml · ของเป็นลูก/แพ็กมักเสียทั้งชิ้น
  const [unit, setUnit] = useState<QtyUnit>(hasPack && bottleSize(item) === null ? "pack" : "base");
  const [qty, setQty] = useState<number | "">("");
  const [reason, setReason] = useState<(typeof WASTE_REASONS)[number]["value"]>("เสียหาย");
  const [note, setNote] = useState("");
  const base = lowToBase(qty, unit, item.packSize ?? "") ?? 0;
  const over = base > item.qty;
  const why = base <= 0 ? "กรอกจำนวนที่ทิ้งหรือชิมไป" : over ? `ในระบบเหลือ ${qtyText(item, item.qty)} — ถ้าของจริงมีมากกว่านี้ ให้นับสต็อกก่อน` : null;
  return (
    <Modal
      title={`ของเสีย / ชิม — ${item.name}`}
      onClose={() => void s.close()}
      busy={s.busy}
      footer={
        <Button
          tone="primary"
          className={BIG}
          pending={s.busy}
          pendingText="กำลังบันทึก…"
          disabled={why !== null && !s.unsure}
          onClick={() => void s.run((key) => wasteAction(entityId, { key, itemId: item.itemId, qty: base, reason, note }), `ตัด ${item.name} แล้ว ${numText(Number(qty))} ${unitLabel(item, unit)}`)}
        >
          {s.unsure ? "ส่งอีกครั้ง" : "ตัดสต็อก"}
        </Button>
      }
    >
      <fieldset disabled={s.unsure || s.busy} className="min-w-0 space-y-3">
        <SegmentedToggle label="เหตุผล" options={WASTE_REASONS} value={reason} onChange={setReason} />
        <Stepper value={qty} onChange={setQty} label={`จำนวนที่ตัด (${unitLabel(item, unit)})`} step={unit === "base" && (item.packSize ?? 0) >= 100 ? 10 : 1} />
        {hasPack && item.packSize !== 1 && (
          <SegmentedToggle
            label="หน่วย"
            options={[{ value: "base" as QtyUnit, label: item.unit }, { value: "pack" as QtyUnit, label: unitLabel(item, "pack") }]}
            value={unit}
            onChange={(u) => { setUnit(u); setQty(""); }}
          />
        )}
        <Field label="หมายเหตุ (ไม่บังคับ)"><TextInput value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {base > 0 && <AfterLine item={item} after={item.qty - base} />}
        {why && <p className="text-sm text-warn">{why}</p>}
      </fieldset>
      {s.unsure && <UnsureNote />}
      {s.confirmNode}
    </Modal>
  );
}

/** เลือกจุดเก็บให้วัตถุดิบที่เลือกไว้ — แตะชื่อ = ย้ายเลย (ย้ายกลับได้ ไม่กระทบยอด) */
export function PlaceSheet({ boot, ids, onSaved, onClose }: { boot: BarBoot; ids: readonly string[]; onSaved: Done; onClose: () => void }) {
  const { entityId } = useScreenEntity();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const picked = boot.items.filter((i) => ids.includes(i.itemId));
  const now = new Set(picked.map((i) => i.place ?? null));
  const one = now.size === 1 ? [...now][0] : undefined;
  async function move(place: string | null) {
    setBusy(true);
    try {
      const r = await setPlaceAction(entityId, picked.map((i) => i.itemId), place).catch((e) => ({ ok: false, error: thrownText(e, "ย้ายไม่สำเร็จ") }));
      showToast({ ok: r.ok, tag: "bar-item", text: r.ok ? (place ? `ย้าย ${picked.length} ตัวไป ${place} แล้ว` : `เอาจุดเก็บออก ${picked.length} ตัวแล้ว`) : r.error ?? "ย้ายไม่สำเร็จ" });
      if (r.ok) onClose();
      await onSaved();
    } finally {
      setBusy(false);
    }
  }
  const typed = cleanPlace(name);
  return (
    <Modal
      title={picked.length === 1 ? `จุดเก็บ — ${picked[0].name}` : `ย้าย ${picked.length} ตัวไปจุดเก็บ`}
      onClose={onClose}
      busy={busy}
      footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}
    >
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
        {placeOptions(boot.items).map((x) => (
          <Button key={x} aria-pressed={one === x} disabled={busy || one === x} onClick={() => void move(x)} className="min-h-[48px] break-words">
            {x}{one === x && " (ตอนนี้)"}
          </Button>
        ))}
      </div>
      <div className="mt-4">
        <Field label="หรือตั้งชื่อจุดใหม่">
          <div className="flex gap-2">
            <TextInput value={name} maxLength={PLACE_MAX} onChange={(e) => setName(e.target.value)} placeholder="เช่น ชั้นหลังร้าน" className="min-w-0 flex-1" />
            <Button tone="primary" disabled={busy || !typed} onClick={() => void move(typed)}>ย้าย</Button>
          </div>
        </Field>
      </div>
      {picked.some((i) => i.place) && (
        <TextBtn tone="muted" disabled={busy} onClick={() => void move(null)} className="mt-3 text-sm underline">เอาจุดเก็บออก</TextBtn>
      )}
    </Modal>
  );
}

"use client";

/** แผ่นของหน้าบันทึกบนมือถือ (D251) — ทุกแผ่นแก้ค่าใน `useEntry` ตรง ๆ (ปิดแผ่น = ค่าอยู่ในฟอร์มแล้ว ยังไม่บันทึกลงระบบ) */
import { useEffect } from "react";
import { itemTotal, lineTotalHeader, unitPriceHeader, type VatMode } from "@/lib/accounting/calc";
import { Button } from "@/lib/shared/page";
import { BIG, Stepper } from "@/lib/shared/phoneBits";
import { Combobox, Modal, SuggestInput, TextBtn, ToggleChip, TOGGLE_LOOK } from "@/lib/shared/ui";
import { hasContent, qn } from "./billItems";
import { DateChips, NumLine, SumLine } from "./phoneParts";
import { Field, NumBox, TextInput, fmt, todayISO } from "./ui";
import type { Entry } from "./useEntry";

/** ช่องที่แผ่นรายการ/ยอด/ใบกำกับใช้ — หน้าบันทึก (`useEntry`) กับหน้าแก้บิล (`EditBillPhone`) ส่งชุดเดียวกัน */
export type SheetForm = Pick<Entry,
  | "isPC" | "isCost" | "entityIsVat" | "noTaxSeller" | "effHasVat" | "setHasVat" | "vatMode" | "effVatMode" | "changeVatMode"
  | "items" | "setItem" | "removeItem" | "priceOf" | "onPrice" | "onQty" | "onDiscPct" | "onDiscBaht" | "itemCatOptions" | "itemJobOptions"
  | "txDate" | "changeTxDate" | "taxInvoiceNo" | "changeInvoiceNo" | "taxInvoiceDate" | "setTaxInvoiceDate"
  | "calc" | "discount" | "manualAmt" | "ovAfterDisc" | "setOvAfterDisc" | "ovVat" | "setOvVat" | "ovWht" | "setOvWht"
  | "effAfterDisc" | "effVat" | "effWht" | "effNet" | "lockAmounts" | "unlockAmounts"
> & { boot: Pick<Entry["boot"], "materials">; itemHist: Pick<Entry["itemHist"], "itemNames"> };
type VatPick = "no" | VatMode;
const VAT_PICKS: { value: VatPick; label: string }[] = [{ value: "no", label: "ไม่มี VAT" }, { value: "ex", label: "ไม่รวม VAT" }, { value: "in", label: "รวม VAT แล้ว" }];
/**
 * ภาษีมูลค่าเพิ่ม + ราคาที่กรอกเป็นแบบไหน ในปุ่มเดียว (จอคอมเป็นช่องติ๊ก + ปุ่มสลับแยกกัน)
 * ใบเช็คราคาไม่มี "ไม่มี VAT" — แค่บอกว่าราคาที่ร้านเสนอรวม VAT หรือยัง
 */
export function VatPicker({ e }: { e: SheetForm }) {
  const off = !e.isPC && (!e.entityIsVat || e.noTaxSeller);
  const now: VatPick = e.isPC || e.effHasVat ? e.vatMode : "no";
  function pick(v: VatPick) {
    if (!e.isPC) e.setHasVat(v !== "no");
    e.changeVatMode(v === "in" ? "in" : "ex");
  }
  return (
    <div role="group" aria-label="ราคาที่กรอกเป็น" className={`${TOGGLE_LOOK.segment.group} flex w-full`}>
      {VAT_PICKS.filter((o) => !e.isPC || o.value !== "no").map((o) => (
        <ToggleChip key={o.value} look="segment" on={now === o.value} disabled={off && o.value !== "no"} onClick={() => pick(o.value)} className="min-w-0 flex-1 px-1 text-sm disabled:opacity-50">{o.label}</ToggleChip>
      ))}
    </div>
  );
}
/** ไม่มี VAT = ราคาที่จ่ายจริง ไม่ต้องบอกว่ารวม/ไม่รวม */
const withVat = (e: SheetForm) => e.isPC || e.effHasVat;

/** แก้ 1 รายการ — ช่องและการคิดส่วนลดชุดเดียวกับตารางจอคอม */
export function ItemSheet({ e, i, onClose, onNext }: { e: SheetForm; i: number; onClose: () => void; onNext: () => void }) {
  const it = e.items[i];
  // ลบแถวแล้ว (หรือร่างเปลี่ยนใต้แผ่น) = ไม่มีอะไรให้แก้
  useEffect(() => { if (!it) onClose(); }, [it, onClose]);
  if (!it) return null;
  const filled = hasContent(it, e.effVatMode);
  return (
    <Modal
      title={it.itemName.trim() || (e.isCost ? "วัตถุดิบ" : "รายการ")}
      onClose={onClose}
      onSubmit={onClose}
      footer={
        <>
          <Button tone="danger" className="min-h-[48px] text-base" onClick={() => { e.removeItem(i); onClose(); }}>ลบ</Button>
          <Button className="min-h-[48px] flex-1 text-base" disabled={!filled} onClick={onNext}>ชิ้นต่อไป</Button>
          <Button tone="primary" className={BIG} onClick={onClose}>เสร็จ</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={e.isCost ? "วัตถุดิบ (เลือกจากรายชื่อในแอปผลิต)" : "ชื่อรายการ"}>
          {e.isCost ? (
            <Combobox aria-label="วัตถุดิบ" placeholder="— เลือกวัตถุดิบ —" value={it.itemName} onChange={(v) => e.setItem(i, { itemName: v })}
              options={e.boot.materials.map((m) => ({ value: m.name, label: m.name }))} />
          ) : (
            <SuggestInput options={e.itemHist.itemNames} value={it.itemName} onChange={(v) => e.setItem(i, { itemName: v })} placeholder="ชื่อสินค้า/บริการ" aria-label="ชื่อสินค้า/บริการ" />
          )}
        </Field>
        {/* จอ 320 วางคู่ไม่พอ — ขึ้นบรรทัดใหม่เอง */}
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-[1_1_180px]"><Stepper label="จำนวน" value={it.quantity} onChange={(v) => e.onQty(i, v)} /></div>
          <label className="block flex-[1_1_120px]">
            <span className="mb-1 block text-xs font-medium text-muted">{withVat(e) ? unitPriceHeader(e.vatMode) : "ราคา/หน่วย"}</span>
            <NumBox value={e.priceOf(it)} blankZero placeholder="0.00" onChange={(v) => e.onPrice(i, v === "" ? 0 : v)} className="min-h-[48px] text-right text-lg font-semibold" />
          </label>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <Field label="หมวดหมู่สินค้า"><SuggestInput options={e.itemCatOptions} value={it.itemCategory} onChange={(v) => e.setItem(i, { itemCategory: v })} aria-label="หมวดหมู่สินค้า" /></Field>
          <Field label="งาน"><SuggestInput options={e.itemJobOptions} value={it.itemJob} onChange={(v) => e.setItem(i, { itemJob: v })} aria-label="งาน" /></Field>
          {!e.isPC && <Field label="ลด %"><NumBox value={it.discPct} blankZero onChange={(v) => e.onDiscPct(i, v === "" ? 0 : v)} /></Field>}
          {!e.isPC && <Field label="ลด บาท"><NumBox value={it.discBaht} blankZero onChange={(v) => e.onDiscBaht(i, v === "" ? 0 : v)} /></Field>}
        </div>
        <SumLine k={withVat(e) ? lineTotalHeader(e.effVatMode) : "รวมรายการนี้"} v={fmt(itemTotal(qn(it.quantity), e.priceOf(it), e.isPC ? 0 : it.discBaht))} bold />
      </div>
    </Modal>
  );
}

export function DateSheet({ e, onClose }: { e: SheetForm; onClose: () => void }) {
  return (
    <Modal title="วันที่รายการ" onClose={onClose} onSubmit={onClose} footer={<Button tone="primary" className={BIG} onClick={onClose}>ตกลง</Button>}>
      <DateChips label="วันที่รายการ" value={e.txDate} today={todayISO()} onChange={e.changeTxDate} />
    </Modal>
  );
}

/** ใบกำกับภาษี — กรอกเลข = มี VAT ให้เอง (กติกาเดียวกับจอคอม) จึงให้เลือก รวม/ไม่รวม VAT ตรงนี้เลย */
export function InvoiceSheet({ e, vatNote, onClose }: { e: SheetForm; vatNote: string | null; onClose: () => void }) {
  return (
    <Modal title="ใบกำกับภาษี" onClose={onClose} onSubmit={onClose} footer={<Button tone="primary" className={BIG} onClick={onClose}>ตกลง</Button>}>
      <div className="space-y-3">
        <Field label="เลขที่ใบกำกับภาษี"><TextInput value={e.taxInvoiceNo} onChange={(ev) => e.changeInvoiceNo(ev.target.value)} placeholder="มีเลข = คิด VAT 7% ให้" /></Field>
        <Field label="วันที่ใบกำกับ"><TextInput type="date" value={e.taxInvoiceDate} onChange={(ev) => e.setTaxInvoiceDate(ev.target.value)} /></Field>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">ราคาในใบนี้</div>
          <VatPicker e={e} />
          {vatNote && <p className="mt-1.5 text-sm text-warn">{vatNote}</p>}
        </div>
      </div>
    </Modal>
  );
}

/** บิลล่าสุดของคู่ค้า — แตะ = เติมรายละเอียด/หมวดหมู่/รายการทั้งใบ (ปุ่มเดียวกับจอคอม) */
export function RecentSheet({ e, onClose }: { e: Entry; onClose: () => void }) {
  return (
    <Modal title={`บิลล่าสุดของ ${e.contactName}`} onClose={onClose}>
      <p className="mb-1 text-sm text-muted">แตะเพื่อเติมรายละเอียด หมวดหมู่ และรายการของบิลนั้น (แทนรายการที่กรอกไว้)</p>
      {e.contactBills.map((b) => (
        <button key={b.txId} type="button" onClick={() => { e.applyRecentBill(b); onClose(); }} className="flex min-h-[56px] w-full items-start gap-3 border-t border-line-soft py-2.5 text-left active:bg-raised">
          <span className="min-w-0 flex-1">
            <span className="block break-words text-ink">{b.description || b.items.map((x) => x.itemName).filter(Boolean).join(", ") || b.category || "-"}</span>
            <span className="mt-0.5 block text-sm text-muted">{e.d.date(b.date)} · {b.category || b.type} · {b.items.length} รายการ</span>
          </span>
          <span className="tnum shrink-0 font-semibold text-ink">{fmt(b.netAmount)}</span>
        </button>
      ))}
    </Modal>
  );
}

/** ที่มาของยอด + แก้ยอดเอง */
export function SumSheet({ e, onClose }: { e: SheetForm; onClose: () => void }) {
  return (
    <Modal title="ที่มาของยอด" onClose={onClose} onSubmit={onClose} footer={<Button tone="primary" className={BIG} onClick={onClose}>ตกลง</Button>}>
      <SumLine k="ยอดก่อนหักส่วนลดบิล" v={fmt(e.calc.baseAmount)} />
      {e.discount !== 0 && <SumLine k="ส่วนลดบิล" v={`−${fmt(e.discount)}`} />}
      {e.manualAmt ? (
        <div className="border-t border-line-soft py-1">
          <NumLine k="ยอดหลังหักส่วนลด" value={e.ovAfterDisc} onChange={(v) => e.setOvAfterDisc(v === "" ? 0 : v)} />
          <NumLine k="VAT" value={e.ovVat} onChange={(v) => e.setOvVat(v === "" ? 0 : v)} />
          <NumLine k="หัก ณ ที่จ่าย" value={e.ovWht} onChange={(v) => e.setOvWht(v === "" ? 0 : v)} />
        </div>
      ) : (
        <>
          <SumLine k="ยอดหลังหักส่วนลด" v={fmt(e.effAfterDisc)} />
          <SumLine k="VAT" v={fmt(e.effVat)} />
          <SumLine k="หัก ณ ที่จ่าย" v={e.effWht ? `−${fmt(e.effWht)}` : fmt(0)} />
        </>
      )}
      <SumLine k="ยอดสุทธิ" v={fmt(e.effNet)} bold />
      {e.manualAmt
        ? <><p className="text-sm text-warn">โหมดแก้ยอดเอง — 3 ค่านี้จะไม่คำนวณอัตโนมัติจนกดกลับ</p><TextBtn tone="brand" className="text-sm" onClick={e.lockAmounts}>กลับไปคำนวณอัตโนมัติ</TextBtn></>
        : <TextBtn tone="brand" className="text-sm" onClick={e.unlockAmounts}>แก้ยอดเอง (ให้ตรงใบจริง)</TextBtn>}
    </Modal>
  );
}

/** เครื่องคิดถอด WHT — คิดให้ดูอย่างเดียว ไม่แตะบิล */
export function ReverseWhtSheet({ e, onClose }: { e: Entry; onClose: () => void }) {
  return (
    <Modal title="เครื่องคิดถอด หัก ณ ที่จ่าย" onClose={onClose}>
      <p className="mb-2 text-sm text-muted">รู้ยอดที่จ่ายจริง อยากรู้ยอดก่อนหัก — คิดให้ดูอย่างเดียว ไม่แก้บิล</p>
      <NumLine k="ยอดสุทธิที่จ่าย" value={e.revNet} blankZero onChange={(v) => e.setRevNet(v === "" ? 0 : v)} />
      <NumLine k="อัตรา (%)" value={e.revRate} onChange={(v) => e.setRevRate(v === "" ? 0 : v)} />
      <SumLine k="ยอดก่อนหัก (ฐาน)" v={fmt(e.rev.base)} bold />
      <SumLine k="ภาษีหัก" v={fmt(e.rev.wht)} />
    </Modal>
  );
}

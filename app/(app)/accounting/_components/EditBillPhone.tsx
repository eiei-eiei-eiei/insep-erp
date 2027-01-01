"use client";

/**
 * แก้บิลบนมือถือ (D251) — หน้าตาเดียวกับหน้าบันทึก (แถวแตะเปิดแผ่น · รายการ 1 บรรทัดต่อชิ้น)
 * ★ วางอย่างเดียว: ค่าทุกช่อง การคิดยอด และการบันทึกอยู่ใน `EditBillModal` (BillsTab) ชุดเดียวกับจอคอม
 */
import { useEffect, useRef, useState } from "react";
import { ADVANCE_TYPE } from "@/lib/accounting/advance";
import { itemTotal, itemsHintText, missingInvoiceWarn } from "@/lib/accounting/calc";
import { PRICE_CHECK_NOTE, priceCheckHint } from "@/lib/accounting/priceCheck";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonText } from "@/lib/shared/page";
import { BIG, EditSheet, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { Modal, SegmentedToggle, SuggestInput, TextBtn } from "@/lib/shared/ui";
import type { BillFormType } from "@/lib/accounting/billForm";
import { hasContent, qn, type BillItem } from "./billItems";
import { DateSheet, InvoiceSheet, ItemSheet, SumSheet, VatPicker, type SheetForm } from "./EntryPhoneSheets";
import { MissingInvoiceWarn } from "./MissingInvoiceWarn";
import { Chips, Lab, NumLine } from "./phoneParts";
import type { Bootstrap, Contact } from "./types";
import { Field, Help, TextInput, fmt } from "./ui";
import { WhtBaseField } from "./WhtBaseField";

export type EditBill = SheetForm & {
  boot: Bootstrap;
  type: BillFormType; setType: (t: BillFormType) => void;
  category: string; setCategory: (v: string) => void; cats: string[];
  accountName: string; setAccountName: (v: string) => void; accountOptions: { account_name: string }[];
  contactName: string; setContactName: (v: string) => void; contactId: string; setContactId: (v: string) => void;
  nameMatches: Contact[]; multiBranch: boolean; effBranchId: string;
  description: string; setDescription: (v: string) => void;
  entId: string; setEntId: (v: string) => void; moveBlock: string | null; moveErr: string | null; moveWarns: string[];
  setDiscount: (v: number) => void; hasVat: boolean;
  hasWht: boolean; setHasWht: (v: boolean) => void; whtRate: number; setWhtRate: (v: number) => void;
  whtBaseInput: number | ""; setWhtBaseInput: (v: number | "") => void; whtWarns: string[]; whtNote: string | null;
  addItem: () => void; fillAll: (p: Partial<BillItem>) => void;
};
type Sheet = { k: "entity" | "contact" | "branch" | "date" | "cat" | "acc" | "inv" | "sum" | "bulk" } | { k: "item"; i: number };

export function EditBillPhone({ e, txId, loading, pending, save, onClose }: { e: EditBill; txId: string; loading: boolean; pending: boolean; save: () => void; onClose: () => void }) {
  return (
    <EditSheet
      title={`แก้ไขบิล ${txId}`}
      busy={pending}
      onClose={onClose}
      footer={loading ? undefined : () => (
        <>
          <div className="min-w-0 flex-1 text-left"><div className="text-xs text-muted">{e.isPC ? "เช็คราคา" : "ยอดสุทธิ"}</div><div className="tnum text-xl font-bold leading-tight text-ink">{e.isPC ? "ไม่ลงยอด" : fmt(e.effNet)}</div></div>
          <Button tone="primary" pending={pending} className={BIG} onClick={save}>บันทึกการแก้ไข</Button>
        </>
      )}
    >
      {(onDirty) => (loading ? <SkeletonText lines={5} what="บิล" /> : <Form e={e} onDirty={onDirty} />)}
    </EditSheet>
  );
}

function Form({ e, onDirty }: { e: EditBill; onDirty: (key: string, dirty: boolean) => void }) {
  const d = useDateFmt();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const close = () => setSheet(null);
  // ลากแผ่นลง/ปุ่มย้อนกลับ ตอนแก้ค้าง = ถามก่อนทิ้ง · เทียบกับค่าตอนเปิดบิล (พิมพ์แล้วลบกลับเหมือนเดิม = ไม่ถือว่าแก้)
  const now = JSON.stringify([e.type, e.category, e.accountName, e.contactName, e.contactId, e.description, e.entId, e.txDate, e.taxInvoiceNo, e.taxInvoiceDate, e.discount, e.hasVat, e.hasWht, e.whtRate, e.whtBaseInput, e.vatMode, e.manualAmt, e.manualAmt && [e.ovAfterDisc, e.ovVat, e.ovWht], e.items]);
  const first = useRef(now);
  useEffect(() => { onDirty("bill", now !== first.current); }, [now, onDirty]);

  const { items, effVatMode } = e;
  const rows = items.map((it, i) => ({ it, i }));
  function closeItem(i: number) {
    if (items.length > 1 && items[i] && !hasContent(items[i], effVatMode) && !items[i].itemName.trim()) e.removeItem(i);
    close();
  }
  function newItem() { e.addItem(); setSheet({ k: "item", i: items.length }); }
  const income = e.type === "รายรับ";
  const entity = e.boot.entities.find((x) => x.entity_id === e.entId);
  const branch = e.multiBranch ? e.nameMatches.find((c) => c.contact_id === e.effBranchId) : undefined;
  const rates = [...new Set([...e.boot.whtRates.map((r) => parseFloat(r)).filter((x) => x > 0), 1, 2, 3, 5, ...(e.whtRate > 0 ? [e.whtRate] : [])])].sort((a, b) => a - b);
  const contacts = e.boot.contacts;
  const k = sheet?.k;

  return (
    <div className="-mt-1">
      {e.isPC && <p className="mb-3 rounded-xl border border-warn-line bg-warn-bg p-3 text-sm text-warn">{PRICE_CHECK_NOTE}</p>}
      {e.type === "รายจ่าย" || income ? (
        <SegmentedToggle<BillFormType> label="ประเภท" value={e.type} onChange={e.setType} className="mb-3 flex w-full [&>button]:flex-1" options={[{ value: "รายจ่าย", label: "จ่าย" }, { value: "รายรับ", label: "รับ" }]} />
      ) : (
        <p className="mb-2 px-1 text-sm text-muted">ประเภท <b className="text-ink">{e.type}</b> — {e.type === ADVANCE_TYPE ? "เปลี่ยนประเภทไม่ได้ ใช้ปุ่ม เคลีย / ตัดเป็นส่วนตัว ในหน้าลูกหนี้-เจ้าหนี้" : "เปลี่ยนประเภทไม่ได้ ซื้อจริงให้บันทึกบิลรายจ่ายใหม่"}</p>
      )}
      <Group>
        {e.boot.entities.length > 1 && (
          <PickRow label="กิจการ" value={entity?.name ?? e.entId} reason={e.moveBlock && `ย้ายกิจการไม่ได้: ${e.moveBlock}`} onClick={() => setSheet({ k: "entity" })}
            note={(e.moveErr || e.moveWarns.length > 0) && <>{e.moveErr && <span className="block text-crit">{e.moveErr}</span>}{e.moveWarns.map((w) => <span key={w} className="block text-warn">{w}</span>)}</>} />
        )}
        <PickRow label={e.isPC ? "คู่ค้า/ร้าน" : income ? "ลูกค้า" : "คู่ค้า"} value={e.contactName} empty="ไม่ระบุ" onClick={() => setSheet({ k: "contact" })} />
        {e.multiBranch && <PickRow label="สาขา" value={branch?.branch || "สำนักงานใหญ่"} onClick={() => setSheet({ k: "branch" })} />}
        <PickRow label="วันที่" value={d.date(e.txDate)} onClick={() => setSheet({ k: "date" })} />
        {!e.isPC && <PickRow label="หมวดหมู่" value={e.category} miss onClick={() => setSheet({ k: "cat" })} />}
        {!e.isPC && <PickRow label="บัญชี" value={e.accountName} empty="ไม่ระบุ" onClick={() => setSheet({ k: "acc" })} />}
        {!e.isPC && <PickRow label="ใบกำกับภาษี" value={e.taxInvoiceNo && `${e.taxInvoiceNo}${e.taxInvoiceDate ? ` · ${d.date(e.taxInvoiceDate)}` : ""}`} empty="ไม่มี" onClick={() => setSheet({ k: "inv" })} />}
        <div className="border-t border-line-soft py-2"><TextInput value={e.description} aria-label={e.isPC ? "หมายเหตุ" : "รายละเอียด"} placeholder={e.isPC ? "หมายเหตุ" : "รายละเอียด"} onChange={(ev) => e.setDescription(ev.target.value)} /></div>
      </Group>

      <Group label={<>รายการ <Help>{e.isPC ? priceCheckHint(effVatMode) : itemsHintText(effVatMode)}</Help></>}>
        {rows.map(({ it, i }) => (
          <ListCard key={i} flat
            title={it.itemName.trim() || <span className="text-warn">ยังไม่มีชื่อรายการ</span>}
            menuTitle={it.itemName.trim() || "รายการ"}
            openLabel={`แก้ ${it.itemName.trim() || "รายการ"}`}
            amount={fmt(itemTotal(qn(it.quantity), e.priceOf(it), e.isPC ? 0 : it.discBaht))}
            sub={[`${qn(it.quantity)} × ${fmt(e.priceOf(it))}`, !e.isPC && it.discBaht ? `ลด ${fmt(it.discBaht)}` : "", it.itemCategory, it.itemJob].filter(Boolean).join(" · ")}
            onOpen={() => setSheet({ k: "item", i })}
            actions={[{ key: "remove", label: "ลบ", tone: "danger", onClick: () => e.removeItem(i) }]}
          />
        ))}
        <div className="flex border-t border-line-soft first:border-t-0">
          <TextBtn tone="brand" onClick={newItem} className="flex-1 text-center">＋ เพิ่มรายการ</TextBtn>
          {items.length > 1 && <TextBtn tone="muted" onClick={() => setSheet({ k: "bulk" })} className="flex-1 text-center text-sm">ใส่หมวด/งานทุกรายการ</TextBtn>}
        </div>
      </Group>

      {e.isPC ? <div className="mb-3"><Lab>ราคาที่ร้านเสนอ</Lab><VatPicker e={e} /></div> : (
        <Group label="ภาษีและส่วนลด">
          <div className="py-3">
            <VatPicker e={e} />
            <MissingInvoiceWarn text={missingInvoiceWarn(e.type, e.hasVat, e.taxInvoiceNo)} />
            <div className="mt-3"><Lab>หัก ณ ที่จ่าย</Lab>
              <Chips label="หัก ณ ที่จ่าย" value={e.hasWht ? e.whtRate : 0} onChange={(r) => { e.setHasWht(r > 0); e.setWhtRate(r); }} options={[{ value: 0, label: "ไม่หัก" }, ...rates.map((r) => ({ value: r, label: `${r}%` }))]} />
            </div>
            {e.hasWht && <NumLine k="อัตราอื่น (%)" value={e.whtRate} blankZero onChange={(v) => e.setWhtRate(v === "" ? 0 : v)} />}
            {e.hasWht && <WhtBaseField value={e.whtBaseInput} onChange={e.setWhtBaseInput} afterDiscount={e.effAfterDisc} warns={e.whtWarns} />}
            {e.whtNote && <p className="mt-1 text-sm text-warn">{e.whtNote}</p>}
            <div className="mt-3 border-t border-line-soft pt-2"><NumLine k="ส่วนลดบิล (บาท)" value={e.discount} blankZero placeholder="0.00" onChange={(v) => e.setDiscount(v === "" ? 0 : v)} /></div>
            <PickRow label="ที่มาของยอด" value={fmt(e.effNet)} note={e.manualAmt && <span className="text-warn">แก้ยอดเองอยู่ — ไม่คำนวณอัตโนมัติ</span>} onClick={() => setSheet({ k: "sum" })} />
          </div>
        </Group>
      )}
      <p className="px-1 text-sm text-faint">สถานะค้างชำระและกลุ่มงวด/โอนคงเดิม · ดูย้อนหลังได้ที่ <b>ตั้งค่า → ประวัติการแก้ไข</b></p>

      {k === "entity" && <PickSheet title="ย้ายไปกิจการ" value={e.entId} options={e.boot.entities.map((en) => ({ value: en.entity_id, label: en.name, sub: en.entity_id }))} onPick={e.setEntId} onClose={close} />}
      {k === "contact" && (
        <PickSheet title={income ? "ลูกค้า" : "คู่ค้า"} placeholder="พิมพ์ชื่อหรือเลขภาษี…" value={e.nameMatches.length === 1 ? e.nameMatches[0].contact_id : e.effBranchId}
          options={contacts.map((c) => ({ value: c.contact_id, label: c.name, find: c.tax_id ?? "", sub: [contacts.some((x) => x !== c && x.name === c.name) ? `สาขา ${c.branch || "สำนักงานใหญ่"}` : "", c.tax_id ? `เลขภาษี ${c.tax_id}` : "ไม่มีเลขภาษี"].filter(Boolean).join(" · ") }))}
          onPick={(id) => { const c = contacts.find((x) => x.contact_id === id); if (c) { e.setContactName(c.name); e.setContactId(id); } }}
          onNew={e.setContactName} newLabel="ใช้ชื่อ" onClear={() => e.setContactName("")} onClose={close} />
      )}
      {k === "branch" && <PickSheet title="เลือกสาขา" value={e.effBranchId} options={e.nameMatches.map((c) => ({ value: c.contact_id, label: `สาขา ${c.branch || "สำนักงานใหญ่"}`, sub: c.address ?? "" }))} onPick={e.setContactId} onClose={close} />}
      {k === "date" && <DateSheet e={e} onClose={close} />}
      {k === "cat" && <PickSheet title="หมวดหมู่" placeholder="พิมพ์ค้น หรือพิมพ์หมวดใหม่…" value={e.category} options={e.cats.map((c) => ({ value: c, label: c }))} onPick={e.setCategory} onNew={e.setCategory} newLabel="ใช้หมวดใหม่" onClose={close} />}
      {k === "acc" && <PickSheet title="บัญชี" value={e.accountName} options={e.accountOptions.map((a) => ({ value: a.account_name, label: a.account_name }))} onPick={e.setAccountName} onClear={() => e.setAccountName("")} onClose={close} />}
      {k === "inv" && <InvoiceSheet e={e} vatNote={null} onClose={close} />}
      {k === "sum" && <SumSheet e={e} onClose={close} />}
      {k === "bulk" && <BulkSheet e={e} onClose={close} />}
      {sheet?.k === "item" && <ItemSheet key={sheet.i} e={e} i={sheet.i} onClose={() => closeItem(sheet.i)} onNext={newItem} />}
    </div>
  );
}

/** ทั้งบิลมักเป็นงานเดียวกัน — ใส่ทีเดียว · ช่องที่ว่าง = ไม่แตะค่าเดิม */
function BulkSheet({ e, onClose }: { e: EditBill; onClose: () => void }) {
  const [cat, setCat] = useState("");
  const [job, setJob] = useState("");
  const patch = { ...(cat.trim() ? { itemCategory: cat.trim() } : {}), ...(job.trim() ? { itemJob: job.trim() } : {}) };
  const none = Object.keys(patch).length === 0;
  return (
    <Modal title="ใส่หมวด/งานทุกรายการ" onClose={onClose} footer={<Button tone="primary" className={BIG} disabled={none} onClick={() => { e.fillAll(patch); onClose(); }}>ใส่ทั้ง {e.items.length} รายการ</Button>}>
      <div className="space-y-3">
        <Field label="หมวดหมู่สินค้า"><SuggestInput options={e.itemCatOptions} value={cat} onChange={setCat} aria-label="หมวดหมู่ที่จะใส่ทุกรายการ" /></Field>
        <Field label="งาน"><SuggestInput options={e.itemJobOptions} value={job} onChange={setJob} aria-label="งานที่จะใส่ทุกรายการ" /></Field>
        <p className="text-sm text-muted">ช่องที่เว้นว่างไว้ = ไม่แตะค่าเดิมของบิล</p>
      </div>
    </Modal>
  );
}

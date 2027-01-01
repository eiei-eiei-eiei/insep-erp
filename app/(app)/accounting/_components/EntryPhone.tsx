"use client";

/**
 * หน้าบันทึกบิลบนมือถือ (D251) — แถวแตะแล้วเปิดแผ่น · รายการ 1 บรรทัดต่อชิ้น · ยอด + ปุ่มบันทึกลอยเหนือแถบล่าง
 * ★ วางอย่างเดียว: ค่าทุกช่อง การคิดยอด การตรวจ และการบันทึกอยู่ใน `useEntry` ชุดเดียวกับจอคอม
 */
import { useCallback, useEffect, useState } from "react";
import { ADVANCE_TYPE } from "@/lib/accounting/advance";
import { itemTotal, itemsHintText, missingInvoiceWarn, WHT_BASE_INST_REASON } from "@/lib/accounting/calc";
import { addDaysISO, entryDockText, ENTRY_READONLY_TEXT, NO_TAX_ID_VAT_REASON } from "@/lib/accounting/entryForm";
import { PRICE_CHECK_NOTE, PRICE_CHECK_TYPE, priceCheckHint } from "@/lib/accounting/priceCheck";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { chipCls, Dock, Group, PickRow, PickSheet, type PickOption } from "@/lib/shared/phoneBits";
import { SegmentedToggle, TextBtn } from "@/lib/shared/ui";
import { hasContent, qn } from "./billItems";
import { DateSheet, InvoiceSheet, ItemSheet, RecentSheet, ReverseWhtSheet, SumSheet, VatPicker } from "./EntryPhoneSheets";
import { MissingInvoiceWarn } from "./MissingInvoiceWarn";
import { Chips, Lab, NumLine } from "./phoneParts";
import { Help, NumBox, TextInput, fmt } from "./ui";
import type { Entry, EntryType } from "./useEntry";
import { WhtBaseField } from "./WhtBaseField";

type Sheet =
  | { k: "entity" | "contact" | "branch" | "date" | "cat" | "acc" | "for" | "inv" | "recent" | "sum" | "rev" }
  | { k: "item"; i: number };
const DUE_DAYS = [7, 15, 30] as const;

export function EntryPhone({ e, active, readOnly }: { e: Entry; active: boolean; readOnly: boolean }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // แท็บถูกซ่อนด้วย CSS ไม่ได้ถอดออก — แผ่นที่เปิดค้างจะล็อกเลื่อนหน้าของแท็บใหม่
  useEffect(() => { if (!active) setSheet(null); }, [active]);
  // บันทึกแล้ว = กรอกใบต่อไปจากบนสุด (ฟอร์มยาวเกินจอ ไม่งั้นค้างอยู่ท้ายฟอร์มเปล่า)
  const { savedCount, items, effVatMode, removeItem } = e;
  useEffect(() => { if (savedCount > 0) window.scrollTo({ top: 0, behavior: "smooth" }); }, [savedCount]);
  const close = useCallback(() => setSheet(null), []);

  if (readOnly) return <p className="rounded-xl border border-line bg-card p-4 text-center text-muted">{ENTRY_READONLY_TEXT}</p>;

  const rows = items.map((it, i) => ({ it, i })).filter(({ it }) => hasContent(it, effVatMode));
  /** แถวว่างที่มีอยู่แล้ว (ฟอร์มใหม่มี 1 แถวเสมอ) ใช้ก่อน ไม่งั้นได้แถวเปล่าซ้อนกัน */
  function newItem() {
    const blank = items.findIndex((it) => !hasContent(it, effVatMode));
    if (blank < 0) e.addItem();
    setSheet({ k: "item", i: blank < 0 ? items.length : blank });
  }
  function closeItem(i: number) {
    if (items.length > 1 && items[i] && !hasContent(items[i], effVatMode)) removeItem(i);
    close();
  }
  const income = e.type === "รายรับ";
  const unpaid = (e.isApAr || e.isInst) && !e.isAdvance;
  const vatNote = !e.entityIsVat ? "กิจการนี้ไม่ได้จดทะเบียน VAT" : e.noTaxSeller ? `เลือกมี VAT ไม่ได้ — ${NO_TAX_ID_VAT_REASON}` : null;
  const invWarn = missingInvoiceWarn(e.type, e.effHasVat, e.taxInvoiceNo);
  const branch = e.multiBranch ? e.nameMatches.find((c) => c.contact_id === e.effBranchId) : undefined;
  const payNow = e.isInst ? "inst" : !e.isApAr ? "now" : DUE_DAYS.find((n) => e.dueDate === addDaysISO(e.txDate, n)) ?? "other";
  function pickPay(v: string | number) {
    e.toggleInst(v === "inst"); // ปิดของอีกฝั่งให้เอง
    if (v === "inst") return;
    e.toggleApAr(v !== "now");
    if (typeof v === "number") e.setDueDate(addDaysISO(e.txDate, v));
  }
  const contactOpts: PickOption[] = e.contactOptions.map((c) => ({
    value: c.contact_id, label: c.name, find: c.tax_id ?? "",
    sub: [e.contactOptions.some((x) => x !== c && x.name === c.name) ? `สาขา ${c.branch || "สำนักงานใหญ่"}` : "", c.tax_id ? `เลขภาษี ${c.tax_id}` : "ไม่มีเลขภาษี"].filter(Boolean).join(" · "),
  }));
  const k = sheet?.k;

  return (
    <div>
      <SegmentedToggle<EntryType>
        label="ประเภท"
        value={e.type}
        onChange={e.changeType}
        className="mb-3 flex w-full [&>button]:min-w-0 [&>button]:flex-1 [&>button]:px-1 [&>button]:text-sm"
        options={[
          { value: "รายจ่าย", label: "จ่าย" },
          { value: "รายรับ", label: "รับ" },
          ...(e.canAdvance || e.isAdvance ? [{ value: ADVANCE_TYPE, label: "สำรองจ่าย" }] : []),
          { value: PRICE_CHECK_TYPE, label: "เช็คราคา" },
        ] as { value: EntryType; label: string }[]}
      />
      {e.isPC && <p className="mb-3 rounded-xl border border-warn-line bg-warn-bg p-3 text-sm text-warn">{PRICE_CHECK_NOTE}</p>}
      {e.isAdvance && (
        <p className="mb-3 rounded-xl border border-warn-line bg-warn-bg p-3 text-sm text-warn">
          สำรองจ่าย: เงินออกจากบัญชีที่เลือกทันที แต่ <b>ยังไม่เข้าค่าใช้จ่ายและภาษีของใครเลย</b> จนกว่าจะกดเคลียที่หน้า <b>ลูกหนี้-เจ้าหนี้</b> — ตอนเคลียระบบสร้างบิลรายจ่ายของ{e.advanceForName || "กิจการนั้น"}ให้ และรับเงินคืนเข้าบัญชีของคุณ
        </p>
      )}

      {!e.ambiguous && <p className="px-1 text-sm text-faint">{e.isAdvance ? "จ่ายโดยกิจการ" : "บันทึกเข้ากิจการ"} <b className="font-medium text-muted">{e.effEntityName || e.effEntity}</b></p>}
      <Group>
        {e.ambiguous && <PickRow label="บันทึกเข้ากิจการ" value={`${e.effEntity} — ${e.effEntityName}`} note={<span className="text-warn">ดู “ทุกกิจการ” อยู่ — ตรวจว่าเลือกกิจการถูก</span>} onClick={() => setSheet({ k: "entity" })} />}
        <PickRow label={e.isPC ? "คู่ค้า/ร้าน" : income ? "ลูกค้า" : "คู่ค้า"} value={e.contactName} note={e.filled && <span className="flex items-center gap-2"><span className="min-w-0 flex-1">{e.filled.text}</span><TextBtn tone="brand" onClick={e.filled.undo} className="shrink-0 text-sm">เลิกทำ</TextBtn></span>} onClick={() => setSheet({ k: "contact" })} />
        {e.multiBranch && <PickRow label="สาขา" value={branch?.branch || "สำนักงานใหญ่"} note={<span className="text-warn">คู่ค้านี้มี {e.nameMatches.length} สาขา — เลือกให้ถูกก่อนบันทึก (ออกเอกสาร/ภพ.30 ตามสาขานี้)</span>} onClick={() => setSheet({ k: "branch" })} />}
        {e.contactBills.length > 0 && <PickRow label="บิลล่าสุดของรายนี้" value={`${e.contactBills.length} ใบ`} onClick={() => setSheet({ k: "recent" })} />}
        <PickRow label="วันที่" value={e.d.date(e.txDate)} onClick={() => setSheet({ k: "date" })} />
        {!e.isPC && <PickRow label="หมวดหมู่" value={e.category} miss onClick={() => setSheet({ k: "cat" })}
          note={e.forwardErr ? <span className="text-crit">{e.forwardErr}</span> : e.isCost ? <span className="text-warn">จะรับวัตถุดิบเข้าสต็อกผลิตอัตโนมัติ (ชื่อรายการต้องตรงรายชื่อวัตถุดิบ)</span> : null} />}
        {e.isAdvance && <PickRow label="สำรองจ่ายให้" value={e.advanceForName} miss onClick={() => setSheet({ k: "for" })} />}
        {!e.isPC && <PickRow label={income ? "เงินเข้าบัญชี" : e.isAdvance ? "จ่ายจากบัญชี (ของคนจ่าย)" : "จ่ายจากบัญชี"} value={unpaid ? "" : e.accountName} empty={unpaid ? "เติมตอนชำระ" : "เลือก"} miss={!unpaid && !income} reason={unpaid ? "ตั้งค้างไว้ — เลือกบัญชีตอนกดชำระ" : null} onClick={() => setSheet({ k: "acc" })} />}
        {!e.isPC && <PickRow label="ใบกำกับภาษี" value={e.taxInvoiceNo && `${e.taxInvoiceNo}${e.taxInvoiceDate ? ` · ${e.d.date(e.taxInvoiceDate)}` : ""}`} empty="ไม่มี" onClick={() => setSheet({ k: "inv" })} />}
        <div className="border-t border-line-soft py-2"><TextInput value={e.description} aria-label={e.isPC ? "หมายเหตุ" : "รายละเอียด"} placeholder={e.isPC ? "หมายเหตุ (ไม่ใส่ก็ได้)" : "รายละเอียด (ไม่ใส่ก็ได้)"} onChange={(ev) => e.setDescription(ev.target.value)} /></div>
      </Group>

      <Group label={<>รายการ <Help>{e.isPC ? priceCheckHint(e.effVatMode) : itemsHintText(e.effVatMode)}</Help></>}>
        {rows.map(({ it, i }) => (
          <ListCard
            key={i}
            flat
            title={it.itemName.trim() || <span className="text-warn">ยังไม่มีชื่อรายการ</span>}
            menuTitle={it.itemName.trim() || "รายการ"}
            openLabel={`แก้ ${it.itemName.trim() || "รายการ"}`}
            amount={fmt(itemTotal(qn(it.quantity), e.priceOf(it), e.isPC ? 0 : it.discBaht))}
            sub={[`${qn(it.quantity)} × ${fmt(e.priceOf(it))}`, !e.isPC && it.discBaht ? `ลด ${fmt(it.discBaht)}` : "", it.itemCategory, it.itemJob].filter(Boolean).join(" · ")}
            onOpen={() => setSheet({ k: "item", i })}
            actions={[{ key: "remove", label: "ลบ", tone: "danger", onClick: () => removeItem(i) }]}
          />
        ))}
        <TextBtn tone="brand" onClick={newItem} className="w-full border-t border-line-soft text-center first:border-t-0">＋ เพิ่มรายการ</TextBtn>
      </Group>
      {e.past.length > 0 && (
        <div className="mb-3">
          <Lab>{income ? "เคยขายให้รายนี้" : e.isPC ? "เคยถามราคา/ซื้อจากร้านนี้" : "เคยซื้อจากร้านนี้"} แตะเพื่อเพิ่ม (ราคาครั้งล่าสุด)</Lab>
          <div className="flex flex-wrap gap-2">
            {e.past.slice(0, 12).map((it) => (
              <TextBtn key={it.itemName} tone="inherit" onClick={() => setSheet({ k: "item", i: e.addPast(it) })} className={`${chipCls(false)} max-w-full truncate`}>
                {it.itemName} <span className="tnum text-muted">{fmt(e.priceOf({ ...it, discPct: 0, discBaht: 0 }))}</span>
              </TextBtn>
            ))}
          </div>
        </div>
      )}

      {e.isPC ? (
        <div className="mb-3"><Lab>ราคาที่ร้านเสนอ</Lab><VatPicker e={e} /></div>
      ) : (
        <>
          <Group label="ภาษีและส่วนลด">
            <div className="py-3">
              <VatPicker e={e} />
              {vatNote && <p className="mt-1.5 text-sm text-warn">{vatNote}</p>}
              <MissingInvoiceWarn text={invWarn} />
              <div className="mt-3"><Lab>หัก ณ ที่จ่าย</Lab>
                <Chips label="หัก ณ ที่จ่าย" value={e.hasWht ? e.whtRate : 0} onChange={(r) => { e.setHasWht(r > 0); e.setWhtRate(r); }}
                  options={[{ value: 0, label: "ไม่หัก" }, ...e.whtRateOptions.filter((r) => r > 0).map((r) => ({ value: r, label: `${r}%` }))]} />
              </div>
              {e.hasWht && <WhtBaseField value={e.whtBaseInput} onChange={e.setWhtBaseInput} afterDiscount={e.effAfterDisc} warns={e.whtWarns} blockedReason={e.isInst && !e.isAdvance ? WHT_BASE_INST_REASON : null} />}
              <div className="mt-3 border-t border-line-soft pt-2"><NumLine k="ส่วนลดท้ายบิล (บาท)" value={e.discount} blankZero placeholder="0.00" onChange={(v) => e.setDiscount(v === "" ? 0 : v)} /></div>
              <TextBtn tone="brand" className="text-sm" onClick={() => setSheet({ k: "rev" })}>เครื่องคิดถอด หัก ณ ที่จ่าย</TextBtn>
            </div>
          </Group>

          <Group label={income ? "รับเงิน" : "จ่ายเงิน"}>
            <div className="py-3">
              {e.isAdvance ? <p className="text-sm text-muted">สำรองจ่ายตั้งค้างหรือแบ่งงวดไม่ได้ — เป็นเงินที่จ่ายออกไปแล้วจริง</p> : (
                <Chips<string | number> label={income ? "รับเงิน" : "จ่ายเงิน"} value={payNow} onChange={pickPay}
                  options={[{ value: "now", label: income ? "รับแล้ว" : "จ่ายแล้ว" }, ...DUE_DAYS.map((n) => ({ value: n, label: `ค้าง ${n} วัน` })), { value: "other", label: "ค้าง วันอื่น" }, { value: "inst", label: "แบ่งงวด" }]} />
              )}
              {e.isApAr && !e.isAdvance && (
                <div className="mt-3"><Lab>ครบกำหนด ({income ? "ลูกหนี้" : "เจ้าหนี้"})</Lab><TextInput type="date" aria-label="วันครบกำหนด" value={e.dueDate} onChange={(ev) => e.setDueDate(ev.target.value)} /></div>
              )}
              {e.isInst && !e.isAdvance && <Installments e={e} />}
            </div>
          </Group>
        </>
      )}
      <div className="text-center"><TextBtn tone="faint" onClick={e.clearForm} className="px-4 text-sm">ล้างฟอร์ม</TextBtn></div>

      <Dock show={active}>
        <div className="flex items-center gap-3">
          <button type="button" disabled={e.isPC} onClick={() => setSheet({ k: "sum" })} className="min-h-[48px] min-w-0 flex-1 text-left">
            <span className="tnum block text-xl font-bold leading-tight text-ink">{e.isPC ? "ไม่ลงยอด" : fmt(e.effNet)}</span>
            <span className={`block text-sm leading-tight ${e.lacks.length ? "text-warn" : "text-muted"}`}>
              {entryDockText({ lacks: e.lacks, type: e.type, count: rows.length, vat: fmt(e.effVat), wht: fmt(e.effWht), hasVat: e.effHasVat || e.effVat !== 0, hasWht: e.effWht !== 0 })}
            </span>
          </button>
          <Button tone="primary" pending={e.pending} pendingText="กำลังบันทึก…" disabled={e.lacks.length > 0} onClick={e.doSave} className="min-h-[48px] shrink-0 px-7 text-base">บันทึก</Button>
        </div>
      </Dock>

      {k === "entity" && <PickSheet title="บันทึกเข้ากิจการ" value={e.effEntity} options={e.boot.entities.map((en) => ({ value: en.entity_id, label: en.name, sub: en.entity_id }))} onPick={e.setPickedEntity} onClose={close} />}
      {k === "contact" && (
        <PickSheet title={income ? "ลูกค้า" : "คู่ค้า"} placeholder="พิมพ์ชื่อหรือเลขภาษี…" options={contactOpts}
          value={e.nameMatches.length === 1 ? e.nameMatches[0].contact_id : e.effBranchId}
          onPick={(id) => { const c = e.contactOptions.find((x) => x.contact_id === id); if (c) e.pickContact(c); }}
          onNew={(name) => e.setContactName(name)} newLabel="ใช้ชื่อ" onClear={() => e.setContactName("")} onClose={close}
          footer={<Button className="min-h-[48px] w-full text-base" onClick={() => { close(); e.setShowContactModal(true); }}>＋ เพิ่มคู่ค้าใหม่ (มีเลขภาษี/ที่อยู่)</Button>} />
      )}
      {k === "branch" && <PickSheet title="เลือกสาขา" value={e.effBranchId} options={e.nameMatches.map((c) => ({ value: c.contact_id, label: `สาขา ${c.branch || "สำนักงานใหญ่"}`, sub: c.address ?? "" }))} onPick={(id) => { const c = e.nameMatches.find((x) => x.contact_id === id); if (c) e.pickContact(c); }} onClose={close} />}
      {k === "date" && <DateSheet e={e} onClose={close} />}
      {k === "cat" && <PickSheet title="หมวดหมู่" placeholder="พิมพ์ค้น หรือพิมพ์หมวดใหม่…" value={e.category} options={[...e.cats, ...e.extraCats].map((c) => ({ value: c, label: c }))} onPick={e.setCategory} onNew={e.setCategory} newLabel="ใช้หมวดใหม่" onClose={close} />}
      {k === "for" && <PickSheet title="สำรองจ่ายให้กิจการ" value={e.effAdvanceFor} options={e.targetOptions.map((en) => ({ value: en.entity_id, label: en.name, sub: en.entity_id }))} onPick={e.setAdvanceFor} onClose={close} />}
      {k === "acc" && <PickSheet title={income ? "เงินเข้าบัญชี" : "จ่ายจากบัญชี"} value={e.accountName} options={e.accountOptions.map((a) => ({ value: a.account_name, label: a.account_name }))} onPick={e.setAccountName} onClear={() => e.setAccountName("")} empty="ยังไม่มีบัญชีเงินของกิจการนี้ — เพิ่มที่หน้า ตั้งค่า" onClose={close} />}
      {k === "inv" && <InvoiceSheet e={e} vatNote={vatNote} onClose={close} />}
      {k === "recent" && <RecentSheet e={e} onClose={close} />}
      {k === "sum" && <SumSheet e={e} onClose={close} />}
      {k === "rev" && <ReverseWhtSheet e={e} onClose={close} />}
      {sheet?.k === "item" && <ItemSheet key={sheet.i} e={e} i={sheet.i} onClose={() => closeItem(sheet.i)} onNext={newItem} />}
    </div>
  );
}

/** แบ่งจ่ายหลายงวด — ทุกงวดเป็นหนี้ค้าง · ยอดงวดจาก `splitInstallments` ตัวเดียวกับที่บันทึก */
function Installments({ e }: { e: Entry }) {
  const bad = Math.abs(e.instSumPct - 100) >= 0.01;
  return (
    <div className="mt-3">
      <p className="mb-1 text-sm text-muted">ทุกงวดเป็นหนี้ค้าง กดชำระทีละงวดได้ที่หน้า ลูกหนี้-เจ้าหนี้</p>
      {e.insts.map((it, i) => (
        <div key={i} className="border-t border-line-soft py-2">
          <div className="flex items-center justify-between"><span className="text-sm font-medium text-muted">งวดที่ {i + 1}</span><span className="tnum font-semibold text-ink">{fmt(e.instRows[i]?.netAmount ?? 0)}</span></div>
          <div className="mt-1 flex items-center gap-2">
            <label className="w-20 shrink-0"><span className="sr-only">งวดที่ {i + 1} กี่ %</span><NumBox value={it.percent} blankZero placeholder="%" onChange={(v) => e.setInsts((p) => p.map((x, j) => (j === i ? { ...x, percent: v === "" ? 0 : v } : x)))} className="text-right" /></label>
            <span className="text-sm text-muted">%</span>
            <div className="min-w-0 flex-1"><TextInput type="date" aria-label={`งวดที่ ${i + 1} ครบกำหนด`} value={it.dueDate} onChange={(ev) => e.setInsts((p) => p.map((x, j) => (j === i ? { ...x, dueDate: ev.target.value } : x)))} /></div>
            <TextBtn tone="crit" aria-label={`ลบงวดที่ ${i + 1}`} onClick={() => e.setInsts((p) => p.filter((_, j) => j !== i))} className="shrink-0">✕</TextBtn>
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between border-t border-line-soft">
        <TextBtn tone="brand" onClick={() => e.setInsts((p) => [...p, { percent: 0, dueDate: "" }])} className="text-sm">＋ เพิ่มงวด</TextBtn>
        <span className={`text-sm ${bad ? "text-crit" : "text-muted"}`}>รวม {e.instSumPct}% (ต้อง 100%)</span>
      </div>
    </div>
  );
}

"use client";

import { itemTotal, lineTotalHeader, unitPriceHeader, itemsHintText, missingInvoiceWarn, WHT_BASE_INST_REASON } from "@/lib/accounting/calc";
import { isAddRowKey, ITEM_KEYS_HINT, NO_TAX_ID_VAT_REASON } from "@/lib/accounting/entryForm";
import { qn } from "./billItems";
import { VatModeCard } from "./VatModeCard";
import { MissingInvoiceWarn } from "./MissingInvoiceWarn";
import { WhtBaseField } from "./WhtBaseField";
import { useEntry, type Entry, type EntryProps, type EntryType } from "./useEntry";
import { ContactModal } from "./ContactModal";
import { EntryPhone } from "./EntryPhone";
import { SkeletonCard } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { Card, Field, NumBox, NumInput, SaveButton, Select, TextInput, fmt } from "./ui";
import { SuggestInput, Combobox, TextBtn } from "@/lib/shared/ui";
import { IconTrash } from "@/lib/shared/icons";
import { ADVANCE_TYPE } from "@/lib/accounting/advance";
import { PRICE_CHECK_TYPE, PRICE_CHECK_OPTION_LABEL, PRICE_CHECK_NOTE, priceCheckHint } from "@/lib/accounting/priceCheck";

/** สมองอยู่ `useEntry` · มือถือกับจอคอมต่างกันแค่การวาง (D251) */
export function EntryTab({ active, readOnly, ...props }: EntryProps & { active: boolean; readOnly: boolean }) {
  const e = useEntry(props);
  const phone = usePhone();
  return (
    <>
      {phone ? <EntryPhone e={e} active={active} readOnly={readOnly} /> : (
        <>
          {/* server ไม่รู้ขนาดจอ — มือถือเห็นโครงร่างก่อนเสี้ยววินาที แทนฟอร์มจอคอม */}
          <div className="md:hidden"><SkeletonCard rows={5} cols={2} /></div>
          <div className="max-md:hidden"><EntryDesk e={e} /></div>
        </>
      )}
      {e.showContactModal && (
        <ContactModal
          defaultName={e.contactName}
          onClose={() => e.setShowContactModal(false)}
          onSaved={(c) => { e.setContacts((p) => [...p, c]); e.setContactName(c.name); e.setShowContactModal(false); }}
        />
      )}
    </>
  );
}

/** จอคอม: ข้อมูลบิล → ตารางรายการ → สรุปยอด/ออปชัน/เครื่องคิด */
function EntryDesk({ e }: { e: Entry }) {
  const {
    boot, ambiguous, d, pending, setPickedEntity, effEntity, effEntityName, type, changeType, isAdvance, isPC,
    setAdvanceFor, targetOptions, canAdvance, effAdvanceFor, advanceForName, entityIsVat, category, setCategory, accountName, setAccountName,
    contactName, setContactName, description, setDescription, txDate, changeTxDate, taxInvoiceNo, changeInvoiceNo, taxInvoiceDate, setTaxInvoiceDate,
    discount, setDiscount, setHasVat, noTaxSeller, effHasVat, hasWht, setHasWht, whtRate, setWhtRate, whtRateOptions, items,
    isApAr, toggleApAr, dueDate, setDueDate, isInst, toggleInst, insts, setInsts, instRows, instSumPct,
    calc, manualAmt, ovAfterDisc, setOvAfterDisc, ovVat, setOvVat, ovWht, setOvWht, whtBaseInput, setWhtBaseInput, whtWarns,
    vatMode, effVatMode, effAfterDisc, effVat, effWht, effNet, unlockAmounts, lockAmounts,
    setShowContactModal, setBranchId, nameMatches, multiBranch, effBranchId, recentBills, showRecent, setShowRecent, applyRecentBill,
    itemHist, itemCatOptions, itemJobOptions, errField, setErrField, catRef, billCardRef, itemsCardRef,
    revNet, setRevNet, revRate, setRevRate, rev, isCost, forwardErr, cats, extraCats, accountOptions, contactNames,
    setItem, priceOf, onPrice, onQty, onDiscPct, onDiscBaht, removeItem, changeVatMode, addItem, clearForm, doSave,
  } = e;

  // D117 — Enter ในแถวรายการ (ทุกช่อง รวมช่องชื่อ) = เพิ่มรายการใหม่ · Ctrl+Enter = บันทึก (จับที่ระดับบน)
  function onItemsKeyDown(e: React.KeyboardEvent) {
    // D185 — Enter ที่ดร็อปดาวน์ใช้ไปแล้ว (เลือกรายการที่ไฮไลต์) ไม่นับเป็น "เพิ่มแถว"
    if (e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    const inItemRow = (el.tagName === "INPUT" || el.tagName === "SELECT") && el.closest("[data-item-row]") !== null;
    if (!isAddRowKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, inItemRow })) return;
    e.preventDefault();
    addItem();
  }


  return (
    <div className="space-y-4" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); doSave(); } }}>
      <div ref={billCardRef}>
      <Card title="ข้อมูลบิล">
        {ambiguous ? (
          <div className={`mb-3 rounded-lg border p-2 ${errField === "entity" ? "border-crit-line bg-crit-bg" : "border-warn-line bg-warn-bg"}`}>
            <span className="mb-1 block text-xs font-medium text-warn">หน้านี้ดู “ทุกกิจการ” อยู่ — เลือกกิจการที่จะบันทึกเข้าให้ชัดเจนก่อน (ตั้งต้น = กิจการบนแถบบน)</span>
            <Select value={effEntity} onChange={(e) => { setPickedEntity(e.target.value); setErrField(null); }}>
              {boot.entities.map((en) => (<option key={en.entity_id} value={en.entity_id}>{en.entity_id} — {en.name}</option>))}
            </Select>
          </div>
        ) : (
          <div className="mb-3 text-xs text-faint">{isAdvance ? "จ่ายโดยกิจการ" : "บันทึกเข้ากิจการ"}: <b className="text-muted">{effEntity}{effEntityName ? ` — ${effEntityName}` : ""}</b></div>
        )}
        {isAdvance && (
          // D119 — บอกให้ชัดว่าบิลนี้ "ยังไม่เป็นของ" กิจการที่ซื้อให้ (ไม่งั้นนึกว่าบันทึกเข้าบริษัทแล้ว)
          <p className="mb-3 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs text-warn">
            สำรองจ่าย: เงินออกจากบัญชีที่เลือกทันที แต่ <b>ยังไม่เข้าค่าใช้จ่ายและภาษีของใครเลย</b>
            {advanceForName ? ` และ ${advanceForName} จะยังไม่เห็นบิลนี้` : ""} จนกว่าจะกดเคลียที่แท็บ <b>ลูกหนี้-เจ้าหนี้</b>{" "}
            — ตอนเคลียระบบจะสร้างบิลรายจ่ายของกิจการนั้น (ลงวันที่เคลีย) และรับเงินคืนเข้าบัญชีของคุณ
          </p>
        )}
        {isPC && <p className="mb-3 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs text-warn">{PRICE_CHECK_NOTE}</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="ประเภท">
            <Select value={type} onChange={(e) => changeType(e.target.value as EntryType)}>
              <option value="รายจ่าย">รายจ่าย</option>
              <option value="รายรับ">รายรับ</option>
              {(canAdvance || isAdvance) && <option value={ADVANCE_TYPE}>สำรองจ่าย (จ่ายแทนกิจการอื่นไปก่อน)</option>}
              <option value={PRICE_CHECK_TYPE}>{PRICE_CHECK_OPTION_LABEL}</option>
            </Select>
          </Field>
          {isAdvance && (
            <Field label="สำรองจ่ายให้กิจการ">
              <Select value={effAdvanceFor} onChange={(e) => { setAdvanceFor(e.target.value); setErrField(null); }} className={errField === "advance" ? "border-crit-line ring-2 ring-crit-line" : ""}>
                <option value="">— เลือก —</option>
                {targetOptions.map((en) => (<option key={en.entity_id} value={en.entity_id}>{en.entity_id} — {en.name}</option>))}
              </Select>
            </Field>
          )}
          {!isPC && <Field label="หมวดหมู่">
            <SuggestInput inputRef={catRef} options={[...cats, ...extraCats]} value={category} onChange={(v) => { setCategory(v); setErrField(null); }} placeholder="พิมพ์เพื่อค้นหา / เลือก" className={errField === "category" ? "border-crit-line ring-2 ring-crit-line" : ""} />
          </Field>}
          {!isPC && <Field label={isAdvance ? "จ่ายจากบัญชี (ของคนจ่าย)" : "บัญชี"}>
            <Select value={accountName} onChange={(e) => { setAccountName(e.target.value); setErrField(null); }} disabled={(isApAr || isInst) && !isAdvance} className={errField === "account" ? "border-crit-line ring-2 ring-crit-line" : ""}>
              <option value="">{(isApAr || isInst) && !isAdvance ? "(ตั้งค้าง — เติมตอนชำระ)" : "— เลือก —"}</option>
              {accountOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}
            </Select>
          </Field>}
          <Field label={isPC ? "คู่ค้า/ร้าน" : "คู่ค้า"}>
            <div className="flex gap-1">
              <div className="min-w-0 flex-1"><SuggestInput options={contactNames} value={contactName} onChange={setContactName} /></div>
              <TextBtn type="button" onClick={() => setShowContactModal(true)} title="เพิ่มคู่ค้าใหม่" tone="inherit" className="rounded-lg border border-line px-2 text-muted hover:bg-raised">＋</TextBtn>
            </div>
            {multiBranch && (
              <div className="mt-1">
                <Select value={effBranchId} onChange={(e) => setBranchId(e.target.value)}>
                  {nameMatches.map((c) => (
                    <option key={c.contact_id} value={c.contact_id}>
                      สาขา {c.branch || "สำนักงานใหญ่"}
                    </option>
                  ))}
                </Select>
                <p className="mt-0.5 text-xs text-warn">คู่ค้านี้มี {nameMatches.length} สาขา — เลือกสาขาให้ถูกก่อนบันทึก (ออกเอกสาร/ภพ.30 ตามสาขานี้)</p>
              </div>
            )}
          </Field>
          <Field label="วันที่รายการ"><TextInput type="date" value={txDate} onChange={(e) => changeTxDate(e.target.value)} /></Field>
          {!isPC && <Field label="เลขที่ใบกำกับภาษี"><TextInput value={taxInvoiceNo} onChange={(e) => changeInvoiceNo(e.target.value)} placeholder="มีเลข = ติ๊ก VAT อัตโนมัติ" /></Field>}
          {!isPC && <Field label="วันที่ใบกำกับ"><TextInput type="date" value={taxInvoiceDate} onChange={(e) => setTaxInvoiceDate(e.target.value)} /></Field>}
          <div className="col-span-2 md:col-span-3"><Field label={isPC ? "หมายเหตุ" : "รายละเอียด"}><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field></div>
        </div>

        {showRecent && recentBills.length > 0 && (
          <div className="mt-3 rounded-lg border border-brand-line bg-brand-soft/50 p-2">
            <div className="mb-1 flex items-center justify-between text-xs text-brand">
              <span>บิลล่าสุดของคู่ค้านี้ — กดเพื่อเติมรายละเอียด/หมวดหมู่/รายการ</span>
              <TextBtn type="button" onClick={() => setShowRecent(false)} tone="brand">ซ่อน</TextBtn>
            </div>
            <div className="divide-y divide-line-soft">
              {recentBills.map((b) => (
                <TextBtn key={b.txId} type="button" onClick={() => applyRecentBill(b)} tone="inherit" className="flex w-full items-center gap-2 px-1 py-1.5 text-left text-xs hover:bg-brand-soft/60">
                  <span className="flex-shrink-0 text-faint">{d.date(b.date)}</span>
                  <span className="flex-1 truncate font-medium text-muted">{b.description || "-"}</span>
                  <span className="flex-shrink-0 text-faint">{b.category}</span>
                  <span className="flex-shrink-0 font-semibold text-brand">฿{fmt(b.netAmount)}</span>
                </TextBtn>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {/* D204 — ผู้ใช้ขอ: กดแล้วล้างทันที ไม่ต้องยืนยันอีกที */}
          <TextBtn type="button" onClick={clearForm} tone="faint" className="inline-flex items-center gap-1 text-xs transition hover:text-crit"><IconTrash size={14} />ล้างฟอร์ม</TextBtn>
          {isCost && !forwardErr && <span className="text-xs text-warn">{category} — จะรับวัตถุดิบเข้าสต็อกผลิตอัตโนมัติ (ชื่อรายการต้องตรง master)</span>}
          {forwardErr && <span className="text-xs text-crit">{forwardErr}</span>}
        </div>
      </Card>
      </div>

      <div ref={itemsCardRef} onKeyDown={onItemsKeyDown}>
      <Card title="รายการสินค้า" help={ITEM_KEYS_HINT}>
        <VatModeCard mode={vatMode} effMode={effVatMode} hasVat={isPC || effHasVat} onChange={changeVatMode} />
        {/* Desktop: ตาราง */}
        <div className="hidden overflow-x-auto md:block">
          <table className="tbl">
            <thead>
              <tr className="text-left text-faint">
                <th>ชื่อรายการ</th>
                <th className="w-28">หมวดหมู่</th>
                <th className="w-24">งาน</th>
                <th className="w-16">จำนวน</th>
                <th className="w-32">{unitPriceHeader(vatMode)}</th>
                {!isPC && <th className="w-16">ลด %</th>}
                {!isPC && <th className="w-24">ลด บาท</th>}
                <th className="w-28 num">{lineTotalHeader(effVatMode)}</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i} data-item-row>
                  <td>
                    {isCost ? (
                      <Combobox inputAttrs={{ "data-item-first": "" }} aria-label="วัตถุดิบ" placeholder="— เลือกวัตถุดิบ —" value={it.itemName} onChange={(v) => setItem(i, { itemName: v })}
                        options={boot.materials.map((m) => ({ value: m.name, label: m.name }))} />
                    ) : (
                      <SuggestInput data-item-first options={itemHist.itemNames} value={it.itemName} onChange={(v) => setItem(i, { itemName: v })} placeholder="ชื่อสินค้า/บริการ" aria-label="ชื่อสินค้า/บริการ" />
                    )}
                  </td>
                  <td><SuggestInput options={itemCatOptions} value={it.itemCategory} onChange={(v) => setItem(i, { itemCategory: v })} placeholder="หมวดหมู่" aria-label="หมวดหมู่สินค้า" /></td>
                  <td><SuggestInput options={itemJobOptions} value={it.itemJob} onChange={(v) => setItem(i, { itemJob: v })} placeholder="งาน" aria-label="งาน" /></td>
                  <td><NumBox value={it.quantity} onChange={(v) => onQty(i, v)} /></td>
                  <td><NumBox value={priceOf(it)} blankZero onChange={(v) => onPrice(i, v === "" ? 0 : v)} /></td>
                  {!isPC && <td><NumBox value={it.discPct} blankZero onChange={(v) => onDiscPct(i, v === "" ? 0 : v)} /></td>}
                  {!isPC && <td><NumBox value={it.discBaht} blankZero onChange={(v) => onDiscBaht(i, v === "" ? 0 : v)} /></td>}
                  <td className="font-medium num">{fmt(itemTotal(qn(it.quantity), priceOf(it), isPC ? 0 : it.discBaht))}</td>
                  <td><TextBtn type="button" onClick={() => removeItem(i)} title="ลบรายการนี้" tone="crit">✕</TextBtn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <TextBtn type="button" onClick={addItem} tone="muted" className="mt-2 text-sm">+ เพิ่มรายการ</TextBtn>
        <p className="mt-1 text-xs text-faint">{isPC ? priceCheckHint(effVatMode) : itemsHintText(effVatMode)}</p>
      </Card>
      </div>

      {/* D218 — ใบเช็คราคาไม่มียอดเงิน/ภาษี/ตั้งค้าง ⇒ เหลือแค่ปุ่มบันทึก */}
      {isPC ? (
        <Card title="บันทึกเช็คราคา">
          <p className="text-xs text-faint">{PRICE_CHECK_NOTE}</p>
          <div className="mt-3"><SaveButton pending={pending} onClick={doSave}>บันทึกเช็คราคา</SaveButton><span className="ml-2 text-xs text-faint">หรือกด Ctrl+Enter</span></div>
        </Card>
      ) : (
      /* สรุป + ออปชัน (ย้ายมาไว้ล่าง เพื่อให้ตารางรายการสินค้าเต็มความกว้าง) */
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="สรุปยอด">
          <div className="grid grid-cols-2 gap-2">
            <Field label="ยอดก่อนหักส่วนลดบิล"><TextInput readOnly value={fmt(calc.baseAmount)} /></Field>
            <Field label="ส่วนลดบิล"><NumBox value={discount} blankZero onChange={(v) => setDiscount(v === "" ? 0 : v)} /></Field>
          </div>
          <div className="mt-2 flex items-center gap-4 text-sm">
            <label className={`flex items-center gap-2 ${entityIsVat ? "" : "opacity-50"}`} title={entityIsVat ? undefined : "กิจการนี้ไม่ได้จดทะเบียน VAT"}>
              <input type="checkbox" checked={effHasVat} disabled={!entityIsVat || noTaxSeller} onChange={(e) => setHasVat(e.target.checked)} /> มี VAT 7%
              {!entityIsVat && <span className="text-xs text-faint">(กิจการนี้ไม่ได้จดทะเบียน VAT)</span>}
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={hasWht} onChange={(e) => setHasWht(e.target.checked)} /> หัก ณ ที่จ่าย</label>
          </div>
          {noTaxSeller && entityIsVat && <p className="mt-1 text-xs text-warn">ติ๊ก VAT ไม่ได้ — {NO_TAX_ID_VAT_REASON}</p>}
          {/* D124 — บิลซื้อมี VAT ไม่มีเลขใบกำกับ ยังนับเข้า ภพ.30 (ทาง ก) — เตือน ไม่บล็อก */}
          <MissingInvoiceWarn text={missingInvoiceWarn(type, effHasVat, taxInvoiceNo)} />
          {hasWht && (
            <div className="mt-2"><Field label="อัตรา WHT (%)">
              <Select value={whtRate} onChange={(e) => setWhtRate(Number(e.target.value))}>
                <option value={0}>— เลือก —</option>
                {whtRateOptions.map((r) => (<option key={r} value={r}>{r}%</option>))}
              </Select>
            </Field></div>
          )}
          {hasWht && (
            <WhtBaseField
              value={whtBaseInput}
              onChange={setWhtBaseInput}
              afterDiscount={effAfterDisc}
              warns={whtWarns}
              blockedReason={isInst && !isAdvance ? WHT_BASE_INST_REASON : null}
            />
          )}
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xs text-faint">ยอดคำนวณ</span>
            {manualAmt
              ? <TextBtn type="button" onClick={lockAmounts} tone="faint" className="text-xs hover:underline">กลับไปคำนวณอัตโนมัติ</TextBtn>
              : <TextBtn type="button" onClick={unlockAmounts} tone="brand" className="text-xs hover:underline">แก้ยอดเอง</TextBtn>}
          </div>
          <dl className="mt-1 space-y-1 text-sm">
            {manualAmt ? (
              <>
                <RowEdit k="ยอดหลังหักส่วนลด" value={ovAfterDisc} onChange={setOvAfterDisc} />
                <RowEdit k="VAT" value={ovVat} onChange={setOvVat} />
                <RowEdit k="หัก ณ ที่จ่าย" value={ovWht} onChange={setOvWht} />
              </>
            ) : (
              <>
                <Row k="ยอดหลังหักส่วนลด" v={fmt(effAfterDisc)} />
                <Row k="VAT" v={fmt(effVat)} />
                <Row k="หัก ณ ที่จ่าย" v={fmt(effWht)} />
              </>
            )}
            <Row k="ยอดสุทธิ" v={fmt(effNet)} bold />
          </dl>
          {manualAmt && <p className="mt-1 text-xs text-warn">โหมดแก้ยอดเอง — 3 ค่านี้จะไม่คำนวณอัตโนมัติจนกดกลับ (ยอดสุทธิ = หลังหักส่วนลด + VAT − หัก ณ ที่จ่าย)</p>}
        </Card>

        <Card title="ออปชัน">
          {/* D119 — สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง ตั้งค้าง/แบ่งงวดไม่ได้ (DB บล็อกด้วย) · ปุ่มเทาพร้อมเหตุผล ไม่ซ่อน (D86) */}
          <label className={`flex items-center gap-2 text-sm ${isAdvance ? "opacity-50" : ""}`} title={isAdvance ? "สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง ตั้งเป็นบิลค้างไม่ได้" : undefined}><input type="checkbox" checked={isApAr && !isAdvance} disabled={isAdvance} onChange={(e) => toggleApAr(e.target.checked)} /> ตั้งเป็นบิลค้าง ({type === "รายรับ" ? "ลูกหนี้ AR" : "เจ้าหนี้ AP"})</label>
          {isApAr && !isAdvance && <div className="mt-2"><Field label="วันครบกำหนด"><TextInput type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field></div>}
          <label className={`mt-3 flex items-center gap-2 text-sm ${isAdvance ? "opacity-50" : ""}`} title={isAdvance ? "สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง แบ่งงวดไม่ได้" : undefined}><input type="checkbox" checked={isInst && !isAdvance} disabled={isAdvance} onChange={(e) => toggleInst(e.target.checked)} /> แบ่งจ่ายหลายงวด (ทุกงวดเป็นหนี้ค้าง)</label>
          {isAdvance && <p className="mt-1 text-xs text-faint">สำรองจ่ายตั้งค้างหรือแบ่งงวดไม่ได้ — เป็นเงินที่จ่ายออกไปแล้วจริง</p>}
          {isInst && !isAdvance && (
            <div className="mt-2 space-y-2">
              {insts.map((it, i) => (
                <div key={i} className="flex items-center gap-2">
                  <NumInput value={it.percent || ""} onChange={(e) => setInsts((p) => p.map((x, idx) => idx === i ? { ...x, percent: Number(e.target.value) } : x))} placeholder="%" className="w-20" />
                  <TextInput type="date" value={it.dueDate} onChange={(e) => setInsts((p) => p.map((x, idx) => idx === i ? { ...x, dueDate: e.target.value } : x))} />
                  <span className="w-24 text-right text-sm">{fmt(instRows[i]?.netAmount ?? 0)}</span>
                  <TextBtn type="button" onClick={() => setInsts((p) => p.filter((_, idx) => idx !== i))} tone="crit">✕</TextBtn>
                </div>
              ))}
              <TextBtn type="button" onClick={() => setInsts((p) => [...p, { percent: 0, dueDate: "" }])} tone="inherit" className="text-sm text-muted">+ เพิ่มงวด</TextBtn>
              <div className={`text-xs ${Math.abs(instSumPct - 100) < 0.01 ? "text-faint" : "text-crit"}`}>รวม {instSumPct}% (ต้อง 100%)</div>
            </div>
          )}
          <div className="mt-4"><SaveButton pending={pending} onClick={doSave}>บันทึก</SaveButton><span className="ml-2 text-xs text-faint">หรือกด Ctrl+Enter</span></div>
        </Card>

        <Card title="เครื่องคิดถอด WHT (จากยอดสุทธิ)">
          <div className="grid grid-cols-2 gap-2">
            <Field label="ยอดสุทธิที่จ่าย"><NumInput value={revNet || ""} onChange={(e) => setRevNet(Number(e.target.value))} /></Field>
            <Field label="อัตรา (%)"><NumInput value={revRate} onChange={(e) => setRevRate(Number(e.target.value))} /></Field>
          </div>
          <dl className="mt-2 space-y-1 text-sm"><Row k="ยอดก่อนหัก (ฐาน)" v={fmt(rev.base)} /><Row k="ภาษีหัก" v={fmt(rev.wht)} /></dl>
        </Card>
      </div>
      )}
    </div>
  );
}

// 🪤 D179 — สองตัวนี้ต้องอยู่นอก EntryDesk (D71): ประกาศไว้ข้างในแล้ว React เห็นเป็น component ใหม่ทุก render
//    ⇒ ช่องกรอกถูกถอด-ใส่ใหม่ทุกครั้งที่พิมพ์ = เคอร์เซอร์หลุดหลังพิมพ์ได้ทีละตัว (เทส entry-row-edit.test.ts ล็อกไว้)
function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={`flex justify-between ${bold ? "border-t border-line pt-1 font-semibold text-ink" : "text-muted"}`}><dt>{k}</dt><dd>{v}</dd></div>;
}
function RowEdit({ k, value, onChange }: { k: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted">{k}</dt>
      <dd className="w-32"><NumBox value={value} onChange={(v) => onChange(v === "" ? 0 : v)} className="py-1 text-right" /></dd>
    </div>
  );
}

"use client";

import { thrownText } from "@/lib/shared/dbError";
import { useConfirm, SearchInput, SuggestInput, TextBtn } from "@/lib/shared/ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchBillsAction, getBillDetailAction, voidTransactionAction, updateTransactionAction, getItemHistoryAction, updateLockedTxMetaAction } from "../actions";
import { entryCalc, itemTotal, detectVatMode, unitPriceHeader, lineTotalHeader, itemsHintText, missingInvoiceWarn } from "@/lib/accounting/calc";
import { taxDateOnNoChange, taxDateOnTxDateChange } from "@/lib/accounting/entryForm";
import { qn, emptyItem, makeItemHandlers, buildItemInputs, useBillAmounts, hasContent, type BillItem } from "./billItems";
import { WhtBaseField } from "./WhtBaseField";
import { VatModeCard } from "./VatModeCard";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { MissingInvoiceWarn } from "./MissingInvoiceWarn";
import { BillDetailBody, BillDetailModal, type BillDetailData } from "./BillDetail";
import { billCardText } from "@/lib/accounting/billInfo";
import type { Bootstrap } from "./types";
import { Card, Combobox, Field, NumBox, SaveButton, Select, TextInput, fmt, useSaver, useRead, LoadError } from "./ui";
import { Modal, ModalCancel } from "@/lib/shared/ui";
import { billTotals, billTotalLabel, billTotalsNote } from "@/lib/accounting/billTotals";
import { billCapNote, BILL_LIST_CAP } from "@/lib/accounting/billSearch";
import { LoadMore, useLoadMore } from "@/lib/shared/loadMoreButton";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { can, toRole } from "@/lib/shared/roles";
import { ADVANCE_TYPE, ADVANCE_REFUND_TYPE, advanceStatusLabel } from "@/lib/accounting/advance";
import { AMOUNT_DIR_CLASS, billAmount, billCardStatus, billRowActions, voidConfirm, type BillActionKey } from "@/lib/accounting/rowActions";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { IconClose, IconEdit, IconLedger } from "@/lib/shared/icons";
import { PRICE_CHECK_TYPE, PRICE_CHECK_NOTE, isPriceCheck, priceCheckHeader, priceCheckItems, priceCheckHint } from "@/lib/accounting/priceCheck";
import { systemTxLock, LOCKED_META_BUTTON, LOCKED_META_ACCOUNT_OPEN } from "@/lib/accounting/txLock";
import { entityMoveBlock, entityMoveError, entityMoveWarnings, entityMoveSavedText, type MoveTx } from "@/lib/accounting/entityMove";
import { whtIssuedEditNote } from "@/lib/accounting/whtCancel";
import { SkeletonTable, SkeletonText, Button } from "@/lib/shared/page";

type Bills = Awaited<ReturnType<typeof searchBillsAction>>;
// searchBills คืน Tx[] แต่ raw มีคอลัมน์เพิ่ม (po_group_id/transfer_id ฯลฯ) — cast เพื่ออ่านตอนคุมสิทธิ์แก้
type BillRow = Bills["rows"][number] & {
  po_group_id?: string | null; transfer_id?: string | null; installment_no?: number | null;
  advance_status?: string | null; advance_for_entity?: string | null; advance_clear_id?: string | null;
  /** D224/D230 — ระบบที่สร้างบิล (TX_COLS อ่านมาแล้ว) · bar/sales/payroll/tax = ล็อกที่ DB */
  source?: string | null;
};

/** ไอคอนหลังการปัด/ใน ⋮ — Record ตาม key (D84) · ใครกดอะไรได้ ตัดสินที่ lib/accounting/rowActions (D244) */
const ACTION_ICON: Record<BillActionKey, React.ReactNode> = {
  edit: <IconEdit size={18} />, meta: <IconLedger size={18} />, void: <IconClose size={18} />,
};

/** ป้ายสถานะสำรองจ่ายต่อท้ายสถานะบิล (D119) */
function statusExtra(r: BillRow): string {
  const l = advanceStatusLabel(r.type, r.advance_status);
  if (l) return ` · ${l}`;
  if (r.advance_clear_id && r.type === "รายจ่าย") return " · จากการเคลียสำรองจ่าย";
  return "";
}

export function BillsTab({ boot, entityId, active }: { boot: Bootstrap; entityId: string; active: boolean }) {
  const [text, setText] = useState("");
  // ★ D201 — ข้อความค้นฝั่ง server (ทั้งช่วง ไม่ใช่แค่ 500 แถวที่โหลด) · หน่วงให้พิมพ์จบก่อนค่อยค้น
  const [textQ, setTextQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTextQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  const [type, setType] = useState("");
  const [contact, setContact] = useState("");
  const d = useDateFmt();
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง (ค่าเริ่มต้นเดือนนี้) แทนติ๊ก "เฉพาะเดือน X"
  const period = usePeriod(bangkokDateISO());
  const [includeVoid, setIncludeVoid] = useState(false);
  const [detail, setDetail] = useState<BillDetailData | null>(null);
  // D244 — มือถือ: แตะการ์ด = รายละเอียดเป็นแผ่นล่าง (จอคอมยังเป็นการ์ดท้ายหน้าเหมือนเดิม)
  const phone = usePhone();
  const [viewTx, setViewTx] = useState<string | null>(null);
  // ออกจากแท็บ = ปิดแผ่น ไม่งั้นแผ่นซ่อนไปกับแท็บแต่หน้ายังล็อกเลื่อนอยู่ (D243)
  useEffect(() => { if (!active) setViewTx(null); }, [active]);
  const [editId, setEditId] = useState<string | null>(null);
  // F2-5 — แถวที่ล็อก: แก้ได้แค่หมวด/รายละเอียด
  const [metaRow, setMetaRow] = useState<Bills["rows"][number] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { pending, run, setMsg } = useSaver();
  // viewer: ดูได้ แต่ซ่อนปุ่มแก้/ยกเลิก (กัน RLS error ตอนกดแล้วโดนปฏิเสธ)
  const { confirmNode, ask } = useConfirm();
  const readOnly = !can(toRole(boot.role), "acct.write");

  // ดึงข้อมูลใหม่เมื่อฟิลเตอร์เปลี่ยน/กลับเข้าแท็บ — โชว์ผลเดิมค้างระหว่างโหลด (loading เฉพาะครั้งแรก)
  // 🚨 D89 — ผ่าน useRead เพื่อให้ query ที่พังกลายเป็น "แถบแดง" ไม่ใช่ตารางว่างที่อ่านว่า "ไม่มีบิล"
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 500 · เปลี่ยนตัวกรอง = กลับไปเริ่ม 500
  const page = useLoadMore(BILL_LIST_CAP, [entityId, period.range.from, period.range.to, type, contact, textQ, includeVoid].join("|"));
  const { data, loading, refreshing, err, reload } = useRead(
    () => searchBillsAction({
      entityId, from: period.range.from, to: period.range.to,
      type: type || undefined, contact: contact || undefined, text: textQ || undefined, includeVoid, limit: page.limit,
    }),
    [entityId, period.range.from, period.range.to, type, contact, textQ, includeVoid, reloadKey, page.limit],
    { skip: !active || !!period.error },
  );
  const rows: Bills["rows"] = useMemo(() => data?.rows ?? [], [data]);
  const shown = rows;
  const total = data?.total ?? 0;
  // D139 — ยอดรวมแยกตามประเภท ไม่บวกปนกัน · ★ D201 คิดฝั่ง server จาก **ทุกแถว** ในช่วง (ไม่ใช่ 500 แถวที่โหลด)
  const totals = data?.totals ?? billTotals([]);
  const totalsNote = billTotalsNote(totals, false);
  const capNote = billCapNote(rows.length, total);

  // คู่ค้าหลายสาขาใช้ชื่อเดียวกัน และค้นบิลกรองด้วยชื่อ ⇒ ยุบชื่อซ้ำ
  const contactOptions = useMemo(
    () => [{ value: "", label: "ทั้งหมด" }, ...[...new Set(boot.contacts.map((c) => c.name).filter(Boolean))].map((n) => ({ value: n, label: n }))],
    [boot.contacts],
  );

  async function openDetail(txId: string) {
    setDetail(null);
    // D89 — อ่านไม่ได้ต้องฟ้อง (เดิมกด "ดู" แล้วเงียบ)
    try { setDetail(await getBillDetailAction(txId)); }
    catch { setMsg({ ok: false, text: 'โหลดรายละเอียดบิลไม่สำเร็จ — ลองกด "ดู" อีกครั้ง' }); }
  }
  async function doVoid(r: Bills["rows"][number]) {
    const b = r as BillRow;
    if (!(await ask(voidConfirm({ group: b.po_group_id, transfer: b.transfer_id })))) return;
    run(() => voidTransactionAction(r.tx_id), "ยกเลิกเรียบร้อย", () => { setDetail(null); reload(); });
  }

  // ปุ่มต่อบิล — ใครกดอะไรได้มาจาก billRowActions ที่เดียว (D244) · ตารางจอคอมกับการ์ดมือถือวาดจากลิสต์นี้เหมือนกัน
  // D224/D230 — บิลที่ DB ล็อก (บาร์ · ขาย · เงินเดือน · ภาษี): ปุ่มเทา + เหตุผลบนจอ (ซ่อนแย่กว่าเทา · D86/D83)
  const actionsOf = (r: Bills["rows"][number]) => {
    const go: Record<BillActionKey, () => void> = {
      edit: () => setEditId(r.tx_id), meta: () => setMetaRow(r), void: () => doVoid(r),
    };
    return billRowActions(r as BillRow, !readOnly).map((a) => ({ ...a, onClick: go[a.key], icon: ACTION_ICON[a.key], disabled: pending }));
  };
  /** จอคอม: ปุ่มในแถว · เว้น "ยกเลิก" ออกจาก "แก้ไข" (กดพลาดแล้วบิลถูก void) */
  const billButtons = (r: Bills["rows"][number]) => {
    const acts = actionsOf(r);
    const lock = acts.find((a) => a.reason)?.reason;
    return (
      <>
        <Button size="sm" onClick={() => openDetail(r.tx_id)}>ดู</Button>
        {acts.map((a) => (
          <Button key={a.key} size="sm" tone={a.tone} onClick={a.onClick} disabled={a.disabled || Boolean(a.reason)} className={a.tone === "danger" ? "ml-2" : ""}>{a.label}</Button>
        ))}
        {lock && <span className="max-w-[16rem] basis-full whitespace-normal text-xs text-faint">{lock}</span>}
      </>
    );
  };

  return (
    <div className="space-y-4">
      {confirmNode}
      <Card title="ค้นบิล">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {/* D238 — ป้ายสั้นบรรทัดเดียว (เดิมยาว 2 บรรทัด ช่องเหลื่อมกับช่องข้าง ๆ) · มือถือเต็มแถว */}
          <div className="col-span-2 md:col-span-1"><Field label="ค้นหา"><SearchInput value={text} onChange={setText} placeholder="รายละเอียด · คู่ค้า · เลขที่" /></Field></div>
          <Field label="คู่ค้า">
            {/* ล้าง (× ในช่อง) = ทุกคู่ค้า */}
            <Combobox options={contactOptions} value={contact} onChange={setContact} placeholder="พิมพ์ค้นชื่อคู่ค้า…" />
          </Field>
          <Field label="ประเภท"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="">ทั้งหมด</option><option>รายรับ</option><option>รายจ่าย</option><option>โอนระหว่างบัญชี</option><option>เช็คราคา</option><option>{ADVANCE_TYPE}</option><option>{ADVANCE_REFUND_TYPE}</option></Select></Field>
          <div className="flex flex-col justify-end gap-1 text-sm">
            <label className="flex items-center gap-1"><input type="checkbox" checked={includeVoid} onChange={(e) => setIncludeVoid(e.target.checked)} /> รวมที่ยกเลิก</label>
          </div>
        </div>
        <div className="mt-3">
          <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} dateLabel="วันที่รายการ" />
        </div>
      </Card>

      <Card title={period.error ? "ผลลัพธ์" : total > rows.length ? `ผลลัพธ์ (${total.toLocaleString("en-US")} · แสดง ${rows.length})` : `ผลลัพธ์ (${total})`}>
        <LoadError err={err} onRetry={reload} what="บิล" />
        {capNote && <p className="mb-2 text-xs text-warn">{capNote}</p>}
        {period.error ? <p className="text-sm text-faint">— แก้ช่วงเวลาก่อน —</p> : loading ? <SkeletonTable rows={6} cols={6} what="บิล" /> : shown.length === 0 ? (
          // ★ อ่านไม่ได้ = แถบแดงด้านบนอธิบายไปแล้ว · ตรงนี้พูดได้แค่ตอนที่ "ไม่มีข้อมูลจริง ๆ"
          <p className="text-sm text-faint">{err ? "— โหลดไม่สำเร็จ —" : "— ไม่มีรายการ —"}</p>
        ) : (
          <>
            {/* D139 — ยอดรวมแยกตามประเภท */}
            <div className="mb-3 rounded-lg border border-line bg-raised p-3 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {totals.byType.map((t) => (
                  <div key={t.type}>
                    <span className="text-faint">{billTotalLabel(t.type)} {t.count} รายการ · </span>
                    <b className="tnum text-ink">{fmt(t.total)}</b>
                    {t.pendingCount > 0 && <span className="text-xs text-faint"> (ค้างอยู่ {t.pendingCount} ใบ · {fmt(t.pendingTotal)})</span>}
                  </div>
                ))}
                {totals.incomeMinusExpense !== null && (
                  <div>
                    <span className="text-faint">รายรับ − รายจ่าย · </span>
                    <b className={`tnum ${totals.incomeMinusExpense < 0 ? "text-crit" : "text-ok"}`}>{fmt(totals.incomeMinusExpense)}</b>
                  </div>
                )}
                {totals.byType.length === 0 && <span className="text-faint">ไม่มีรายการที่นับยอดได้</span>}
              </div>
              {totalsNote && <p className="mt-1 text-xs text-faint">{totalsNote}</p>}
            </div>

            {/* จอคอม: ตาราง · มือถือ: การ์ด (วาดอย่างเดียว — usePhone) */}
            {!phone && <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr className="text-left text-faint"><th>วันที่</th><th>เลขที่</th><th>ประเภท</th><th>คู่ค้า</th><th>บัญชี</th><th>รายละเอียด</th><th className="num">สุทธิ</th><th>สถานะ</th><th></th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.tx_id}>
                      <td className="whitespace-nowrap">{d.date(r.transaction_date)}</td><td>{r.tx_id}</td><td>{r.type}</td>
                      <td>{r.contact_name}</td><td>{r.account_name}</td><td>{r.description}</td><td className="num">{fmt(r.net_amount as number)}</td>
                      <td>{r.status}{r.ap_ar_status ? ` (${r.ap_ar_status})` : ""}{statusExtra(r as BillRow)}</td>
                      <td className="whitespace-nowrap"><div className="flex flex-wrap gap-1">{billButtons(r)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}

            {phone && <div className="space-y-2">
              {shown.map((r, i) => {
                const card = billCardText(r);
                const amt = billAmount(r, fmt);
                return (
                  <ListCard
                    key={r.tx_id}
                    hint={i === 0}
                    title={card.title}
                    amount={<span className={AMOUNT_DIR_CLASS[amt.dir ?? "none"]}>{amt.text}</span>}
                    sub={<>
                      <div>{[d.date(r.transaction_date), r.type, r.description].filter(Boolean).join(" · ")}</div>
                      <div className="text-faint">{[r.tx_id, card.accountLine].filter(Boolean).join(" · ")}</div>
                    </>}
                    meta={`${billCardStatus(r)}${statusExtra(r as BillRow)}`}
                    faded={r.status === "ยกเลิก"}
                    onOpen={() => setViewTx(r.tx_id)}
                    openLabel={`ดูบิล ${r.tx_id}`}
                    menuTitle={`${card.title} · ${r.tx_id}`}
                    actions={actionsOf(r)}
                  />
                );
              })}
            </div>}
            <LoadMore shown={rows.length} total={total} hasMore={total > rows.length} step={page.step} onMore={page.more} pending={refreshing} unit="บิล" />
          </>
        )}
      </Card>

      {viewTx && <BillDetailModal key={viewTx} txId={viewTx} entities={boot.entities} onClose={() => setViewTx(null)} />}

      {detail?.tx && (
        <Card title={`รายละเอียดบิล ${detail.tx.tx_id}`}>
          <BillDetailBody detail={detail} entities={boot.entities} />
        </Card>
      )}

      {metaRow && (
        <LockedMetaModal
          row={metaRow}
          cats={metaRow.type === "รายรับ" ? boot.incomeCats : boot.expenseCats}
          accounts={boot.accounts}
          onClose={() => setMetaRow(null)}
          onSaved={() => { setMetaRow(null); setReloadKey((k) => k + 1); }}
        />
      )}

      {editId && (
        <EditBillModal
          txId={editId}
          boot={boot}
          onClose={() => setEditId(null)}
          onSaved={() => { setEditId(null); setDetail(null); setReloadKey((k) => k + 1); }}
        />
      )}
    </div>
  );
}

// ── F2-5 / D230 แถวที่ระบบล็อก: แก้หมวด/รายละเอียด/บัญชีเงินอย่างเดียว ─────────────────────
function LockedMetaModal({ row, cats, accounts, onClose, onSaved }: {
  row: Bills["rows"][number]; cats: string[]; accounts: Bootstrap["accounts"]; onClose: () => void; onSaved: () => void;
}) {
  const { pending, run } = useSaver();
  const [category, setCategory] = useState(String(row.category ?? ""));
  const [description, setDescription] = useState(String(row.description ?? ""));
  // D230 Q3 — บัญชีเงินแก้ได้ (ทุก source ที่ล็อก) · ส่งไปเฉพาะเมื่อเปลี่ยน (บิลเงินเดือน/ภาษีบางใบไม่มีบัญชี — คงเดิมได้)
  const origAcc = String(row.account_name ?? "");
  const [account, setAccount] = useState(origAcc);
  const apArOpen = Boolean(row.ap_ar_status);
  const accountOptions = accountsFor(accounts, String(row.entity_id ?? ""), origAcc);
  const save = () => run(
    () => updateLockedTxMetaAction(row.tx_id, { category, description, ...(account !== origAcc ? { accountName: account } : {}) }),
    "บันทึกแล้ว", onSaved,
  );
  return (
    <Modal
      title={`${LOCKED_META_BUTTON} ${row.tx_id}`}
      onClose={onClose}
      busy={pending}
      footer={(
        <>
          <ModalCancel onClick={onClose} />
          <SaveButton pending={pending} onClick={save}>บันทึก</SaveButton>
        </>
      )}
    >
      <p className="mb-3 text-sm text-muted">{systemTxLock(row as BillRow)}</p>
      <div className="grid gap-3">
        <Field label="หมวดหมู่">
          <SuggestInput options={cats} value={category} onChange={setCategory} />
        </Field>
        <Field label="รายละเอียด"><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="บัญชีเงิน">
          {apArOpen
            ? <p className="text-sm text-faint">{LOCKED_META_ACCOUNT_OPEN}</p>
            : (
              <Select value={account} onChange={(e) => setAccount(e.target.value)}>
                {!origAcc && <option value="">— ไม่ระบุ (คงเดิม) —</option>}
                {accountOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}
              </Select>
            )}
        </Field>
      </div>
    </Modal>
  );
}

// ── แก้ไขบิลเดี่ยว (โหลด detail → ฟอร์มแก้ไข → fn_edit_transaction) ────────────────
// รายการสินค้า/ยอด ใช้ตรรกะชุดเดียวกับฟอร์มบันทึก (billItems.ts) — กันเลขตอนแก้ ≠ ตอนสร้าง
function EditBillModal({ txId, boot, onClose, onSaved }: { txId: string; boot: Bootstrap; onClose: () => void; onSaved: () => void }) {
  const { pending, run, setMsg } = useSaver();
  const [loading, setLoading] = useState(true);
  // D119 — บิลสำรองจ่ายแก้ได้ แต่เปลี่ยนประเภทไม่ได้ (DB บล็อกด้วย)
  const [type, setType] = useState<"รายรับ" | "รายจ่าย" | typeof ADVANCE_TYPE | typeof PRICE_CHECK_TYPE>("รายจ่าย");
  // D218 — ใบเช็คราคา: แก้ได้เฉพาะวันที่/คู่ค้า/หมายเหตุ/รายการ · ยอดเงิน 0 เสมอ (priceCheckHeader)
  const isPC = isPriceCheck(type);
  const [category, setCategory] = useState("");
  const [accountName, setAccountName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactId, setContactId] = useState<string>("");
  const [description, setDescription] = useState("");
  const [txDate, setTxDate] = useState("");
  const [taxInvoiceNo, setTaxInvoiceNo] = useState("");
  const [taxInvoiceDate, setTaxInvoiceDate] = useState("");
  const [entId, setEntId] = useState("");
  // D132 — กิจการเดิมของบิล + ข้อมูลที่ใช้ตัดสินว่าย้ายกิจการได้ไหม
  const [origEnt, setOrigEnt] = useState("");
  const [moveTx, setMoveTx] = useState<MoveTx>({});
  const [whtDocNos, setWhtDocNos] = useState<string[]>([]);
  const [discount, setDiscount] = useState(0);
  const [hasVat, setHasVat] = useState(false);
  const [hasWht, setHasWht] = useState(false);
  const [whtRate, setWhtRate] = useState(0);
  const [items, setItems] = useState<BillItem[]>([]);
  const [itemHist, setItemHist] = useState<{ itemNames: string[]; itemCategories: string[]; itemJobs: string[] }>({ itemNames: [], itemCategories: [], itemJobs: [] });
  const [bulkCat, setBulkCat] = useState("");
  const [bulkJob, setBulkJob] = useState("");
  // D218 — ตรรกะเดียวกับฟอร์มบันทึก (EntryTab): แถวมีชื่อ + ไม่มีส่วนลด · ปุ่ม รวม/ไม่รวม VAT มีผลเสมอ
  const pcItems = useMemo(() => (isPC ? priceCheckItems(items) : items), [isPC, items]);
  const amt = useBillAmounts({ items: pcItems, discount: isPC ? 0 : discount, hasVat: isPC ? true : hasVat, hasWht: isPC ? false : hasWht, whtRate });
  const { calc, manualAmt, vatMode, setVatMode, effVatMode, effAfterDisc, effVat, effWht, effNet, unlockAmounts, lockAmounts } = amt;
  // setter ล่าสุดสำหรับใช้ใน effect โหลดบิล (ไม่ต้องใส่ทุกตัวใน deps)
  const amtRef = useRef(amt);
  amtRef.current = amt;

  useEffect(() => {
    let alive = true;
    getBillDetailAction(txId).then((d) => {
      if (!alive || !d.tx) { if (alive) { setLoading(false); setMsg({ ok: false, text: "ไม่พบบิล" }); } return; }
      const tx = d.tx as unknown as Record<string, unknown>;
      setType((tx.type as "รายรับ" | "รายจ่าย" | typeof ADVANCE_TYPE | typeof PRICE_CHECK_TYPE) ?? "รายจ่าย");
      setCategory((tx.category as string) ?? "");
      setAccountName((tx.account_name as string) ?? "");
      setContactName((tx.contact_name as string) ?? "");
      setContactId((tx.contact_id as string) ?? "");
      setDescription((tx.description as string) ?? "");
      setTxDate(((tx.transaction_date as string) ?? "").substring(0, 10));
      setTaxInvoiceNo((tx.tax_invoice_no as string) ?? "");
      setTaxInvoiceDate(((tx.tax_invoice_date as string) ?? "").substring(0, 10) || "");
      setEntId((tx.entity_id as string) ?? "");
      setOrigEnt((tx.entity_id as string) ?? "");
      setMoveTx({
        source: tx.source as string | null, type: tx.type as string | null, advance_for_entity: tx.advance_for_entity as string | null,
        advance_clear_id: tx.advance_clear_id as string | null, advance_src_tx: tx.advance_src_tx as string | null,
        po_group_id: tx.po_group_id as string | null, transfer_id: tx.transfer_id as string | null,
      });
      setWhtDocNos(d.whtDocNos ?? []);
      setDiscount(Number(tx.discount) || 0);
      setHasVat((Number(tx.vat_amount) || 0) > 0);
      setHasWht((Number(tx.wht_amount) || 0) > 0 || (Number(tx.wht_rate) || 0) > 0);
      setWhtRate(Number(tx.wht_rate) || 0);
      const loadedItems: BillItem[] = (d.items ?? []).map((it) => {
        const r = it as Record<string, unknown>;
        return {
          itemName: (r.item_name as string) ?? "", itemCategory: (r.item_category as string) ?? "", itemJob: (r.item_job as string) ?? "",
          quantity: Number(r.quantity) || 1, exVat: Number(r.ex_vat) || 0, inVat: Number(r.in_vat) || 0,
          discPct: Number(r.discount_pct) || 0, discBaht: Number(r.discount_baht) || 0,
        };
      });
      setItems(loadedItems);
      // ยอดที่บันทึกไว้ (บิลเจ้าอื่นอาจมีทศนิยมไม่ตรงสูตร) — เก็บไว้เป็นค่าแก้เอง
      const sAfter = Number(tx.amount_after_discount) || 0, sVat = Number(tx.vat_amount) || 0, sWht = Number(tx.wht_amount) || 0;
      amtRef.current.setOvAfterDisc(sAfter); amtRef.current.setOvVat(sVat); amtRef.current.setOvWht(sWht);
      // D179 — ยอดที่ใช้คิดหัก ณ ที่จ่าย (null = ตามยอดบิล) · ต้องเข้า calcIn ด้วย ไม่งั้นบิลที่ตั้งฐานเองถูกมองว่า "ยอดไม่ตรงสูตร"
      const sBase = tx.wht_base == null || tx.wht_base === "" ? null : Number(tx.wht_base);
      amtRef.current.setWhtBaseInput(sBase ?? "");
      // D218 — ใบเช็คราคาไม่มียอดให้เดาโหมด (ยอด 0 ทุกช่อง) · ex_vat คือราคาที่เก็บ ⇒ เปิดเป็น "ไม่รวม VAT"
      if (isPriceCheck(tx.type as string)) {
        amtRef.current.setVatMode("ex");
        amtRef.current.setManualAmt(false);
        setLoading(false);
        return;
      }
      /**
       * D98 — บิลนี้ถูกกรอกด้วยโหมดไหน: ถามว่า "โหมดไหนคำนวณแล้วได้ยอดที่บันทึกไว้"
       * 🚨 ไม่เดาและไม่ต้องมีคอลัมน์ใหม่ · เสมอกัน/ไม่เข้าเลย → "ex" (พฤติกรรมเดิม)
       * 🪤 ต้องตัดสินโหมด **ก่อน** เช็ค odd ไม่งั้นบิลที่กรอกแบบรวม VAT จะถูกมองว่า
       *    "ยอดไม่ตรงสูตร" แล้วเด้งเข้าโหมดแก้ยอดเองทุกครั้งที่เปิดมาแก้
       */
      const calcIn = { items: loadedItems.map((it) => ({ quantity: qn(it.quantity), exVat: it.exVat, inVat: it.inVat, discBaht: it.discBaht })), discount: Number(tx.discount) || 0, hasVat: sVat > 0, hasWht: sWht > 0 || (Number(tx.wht_rate) || 0) > 0, whtRate: Number(tx.wht_rate) || 0, whtBase: sBase };
      const mode = detectVatMode(calcIn, { amountAfterDiscount: sAfter, vatAmount: sVat, whtAmount: sWht });
      amtRef.current.setVatMode(mode);
      // ถ้ายอดที่บันทึกต่างจากสูตร (ปัดทศนิยม) → เปิดโหมดแก้เองไว้เลย เพื่อคงเลขเดิม
      const computed = entryCalc({ ...calcIn, vatMode: mode });
      const odd = Math.abs(computed.amountAfterDiscount - sAfter) > 0.005 || Math.abs(computed.vatAmount - sVat) > 0.005 || Math.abs(computed.whtAmount - sWht) > 0.005;
      amtRef.current.setManualAmt(odd);
      setLoading(false);
    }).catch((e: unknown) => {
      // อ่านไม่ได้ต้องฟ้อง ไม่ใช่ค้างที่ "กำลังโหลด…" ตลอดกาล (D89)
      if (alive) { setLoading(false); setMsg({ ok: false, text: thrownText(e, "โหลดบิลไม่สำเร็จ") }); }
    });
    return () => { alive = false; };
  }, [txId, setMsg]);

  // ประวัติหมวดหมู่/งานของรายการ → เติมดรอปดาวน์ช่วยกรอก (entId รู้ค่าหลังโหลดบิลเสร็จ)
  useEffect(() => {
    if (!entId) return;
    let alive = true;
    getItemHistoryAction(entId).then((h) => { if (alive) setItemHist(h); });
    return () => { alive = false; };
  }, [entId]);

  const cats = type === "รายรับ" ? boot.incomeCats : boot.expenseCats;
  const itemCatOptions = useMemo(() => [...new Set([...itemHist.itemCategories, ...items.map((it) => it.itemCategory).filter(Boolean)])], [itemHist.itemCategories, items]);
  const itemJobOptions = useMemo(() => [...new Set([...itemHist.itemJobs, ...items.map((it) => it.itemJob).filter(Boolean)])], [itemHist.itemJobs, items]);
  // ★ D125: บัญชีที่ปิดใช้ไปแล้วแต่เป็นของบิลนี้ ต้องยังอยู่ในช่อง (ไม่งั้นกดบันทึกแล้วบิลหลุดบัญชี)
  const accountOptions = accountsFor(boot.accounts, entId, accountName);
  const norm = (s: string) => s.trim().toLowerCase();
  const nameMatches = boot.contacts.filter((c) => norm(c.name) === norm(contactName));
  const multiBranch = nameMatches.length > 1;
  const effBranchId = multiBranch ? (nameMatches.some((c) => c.contact_id === contactId) ? contactId : nameMatches[0].contact_id) : "";
  const resolvedContactId = nameMatches.length === 1 ? nameMatches[0].contact_id : multiBranch ? effBranchId : (contactId || undefined);

  // ── D132 ย้ายกิจการ — ประโยคทุกตัวตัดสินใน lib/accounting/entityMove.ts ──
  const moveBlock = entityMoveBlock(moveTx, whtDocNos);
  const entName = (id: string) => boot.entities.find((e) => e.entity_id === id)?.name ?? id;
  const toEntity = boot.entities.find((e) => e.entity_id === entId);
  const acc = boot.accounts.find((a) => a.account_name === accountName);
  const moveInput = {
    fromEntity: origEnt, toEntity: entId, type, advanceForEntity: moveTx.advance_for_entity,
    vatAmount: effVat, toIsVat: toEntity ? toEntity.is_vat !== false : undefined,
    accountName, accountLinked: acc ? (acc.entity_ids ?? []).length === 0 || (acc.entity_ids ?? []).includes(entId) : undefined,
    isForwardCat: boot.forwardCats.includes(category), toName: entName(entId),
  };
  const moveErr = entityMoveError(moveInput);
  const moveWarns = entityMoveWarnings(moveInput);

  const { setItem, priceOf, onPrice, onQty, onDiscPct, onDiscBaht, removeItem, changeVatMode } = makeItemHandlers(items, setItems, effVatMode, setVatMode, vatMode);
  // แถวใหม่ก๊อปหมวด/งานจากแถวสุดท้าย (บิลเดียวกันมักเป็นงานเดียวกัน) — เหมือน EntryTab
  function addItem() { const last = items[items.length - 1]; setItems((p) => [...p, emptyItem(last?.itemCategory ?? "", last?.itemJob ?? "")]); }
  function fillAll(patch: Partial<BillItem>) { setItems((p) => p.map((it) => ({ ...it, ...patch }))); }

  function save() {
    if (isPC) {
      if (moveErr) { setMsg({ ok: false, text: moveErr }); return; }
      if (pcItems.length === 0) { setMsg({ ok: false, text: "ต้องมีรายการที่มีชื่ออย่างน้อย 1 รายการ" }); return; }
      const pcInputs = buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, true);
      run(() => updateTransactionAction(txId, priceCheckHeader({
        transaction_date: txDate, contact_name: contactName, contact_id: resolvedContactId, description, entity_id: entId,
      }), pcInputs), entityMoveSavedText(entId !== origEnt, entName(entId)), onSaved);
      return;
    }
    if (!category) { setMsg({ ok: false, text: "เลือกหมวดหมู่" }); return; }
    if (moveErr) { setMsg({ ok: false, text: moveErr }); return; }
    if (items.every((it) => !hasContent(it, effVatMode))) { setMsg({ ok: false, text: "ต้องมีรายการอย่างน้อย 1 รายการ" }); return; }
    const itemInputs = buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, hasVat && effVat > 0); // D188 — ชุดเดียวกับที่คิดยอดบิล · D207 ไม่มี VAT = in_vat เท่าราคา
    run(() => updateTransactionAction(txId, {
      transaction_date: txDate, type, account_name: accountName, category, contact_name: contactName, contact_id: resolvedContactId, description,
      base_amount: calc.baseAmount, discount, amount_after_discount: effAfterDisc, vat_amount: effVat,
      // 🪤 D179 — ต้องส่ง wht_base เสมอแม้เป็น null: ไม่ส่ง key = RPC คงค่าเดิม (ล้างฐานที่ตั้งไว้ไม่ได้)
      wht_rate: calc.whtRate, wht_amount: effWht, wht_base: amt.whtBaseSave, net_amount: effNet,
      tax_invoice_no: taxInvoiceNo, tax_invoice_date: taxInvoiceDate, entity_id: entId,
    }, itemInputs), entityMoveSavedText(entId !== origEnt, entName(entId)), onSaved);
  }

  return (
    <Modal
      title={`แก้ไขบิล ${txId}`}
      onClose={onClose}
      size="xl"
      busy={pending}
      footer={loading ? undefined : (
        <>
          <ModalCancel onClick={onClose} />
          <SaveButton pending={pending} onClick={save}>บันทึกการแก้ไข</SaveButton>
        </>
      )}
    >
        {loading ? <SkeletonText lines={5} what="บิล" /> : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {/* D132 — กิจการเดียวไม่ต้องเห็นช่องนี้ (D53) · ย้ายไม่ได้ = ปุ่มเทาพร้อมเหตุผล ไม่ซ่อน (D86) */}
              {boot.entities.length > 1 && (
                <div className="col-span-2 md:col-span-3">
                  <Field label="กิจการ">
                    <Select value={entId} onChange={(e) => setEntId(e.target.value)} disabled={!!moveBlock} title={moveBlock ?? "ย้ายบิลนี้ไปกิจการอื่น (กรณีบันทึกผิดกิจการ)"}>
                      {!boot.entities.some((e) => e.entity_id === entId) && <option value={entId}>{entId}</option>}
                      {boot.entities.map((e) => (<option key={e.entity_id} value={e.entity_id}>{e.entity_id} · {e.name}</option>))}
                    </Select>
                  </Field>
                  {moveBlock && <p className="mt-1 text-xs text-faint">ย้ายกิจการไม่ได้: {moveBlock}</p>}
                  {moveErr && <p className="mt-1 text-xs text-crit">⛔ {moveErr}</p>}
                  {moveWarns.map((w) => (<p key={w} className="mt-1 text-xs text-warn">⚠️ {w}</p>))}
                </div>
              )}
              {isPC && <p className="col-span-2 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs text-warn md:col-span-3">{PRICE_CHECK_NOTE}</p>}
              <Field label="ประเภท">{type === ADVANCE_TYPE
                ? <Select value={type} disabled title="บิลสำรองจ่ายเปลี่ยนประเภทไม่ได้ — ใช้ปุ่ม เคลีย / ตัดเป็นส่วนตัว ในแท็บลูกหนี้-เจ้าหนี้"><option value={ADVANCE_TYPE}>{ADVANCE_TYPE}</option></Select>
                : isPC
                  // D218 — ใบเช็คราคาไม่ใช่เงินจริง เปลี่ยนเป็นรายจ่ายไม่ได้ (ไม่มีบัญชี/หมวด/ยอด) — ซื้อจริงให้บันทึกบิลใหม่ (D83 บอกบนจอ)
                  ? <><Select value={type} disabled><option value={PRICE_CHECK_TYPE}>{PRICE_CHECK_TYPE}</option></Select><p className="mt-0.5 text-xs text-faint">เปลี่ยนประเภทไม่ได้ — ซื้อจริงให้บันทึกบิลรายจ่ายใหม่</p></>
                  : <Select value={type} onChange={(e) => setType(e.target.value as "รายรับ" | "รายจ่าย")}><option value="รายจ่าย">รายจ่าย</option><option value="รายรับ">รายรับ</option></Select>}</Field>
              {!isPC && <Field label="หมวดหมู่">
                <SuggestInput options={type === "รายจ่าย" ? [...cats, ...boot.forwardCats.filter((c) => !cats.includes(c))] : cats} value={category} onChange={setCategory} />
              </Field>}
              {!isPC && <Field label="บัญชี"><Select value={accountName} onChange={(e) => setAccountName(e.target.value)}><option value="">— เลือก —</option>{accountOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}</Select></Field>}
              <Field label={isPC ? "คู่ค้า/ร้าน" : "คู่ค้า"}>
                <SuggestInput options={[...new Set(boot.contacts.map((c) => c.name))]} value={contactName} onChange={setContactName} />
                {multiBranch && (
                  <Select value={effBranchId} onChange={(e) => setContactId(e.target.value)} className="mt-1">
                    {nameMatches.map((c) => (<option key={c.contact_id} value={c.contact_id}>สาขา {c.branch || "สำนักงานใหญ่"}</option>))}
                  </Select>
                )}
              </Field>
              <Field label="วันที่รายการ"><TextInput type="date" value={txDate} onChange={(e) => { setTaxInvoiceDate(taxDateOnTxDateChange(taxInvoiceNo, taxInvoiceDate, txDate, e.target.value)); setTxDate(e.target.value); }} /></Field>
              {!isPC && <Field label="เลขที่ใบกำกับภาษี"><TextInput value={taxInvoiceNo} onChange={(e) => { setTaxInvoiceNo(e.target.value); setHasVat(e.target.value.trim() !== ""); setTaxInvoiceDate(taxDateOnNoChange(e.target.value, taxInvoiceDate, txDate)); }} /></Field>}
              {!isPC && <Field label="วันที่ใบกำกับ"><TextInput type="date" value={taxInvoiceDate} onChange={(e) => setTaxInvoiceDate(e.target.value)} /></Field>}
              <div className="col-span-2 md:col-span-3"><Field label={isPC ? "หมายเหตุ" : "รายละเอียด"}><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field></div>
            </div>

            <div className="mt-3">
              <VatModeCard mode={vatMode} effMode={effVatMode} hasVat={isPC || hasVat} onChange={changeVatMode} />
            </div>
            <div className="overflow-x-auto">
              <table className="tbl tbl-cards">
                <thead><tr className="text-left text-faint"><th>ชื่อรายการ</th><th className="w-28">หมวดหมู่</th><th className="w-24">งาน</th><th className="w-16">จำนวน</th><th className="w-32">{unitPriceHeader(vatMode)}</th>{!isPC && <th className="w-16">ลด %</th>}{!isPC && <th className="w-24">ลด บาท</th>}<th className="w-28 num">{lineTotalHeader(effVatMode)}</th><th className="w-8"></th></tr></thead>
                <tbody>
                  {items.map((it, i) => (
                    <tr key={i}>
                      <td className="c-n"><SuggestInput options={itemHist.itemNames} value={it.itemName} onChange={(v) => setItem(i, { itemName: v })} placeholder="ชื่อสินค้า/บริการ" aria-label="ชื่อสินค้า/บริการ" /></td>
                      <td className="c-f" data-l="หมวดหมู่"><SuggestInput options={itemCatOptions} value={it.itemCategory} onChange={(v) => setItem(i, { itemCategory: v })} placeholder="หมวดหมู่" aria-label="หมวดหมู่สินค้า" /></td>
                      <td className="c-f" data-l="งาน"><SuggestInput options={itemJobOptions} value={it.itemJob} onChange={(v) => setItem(i, { itemJob: v })} placeholder="งาน" aria-label="งาน" /></td>
                      <td className="c-f" data-l="จำนวน"><NumBox value={it.quantity} onChange={(v) => onQty(i, v)} /></td>
                      <td className="c-f" data-l={unitPriceHeader(vatMode)}><NumBox value={priceOf(it)} blankZero onChange={(v) => onPrice(i, v === "" ? 0 : v)} /></td>
                      {!isPC && <td className="c-f" data-l="ลด %"><NumBox value={it.discPct} blankZero onChange={(v) => onDiscPct(i, v === "" ? 0 : v)} /></td>}
                      {!isPC && <td className="c-f" data-l="ลด บาท"><NumBox value={it.discBaht} blankZero onChange={(v) => onDiscBaht(i, v === "" ? 0 : v)} /></td>}
                      <td className="c-x font-medium num"><span className="mr-1 text-xs font-normal text-faint md:hidden">{lineTotalHeader(effVatMode)}</span>{fmt(itemTotal(qn(it.quantity), priceOf(it), isPC ? 0 : it.discBaht))}</td>
                      <td className="c-d"><TextBtn tone="crit" onClick={() => removeItem(i)} title="ลบรายการนี้">✕</TextBtn></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* id ต้องไม่ซ้ำกับ EntryTab (hist-item-*) — แท็บบัญชี mount ค้างพร้อมกัน id ซ้ำ = ผูก list ผิดตัวเงียบ ๆ */}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <TextBtn tone="muted" onClick={addItem} className="text-sm">+ เพิ่มรายการ</TextBtn>
              {/* ทั้งบิลมักเป็นงานเดียวกัน — เติมทีเดียวแทนไล่พิมพ์ทีละแถว (ปุ่มปิดเมื่อช่องว่าง กันล้างค่าเดิมทั้งบิล) */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-faint">
                <span>เติมทุกแถว:</span>
                <div className="w-32"><SuggestInput options={itemCatOptions} value={bulkCat} onChange={setBulkCat} placeholder="หมวดหมู่" aria-label="หมวดหมู่ที่จะใส่ทุกแถว" className="py-1 text-sm" /></div>
                <Button tone="secondary" size="sm" type="button" onClick={() => fillAll({ itemCategory: bulkCat.trim() })} disabled={!bulkCat.trim()} title={bulkCat.trim() ? "เติมหมวดหมู่นี้ให้ทุกแถว" : "พิมพ์หมวดหมู่ในช่องซ้ายก่อน (ช่องว่าง = จะไปล้างค่าเดิมทั้งบิล)"}>เติม</Button>
                <div className="w-32"><SuggestInput options={itemJobOptions} value={bulkJob} onChange={setBulkJob} placeholder="งาน" aria-label="งานที่จะใส่ทุกแถว" className="py-1 text-sm" /></div>
                <Button tone="secondary" size="sm" type="button" onClick={() => fillAll({ itemJob: bulkJob.trim() })} disabled={!bulkJob.trim()} title={bulkJob.trim() ? "เติมงานนี้ให้ทุกแถว" : "พิมพ์ชื่องานในช่องซ้ายก่อน (ช่องว่าง = จะไปล้างค่าเดิมทั้งบิล)"}>เติม</Button>
                <span className="basis-full text-xs text-faint">พิมพ์ในช่องก่อนจึงกด เติม ได้ — ช่องว่างจะไม่ล้างค่าเดิมของบิล</span>
              </div>
            </div>

            {isPC ? (
              <p className="mt-2 text-xs text-faint">{priceCheckHint(effVatMode)}</p>
            ) : (<>
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Field label="ส่วนลดบิล"><NumBox value={discount} blankZero onChange={(v) => setDiscount(v === "" ? 0 : v)} /></Field>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={hasVat} onChange={(e) => setHasVat(e.target.checked)} /> มี VAT 7%</label>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={hasWht} onChange={(e) => setHasWht(e.target.checked)} /> หัก ณ ที่จ่าย</label>
              {hasWht && <Field label="อัตรา WHT (%)"><NumBox value={whtRate} blankZero onChange={(v) => setWhtRate(v === "" ? 0 : v)} /></Field>}
            </div>
            {hasWht && (
              <WhtBaseField value={amt.whtBaseInput} onChange={amt.setWhtBaseInput} afterDiscount={effAfterDisc} warns={amt.whtWarns} />
            )}
            {/* D180 — ใบ 50ทวิ แช่ยอดไว้ตอนออก: แก้บิลแล้วใบไม่ตาม ต้องบอกทางยกเลิก-ออกใหม่ */}
            {whtIssuedEditNote(whtDocNos) && <p className="mt-1 text-xs text-warn">⚠️ {whtIssuedEditNote(whtDocNos)}</p>}
            {/* D124 — เตือนเหมือนฟอร์มบันทึก (ทาง ก: ยังนับเข้า ภพ.30) */}
            <MissingInvoiceWarn text={missingInvoiceWarn(type, hasVat, taxInvoiceNo)} />

            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-faint">ยอดคำนวณ</span>
              {manualAmt
                ? <TextBtn tone="faint" onClick={lockAmounts} className="text-xs hover:underline">กลับไปคำนวณอัตโนมัติ</TextBtn>
                : <TextBtn onClick={unlockAmounts} className="text-xs hover:underline">แก้ยอดเอง</TextBtn>}
            </div>
            <dl className="mt-1 space-y-1 text-sm">
              {manualAmt ? (
                <>
                  <ERowEdit k="ยอดหลังหักส่วนลด" value={amt.ovAfterDisc} onChange={amt.setOvAfterDisc} />
                  <ERowEdit k="VAT" value={amt.ovVat} onChange={amt.setOvVat} />
                  <ERowEdit k="หัก ณ ที่จ่าย" value={amt.ovWht} onChange={amt.setOvWht} />
                </>
              ) : (
                <>
                  <ERow k="ยอดหลังหักส่วนลด" v={fmt(effAfterDisc)} />
                  <ERow k="VAT" v={fmt(effVat)} />
                  <ERow k="หัก ณ ที่จ่าย" v={fmt(effWht)} />
                </>
              )}
              <ERow k="ยอดสุทธิ" v={fmt(effNet)} bold />
            </dl>
            {manualAmt && <p className="mt-1 text-xs text-warn">โหมดแก้ยอดเอง — 3 ค่านี้จะไม่คำนวณอัตโนมัติจนกดกลับ (ยอดสุทธิ = หลังหักส่วนลด + VAT − หัก ณ ที่จ่าย)</p>}

            {/* 🪤 ของเดิมเขียนว่า "บันทึกใน edit_log" ซึ่งเป็นชื่อตารางใน DB ที่ผู้ใช้เปิดดูไม่ได้เลย
                — บอกว่าเก็บไว้แต่ไม่บอกว่าดูที่ไหน · ตอนนี้มีหน้าให้ดูจริงแล้ว (D80) */}
            <p className="mt-2 text-xs text-faint">{itemsHintText(effVatMode)}</p>
            </>)}
            <p className="mt-1 text-xs text-faint">
              * คงสถานะชำระ (AP/AR) และกลุ่มงวด/โอนไว้เดิม · ดูย้อนหลังได้ที่ <b>ตั้งค่า → ประวัติการแก้ไข</b>
            </p>
          </>
        )}
    </Modal>
  );
}

function ERow({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={`flex justify-between ${bold ? "border-t border-line pt-1 font-semibold text-ink" : "text-muted"}`}><dt>{k}</dt><dd>{v}</dd></div>;
}
function ERowEdit({ k, value, onChange }: { k: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted">{k}</dt>
      <dd className="w-32"><NumBox value={value} onChange={(v) => onChange(v === "" ? 0 : v)} className="py-1 text-right" /></dd>
    </div>
  );
}

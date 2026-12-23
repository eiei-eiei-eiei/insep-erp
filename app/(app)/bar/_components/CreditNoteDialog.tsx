"use client";

import { useState } from "react";
import { Field, Help, Modal, ModalCancel, NumInput, Select, TextArea, TextInput, fmt } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { showToast } from "@/lib/shared/toast";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { CN_REASONS, CN_REASON_KEYS, type CnReason } from "@/lib/shared/creditNote";
import {
  BAR_CN_KIND_LABEL,
  barCnCtx,
  barCnFromRow,
  barCnInputError,
  barCnTotals,
  bangkokDate,
  cnDateFiledWarn,
  priorOf,
  replaceFiledWarn,
  replaceSaveCustomer,
  type BarCnKind,
  type BarCnLine,
  type BarCnRecord,
} from "@/lib/bar/creditNote";
import { branchFormOf, defaultBranchModeFor } from "@/lib/shared/taxCustomer";
import { buyerMissingText, taxInvoiceFromRow, type TaxBuyerForm, type TaxInvoiceRecord } from "@/lib/bar/taxInvoice";
import { creditNoteAction, replaceTaxInvoiceAction } from "../actions";
import { BuyerFields } from "./TaxInvoiceDialog";

/**
 * D228 — ป๊อปอัพออกใบลดหนี้ของบาร์ (แท็บประวัติ) · 360px ได้
 *
 * ★ ยอดบนจอ = สูตรกลางตัวเดียวกับ server (`barCnTotals` → `partialTotals` · D75/D86) — server คิดใหม่จาก DB ตอนกด
 * ★ ลงบัญชีทันทีเป็นแถว 'ลดหนี้ขาย' ของวันที่ใบลดหนี้ (Q1) · คืนเงินตอนออกเสมอ (Q4 — ต้องเลือกบัญชี)
 * ★ คืนเข้าสต็อก: เฉพาะคืนบางรายการ · ค่าตั้งต้น = ไม่คืน (ค็อกเทลที่เสิร์ฟแล้วใช้ต่อไม่ได้ · Q9)
 * 🚨 ประโยคเตือน/ด่านทุกตัวตัดสินใน `lib/bar/creditNote` (D84) · ด่านจริงอยู่ใน RPC `fn_bar_credit_note`
 */
export function CreditNoteDialog({
  entityId, inv, sale, lines, creditNotes, bankAccounts, defaultAccount, filedMonths, onClose, onIssued, onPrintA4,
}: {
  entityId: string;
  inv: TaxInvoiceRecord;
  sale: { label: string; grandTotal: number };
  lines: BarCnLine[];
  /** ใบลดหนี้ทั้งหมดที่โหลดมา (ใช้หักยอดที่เหลือ — ใบยกเลิกไม่นับ) */
  creditNotes: readonly BarCnRecord[];
  bankAccounts: { name: string }[];
  defaultAccount: string;
  /** undefined = กำลังดู · null = ดูไม่ได้ */
  filedMonths: string[] | null | undefined;
  onClose: () => void;
  onIssued: () => void | Promise<void>;
  onPrintA4: (rec: BarCnRecord) => void;
}) {
  const df = useDateFmt();
  const today = bangkokDate();
  const [kind, setKind] = useState<BarCnKind>("return");
  const [qtys, setQtys] = useState<Record<number, string>>({});
  const [gross, setGross] = useState("");
  const [reason, setReason] = useState<CnReason>("return");
  const [detail, setDetail] = useState("");
  const [date, setDate] = useState(today);
  const [account, setAccount] = useState(defaultAccount);
  const [restock, setRestock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ cnNo: string; rec: BarCnRecord | null; readError?: string } | null>(null);

  const prior = priorOf(creditNotes, inv.taxNo);
  const ctx = barCnCtx(
    { taxNo: inv.taxNo, saleNo: inv.saleNo, issueDate: inv.issueDate, base: inv.base, vat: inv.vat, gross: inv.gross },
    lines,
    prior,
    sale.grandTotal,
  );
  // จำนวนที่คืนไปแล้วต่อบรรทัด (ใบลดหนี้ปกติ) — ช่องกรอกบอกเพดาน
  const returned = new Map<number, number>();
  for (const p of prior) for (const it of p.items) returned.set(it.id, (returned.get(it.id) ?? 0) + it.qty);
  const live = lines.filter((l) => !l.voided && l.qty > 0);

  const numQtys: Record<number, number> = {};
  for (const [k, v] of Object.entries(qtys)) if (Number(v) > 0) numQtys[Number(k)] = Number(v);
  const totals = barCnTotals(
    kind === "return" ? { kind, qtys: numQtys } : kind === "discount" ? { kind, gross: Number(gross) || 0 } : { kind: "full" },
    ctx,
  );
  const inputErr = barCnInputError({ reason, detail, date, today, issueDate: inv.issueDate, refundAccount: account });
  const blocker = typeof totals === "string" ? totals : inputErr;
  const warn = Array.isArray(filedMonths) ? cnDateFiledWarn(date, filedMonths, df.month) : null;

  async function submit() {
    if (blocker || busy) return;
    setBusy(true);
    try {
      const r = await creditNoteAction(entityId, {
        taxNo: inv.taxNo, kind, qtys: numQtys, gross: Number(gross) || 0,
        reason, detail, date, refundAccount: account, restock: kind === "return" && restock,
      });
      if (!r.ok) {
        showToast({ ok: false, text: r.error ?? "ออกใบลดหนี้ไม่สำเร็จ" });
        return;
      }
      const d = r.data as { cnNo: string; creditNote: Record<string, unknown> | null; readError?: string };
      setDone({ cnNo: d.cnNo, rec: d.creditNote ? barCnFromRow(d.creditNote) : null, readError: d.readError });
      showToast({ ok: true, text: `ออกใบลดหนี้ ${d.cnNo} แล้ว — ลงบัญชีวันที่ ${df.date(date)}` });
      await onIssued();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal title={`ใบลดหนี้ ${done.cnNo}`} onClose={onClose} size="md" footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}>
        <p className="text-sm text-ink">
          ออกใบลดหนี้อ้างใบกำกับภาษี {inv.taxNo} แล้ว · ลงบัญชีวันที่ <b>{df.date(date)}</b> (หักภาษีขายในเดือนนั้น) · คืนเงินจาก {account}
        </p>
        {done.rec ? (
          <div className="mt-4">
            <Button type="button" tone="primary" onClick={() => onPrintA4(done.rec as BarCnRecord)}>
              ใบลดหนี้ (A4)
            </Button>
          </div>
        ) : (
          <p className="mt-4 text-sm text-warn">
            อ่านใบที่เพิ่งออกกลับมาไม่ได้ ({done.readError}) — ใบออกแล้วจริง อย่ากดออกซ้ำ · พิมพ์ได้จากแท็บ <b>ประวัติ</b>
          </p>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      title={
        <>
          ออกใบลดหนี้ · {sale.label}
          <Help className="ml-1.5">
            ใช้เมื่อใบกำกับภาษีเต็มรูปอยู่ในบัญชีแล้ว (ลงบัญชีวันขายแล้ว) และต้องลดยอด — คืนของ ลดราคา หรือยกเลิกการขาย ·
            ใบเดิมไม่ถูกแตะ · ใบลดหนี้ลงบัญชีทันทีเป็นรายการติดลบของวันที่ใบลดหนี้ และหักภาษีขายใน ภพ.30 เดือนนั้น
          </Help>
        </>
      }
      onClose={onClose}
      onSubmit={submit}
      busy={busy}
      size="md"
      backdropClose={false}
      footer={
        <>
          <ModalCancel onClick={onClose}>กลับ</ModalCancel>
          <Button type="button" tone="primary" disabled={busy || Boolean(blocker)} onClick={submit}>
            ออกใบลดหนี้
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        อ้างใบกำกับภาษี <b className="text-ink">{inv.taxNo}</b> ลงวันที่ {df.date(inv.issueDate)} · {inv.buyer.name} ·
        ก่อนภาษี {fmt(inv.base)} · VAT {fmt(inv.vat)} · รวม {fmt(inv.gross)}
      </p>

      <div className="grid grid-cols-1 gap-3">
        <Field label="ลดหนี้แบบไหน">
          <div className="flex flex-wrap gap-3 text-sm text-ink">
            {(Object.keys(BAR_CN_KIND_LABEL) as BarCnKind[]).map((k) => (
              <label key={k} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="cn-kind"
                  checked={kind === k}
                  onChange={() => {
                    setKind(k);
                    setReason(k === "return" ? "return" : "price_error");
                  }}
                />
                {BAR_CN_KIND_LABEL[k]}
              </label>
            ))}
          </div>
        </Field>

        {kind === "return" && (
          <div className="rounded border border-line p-2">
            <p className="mb-1 text-xs text-muted">จำนวนที่ลูกค้าคืน (ราคาหลังส่วนลดของบิล)</p>
            {live.map((l) => {
              const left = Math.round((l.qty - (returned.get(l.lineNo) ?? 0)) * 1e6) / 1e6;
              return (
                // 🐛 เจอตอนเทสจอ 360px: inputCls มี w-full ⇒ className="w-20" ไม่ชนะ · ช่องกินทั้งแถว ชื่อเมนูหดเหลือ 0
                //    ⇒ ห่อช่องด้วยกล่องกว้างตายตัว + ชื่อ/จำนวนซ้อนกันในคอลัมน์ซ้าย (ชื่อยาวขึ้นบรรทัดได้)
                <div key={l.lineNo} className="flex items-center gap-2 py-0.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-ink">{l.name}</div>
                    <div className="text-xs text-faint">ขาย {l.qty} · คืนได้ {left}</div>
                  </div>
                  <div className="w-20 shrink-0">
                    <NumInput
                      inputMode="decimal"
                      aria-label={`จำนวนที่คืน ${l.name}`}
                      value={qtys[l.lineNo] ?? ""}
                      disabled={left <= 0}
                      onChange={(e) => setQtys((x) => ({ ...x, [l.lineNo]: e.target.value }))}
                    />
                  </div>
                </div>
              );
            })}
            <label className="mt-2 flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" className="mt-1" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
              <span>
                รับของคืนเข้าสต็อก
                <span className="block text-xs text-faint">ติ๊กเฉพาะของที่ขายต่อได้ (เช่น ขวดยังไม่เปิด) — แก้วที่เสิร์ฟแล้วไม่ต้องติ๊ก</span>
              </span>
            </label>
          </div>
        )}

        {kind === "discount" && (
          <Field label="ลดราคา (บาท รวม VAT)">
            <NumInput inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} />
          </Field>
        )}

        <Field label="เหตุที่ออกใบลดหนี้">
          <Select value={reason} onChange={(e) => setReason(e.target.value as CnReason)}>
            {CN_REASON_KEYS.map((k) => (
              <option key={k} value={k}>
                {CN_REASONS[k].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={reason === "other" ? "คำอธิบาย (บังคับ)" : "คำอธิบายเพิ่มเติม (ไม่บังคับ)"}>
          <TextArea rows={2} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="วันที่ใบลดหนี้">
            <TextInput type="date" value={date} min={inv.issueDate} max={today} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="คืนเงินจากบัญชี">
            <Select value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="">— เลือกบัญชี —</option>
              {bankAccounts.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>

      {typeof totals !== "string" && (
        <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <tbody>
            <tr><td className="text-muted">มูลค่าที่ยังลดได้</td><td className="text-right">{fmt(totals.original)}</td></tr>
            <tr><td className="text-muted">มูลค่าที่ถูกต้อง</td><td className="text-right">{fmt(totals.correct)}</td></tr>
            <tr><td className="text-muted">ผลต่าง (ก่อน VAT)</td><td className="text-right">{fmt(totals.diff)}</td></tr>
            <tr><td className="text-muted">VAT ของผลต่าง</td><td className="text-right">{fmt(totals.vat)}</td></tr>
            <tr className="font-semibold text-ink"><td>รวมลดหนี้ · คืนเงินลูกค้า</td><td className="text-right">{fmt(totals.total)}</td></tr>
          </tbody>
        </table>
        </div>
      )}

      {warn && <p className="mt-3 rounded border border-warn-line bg-warn-bg p-2 text-xs text-warn">{warn}</p>}
      {filedMonths === null && (
        <p className="mt-3 text-xs text-muted">บัญชีผู้ใช้นี้ดูไม่ได้ว่าเดือนไหนยื่น ภพ.30 แล้ว — ปกติให้ลงวันที่วันนี้</p>
      )}
      {blocker && <p className="mt-3 text-sm text-warn">{blocker}</p>}
    </Modal>
  );
}

/** D228 — ยกเลิกใบลดหนี้ (เดือนของใบยังไม่ยื่น ภพ.30) · เหตุผลบังคับ · เลขไม่กลับมาใช้ (D180) */
export function VoidCreditNoteModal({
  cn, busy, onClose, onConfirm,
}: {
  cn: BarCnRecord;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const ok = reason.trim() !== "";
  return (
    <Modal
      title={`ยกเลิกใบลดหนี้ ${cn.cnNo}?`}
      onClose={onClose}
      onSubmit={() => ok && onConfirm(reason.trim())}
      busy={busy}
      size="sm"
      footer={
        <>
          <ModalCancel onClick={onClose}>กลับ</ModalCancel>
          <Button type="button" tone="danger" disabled={busy || !ok} onClick={() => onConfirm(reason.trim())}>
            ยกเลิกใบลดหนี้
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        รายการในบัญชีของใบลดหนี้ ({fmt(cn.total)} บาท) ถูกยกเลิก · {cn.restocked ? "ของที่รับคืนเข้าสต็อกจะถูกตัดออกอีกครั้ง · " : ""}
        ใบเดิมยังอยู่ในระบบพร้อมตรา &quot;ยกเลิก&quot; (เลขที่ไม่ถูกใช้ซ้ำ) — ควรเรียกใบที่ให้ลูกค้าไปคืน
      </p>
      <Field label="เหตุผลที่ยกเลิก">
        <TextInput value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="เช่น ออกผิดบิล" />
      </Field>
      {!ok && <p className="mt-2 text-xs text-warn">ต้องระบุเหตุผลที่ยกเลิกใบลดหนี้</p>}
    </Modal>
  );
}

/**
 * D228 ส่วน ก (Q2) — เปลี่ยนใบกำกับภาษีเต็มรูป (ข้อมูลผู้ซื้อผิด ยอดเท่าเดิม) บนวันที่ลงบัญชีแล้ว
 * ★ ยกเลิกใบเดิม + ออกใบใหม่ลงวันเดิม · แถวบัญชีเปลี่ยนเฉพาะคู่ค้า/เลขใบ (RPC ตรวจซ้ำว่ายอดไม่ขยับ)
 * ★ เดือนที่ยื่นแล้ว = เตือนเหลือง (ชื่อผู้ซื้อในรายงานภาษีขายเปลี่ยน) ไม่บล็อก
 */
export function ReplaceTaxInvoiceDialog({
  entityId, inv, hasBarCustomer, filedMonths, onClose, onReplaced, onPrintA4,
}: {
  entityId: string;
  inv: TaxInvoiceRecord;
  /** บิลมีลูกค้าบาร์ไหม — ไม่มี = ไม่แสดงช่อง "อัปเดตเข้าลูกค้าบาร์" และส่ง false (D231 · replaceSaveCustomer) */
  hasBarCustomer: boolean;
  filedMonths: string[] | null | undefined;
  onClose: () => void;
  onReplaced: () => void | Promise<void>;
  onPrintA4: (rec: TaxInvoiceRecord) => void;
}) {
  const df = useDateFmt();
  const init = branchFormOf(inv.buyer.branch, inv.buyer.taxId);
  const [f, setF] = useState<TaxBuyerForm>({
    name: inv.buyer.name,
    address: inv.buyer.address,
    taxId: inv.buyer.taxId,
    branchMode: init.noTaxId ? defaultBranchModeFor(inv.buyer.taxId) : init.branchMode,
    branchNumber: init.branchNumber,
  });
  const [reason, setReason] = useState("");
  const [saveCustomer, setSaveCustomer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ taxNo: string; rec: TaxInvoiceRecord | null; readError?: string } | null>(null);

  const missing = buyerMissingText(f) ?? (reason.trim() ? null : "ต้องระบุเหตุผลที่เปลี่ยนใบกำกับภาษี");
  const warn = replaceFiledWarn(inv.issueDate, Array.isArray(filedMonths) ? filedMonths : null, df.month);

  async function submit() {
    if (missing || busy) return;
    setBusy(true);
    try {
      const r = await replaceTaxInvoiceAction(entityId, { taxNo: inv.taxNo, buyer: f, reason, saveCustomer: replaceSaveCustomer(hasBarCustomer, saveCustomer) });
      if (!r.ok) {
        showToast({ ok: false, text: r.error ?? "เปลี่ยนใบกำกับภาษีไม่สำเร็จ" });
        return;
      }
      const d = r.data as { taxNo: string; invoice: Record<string, unknown> | null; readError?: string };
      setDone({ taxNo: d.taxNo, rec: d.invoice ? taxInvoiceFromRow(d.invoice) : null, readError: d.readError });
      showToast({ ok: true, text: `ออกใบ ${d.taxNo} แทนใบ ${inv.taxNo} แล้ว (ลงวันที่ ${df.date(inv.issueDate)})` });
      await onReplaced();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal title={`ใบกำกับภาษีเต็มรูป ${done.taxNo}`} onClose={onClose} size="md" footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}>
        <p className="text-sm text-ink">
          ใบ {inv.taxNo} ถูกยกเลิก · ใบใหม่ {done.taxNo} ลงวันที่เดิม ยอดเท่าเดิม — ควรเรียกใบเดิมคืนจากลูกค้า
        </p>
        {done.rec ? (
          <div className="mt-4">
            <Button type="button" tone="primary" onClick={() => onPrintA4(done.rec as TaxInvoiceRecord)}>
              ใบกำกับภาษี (A4)
            </Button>
          </div>
        ) : (
          <p className="mt-4 text-sm text-warn">
            อ่านใบที่เพิ่งออกกลับมาไม่ได้ ({done.readError}) — เปลี่ยนแล้วจริง อย่ากดซ้ำ · พิมพ์ได้จากแท็บ <b>ประวัติ</b>
          </p>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      title={
        <>
          เปลี่ยนใบกำกับภาษี {inv.taxNo}
          <Help className="ml-1.5">
            ใช้เมื่อข้อมูลผู้ซื้อบนใบผิด แต่ยอดถูก · ใบเดิมถูกยกเลิก ใบใหม่ลงวันที่เดิม ยอดเท่าเดิม ·
            รายการในบัญชีเปลี่ยนแค่ชื่อผู้ซื้อกับเลขใบ (ยอด/VAT/วันที่ไม่ขยับ) · ถ้ายอดผิด ให้ออกใบลดหนี้แทน
          </Help>
        </>
      }
      onClose={onClose}
      onSubmit={submit}
      busy={busy}
      size="md"
      backdropClose={false}
      footer={
        <>
          <ModalCancel onClick={onClose}>กลับ</ModalCancel>
          <Button type="button" tone="primary" disabled={busy || Boolean(missing)} onClick={submit}>
            ยกเลิกใบเดิม แล้วออกใบใหม่
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        ลงวันที่ <b className="text-ink">{df.date(inv.issueDate)}</b> (เดิม) · ก่อนภาษี {fmt(inv.base)} · VAT {fmt(inv.vat)} · รวม{" "}
        <b className="text-ink">{fmt(inv.gross)}</b> บาท (เท่าเดิม)
      </p>
      <div className="grid grid-cols-1 gap-3">
        <BuyerFields f={f} setF={setF} />
        <Field label="เหตุผลที่เปลี่ยน">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เช่น พิมพ์ชื่อบริษัทผิด" />
        </Field>
        {hasBarCustomer && (
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" className="mt-1" checked={saveCustomer} onChange={(e) => setSaveCustomer(e.target.checked)} />
            <span>อัปเดตข้อมูลนี้เข้าลูกค้าบาร์ของบิล (ครั้งหน้าไม่ต้องพิมพ์ใหม่)</span>
          </label>
        )}
      </div>
      {warn && <p className="mt-3 rounded border border-warn-line bg-warn-bg p-2 text-xs text-warn">{warn}</p>}
      {missing && <p className="mt-3 text-sm text-warn">{missing}</p>}
    </Modal>
  );
}

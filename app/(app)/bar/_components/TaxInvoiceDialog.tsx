"use client";

import { useEffect, useState } from "react";
import { Field, Help, Modal, ModalCancel, TextArea, TextInput, fmt } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BranchRadios } from "@/lib/shared/branchRadios";
import { branchFormOf, branchModeOnTaxIdChange, defaultBranchModeFor } from "@/lib/shared/taxCustomer";
import { showToast } from "@/lib/shared/toast";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import {
  FILED_UNKNOWN_TEXT,
  buyerMissingText,
  filedMonthWarn,
  issuedText,
  normalizeTaxId,
  taxInvoiceAmounts,
  taxInvoiceFromRow,
  type TaxBuyerForm,
  type TaxInvoiceRecord,
} from "@/lib/bar/taxInvoice";
import type { BarCustomerRow } from "../data";
import { issueTaxInvoiceAction, vatFiledMonthsAction } from "../actions";

/**
 * D224 — ป๊อปอัพออกใบกำกับภาษีเต็มรูป (ใช้ร่วม แท็บขาย · แท็บประวัติ)
 *
 * ★ ช่องผู้ซื้อ 4 อย่างบังคับครบ (Q1) · สาขา 3 ทางด้วย `BranchRadios` ตัวกลาง (D223)
 * ★ วันที่บนใบ = วันขายของบิล — ไม่มีช่องให้เลือก (Q3)
 * ★ เดือนที่ยื่น ภพ.30 แล้ว = เตือนเหลือง ไม่บล็อก (Q3) · ดูไม่ได้ = บอกว่าดูไม่ได้ (อ่านไม่ได้ ≠ ยังไม่ยื่น · D89)
 * 🚨 ประโยคทุกตัวตัดสินใน `lib/bar/taxInvoice` (D84) · ด่านจริงอยู่ใน RPC `fn_bar_issue_tax_invoice`
 * ออกสำเร็จแล้วป๊อปอัพเปลี่ยนเป็นหน้าพิมพ์ (A4 ก่อน) — กดพิมพ์ในจังหวะกดปุ่ม ไม่งั้น popup ถูกบล็อก
 */
export function TaxInvoiceDialog({
  entityId, sale, customer, onClose, onIssued, onPrintA4, onPrint80, onIssuedRecord,
}: {
  entityId: string;
  sale: { saleNo: string; label: string; businessDate: string | null; grandTotal: number };
  /** ลูกค้าบาร์ของบิล (ใช้เติมช่องให้) */
  customer: BarCustomerRow | null;
  onClose: () => void;
  /** ออกใบแล้ว — ให้จอโหลดใหม่ (ป๊อปอัพยังเปิดค้างให้พิมพ์) */
  onIssued: () => void | Promise<void>;
  onPrintA4: (rec: TaxInvoiceRecord) => void;
  onPrint80: (rec: TaxInvoiceRecord) => void;
  /** ได้ใบที่ออกแล้ว (ค่าแช่) — จอที่ต้องจำใบไว้เอง (แท็บขาย) */
  onIssuedRecord?: (rec: TaxInvoiceRecord) => void;
}) {
  const df = useDateFmt();
  const init = branchFormOf(customer?.branch, customer?.taxId);
  const [f, setF] = useState<TaxBuyerForm>({
    name: customer?.name ?? "",
    address: customer?.address ?? "",
    taxId: customer?.taxId ?? "",
    branchMode: init.noTaxId ? defaultBranchModeFor(customer?.taxId) : init.branchMode,
    branchNumber: init.branchNumber,
  });
  const [saveCustomer, setSaveCustomer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ taxNo: string; rec: TaxInvoiceRecord | null; readError?: string } | null>(null);
  /** undefined = กำลังดู · null = ดูไม่ได้ (ไม่มีสิทธิ์) · string = error */
  const [filed, setFiled] = useState<string[] | null | undefined | { error: string }>(undefined);

  useEffect(() => {
    let alive = true;
    void vatFiledMonthsAction(entityId).then((r) => {
      if (!alive) return;
      if (!r.ok) setFiled({ error: r.error ?? "ดูสถานะการยื่น ภพ.30 ไม่สำเร็จ" });
      else setFiled((r.data as { filedMonths: string[] | null }).filedMonths);
    });
    return () => {
      alive = false;
    };
  }, [entityId]);

  const amt = taxInvoiceAmounts(sale.grandTotal);
  const missing = buyerMissingText(f);
  const warn = Array.isArray(filed) ? filedMonthWarn(sale.businessDate, filed, df.month) : null;

  async function submit() {
    if (missing || busy) return;
    setBusy(true);
    try {
      const r = await issueTaxInvoiceAction(entityId, { saleNo: sale.saleNo, buyer: f, saveCustomer });
      if (!r.ok) {
        showToast({ ok: false, text: r.error ?? "ออกใบกำกับภาษีไม่สำเร็จ" });
        return;
      }
      const d = r.data as { taxNo: string; invoice: Record<string, unknown> | null; readError?: string };
      const rec = d.invoice ? taxInvoiceFromRow(d.invoice) : null;
      setDone({ taxNo: d.taxNo, rec, readError: d.readError });
      if (rec) onIssuedRecord?.(rec);
      showToast({ ok: true, text: issuedText(d.taxNo, sale.businessDate, df.date) });
      await onIssued();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal
        title={`ใบกำกับภาษีเต็มรูป ${done.taxNo}`}
        onClose={onClose}
        size="md"
        footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}
      >
        <p className="text-sm text-ink">
          ออกใบให้บิล {sale.label} แล้ว — ใบนี้ <b>แทนใบกำกับภาษีอย่างย่อ</b> ของบิลเดียวกัน · พิมพ์ส่งลูกค้าได้เลย
        </p>
        {done.rec ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" tone="primary" onClick={() => onPrintA4(done.rec as TaxInvoiceRecord)}>
              ใบกำกับภาษี (A4)
            </Button>
            <Button type="button" tone="secondary" onClick={() => onPrint80(done.rec as TaxInvoiceRecord)}>
              ใบกำกับภาษี (80 มม.)
            </Button>
          </div>
        ) : (
          <p className="mt-4 text-sm text-warn">
            อ่านใบที่เพิ่งออกกลับมาไม่ได้ ({done.readError}) — ใบออกแล้วจริง อย่ากดออกซ้ำ · พิมพ์ได้จากแท็บ <b>ประวัติ</b>
          </p>
        )}
        <p className="mt-3 text-xs text-faint">
          A4 เก็บได้นานกว่า — กระดาษความร้อน 80 มม. ซีดก่อนครบ 5 ปีที่ต้องเก็บเอกสารภาษี
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title={
        <>
          ออกใบกำกับภาษีเต็มรูป · {sale.label}
          <Help className="ml-1.5">
            ใบเต็มรูปออกแทนใบกำกับภาษีอย่างย่อของบิลนี้ · ยอดเท่าบิล · ลงวันที่ตามวันขาย ·
            ตอนลงบัญชีบิลนี้จะแยกเป็นแถวของผู้ซื้อรายนี้ (ไม่รวมกับยอดขายรวมของวัน) ·
            ออกผิดต้องให้หัวหน้าบาร์ยกเลิกใบแล้วออกใหม่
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
            ออกใบกำกับภาษี
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        {sale.saleNo} · ลงวันที่ <b className="text-ink">{sale.businessDate ? df.date(sale.businessDate) : "วันขายของบิล"}</b> (= วันขาย) ·
        ก่อนภาษี {fmt(amt.base)} · VAT {fmt(amt.vat)} · รวม <b className="text-ink">{fmt(amt.gross)}</b> บาท
      </p>

      <div className="grid grid-cols-1 gap-3">
        <BuyerFields f={f} setF={setF} />
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" className="mt-1" checked={saveCustomer} onChange={(e) => setSaveCustomer(e.target.checked)} />
          <span>
            {customer
              ? `อัปเดตข้อมูลนี้เข้าลูกค้า "${customer.name}" ของบิล (ครั้งหน้าไม่ต้องพิมพ์ใหม่)`
              : "บันทึกผู้ซื้อนี้เป็นลูกค้าบาร์ แล้วผูกกับบิลนี้ (ครั้งหน้าไม่ต้องพิมพ์ใหม่)"}
          </span>
        </label>
      </div>

      {warn && <p className="mt-3 rounded border border-warn-line bg-warn-bg p-2 text-xs text-warn">{warn}</p>}
      {filed === null && <p className="mt-3 text-xs text-muted">{FILED_UNKNOWN_TEXT}</p>}
      {filed && !Array.isArray(filed) && typeof filed === "object" && (
        <p className="mt-3 text-xs text-warn">ดูไม่ได้ว่าเดือนนี้ยื่น ภพ.30 แล้วหรือยัง: {filed.error}</p>
      )}
      {missing && <p className="mt-3 text-sm text-warn">{missing}</p>}
    </Modal>
  );
}

/** ช่องผู้ซื้อ 4 อย่าง (ใช้ร่วม ออกใบ · เปลี่ยนใบ D228) — สาขา 3 ทางด้วย `BranchRadios` ตัวกลาง (D223) */
export function BuyerFields({ f, setF }: { f: TaxBuyerForm; setF: (fn: (x: TaxBuyerForm) => TaxBuyerForm) => void }) {
  const set = (p: Partial<TaxBuyerForm>) => setF((x) => ({ ...x, ...p }));
  return (
    <>
      <Field label="ชื่อผู้ซื้อ (ตามทะเบียน)">
        <TextInput value={f.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
      </Field>
      <Field label="ที่อยู่">
        <TextArea rows={2} value={f.address} onChange={(e) => set({ address: e.target.value })} />
      </Field>
      <Field label="เลขประจำตัวผู้เสียภาษี (13 หลัก)">
        <TextInput
          value={f.taxId}
          inputMode="numeric"
          onChange={(e) => {
            const next = e.target.value;
            setF((x) => ({ ...x, taxId: next, branchMode: branchModeOnTaxIdChange(normalizeTaxId(x.taxId), normalizeTaxId(next), x.branchMode) }));
          }}
        />
      </Field>
      <Field label="สาขาของผู้ซื้อ">
        <BranchRadios
          mode={f.branchMode}
          onMode={(m) => set({ branchMode: m })}
          branchNumber={f.branchNumber}
          onBranchNumber={(v) => set({ branchNumber: v })}
          taxId={normalizeTaxId(f.taxId)}
        />
      </Field>
    </>
  );
}

/**
 * D224 — ยกเลิกใบกำกับภาษีเต็มรูป (หัวหน้าบาร์ขึ้นไป · Q8) · เหตุผลบังคับ (เก็บในใบ + พิมพ์บนใบที่ยกเลิก)
 * ★ ยกเลิกแล้วบิลกลับไปใช้ใบอย่างย่อ · ออกใบใหม่ได้ (ใบใหม่อ้าง "ออกแทนใบ … (ยกเลิก)")
 */
export function VoidTaxInvoiceModal({
  taxNo, busy, onClose, onConfirm,
}: {
  taxNo: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const ok = reason.trim() !== "";
  return (
    <Modal
      title={`ยกเลิกใบกำกับภาษี ${taxNo}?`}
      onClose={onClose}
      onSubmit={() => ok && onConfirm(reason.trim())}
      busy={busy}
      size="sm"
      footer={
        <>
          <ModalCancel onClick={onClose}>กลับ</ModalCancel>
          <Button type="button" tone="danger" disabled={busy || !ok} onClick={() => onConfirm(reason.trim())}>
            ยกเลิกใบ
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        ใบเดิมยังอยู่ในระบบพร้อมตรา &quot;ยกเลิก&quot; (เลขที่ไม่ถูกใช้ซ้ำ) · บิลกลับไปใช้ใบกำกับภาษีอย่างย่อ ·
        ถ้าต้องการใบใหม่ กดออกใบเต็มรูปอีกครั้ง — ควรเรียกใบเดิมคืนจากลูกค้า
      </p>
      <Field label="เหตุผลที่ยกเลิก">
        <TextInput value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="เช่น พิมพ์ชื่อผู้ซื้อผิด" />
      </Field>
      {!ok && <p className="mt-2 text-xs text-warn">ต้องระบุเหตุผลที่ยกเลิกใบกำกับภาษี</p>}
    </Modal>
  );
}

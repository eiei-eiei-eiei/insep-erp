"use client";

import { useEffect, useState } from "react";
import { Modal, ModalCancel, useConfirm } from "@/lib/shared/ui";
import { showToast } from "@/lib/shared/toast";
import { fmt, Field, Select, TextInput, LoadError } from "./ui";
import type { OrderRow, OrderItem } from "./types";
import type { CompanyInfo } from "@/lib/sales/company";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { Button, SkeletonText } from "@/lib/shared/page";
import { CN_REASONS, CN_REASON_KEYS, cnInputError, type CnReason } from "@/lib/sales/creditNote";
import {
  cnVoidBlockText, cnRefundOf, cnRefundWarn, cnVoidConfirmText, cnVoidResultText, voidReasonError,
  CN_VOID_BUTTON, CN_REPLACE_BUTTON, CN_VOIDED_LABEL, type CnVoidRow,
} from "@/lib/sales/voidCreditNote";
import { REVIVE_BUTTON } from "@/lib/sales/reviveOrder";
import { managerOnlyText } from "@/lib/sales/managerButtons";
import {
  getCreditNoteVoidPlanAction, getOrderItemsAction, getOrderPaymentsAction,
  replaceCancelCreditNoteAction, voidCreditNoteAction,
} from "../actions";
import { openPrintWindow, printCreditNote, type OrderLike } from "./print";

type Plan = Awaited<ReturnType<typeof getCreditNoteVoidPlanAction>>;
type Cn = Plan["cns"][number];

const KIND_LABEL: Record<Cn["kind"], string> = { cancel: "ยกเลิกทั้งออเดอร์", return: "คืนสินค้า", discount: "ลดราคา" };

/**
 * D232 — ใบลดหนี้ของออเดอร์: พิมพ์ · ยกเลิกใบ (ใบบางส่วน) · ออกใบใหม่แทน (ใบยกเลิกทั้งออเดอร์)
 * ★ ตัวตัดสินปุ่ม/ประโยคอยู่ lib/sales/voidCreditNote.ts · ด่านจริง fn_sales_cn_void_row (0137)
 * ★ ปุ่มเทาบอกเหตุผลบนจอ (D83) · ยืนยันด้วย useConfirm (D134) · ใบที่คืนเงินแล้ว = กล่องเหลือง (Q2)
 * 🚨 อ่านไม่ได้ = ฟ้อง (D89) — ไม่เดาว่ายังไม่คืนเงิน/กดได้
 */
export function CreditNoteListDialog({
  order, company, canConfig, onClose, onChanged, onRevive,
}: {
  order: OrderRow;
  company: CompanyInfo;
  canConfig: boolean;
  onClose: () => void;
  onChanged: () => void;
  /** D234 — ออเดอร์ยกเลิก + หัวหน้า: ปุ่มฟื้นออเดอร์ใต้ใบยกเลิกทั้งออเดอร์ (ป๊อปอัพฟื้นอยู่ OrdersTab) */
  onRevive?: () => void;
}) {
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { confirmNode, ask } = useConfirm();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  /** ใบที่กำลังกรอก: ยกเลิก (void) หรือ ออกใบใหม่แทน (replace) */
  const [open, setOpen] = useState<{ cnNo: string; mode: "void" | "replace" } | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [reason, setReason] = useState<CnReason | "">("");
  const [detail, setDetail] = useState("");
  const [date, setDate] = useState("");
  const [account, setAccount] = useState("");
  const [error, setError] = useState<string | null>(null);

  function load() {
    setErr(false);
    getCreditNoteVoidPlanAction(order.quNo)
      .then(setPlan)
      .catch(() => setErr(true));
  }
  useEffect(load, [order.quNo]);

  const rows: CnVoidRow[] = (plan?.cns ?? []).map((c) => ({ cnNo: c.cnNo, kind: c.kind, cnDate: c.cnDate, createdAt: c.createdAt, voided: c.voided }));

  function start(cn: Cn, mode: "void" | "replace") {
    setOpen({ cnNo: cn.cnNo, mode });
    setVoidReason("");
    setError(null);
    if (mode === "replace" && plan) {
      // ค่าตั้งต้นจากใบเดิม — แก้ได้แค่ วันที่ · เหตุ · บัญชีคืนเงิน (ยอดคัดลอกจากใบเดิมใน SQL)
      setReason("");
      setDetail("");
      setDate(plan.today);
      // บัญชีที่คืนเงินจริง (คืนตอนออก หรือกดชำระทีหลัง) — ใบใหม่ลงเงินคืนบัญชีเดิม ไม่กลายเป็นค้างจ่ายทั้งที่จ่ายแล้ว
      setAccount(cnRefundOf(plan.txById[cn.txId])?.account ?? cn.refundAccount);
    }
  }

  async function print(cns: Cn[]) {
    const w = openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    try {
      const [items, payments] = await Promise.all([getOrderItemsAction(order.quNo), getOrderPaymentsAction(order.quNo)]);
      printCreditNote(company, { ...(order as OrderLike), payments }, items as OrderItem[], cns, w);
    } catch {
      w.close();
      showToast({ ok: false, text: `โหลดใบลดหนี้ของ ${order.quNo} ไม่สำเร็จ — ลองกดพิมพ์ใหม่อีกครั้ง` });
    }
  }

  const replaceInputErr = (cn: Cn) =>
    cnInputError({
      reason, detail, date, today: plan?.today ?? "",
      bills: cn.refs.map((r) => ({ txId: r.docNo, date: r.date, taxInvoiceNo: r.docNo, taxInvoiceDate: r.date, preVat: r.preVat, vat: r.vat, net: 0, wht: 0 })),
      filedVatMonths: plan?.filedVatMonths, fmtMonth: d.month,
    });

  async function submit(cn: Cn, mode: "void" | "replace") {
    const bad = voidReasonError(voidReason) ?? (mode === "replace" ? replaceInputErr(cn) : null);
    if (bad) { setError(bad); return; }
    const ok = await ask({
      title: `${mode === "void" ? CN_VOID_BUTTON : CN_REPLACE_BUTTON} ${cn.cnNo}?`,
      detail: mode === "void"
        ? cnVoidConfirmText(cn, fmt)
        : `ใบเดิม ${cn.cnNo} ถูกยกเลิก (เลขไม่ใช้ซ้ำ) แล้วออกใบใหม่ยอดเท่าเดิม ฿${fmt(cn.total)} ลงวันที่ ${d.date(date)} · ออเดอร์ยังยกเลิกอยู่ สต็อกไม่ขยับ · ถ้าส่งใบเดิมให้ลูกค้าแล้ว ให้เรียกคืนแล้วส่งใบใหม่แทน`,
      confirmText: mode === "void" ? CN_VOID_BUTTON : CN_REPLACE_BUTTON, cancelText: "กลับ", danger: mode === "void",
    });
    if (!ok) return;
    // ★ ออกใบใหม่แทน: เปิดหน้าต่างพิมพ์ก่อน await (กัน popup blocker) — ไม่สำเร็จก็ปิดทิ้ง
    const w = mode === "replace" ? openPrintWindow() : null;
    setBusy(true);
    setError(null);
    const r = mode === "void"
      ? await voidCreditNoteAction({ entityId, quNo: order.quNo, cnNo: cn.cnNo, reason: voidReason })
      : await replaceCancelCreditNoteAction({
          entityId, quNo: order.quNo, cnNo: cn.cnNo, reason: voidReason,
          credit: { reason, detail, date, refundAccount: account },
        });
    setBusy(false);
    if (!r.ok) { w?.close(); setError(r.error ?? "ทำรายการไม่สำเร็จ"); return; }
    setOpen(null);
    onChanged();
    if (mode === "void") {
      const res = cnVoidResultText(cn.cnNo, r.data as Parameters<typeof cnVoidResultText>[1], d.month, (n) => fmt(n));
      showToast({ ok: true, warn: res.warn, text: res.text });
      load();
      return;
    }
    const newNo = (r.data as { cn_no?: string } | undefined)?.cn_no;
    showToast({ ok: true, text: `ยกเลิกใบ ${cn.cnNo} แล้ว · ออกใบลดหนี้ ${newNo ?? ""} แทน` });
    try {
      const fresh = await getCreditNoteVoidPlanAction(order.quNo);
      setPlan(fresh);
      const cnNew = fresh.cns.find((x) => x.cnNo === newNo);
      if (cnNew && w) {
        const [items, payments] = await Promise.all([getOrderItemsAction(order.quNo), getOrderPaymentsAction(order.quNo)]);
        printCreditNote(company, { ...(order as OrderLike), payments }, items as OrderItem[], cnNew, w);
      } else w?.close();
    } catch {
      w?.close();
      showToast({ ok: false, text: `ออกใบ ${newNo ?? ""} แล้ว แต่โหลดมาพิมพ์ไม่สำเร็จ — กด พิมพ์ ที่แถวใบลดหนี้` });
    }
  }

  return (
    <Modal
      title={<>ใบลดหนี้ของ {order.quNo}</>}
      onClose={onClose}
      size="lg"
      busy={busy}
      footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}
    >
      <div>
        {confirmNode}
        {err ? (
          <LoadError err onRetry={load} what="ใบลดหนี้ของออเดอร์" />
        ) : !plan ? (
          <div className="py-2"><SkeletonText lines={4} what="ใบลดหนี้" /></div>
        ) : plan.cns.length === 0 ? (
          <div className="py-6 text-center text-sm text-faint">ออเดอร์นี้ยังไม่มีใบลดหนี้</div>
        ) : (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-raised p-2 text-muted">
              <span>{order.customerName} · ยกเลิกได้เฉพาะใบล่าสุดที่ยังไม่ยกเลิก (ใบหลังพิมพ์มูลค่าต่อจากใบก่อน)</span>
              {plan.cns.length > 1 && (
                <Button tone="secondary" size="sm" onClick={() => print(plan.cns)}>พิมพ์ทุกใบ</Button>
              )}
            </div>
            {plan.cns.map((cn) => {
              const mode: "void" | "replace" = cn.kind === "cancel" ? "replace" : "void";
              const block = cnVoidBlockText({
                canConfig, cnNo: cn.cnNo, rows, filedMonths: plan.filedVatMonths, mode, fmtMonth: d.month,
              });
              const refundWarn = cn.voided ? null : cnRefundWarn(cnRefundOf(plan.txById[cn.txId]), cn.kind, d.date, (n) => fmt(n));
              const isOpen = open?.cnNo === cn.cnNo;
              const label = mode === "void" ? CN_VOID_BUTTON : CN_REPLACE_BUTTON;
              return (
                <div key={cn.cnNo} className={`rounded-lg border border-line p-3 ${cn.voided ? "opacity-70" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">
                        {cn.cnNo} · {KIND_LABEL[cn.kind]} · ฿{fmt(cn.total)}
                        {cn.voided && <span className="ml-2 rounded bg-crit-bg px-1.5 py-0.5 text-xs font-medium text-crit">{CN_VOIDED_LABEL}</span>}
                      </div>
                      <div className="text-xs text-faint">
                        วันที่ {d.date(cn.cnDate)} · {cn.reasonText}
                        {cn.replacesCnNo && <> · ออกแทนใบ {cn.replacesCnNo}</>}
                      </div>
                      {cn.voided && cn.voidReason && <div className="text-xs text-faint">เหตุที่ยกเลิก: {cn.voidReason}</div>}
                    </div>
                    <Button tone="secondary" size="sm" onClick={() => print([cn])}>
                      {cn.voided ? "พิมพ์ใบที่ยกเลิก" : "พิมพ์"}
                    </Button>
                  </div>

                  {!cn.voided && (
                    <div className="mt-2 border-t border-line pt-2">
                      {isOpen ? (
                        <div className="space-y-2">
                          {refundWarn && <div className="rounded border border-warn-line bg-warn-bg p-2 text-warn">{refundWarn}</div>}
                          {mode === "replace" && (
                            <>
                              <Field label="เหตุที่ออกใบลดหนี้ (ใบใหม่)">
                                <Select value={reason} onChange={(e) => setReason(e.target.value as CnReason)}>
                                  <option value="">— เลือกเหตุ —</option>
                                  {CN_REASON_KEYS.map((k) => <option key={k} value={k}>{CN_REASONS[k].label}</option>)}
                                </Select>
                              </Field>
                              <Field label={reason === "other" ? "คำอธิบาย (ต้องกรอก — พิมพ์บนใบลดหนี้)" : "คำอธิบายเพิ่มเติม (ไม่บังคับ)"}>
                                <TextInput value={detail} maxLength={200} onChange={(e) => setDetail(e.target.value)} />
                              </Field>
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <Field label="วันที่ใบลดหนี้ใหม่">
                                  <TextInput type="date" value={date} max={plan.today} onChange={(e) => setDate(e.target.value)} />
                                </Field>
                                <Field label="คืนเงินจากบัญชี">
                                  <Select value={account} onChange={(e) => setAccount(e.target.value)}>
                                    <option value="">ยังไม่คืน (ตั้งค้างจ่ายลูกค้า)</option>
                                    {plan.accounts.map((a) => <option key={a} value={a}>{a}</option>)}
                                  </Select>
                                </Field>
                              </div>
                              <div className="text-xs text-faint">ยอดบนใบใหม่เท่าใบเดิม (฿{fmt(cn.total)}) · ออเดอร์ยังยกเลิกอยู่ · สต็อกไม่ขยับ</div>
                              {replaceInputErr(cn) && <p className="text-xs text-warn">ยังกรอกไม่ครบ: {replaceInputErr(cn)}</p>}
                            </>
                          )}
                          <TextInput
                            placeholder="เหตุผลที่ยกเลิกใบเดิม (เช่น ลงวันที่ผิด)"
                            value={voidReason}
                            onChange={(e) => setVoidReason(e.target.value)}
                            aria-label="เหตุผลที่ยกเลิกใบลดหนี้"
                          />
                          {voidReasonError(voidReason) && <p className="text-xs text-faint">{voidReasonError(voidReason)}</p>}
                          {error && <div className="rounded border border-crit-line bg-crit-bg p-2 text-crit">{error}</div>}
                          <div className="flex justify-end gap-2">
                            <Button tone="secondary" size="sm" onClick={() => setOpen(null)}>กลับ</Button>
                            <Button
                              tone={mode === "void" ? "danger" : "primary"}
                              size="sm"
                              pending={busy}
                              disabled={Boolean(voidReasonError(voidReason)) || (mode === "replace" && Boolean(replaceInputErr(cn)))}
                              onClick={() => submit(cn, mode)}
                            >
                              {label}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {block && <p className="min-w-0 flex-1 text-xs text-faint">{block}</p>}
                          {!block && refundWarn && <p className="min-w-0 flex-1 text-xs text-warn">คืนเงินแล้ว — ดูคำเตือนก่อนกด</p>}
                          <Button
                            tone={mode === "void" ? "danger" : "secondary"}
                            size="sm"
                            disabled={busy || Boolean(block)}
                            onClick={() => start(cn, mode)}
                          >
                            {label}
                          </Button>
                          {/* D234 — ใบยกเลิกทั้งออเดอร์: ถ้ายกเลิกผิดทั้งออเดอร์ ฟื้นออเดอร์แทน (ใบนี้ถูกยกเลิกในขั้นตอนเดียวกัน) */}
                          {/* D235 — ไม่มี sales.config = ปุ่มเทา + เหตุผลบนจอ (ไม่ซ่อน) */}
                          {onRevive && cn.kind === "cancel" && (
                            <>
                              {!canConfig && <p className="w-full text-right text-xs text-faint">{managerOnlyText(["revive"])}</p>}
                              <Button tone="secondary" size="sm" disabled={busy || !canConfig} onClick={onRevive}>{REVIVE_BUTTON}</Button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

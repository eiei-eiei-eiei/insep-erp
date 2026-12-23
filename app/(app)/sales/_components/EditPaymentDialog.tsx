"use client";

import { useEffect, useState } from "react";
import { Modal, ModalCancel, useConfirm } from "@/lib/shared/ui";
import { showToast } from "@/lib/shared/toast";
import { fmt, Select, TextInput, useSaver, LoadError } from "./ui";
import type { OrderRow } from "./types";
import type { CompanyInfo } from "@/lib/sales/company";
import {
  PAY_METHODS, chequeText, editPaymentDoneText, parseCheque, receiptDocFor,
  type EditPaymentResult, type SalesPayment,
} from "@/lib/sales/payments";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { editPaymentMethodAction, getOrderItemsAction, getOrderPaymentsAction, getVoidPaymentPlanAction, getVoidedPaymentPrintAction, voidSalesPaymentAction } from "../actions";
import { voidedPaymentDocTypes } from "@/lib/sales/cancelledDocs";
import {
  voidPaymentBlock, voidPaymentConfirmText, voidReasonError, VOID_PAY_BLOCK, VOID_PAY_BUTTON, VOID_PAY_HINT, VOIDED_PAY_LABEL,
  type VoidPayCtx,
} from "@/lib/sales/voidPayment";
import { openPrintWindow, printSalesDocs, type OrderLike } from "./print";
import { Button, SkeletonText } from "@/lib/shared/page";

/**
 * D144 — แก้วิธีชำระของการรับเงินที่บันทึกไปแล้ว (เฟส 2 ของแบ่งชำระหลายงวด)
 * D230 — + ยกเลิกการรับเงินครั้งล่าสุด (บิลรายรับถูกล็อกจากฝั่งบัญชี — ทางแก้ยอด/วันที่ที่ต้นทาง)
 *   ตัวตัดสินปุ่ม/ประโยคอยู่ lib/sales/voidPayment.ts · ด่านจริง fn_sales_void_payment (0135)
 *
 * 1 แถว = รับเงิน 1 ครั้ง (ตาราง sales_payments · D143) · แก้ทีละครั้ง
 * ★ ส่วนใหญ่แก้ก่อนส่งใบเสร็จให้ลูกค้า (ผู้ใช้บอก) ⇒ หลังแก้มีปุ่ม "พิมพ์ใบนี้ใหม่" ได้เลขเดิม
 * 🚨 ไม่แตะยอด/VAT/เลขเอกสาร — ช่องที่แก้ได้มีแค่วิธีชำระ + เช็ค
 */
export function EditPaymentDialog({
  order,
  company,
  onClose,
  onChanged,
}: {
  order: OrderRow;
  company: CompanyInfo;
  onClose: () => void;
  /** แก้สำเร็จ → ให้หน้าจัดการออเดอร์โหลดใหม่ (ช่องวิธีชำระของออเดอร์เปลี่ยนด้วย) */
  onChanged: () => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const [payments, setPayments] = useState<SalesPayment[] | null>(null);
  const [err, setErr] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [method, setMethod] = useState<string>(PAY_METHODS[0]);
  const [bank, setBank] = useState("");
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  /** ครั้งที่เพิ่งแก้ — โชว์ปุ่มพิมพ์ใบนี้ใหม่ */
  const [justEdited, setJustEdited] = useState<number | null>(null);
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  // D230 — ข้อมูลตัดสินปุ่มยกเลิก (อ่านแยก: พังแล้วยังแก้วิธีชำระได้ · 🚨 D89 อ่านไม่ได้ = ฟ้อง ไม่เดาว่ายกเลิกได้)
  const [voidCtx, setVoidCtx] = useState<VoidPayCtx | null>(null);
  const [voidErr, setVoidErr] = useState(false);
  const [voiding, setVoiding] = useState<number | null>(null);
  const [reason, setReason] = useState("");

  function load() {
    setErr(false);
    getOrderPaymentsAction(order.quNo)
      .then(setPayments)
      .catch(() => setErr(true)); // 🚨 D89 — ต้องจบสถานะโหลดเสมอ
    setVoidErr(false);
    getVoidPaymentPlanAction(order.quNo)
      .then((p) => setVoidCtx({ ...p, filedVatMonths: new Set(p.filedVatMonths) }))
      .catch(() => setVoidErr(true));
  }
  useEffect(load, [order.quNo]);

  async function doVoid(p: SalesPayment) {
    const bad = voidReasonError(reason);
    if (bad) { showToast({ ok: false, text: bad }); return; }
    const ok = await ask({
      title: `${VOID_PAY_BUTTON}?`,
      detail: voidPaymentConfirmText(p, fmt),
      confirmText: VOID_PAY_BUTTON, cancelText: "กลับ", danger: true,
    });
    if (!ok) return;
    run(
      () => voidSalesPaymentAction({ entityId, quNo: order.quNo, seq: p.seq, reason }),
      `ยกเลิกการรับเงินครั้งที่ ${p.seq} แล้ว — รับเงินใหม่ได้ที่หน้าจัดการออเดอร์`,
      () => { setVoiding(null); setReason(""); load(); onChanged(); },
    );
  }

  function startEdit(p: SalesPayment) {
    setEditing(p.seq);
    setVoiding(null);
    setJustEdited(null);
    setMethod((PAY_METHODS as readonly string[]).includes(p.method) ? p.method : PAY_METHODS[0]);
    // เติมเช็คเดิมให้ — แก้แค่เลขที่ที่กรอกผิดได้โดยไม่ต้องพิมพ์ธนาคารใหม่
    const c = parseCheque(p.chequeDetail);
    setBank(c.bank);
    setChequeNo(c.no);
    setChequeDate(c.date);
  }

  const chequeMissing = method === "เช็ค" && (!bank.trim() || !chequeNo.trim());
  /** วิธีเดิม (ไม่ใช่เช็ค) = ไม่มีอะไรให้บันทึก — บอกบนจอ ไม่ใช่แค่ title ที่มือถือมองไม่เห็น (D83) */
  const unchanged = (p: SalesPayment) => method === p.method && method !== "เช็ค";

  function save(p: SalesPayment) {
    const chequeDetail = method === "เช็ค" ? chequeText(bank, chequeNo, chequeDate) : "";
    run(
      () => editPaymentMethodAction({ entityId, quNo: order.quNo, seq: p.seq, method, chequeDetail }),
      "",
      (data) => {
        showToast({ ok: true, text: editPaymentDoneText(method, data as EditPaymentResult) });
        setEditing(null);
        setJustEdited(p.seq);
        load();
        onChanged();
      },
    );
  }

  async function reprint(p: SalesPayment) {
    const doc = receiptDocFor(p.label, order);
    if (!doc) return;
    const w = openPrintWindow(); // เปิดก่อน await กัน popup blocker
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    try {
      const [items, fresh] = await Promise.all([getOrderItemsAction(order.quNo), getOrderPaymentsAction(order.quNo)]);
      printSalesDocs(company, { ...(order as OrderLike), payments: fresh }, items, [doc], w);
    } catch {
      w.close();
      showToast({ ok: false, text: `โหลดข้อมูลเอกสารของ ${order.quNo} ไม่สำเร็จ — ลองกดพิมพ์ใหม่อีกครั้ง` });
    }
  }

  /**
   * D230 — ใบของครั้งที่ยกเลิก: พิมพ์ใบเดิม (เลข/วันที่/ยอดเดิมจากภาพแช่ order_after) พร้อมตรายกเลิก เก็บเข้าแฟ้ม
   * ★ ใบไหนตัดสินที่ voidedPaymentDocTypes (lib/sales/cancelledDocs) — ใบที่มีเลขหลังรับครั้งนี้แต่ไม่มีก่อน
   */
  async function printVoided(p: SalesPayment) {
    const w = openPrintWindow(); // เปิดก่อน await กัน popup blocker
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    try {
      const [items, data] = await Promise.all([getOrderItemsAction(order.quNo), getVoidedPaymentPrintAction(order.quNo, p.seq)]);
      const docs = voidedPaymentDocTypes(data.before, data.after, data.payment);
      if (!docs.length) {
        w.close();
        showToast({ ok: false, text: `การรับเงินครั้งที่ ${p.seq} ไม่ได้ออกเอกสารที่มีเลข — ไม่มีใบให้พิมพ์` });
        return;
      }
      printSalesDocs(company, { ...(data.after as OrderLike), payments: [{ ...data.payment, voided: false }] }, items, docs, w, { cancelled: true });
    } catch (e) {
      w.close();
      showToast({ ok: false, text: `โหลดใบของการรับเงินครั้งที่ ${p.seq} ไม่สำเร็จ — ${(e as Error).message || "ลองกดพิมพ์ใหม่อีกครั้ง"}` });
    }
  }

  return (
    // เปลี่ยนวิธีรับเงิน/บัญชี = ห้ามส่ง onSubmit (กฎข้อ 3) · ปุ่มบันทึกอยู่ในแต่ละแถวที่กำลังแก้
    <Modal title="แก้/ยกเลิกการรับเงิน" onClose={onClose} size="md" busy={pending} footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}>
      <div>
        {confirmNode}
        <div className="mb-3 rounded bg-raised p-2 text-sm text-muted">
          {order.quNo} · {order.customerName}
          <br />
          <span className="text-xs">แก้ได้เฉพาะวิธีชำระ — ยอด VAT และเลขเอกสารไม่เปลี่ยน · บิลรายรับย้ายบัญชีตามวิธีใหม่ให้เอง</span>
          <br />
          <span className="text-xs">{VOID_PAY_HINT}</span>
        </div>
        {voidErr && <LoadError err onRetry={load} what="ข้อมูลยกเลิกการรับเงิน" />}

        {err ? (
          <LoadError err onRetry={load} what="การรับเงินของออเดอร์" />
        ) : payments === null ? (
          <div className="py-2"><SkeletonText lines={4} what="การรับเงิน" /></div>
        ) : payments.length === 0 ? (
          <div className="py-6 text-center text-sm text-faint">
            ไม่พบประวัติการรับเงินของออเดอร์นี้ (ออเดอร์เก่าที่ไม่มีบิลรายรับให้ย้ายข้อมูลมา) — แก้บัญชีของบิลได้ที่ บัญชี → ค้นบิล
          </div>
        ) : (
          <div className="space-y-2">
            {payments.map((p) => {
              const vBlock = voidCtx ? voidPaymentBlock(voidCtx, p.seq) : null;
              // p.voided อ่านจากแถวเอง (D230) — ไม่ต้องรอข้อมูลด่านโหลดเสร็จถึงจะรู้ว่ายกเลิกแล้ว
              const isVoided = Boolean(p.voided) || vBlock === "voided";
              return (
              <div key={p.seq} className={`rounded-lg border border-line p-3 text-sm ${isVoided ? "opacity-70" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-ink">ครั้งที่ {p.seq} · {p.label} · ฿{fmt(p.amount)}{isVoided && <span className="ml-2 rounded bg-crit-bg px-1.5 py-0.5 text-xs font-medium text-crit">{VOIDED_PAY_LABEL}</span>}</div>
                    <div className="text-xs text-faint">{p.docNo || "ไม่มีเลขเอกสาร"}{p.docDate ? ` · ${d.date(p.docDate)}` : ""}</div>
                    <div className="mt-0.5 text-muted">วิธีชำระ: <b>{p.method || "ไม่ระบุ"}</b></div>
                    {p.chequeDetail && <div className="text-xs text-faint">{p.chequeDetail}</div>}
                  </div>
                  {isVoided && (
                    <Button tone="secondary" size="sm" onClick={() => printVoided(p)}>
                      พิมพ์ใบที่ยกเลิก
                    </Button>
                  )}
                  {editing !== p.seq && !isVoided && (
                    <div className="flex gap-1.5">
                      {justEdited === p.seq && receiptDocFor(p.label, order) && (
                        <Button onClick={() => reprint(p)} tone="primary" size="sm">
                          พิมพ์ใบนี้ใหม่
                        </Button>
                      )}
                      <Button tone="secondary" size="sm" onClick={() => startEdit(p)}>
                        แก้
                      </Button>
                    </div>
                  )}
                </div>

                {/* D230 — ยกเลิกการรับเงินครั้งนี้: ปุ่มเทา + เหตุผลบนจอ (D83) · ยังโหลดไม่เสร็จ = ไม่โชว์ (ไม่เดา) */}
                {voidCtx && !isVoided && editing !== p.seq && (
                  <div className="mt-2 border-t border-line pt-2">
                    {voiding === p.seq ? (
                      <div className="space-y-2">
                        <TextInput placeholder="เหตุผลที่ยกเลิก (เช่น พิมพ์ยอดผิด)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="เหตุผลที่ยกเลิกการรับเงิน" />
                        {voidReasonError(reason) && <p className="text-xs text-faint">{voidReasonError(reason)}</p>}
                        <div className="flex justify-end gap-2">
                          <Button tone="secondary" size="sm" onClick={() => { setVoiding(null); setReason(""); }}>กลับ</Button>
                          <Button tone="danger" size="sm" disabled={pending || Boolean(voidReasonError(reason))} onClick={() => doVoid(p)}>{VOID_PAY_BUTTON}</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {vBlock && <p className="min-w-0 flex-1 text-xs text-faint">{VOID_PAY_BLOCK[vBlock]}</p>}
                        <Button tone="danger" size="sm" disabled={pending || Boolean(vBlock)} onClick={() => { setVoiding(p.seq); setReason(""); setEditing(null); }}>{VOID_PAY_BUTTON}</Button>
                      </div>
                    )}
                  </div>
                )}

                {editing === p.seq && (
                  <div className="mt-2 space-y-2 border-t border-line pt-2">
                    <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                      {PAY_METHODS.map((m) => <option key={m}>{m}</option>)}
                    </Select>
                    {method === "เช็ค" && (
                      <div className="space-y-2 rounded border border-line bg-raised p-2">
                        <TextInput placeholder="ธนาคาร (เช่น กสิกรไทย)" value={bank} onChange={(e) => setBank(e.target.value)} />
                        <TextInput placeholder="เลขที่เช็ค" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
                        <TextInput type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
                      </div>
                    )}
                    {chequeMissing && <p className="text-xs text-warn">ยังกรอกไม่ครบ: ธนาคาร · เลขที่เช็ค</p>}
                    {unchanged(p) && <p className="text-xs text-faint">เลือกวิธีชำระใหม่ก่อน ถึงจะบันทึกได้</p>}
                    <div className="flex justify-end gap-2">
                      <Button tone="secondary" size="sm" onClick={() => setEditing(null)}>เลิกแก้</Button>
                      <Button
                        onClick={() => save(p)}
                        // เช็คเดิม → เช็คเดิมได้ (แก้เลขที่/ธนาคารที่กรอกผิด) · วิธีอื่นต้องเปลี่ยนก่อนถึงบันทึก
                        disabled={pending || chequeMissing || unchanged(p)}
                        tone="primary" size="sm"
                      >
                        {pending ? "กำลังบันทึก…" : "บันทึกวิธีชำระ"}
                      </Button>
                    </div>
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

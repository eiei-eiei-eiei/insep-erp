"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Modal, ModalCancel, useConfirm } from "@/lib/shared/ui";
import { showToast } from "@/lib/shared/toast";
import { fmt, NumInput, TextInput, todayISO, useSaver } from "./ui";
import type { OrderRow } from "./types";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import {
  isLocked, isSent, nextUnpaid, planError, rowsFromPlan, voidInvoiceConfirm, type Installment, type PlanRowInput,
} from "@/lib/sales/installments";
import { amountsVat } from "@/lib/sales/docVat";
import { issueInstallmentInvoiceAction, setOrderPlanAction, voidInstallmentInvoiceAction } from "../actions";
import { InstallmentEditor } from "./InstallmentEditor";
import { Button, BTN_TONE } from "@/lib/shared/page";
import { managerButtonState, managerOnlyText } from "@/lib/sales/managerButtons";

/**
 * ตารางงวดบนการ์ดออเดอร์ (D147 · เฟส 3c) — แสดงเฉพาะออเดอร์ที่มีแผนงวด
 *
 * ปุ่มต่องวดตามสถานะ: รับแล้ว → ใบเสร็จ · งวดถัดไป → ออกใบแจ้งหนี้ / ใบแจ้งหนี้ + รับชำระ
 * ปุ่มทั้งออเดอร์: ปรับงวด · ส่งคลังตอนนี้ · ใบแจ้งหนี้/ใบส่งสินค้า
 * ★ ปุ่มหลัก (สีเด่น) มีปุ่มเดียว = รับชำระงวดถัดไป — รับตามลำดับงวด (DB บังคับ)
 * ★ ตัดสินว่าโชว์ปุ่มไหนจาก lib (nextUnpaid · isSent · isLocked) ไม่คิดเองในคอมโพเนนต์ (D84)
 */
export function PlanPanel({
  order,
  canWrite,
  canConfig,
  onReceive,
  onShipNow,
  onPrint,
  onChanged,
}: {
  order: OrderRow;
  canWrite: boolean;
  /** sales.config — ยกเลิกใบแจ้งหนี้รายงวด */
  canConfig: boolean;
  onReceive: (inst: Installment) => void;
  onShipNow: () => void;
  /** พิมพ์เอกสาร — docType เช่น "invoice-installment:2" · "tax-invoice-installment:1" · "invoice" */
  onPrint: (docType: string) => void;
  onChanged: () => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const plan = [...(order.installments ?? [])].sort((a, b) => a.seq - b.seq);
  const pays = order.instPayments ?? [];
  const net = order.netPayable || order.grandTotal;
  const next = nextUnpaid(plan);
  const closed = order.status === "ยกเลิก" || order.status === "ปิดการขาย";
  const paidCount = plan.filter((i) => i.paid).length;
  const [invoiceFor, setInvoiceFor] = useState<Installment | null>(null);
  const [replan, setReplan] = useState(false);
  const voidSaver = useSaver();
  const { confirmNode, ask } = useConfirm();

  async function voidInvoice(i: Installment) {
    if (!(await ask(voidInvoiceConfirm(i)))) return;
    voidSaver.run(() => voidInstallmentInvoiceAction(entityId, order.quNo, i.seq), `ยกเลิกใบแจ้งหนี้งวดที่ ${i.seq} แล้ว`, onChanged);
  }

  const btn = "rounded border px-2 py-1 text-[11px] font-semibold transition whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-[44px] pointer-coarse:px-3";
  // D184 — สีชุดเดียวกับ <Button> ทั้งแอป (ขนาดเล็กพิเศษของการ์ดงวดคงเดิม)
  const sec = `${btn} ${BTN_TONE.secondary}`;
  const pri = `${btn} ${BTN_TONE.primary}`;

  return (
    <div className="rounded-lg border border-line bg-raised p-2 text-xs">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          แบ่งชำระ {paidCount}/{plan.length} งวด
          <span className="ml-2 font-normal text-faint">
            รับแล้ว ฿{fmt(order.deposit)} · ค้าง ฿{fmt(order.outstandingBalance)}
            {isSent(order.status) ? " · ส่งคลังแล้ว" : ""}
          </span>
        </span>
      </div>
      {/* D244 — มือถือ: งวดละกล่อง (ชื่อ · % · ยอด บรรทัดแรก → สถานะ → ปุ่ม) ไม่ต้องเลื่อนขวาถึงเจอปุ่มรับชำระ · จอคอมเป็นตารางเดิม */}
      <div className="overflow-x-auto">
        <table className="w-full max-md:block md:min-w-[520px]">
          <tbody className="max-md:block">
            {plan.map((i) => {
              const pay = pays.find((p) => p.installmentSeq === i.seq);
              const isNext = !closed && next?.seq === i.seq;
              return (
                <tr key={i.seq} className="border-t border-line align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto_auto] max-md:gap-x-2 max-md:py-1.5">
                  <td className="py-1 pr-2 text-ink max-md:py-0 max-md:font-semibold md:w-[34%]">
                    งวดที่ {i.seq} {i.label}
                    {/* 🪤 ชื่องวดมักเป็น "ส่งของ" อยู่แล้ว — ป้ายต้องไม่ซ้ำคำเดียวกัน */}
                    {i.shipPoint && !isSent(order.status) && <span className="ml-1 text-faint">· จุดส่งของ</span>}
                  </td>
                  {/* % ของยอดจริง (ไม่ใช่ % ที่กรอก) — รับไม่เท่ายอดงวดแล้วยอดเปลี่ยน % ที่กรอกไว้จะโกหก */}
                  <td className="py-1 text-right text-muted max-md:py-0 md:w-[8%]">{shownPercent(i.amount, net)}</td>
                  <td className="py-1 text-right font-semibold text-ink max-md:py-0 md:w-[14%]">฿{fmt(i.amount)}</td>
                  <td className="py-1 pl-3 text-muted max-md:col-span-full max-md:py-0 max-md:pl-0">
                    {i.paid ? (
                      <span className="text-ok">
                        รับแล้ว{pay?.docDate ? ` ${d.date(pay.docDate)}` : ""}{pay?.method ? ` · ${pay.method}` : ""}
                        {pay?.docNo && <span className="block text-faint">{pay.docNo}</span>}
                      </span>
                    ) : i.invNo ? (
                      <span>ใบแจ้งหนี้ {i.invNo}{i.dueDate ? ` · ครบ ${d.date(i.dueDate)}` : ""}</span>
                    ) : isNext ? (
                      <span>งวดถัดไป</span>
                    ) : (
                      <span className="text-faint">ยังไม่ถึง</span>
                    )}
                  </td>
                  <td className="py-1 text-right max-md:col-span-full max-md:py-0">
                    <div className="flex flex-wrap justify-end gap-1 max-md:mt-1 max-md:justify-start max-md:gap-2 max-md:empty:hidden">
                      {i.paid && <button className={sec} onClick={() => onPrint(`tax-invoice-installment:${i.seq}`)}>ใบเสร็จ</button>}
                      {!i.paid && i.invNo && <button className={sec} onClick={() => onPrint(`invoice-installment:${i.seq}`)}>ใบแจ้งหนี้</button>}
                      {/* D235 — พนักงานขายเห็นปุ่มเทา (เหตุผลใต้ตาราง) · หัวหน้ากดได้ */}
                      {managerButtonState({ canConfig, canWrite, relevant: !i.paid && !!i.invNo && !closed }) !== "hidden" && (
                        <button className={sec} disabled={voidSaver.pending || !canConfig} onClick={() => void voidInvoice(i)}>ยกเลิกใบแจ้งหนี้</button>
                      )}
                      {isNext && canWrite && !i.invNo && <button className={sec} onClick={() => setInvoiceFor(i)}>ออกใบแจ้งหนี้</button>}
                      {isNext && canWrite && <button className={pri} onClick={() => onReceive(i)}>รับชำระงวดที่ {i.seq}</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {managerButtonState({ canConfig, canWrite, relevant: !closed && plan.some((i) => !i.paid && !!i.invNo) }) === "grey" && (
        <p className="mt-1 text-xs text-muted">{managerOnlyText(["voidInstallmentInvoice"])}</p>
      )}
      {!closed && (
        <div className="mt-1 flex flex-wrap gap-1 border-t border-line pt-1 max-md:gap-2 max-md:pt-2">
          {canWrite && next && <button className={sec} onClick={() => setReplan(true)}>ปรับงวด</button>}
          {canWrite && !isSent(order.status) && <button className={sec} onClick={onShipNow}>ส่งคลังตอนนี้</button>}
          {order.invNo && <button className={sec} onClick={() => onPrint("invoice")}>ใบแจ้งหนี้/ใบส่งสินค้า</button>}
        </div>
      )}
      {closed && order.invNo && order.status !== "ยกเลิก" && (
        <div className="mt-1 border-t border-line pt-1">
          <button className={sec} onClick={() => onPrint("invoice")}>ใบแจ้งหนี้/ใบส่งสินค้า</button>
        </div>
      )}

      {/* D226 (B3) — ป๊อปอัพทั้งหมดไปวางที่ body (portal): PlanPanel อยู่ในการ์ด/แถวตาราง (กรอบ overflow) ·
          D244: จอวาดการ์ดหรือตารางอย่างเดียว (`usePhone`) ย่อขยายข้าม md = ถอดทั้งป๊อปอัพ หน้าไม่ล็อกเลื่อนค้าง */}
      {confirmNode && createPortal(<>{confirmNode}</>, document.body)}
      {invoiceFor && createPortal(
        <InstallmentInvoiceDialog
          order={order}
          inst={invoiceFor}
          onClose={() => setInvoiceFor(null)}
          onDone={() => {
            const seq = invoiceFor.seq;
            setInvoiceFor(null);
            onChanged();
            showToast({ ok: true, text: `ออกใบแจ้งหนี้งวดที่ ${seq} แล้ว — กดปุ่ม ใบแจ้งหนี้ ของงวดเพื่อพิมพ์` });
          }}
        />,
        document.body,
      )}
      {replan && createPortal(<ReplanDialog order={order} onClose={() => setReplan(false)} onDone={() => { setReplan(false); onChanged(); }} />, document.body)}
    </div>
  );
}

/** % ที่โชว์บนตารางงวด — คิดจากยอดบาทจริงของงวด (ทศนิยมไม่เกิน 2 ตำแหน่ง) */
function shownPercent(amount: number, net: number): string {
  if (!(net > 0)) return "";
  return `${Math.round((amount / net) * 10000) / 100}%`;
}

/** ออกใบแจ้งหนี้ของงวดถัดไป (ยังไม่ลงบัญชี — เหมือนใบแจ้งหนี้มัดจำ D45) */
function InstallmentInvoiceDialog({
  order, inst, onClose, onDone,
}: { order: OrderRow; inst: Installment; onClose: () => void; onDone: () => void }) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const [docDate, setDocDate] = useState(todayISO());
  const [days, setDays] = useState(7);
  const { pending, run } = useSaver();
  function submit() {
    const d = new Date(`${docDate}T00:00:00`);
    d.setDate(d.getDate() + (days || 0));
    const due = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    run(() => issueInstallmentInvoiceAction({ entityId, quNo: order.quNo, seq: inst.seq, docDate, dueDate: due }), "", onDone);
  }
  return (
    // ออกใบแจ้งหนี้ (เอกสารมีเลข) = ห้ามส่ง onSubmit (กฎข้อ 3)
    <Modal
      title={`ออกใบแจ้งหนี้งวดที่ ${inst.seq}`}
      onClose={onClose}
      size="md"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button onClick={submit} disabled={pending} tone="primary">
            {pending ? "กำลังบันทึก…" : "ออกใบแจ้งหนี้"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
      <div className="rounded bg-raised p-2 text-muted">
        {order.quNo} · {inst.label} · ยอด <b className="text-brand">฿{fmt(inst.amount)}</b>
        <br />
        <span className="text-xs">ใบแจ้งหนี้ยังไม่ลงบัญชี — รับเงินจริงแล้วกด รับชำระ ระบบจึงออกใบกำกับภาษี/ใบเสร็จของงวดนี้</span>
      </div>
      <label className="block">
        <span className="mb-1 block font-bold text-muted">วันที่ออกใบแจ้งหนี้</span>
        <TextInput type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
      </label>
      <label className="block">
        <span className="mb-1 block font-bold text-muted">ครบกำหนดชำระภายใน (วัน)</span>
        <NumInput min={0} value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} />
      </label>
      {inst.seq === 1 && order.status === "รอคอนเฟิร์ม" && (
        <p className="text-xs text-warn">ออกใบแจ้งหนี้งวดแรกแล้ว จะแก้ใบเสนอราคาไม่ได้อีก (ยกเลิกใบแจ้งหนี้ก่อนจึงแก้ได้)</p>
      )}
      </div>
    </Modal>
  );
}

/** ปรับงวดที่ยังไม่ล็อก (รับแล้ว/ออกใบแจ้งหนี้แล้วคงไว้) — ตัวแก้ชุดเดียวกับใบเสนอราคา */
function ReplanDialog({ order, onClose, onDone }: { order: OrderRow; onClose: () => void; onDone: () => void }) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const plan = [...(order.installments ?? [])].sort((a, b) => a.seq - b.seq);
  const net = order.netPayable || order.grandTotal;
  const locked = plan.filter(isLocked);
  const lockedUnpaid = locked.filter((i) => !i.paid).reduce((s, i) => s + i.amount, 0);
  const remain = Math.round((order.outstandingBalance - lockedUnpaid) * 100) / 100;
  const startSeq = (locked.length ? Math.max(...locked.map((i) => i.seq)) : 0) + 1;
  const sent = isSent(order.status);
  // D164 — VAT/หัก ณ ที่จ่ายของออเดอร์ (ตัดสินจากยอดของออเดอร์ ไม่ใช่สถานะ VAT วันนี้ — D154) · server ใช้กฎเดียวกัน
  const ctx = { isVat: amountsVat(order, false), whtPct: order.whtPercent || 0 };
  // ★ งวดที่กรอกเป็นเงินไว้ โหลดกลับเป็นเงิน (rowsFromPlan) — ไม่งั้นกดบันทึกเฉย ๆ แล้วยอดขยับเป็นสตางค์
  const [rows, setRows] = useState<PlanRowInput[]>(() => rowsFromPlan(plan.filter((i) => !isLocked(i)), net, ctx, sent));
  const { pending, run } = useSaver();
  const err = remain > 0 ? planError(rows, net, remain, sent, ctx) : null;
  return (
    // ปรับแผนงวดของออเดอร์ที่มีเอกสาร/ยอดเงินผูกอยู่ = ไม่ส่ง onSubmit (กฎข้อ 3)
    <Modal
      title="ปรับงวดที่ยังไม่ได้รับ"
      onClose={onClose}
      size="md"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            onClick={() => run(() => setOrderPlanAction(entityId, order.quNo, rows), "บันทึกแผนงวดแล้ว", onDone)}
            disabled={pending || !!err || remain <= 0}
            tone="primary"
          >
            {pending ? "กำลังบันทึก…" : "บันทึกแผนงวด"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
      <div className="rounded bg-raised p-2 text-xs text-muted">
        {locked.length > 0
          ? <>{startSeq - 1 === 1 ? "งวดที่ 1" : `งวดที่ 1-${startSeq - 1}`} {locked.some((i) => !i.paid) ? "รับแล้วหรือออกใบแจ้งหนี้แล้ว" : "รับแล้ว"} แก้ไม่ได้ · </>
          : null}
        งวดที่เหลือต้องรวมได้ <b>฿{fmt(remain)}</b> พอดี (งวดสุดท้ายรับเศษ)
      </div>
      {remain > 0 ? (
        <InstallmentEditor rows={rows} onChange={setRows} net={net} remain={remain} ctx={ctx} startSeq={startSeq} sent={sent} />
      ) : (
        <p className="text-xs text-warn">งวดที่เหลือออกใบแจ้งหนี้ไปแล้วทั้งหมด — ยกเลิกใบแจ้งหนี้ก่อนจึงปรับได้</p>
      )}
      </div>
    </Modal>
  );
}

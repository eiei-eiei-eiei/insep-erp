"use client";

/**
 * กล่องรับเงิน / ออกเอกสาร / ส่งคลัง ของออเดอร์ — ย้ายออกจาก OrdersTab (D251) · สมองเดียว จอคอมหน้าตาเดิม
 * มือถือ: ยอดตัวใหญ่ · วิธีรับเงินเป็นชิป · ปุ่มลัดวันนี้/เมื่อวาน · บอกว่ากดแล้วเกิดอะไรต่อ — ค่าที่ส่งไปบันทึกชุดเดียวกัน
 */
import { useState } from "react";
import { Modal, ModalCancel } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BIG } from "@/lib/shared/phoneBits";
import { usePhone } from "@/lib/shared/usePhone";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import type { OrderAction, ActionPayload } from "@/lib/sales/orders";
import { roundTo2 } from "@/lib/sales/calc";
import { actionPostsRevenue, docDateNote, manualNoError, manualNoFields, revenueAccountBlock } from "@/lib/sales/backdate";
import { PAY_METHODS, chequeText } from "@/lib/sales/payments";
import { receiveAmountError, type Installment } from "@/lib/sales/installments";
import { payOutcome } from "@/lib/sales/payOutcome";
import { processOrderActionAction } from "../actions";
import type { OrderRow } from "./types";
import { BigMoney, Chips, DateChips, Lab } from "./phoneParts";
import { NumInput, Select, TextInput, fmt, todayISO, useSaver } from "./ui";

const ACTION_TITLES: Record<OrderAction, string> = {
  DEPOSIT_AND_SEND: "รับมัดจำ & ส่งให้คลัง",
  FULL_PAYMENT_AND_SEND: "รับชำระเต็ม & ส่งให้คลัง",
  SEND_TO_WH: "ส่งออเดอร์ให้คลัง (เครดิต)",
  ISSUE_INVOICE_FULL: "ออกใบแจ้งหนี้จ่ายเต็ม",
  ISSUE_INVOICE_DEPOSIT: "ออกใบแจ้งหนี้ค่ามัดจำ",
  PAY_BALANCE: "ชำระยอดค้าง",
  FULL_PAYMENT_LATER: "ชำระเต็มจำนวน",
  // D145 — แบ่งชำระหลายงวด (หน้าจอมาในเฟส 3c)
  RECEIVE_INSTALLMENT: "รับชำระ", // + " งวดที่ k" ต่อท้ายในหัวป๊อปอัพ
  SHIP_PLAN: "ส่งคลังตอนนี้",
};

export function PaymentDialog({
  order,
  action,
  creditDays,
  canManual,
  hasRevenueAccount,
  onClose,
  onDone,
  installment,
  isVat,
}: {
  order: OrderRow;
  action: OrderAction;
  /** D196 — กิจการของจอตั้งบัญชีรับรายได้แล้วไหม (ไม่ตั้ง = บอกตั้งแต่เปิด + กันกดบันทึก) */
  hasRevenueAccount: boolean;
  /** D147 — รับชำระงวดไหน (RECEIVE_INSTALLMENT) */
  installment?: Installment;
  creditDays: number;
  /** D100 เฟส 3 — กรอกเลขเอกสารเอง (ใบกระดาษช่วงระบบล่ม) = ระดับหัวหน้า (sales.config) */
  canManual: boolean;
  /** กิจการจด VAT ไหม — ใช้เลือกคำบนมือถือ (ใบกำกับภาษี/ใบเสร็จ) เท่านั้น */
  isVat: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const phone = usePhone();
  const isDepositInvoice = action === "ISSUE_INVOICE_DEPOSIT"; // D45 — วางบิลมัดจำ (ยังไม่รับเงิน)
  const isInstallment = action === "RECEIVE_INSTALLMENT"; // D147
  const needsAmount = action === "DEPOSIT_AND_SEND" || isDepositInvoice || isInstallment;
  const needsMethod = ["DEPOSIT_AND_SEND", "FULL_PAYMENT_AND_SEND", "PAY_BALANCE", "FULL_PAYMENT_LATER", "RECEIVE_INSTALLMENT"].includes(action);
  const target = order.netPayable || order.grandTotal;
  // ยอดมัดจำ default: ตามเงื่อนไข % ในใบเสนอราคา → ถ้าวางบิลมัดจำไว้แล้วใช้ยอดใบนั้น
  const depPct = order.isDeposit && order.depositPercent > 0 ? order.depositPercent : 50;
  const defaultDeposit = order.depInvAmount > 0 && !isDepositInvoice ? order.depInvAmount : roundTo2((target * depPct) / 100);
  const [amount, setAmount] = useState(isInstallment ? installment?.amount ?? 0 : needsAmount ? defaultDeposit : target);
  // D147 — กติกาเดียวกับ server/RPC (รับตามลำดับ · ไม่เกินยอดค้าง · งวดสุดท้ายต้องเต็ม) — บอกก่อนกด
  const instErr = isInstallment && installment
    ? receiveAmountError(order.installments ?? [], installment.seq, amount, order.outstandingBalance)
    : null;
  const [depositDays, setDepositDays] = useState(7); // ครบกำหนดชำระมัดจำ (แก้ได้)
  const [method, setMethod] = useState("โอนเงิน");
  const [docDate, setDocDate] = useState(todayISO());
  // D100 เฟส 3 — ใบกระดาษที่ออกไปแล้ว: ช่องที่โชว์ = เลขที่ action นี้จะออกจริง (ตัวเดียวกับ server)
  const manualFields = manualNoFields(action, order);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInv, setManualInv] = useState("");
  const [manualPay, setManualPay] = useState("");
  const manualErr = manualOpen
    ? [manualFields.inv && manualInv.trim() ? manualNoError(manualInv) : null,
       manualFields.pay && manualPay.trim() ? manualNoError(manualPay) : null].find(Boolean) ?? null
    : null;
  const dateNote = docDateNote(docDate, todayISO(), d.date, actionPostsRevenue(action));
  // D196 — ยังไม่ตั้งบัญชีรับรายได้ของกิจการนี้: บอกตั้งแต่เปิด (เดิมต้องกดบันทึกก่อนถึงรู้) · ด่านจริงยังอยู่ server
  const acctBlock = revenueAccountBlock(action, hasRevenueAccount, entityId);
  const [chequeBank, setChequeBank] = useState("");
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  const { pending, run } = useSaver();

  function submit() {
    // D144 — รูปข้อความเช็คแหล่งเดียวกับหน้าต่างแก้วิธีชำระ (print.ts อ่านรูปนี้)
    const chequeDetails = needsMethod && method === "เช็ค" ? chequeText(chequeBank, chequeNo, chequeDate) : "";
    const payload: ActionPayload = {
      docDate,
      method: needsMethod ? method : undefined,
      chequeDetails: chequeDetails || undefined,
      creditDays: isDepositInvoice ? depositDays : action === "DEPOSIT_AND_SEND" || action === "SEND_TO_WH" ? creditDays : undefined,
      amount: needsAmount ? amount : action === "PAY_BALANCE" || action === "FULL_PAYMENT_LATER" ? order.outstandingBalance : undefined,
      installmentSeq: isInstallment ? installment?.seq : undefined,
      manualNos: manualOpen
        ? { inv: manualFields.inv ? manualInv.trim() : "", pay: manualFields.pay ? manualPay.trim() : "" }
        : undefined,
    };
    run(() => processOrderActionAction(entityId, order.quNo, action, payload), "", (data) => {
      const d = data as { warning?: string };
      onDone(
        d.warning ? `บันทึกแล้ว — ${d.warning}`
          : isInstallment ? `รับชำระงวดที่ ${installment?.seq} แล้ว — พิมพ์ใบเสร็จได้ที่ปุ่ม ใบเสร็จ ของงวด`
          : "อัปเดตสถานะเรียบร้อย",
      );
    });
  }

  /** ยอดที่จะรับครั้งนี้ — ตัวเดียวกับที่ส่งใน payload (วางบิล/ส่งคลัง = ไม่มีการรับเงิน) */
  const receiving = !needsMethod ? null : needsAmount ? amount : action === "PAY_BALANCE" || action === "FULL_PAYMENT_LATER" ? order.outstandingBalance : target;

  return (
    // รับเงิน/ออกเอกสารมีเลข = ห้ามส่ง onSubmit (กฎข้อ 3)
    <Modal
      title={<>{ACTION_TITLES[action]}{isInstallment && installment ? ` งวดที่ ${installment.seq}` : ""}</>}
      onClose={onClose}
      backdropClose={false}
      size="md"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button onClick={submit} disabled={pending || !!manualErr || !!instErr || !!acctBlock} tone="primary" className={phone ? BIG : undefined}>
            {pending ? "กำลังบันทึก…" : phone && receiving !== null ? `รับ${method} ${fmt(receiving)}` : "บันทึก"}
          </Button>
        </>
      }
    >
      <div>
        <div className="space-y-3 text-sm">
          {acctBlock && <div className="rounded bg-warn-bg p-2 text-warn" role="alert">{acctBlock}</div>}
          {phone && receiving !== null && <BigMoney top={order.customerName} value={fmt(receiving)} bottom={order.quNo} />}
          <div className="rounded bg-raised p-2 text-muted">
            {!(phone && receiving !== null) && <>{order.quNo} · {order.customerName}<br /></>}
            {isInstallment && installment ? (
              <>{installment.label} · ยอดงวด <b className="text-brand">฿{fmt(installment.amount)}</b> · ค้างทั้งหมด ฿{fmt(order.outstandingBalance)}</>
            ) : action === "SHIP_PLAN" ? (
              <>ส่งคลังก่อนรับเงินครบ · ค้าง <b className="text-brand">฿{fmt(order.outstandingBalance)}</b> — รับงวดที่เหลือได้หลังส่งของ</>
            ) : action === "PAY_BALANCE" || action === "FULL_PAYMENT_LATER" ? (
              <>ยอดที่ต้องชำระ (Net): <b className="text-brand">฿{fmt(order.outstandingBalance)}</b></>
            ) : (
              <>ยอดสุทธิทั้งบิล (Net): <b className="text-brand">฿{fmt(target)}</b></>
            )}
          </div>

          {needsAmount && (
            <label className="block">
              <span className="mb-1 block font-bold text-muted">
                {isDepositInvoice ? `ยอดมัดจำที่เรียกเก็บ${order.isDeposit && order.depositPercent > 0 ? ` (${order.depositPercent}% ตามใบเสนอราคา)` : ""}` : isInstallment ? "ยอดที่รับจริง (ไม่เท่ายอดงวดได้ — ส่วนต่างไปงวดสุดท้าย)" : "ยอดเงินมัดจำที่รับ"}
              </span>
              <NumInput step="0.01" min={0.01} max={target} value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} />
              {instErr && <span className="mt-1 block text-xs text-warn">{instErr}</span>}
            </label>
          )}

          {isDepositInvoice && (
            <>
              <label className="block">
                <span className="mb-1 block font-bold text-muted">ครบกำหนดชำระมัดจำภายใน (วัน)</span>
                <NumInput min={0} value={depositDays} onChange={(e) => setDepositDays(Number(e.target.value) || 0)} />
              </label>
              <div className="rounded border border-line bg-raised p-2 text-xs text-muted">
                ใบนี้เป็น<b>ใบแจ้งหนี้</b> ยังไม่ลงบัญชีรับเงิน — เมื่อลูกค้าโอนแล้วให้กด &ldquo;รับมัดจำ &amp; ส่งคลัง&rdquo; ระบบจะออก<b>ใบกำกับภาษี/ใบเสร็จค่ามัดจำ</b>และลงบัญชีให้
              </div>
            </>
          )}

          {needsMethod && phone && (
            <div>
              <Lab>รับทาง</Lab>
              <Chips label="ช่องทางการชำระ" options={PAY_METHODS.map((m) => ({ value: m as string, label: m }))} value={method} onChange={setMethod} />
            </div>
          )}
          {needsMethod && !phone && (
            <label className="block">
              <span className="mb-1 block font-bold text-muted">ช่องทางการชำระ</span>
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAY_METHODS.map((m) => <option key={m}>{m}</option>)}
              </Select>
            </label>
          )}
          {needsMethod && method === "เช็ค" && (
            <div className="space-y-2 rounded border border-line bg-raised p-2">
              <TextInput placeholder="ธนาคาร (เช่น กสิกรไทย)" value={chequeBank} onChange={(e) => setChequeBank(e.target.value)} />
              <TextInput placeholder="เลขที่เช็ค" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
              <TextInput type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
            </div>
          )}

          {(action === "SEND_TO_WH" || action === "DEPOSIT_AND_SEND") && <div className="text-xs text-faint">เครดิตเทอมลูกค้า: {creditDays} วัน</div>}

          {phone ? (
            <div>
              <DateChips label={receiving === null ? "วันที่ออกเอกสาร" : "วันที่รับเงิน / ออกเอกสาร"} value={docDate} today={todayISO()} onChange={setDocDate} />
              {dateNote && <p className="mt-1 text-sm text-warn">{dateNote}</p>}
            </div>
          ) : (
            <label className="block">
              <span className="mb-1 block font-bold text-muted">วันที่ออกเอกสาร / วันที่รับเงิน</span>
              <TextInput type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
              {dateNote && <span className="mt-1 block text-xs text-warn">{dateNote}</span>}
            </label>
          )}

          {phone && <p className="text-sm text-muted">{payOutcome(action, order, { isVat, amount, shipPoint: installment?.shipPoint })}</p>}

          {/* D100 เฟส 3 — ใบกระดาษที่ออกไปแล้วช่วงระบบล่ม · 🪤 ไม่ซ่อนทั้งก้อนสำหรับคนที่ไม่มีสิทธิ์ — บอกว่าใครทำได้ (D86) */}
          {(manualFields.inv || manualFields.pay) && (
            <div className="rounded border border-line p-2">
              <label className="flex items-center gap-2 text-muted">
                <input type="checkbox" checked={manualOpen} disabled={!canManual} onChange={(e) => setManualOpen(e.target.checked)} />
                ออกใบกระดาษไปแล้ว — กรอกเลขตามใบจริง
              </label>
              {!canManual && <p className="mt-1 text-xs text-faint">กรอกเลขเอกสารเองได้เฉพาะหัวหน้าฝ่ายขาย</p>}
              {manualOpen && (
                <div className="mt-2 space-y-2">
                  {manualFields.inv && (
                    <TextInput placeholder="เลขใบแจ้งหนี้ (ว่าง = ให้ระบบออก)" value={manualInv} onChange={(e) => setManualInv(e.target.value)} />
                  )}
                  {manualFields.pay && (
                    <TextInput placeholder="เลขใบกำกับภาษี / ใบเสร็จ (ว่าง = ให้ระบบออก)" value={manualPay} onChange={(e) => setManualPay(e.target.value)} />
                  )}
                  <p className="text-xs text-faint">
                    ระบบตรวจว่าเลขนี้ยังไม่มีเอกสารใช้ · เลขอัตโนมัติใบถัดไปจะต่อจากเลขที่มากที่สุดเอง
                  </p>
                  {manualErr && <p className="text-xs text-crit">{manualErr}</p>}
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </Modal>
  );
}

"use client";

import { showToast } from "@/lib/shared/toast";
import { useConfirm, Modal, ModalCancel, SegmentedToggle } from "@/lib/shared/ui";
import { Fragment, useEffect, useRef, useState } from "react";
import type { SalesBoot, OrderRow, OrderItem } from "./types";
import { Card, NumInput, Select, StatusBadge, TextInput, useSaver, fmt, LoadError } from "./ui";
import { todayISO } from "./ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { getOrdersAction, getOrderItemsAction, getOrderPaymentsAction, getOrderPlanAction, processOrderActionAction, voidDepositInvoiceAction, getCreditNoteNosAction } from "../actions";
import { planTermsLines } from "@/lib/sales/installments";
import { receivedOf } from "@/lib/sales/docPromptPay";
import { type OrderAction, type ActionPayload } from "@/lib/sales/orders";
import { printSalesDocs, printQuotation, openPrintWindow, type OrderLike } from "./print";
import { roundTo2 } from "@/lib/sales/calc";
import {
  IconBox, IconClock, IconDoc, IconEdit, IconMoney, IconPrint, IconRefresh, IconSearch, IconTrash,
} from "@/lib/shared/icons";
import { can, toRole } from "@/lib/shared/roles";
import { actionPostsRevenue, docDateNote, manualNoError, manualNoFields, revenueAccountBlock } from "@/lib/sales/backdate";
import { cancelledDocTypes } from "@/lib/sales/cancelledDocs";
import { originalDateOnRevision, quotationDocDate, revisionLabel } from "@/lib/sales/quotationRevision";
import { PAY_METHODS, chequeText, hasReceivedPayment } from "@/lib/sales/payments";
import { DEPOSIT_HINT, receiveAmountError, type Installment } from "@/lib/sales/installments";
import { PlanPanel } from "./PlanPanel";
import { EditPaymentDialog } from "./EditPaymentDialog";
import { CancelOrderDialog } from "./CancelOrderDialog";
import { ReviveOrderDialog } from "./ReviveOrderDialog";
import { REVIVE_BUTTON } from "@/lib/sales/reviveOrder";
import { managerButtonState, managerOnlyText, type ManagerButton } from "@/lib/sales/managerButtons";
import { CreditNoteDialog } from "./CreditNoteDialog";
import { CreditNoteListDialog } from "./CreditNoteListDialog";
import { Button, SkeletonCard, BTN_TONE } from "@/lib/shared/page";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { inDateRange } from "@/lib/shared/periodRange";
import { bangkokDateISO } from "@/lib/shared/datetime";

const itemsCache = new Map<string, OrderItem[]>();
async function loadItems(quNo: string): Promise<OrderItem[]> {
  if (itemsCache.has(quNo)) return itemsCache.get(quNo)!;
  const its = await getOrderItemsAction(quNo);
  itemsCache.set(quNo, its);
  return its;
}

export function OrdersTab({ boot, canWrite, onEdit, active }: { boot: SalesBoot; canWrite: boolean; onEdit: (o: OrderRow) => void; active: boolean }) {
  // 🚨 ยกเลิกออเดอร์ / ยกเลิกใบแจ้งหนี้มัดจำ = **void ใบกำกับภาษีที่ออกไปแล้ว + คืนสต็อก**
  //    จึงเป็นระดับหัวหน้า ไม่ใช่ทุกคนที่ทำงานขายได้ (ผู้ใช้ตัดสิน D85)
  //    ★ แยกจาก canWrite โดยตั้งใจ — RPC ฝั่ง DB ก็เช็ค sales.config ซ้ำอีกชั้น
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const canCancel = can(toRole(boot.role), "sales.config");
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"open" | "closed">("open");
  const [search, setSearch] = useState("");
  // D201 — แท็บ "ปิด / ยกเลิก" ดูตามช่วงเวลา (ตัวเลือกกลาง · ค่าเริ่มต้นเดือนนี้) ตามวันที่สร้างใบเสนอราคา
  //   ★ "ยังไม่ปิด" ไม่กรองเวลา — เป็นงานที่ยังค้าง ต้องเห็นครบทุกใบเสมอ
  const closedPeriod = usePeriod(bangkokDateISO());
  const [dialog, setDialog] = useState<{ order: OrderRow; action: OrderAction; installment?: Installment } | null>(null);
  const [editPay, setEditPay] = useState<OrderRow | null>(null);
  const [cancelling, setCancelling] = useState<OrderRow | null>(null);
  /** D159/D160 — ใบลดหนี้ทุกใบของออเดอร์ (qu_no → ใบ) · ยกเลิกทั้งออเดอร์ หรือลดหนี้บางส่วน · D232 รวมใบที่ยกเลิก */
  const [cnNos, setCnNos] = useState<Record<string, { cnNo: string; voided: boolean }[]>>({});
  const [crediting, setCrediting] = useState<OrderRow | null>(null);
  /** D232 — กล่องใบลดหนี้ของออเดอร์ (พิมพ์ · ยกเลิก · ออกใบใหม่แทน) */
  const [cnList, setCnList] = useState<OrderRow | null>(null);
  // D234 — ฟื้นออเดอร์ที่ยกเลิกผิด
  const [reviving, setReviving] = useState<OrderRow | null>(null);
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [err, setErr] = useState(false);

  const firstLoad = useRef(true);
  function refresh() {
    itemsCache.clear(); // ล้าง cache รายการสินค้า → พิมพ์หลังแก้ใบเสนอราคาได้รายการล่าสุด (#9)
    if (firstLoad.current) setLoading(true);
    setErr(false);
    Promise.all([getOrdersAction(), getCreditNoteNosAction()])
      .then(([data, cns]) => {
        setOrders(data);
        setCnNos(cns);
        setLoading(false);
        firstLoad.current = false;
      })
      .catch(() => {
        // 🚨 D89 — ต้องจบสถานะโหลดเสมอ ไม่งั้นค้างที่ "กำลังโหลด…" ตลอดกาล
        setErr(true);
        setLoading(false);
        firstLoad.current = false;
      });
  }
  // โหลด/รีเฟรชเมื่อเข้าแท็บ (active) — ครอบคลุมกรณีสร้าง/แก้ใบเสนอราคาแล้วกลับมา
  useEffect(() => {
    if (active) refresh();
  }, [active]);

  const filtered = orders
    .filter((o) => (tab === "closed" ? o.status === "ปิดการขาย" || o.status === "ยกเลิก" : o.status !== "ปิดการขาย" && o.status !== "ยกเลิก"))
    .filter((o) => tab !== "closed" || (!closedPeriod.error && (!closedPeriod.range.from && !closedPeriod.range.to ? true : inDateRange(o.createdOn, closedPeriod.range))))
    .filter((o) => {
      if (!search) return true;
      const q = search.toLowerCase();
      return (o.quNo + o.orderNo + o.customerName).toLowerCase().includes(q);
    });

  /**
   * รายการสินค้า + การรับเงินทีละครั้ง (D143) ของออเดอร์ที่จะพิมพ์
   * 🚨 การรับเงินไม่ cache — รับยอดค้างแล้วพิมพ์ซ้ำต้องได้แถวใหม่
   * 🚨 โหลดไม่สำเร็จ = ปิดหน้าต่างพิมพ์แล้วบอก (D89) · ไม่พิมพ์ใบเสร็จด้วยวิธีชำระที่อาจเป็นของครั้งอื่น
   */
  async function loadForPrint(o: OrderRow, w: Window): Promise<{ order: OrderLike; items: OrderItem[] } | null> {
    try {
      const [items, payments] = await Promise.all([loadItems(o.quNo), getOrderPaymentsAction(o.quNo)]);
      return { order: { ...(o as OrderLike), payments }, items };
    } catch {
      w.close();
      showToast({ ok: false, text: `โหลดข้อมูลเอกสารของ ${o.quNo} ไม่สำเร็จ — ลองกดพิมพ์ใหม่อีกครั้ง` });
      return null;
    }
  }
  async function doPrintFirst(o: OrderRow) {
    const w = openPrintWindow(); // เปิดก่อน await กัน popup blocker (มือถือ/iPad)
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    const data = await loadForPrint(o, w);
    if (!data) return;
    let docs: string[];
    if (o.status === "รอชำระมัดจำ") docs = ["invoice-deposit"]; // D45 — ใบแจ้งหนี้ค่ามัดจำ
    else if (o.deposit > 0) docs = ["invoice", "tax-invoice-deposit"];
    else if (o.status === "รอชำระเงิน (จ่ายเต็ม)") docs = ["invoice-only"];
    else docs = ["invoice"];
    printSalesDocs(boot.company, data.order, data.items, docs, w);
  }
  async function doPrintClosed(o: OrderRow) {
    const w = openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    const data = await loadForPrint(o, w);
    if (!data) return;
    let docs: string[];
    if (o.deposit > 0) docs = ["tax-invoice-balance"];
    else if (o.dueDate === "" && o.deposit === 0) docs = ["tax-invoice-receipt-do"];
    else docs = ["tax-invoice-receipt"];
    printSalesDocs(boot.company, data.order, data.items, docs, w);
  }
  /**
   * D153 — ออเดอร์ที่ยกเลิกแล้ว: พิมพ์ทุกใบที่เคยออกจริง (เลข/วันที่/ยอดเดิม) พร้อมตรายกเลิก ไว้เก็บเข้าแฟ้ม
   * ★ ใบไหนออกแล้วตัดสินจากเลขเอกสารที่มีอยู่ (lib/sales/cancelledDocs) · ไม่มีสักใบ = ใบเสนอราคาพร้อมตรายกเลิก
   */
  async function doPrintCancelled(o: OrderRow) {
    const w = openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    const data = await loadForPrint(o, w);
    if (!data) return;
    const docs = cancelledDocTypes({ ...data.order, dueDate: o.dueDate });
    // ยกเลิกก่อนออกเอกสารใด ๆ → ใบเสนอราคาพร้อมตรายกเลิก (ผู้ใช้สั่ง: ให้สำนักงานบัญชีเห็นว่าเลขที่ข้ามไปเป็นของออเดอร์ไหน)
    if (!docs.length) return doReprintQuotation(o, w, true);
    printSalesDocs(boot.company, data.order, data.items, docs, w, { cancelled: true });
  }
  async function doReprintQuotation(o: OrderRow, pre?: Window, cancelled = false) {
    const w = pre ?? openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    let items: OrderItem[];
    let plan: Awaited<ReturnType<typeof getOrderPlanAction>>;
    try {
      [items, plan] = await Promise.all([loadItems(o.quNo), getOrderPlanAction(o.quNo)]);
    } catch {
      w.close();
      showToast({ ok: false, text: `โหลดข้อมูลใบเสนอราคา ${o.quNo} ไม่สำเร็จ — ลองกดพิมพ์ใหม่อีกครั้ง` });
      return;
    }
    let estDiscount = roundTo2(o.subTotal + o.vatAmount - o.grandTotal);
    if (Math.abs(estDiscount) < 0.1) estDiscount = 0;
    printQuotation(boot.company, {
      quNo: o.quNo,
      // ⏳ D161 เฟส 3: วันที่บนใบเสนอราคาจะตาม "รูปแบบบนเอกสาร" — ตอนนี้คงรูปเดิม (dd/MM/yyyy พ.ศ.)
      // D168 — ฉบับแก้ไขลงวันที่ของฉบับนั้น + บอกวันที่ฉบับแรก (D161 เฟส 3 — print.ts จัดรูปตามค่าตั้งของเอกสาร)
      dateISO: quotationDocDate({ rev: o.quRev, revOn: o.quRevOn, createdOn: o.createdOn }),
      revision: o.quRev,
      originalDateISO: originalDateOnRevision({ rev: o.quRev, revOn: o.quRevOn, createdOn: o.createdOn }),
      quExp: "-",
      customerName: o.customerName,
      customerAddress: o.customerAddress,
      customerTaxId: o.customerTaxId,
      customerBranch: o.customerBranch,
      creditTerm: boot.customers.find((c) => c.id === o.customerId)?.creditTerm ?? 0,
      items,
      subTotal: o.subTotal,
      discount: estDiscount > 0 ? estDiscount : 0,
      subDiscount: roundTo2(o.subTotal - (estDiscount > 0 ? estDiscount : 0)),
      vat: o.vatAmount,
      grandTotal: o.grandTotal,
      whtPercent: o.whtPercent,
      whtAmount: o.whtAmount,
      netPayable: o.netPayable,
      remarks: o.remarks,
      saleName: o.saleName,
      // D146 — เงื่อนไขงวดตามแผนปัจจุบัน (ยอดงวดที่รับแล้วเป็นยอดที่รับจริง)
      // D169 — จด VAT ไหมตัดสินจากยอดของใบนี้ (D154) · หัก ณ ที่จ่ายตามออเดอร์ = ตัวเดียวกับใบกำกับรายงวด
      planTerms: planTermsLines(plan, { isVat: o.vatAmount > 0, whtPct: o.whtPercent }),
      // D222 — QR พร้อมเพย์: แบ่งงวด = ยอดงวดที่ 1 · รับเงินไปแล้ว = ไม่มี QR (กันโอนซ้ำจากใบเก่า)
      firstInstallment: plan.length ? [...plan].sort((a, b) => a.seq - b.seq)[0].amount : null,
      received: receivedOf(o),
      cancelled,
      orderNo: o.orderNo,
    }, w);
  }

  async function voidDepositInvoice(o: OrderRow) {
    if (!(await ask({
      title: `ยกเลิกใบแจ้งหนี้มัดจำ ${o.depInvNo || ""} ของ ${o.quNo}?`,
      detail: `ออเดอร์จะกลับไปสถานะ "รอคอนเฟิร์ม" (แก้ใบเสนอราคาต่อได้) · เลขใบที่ออกไปแล้วถือเป็นยกเลิก`,
      confirmText: "ยกเลิกใบแจ้งหนี้มัดจำ",
      cancelText: "กลับ",
      danger: true,
    }))) return;
    setMsg(null);
    voidDepositInvoiceAction(entityId, o.quNo).then((r) => {
      if (r.ok) {
        setMsg({ ok: true, text: `ยกเลิกใบแจ้งหนี้มัดจำของ ${o.quNo} แล้ว` });
        refresh();
      } else setMsg({ ok: false, text: r.error ?? "ยกเลิกไม่สำเร็จ" });
    });
  }

  /**
   * D159 — ยกเลิก = กล่อง CancelOrderDialog: ยกเลิกแบบเดิม หรือออกใบลดหนี้ (ตัดสินจากใบกำกับที่ออกไปแล้ว)
   * ★ ข้อความ D153 (เรียกใบเดิมคืน · พิมพ์ใบที่ยกเลิก) และ D91 (เดือนที่ปิดสรรพสามิต) ย้ายไปอยู่ในกล่องนั้น
   */
  function cancel(o: OrderRow) {
    setMsg(null);
    setCancelling(o);
  }

  // ปุ่มจัดการออเดอร์ (ใช้ร่วมทั้งตาราง desktop และการ์ด mobile)
  // D43: เดิมมีปุ่ม 7 สี (amber/indigo/purple/blue/teal/slate/red) = ตาลาย แยกไม่ออกว่าอันไหนสำคัญ
  // → เหลือ 3 ระดับตามความหมาย: primary (สิ่งที่ควรทำต่อ) · secondary (ทำได้) · danger (ทำลาย)
  // D147 — ออเดอร์แบ่งงวด: ปุ่มรับเงินแบบเดิมใช้ไม่ได้ (server ปฏิเสธ planActionError)
  //   ปุ่มรับชำระ/ใบแจ้งหนี้/ส่งคลังอยู่ในตารางงวด (PlanPanel) · ที่นี่เหลือแค่ แก้ไข · แก้วิธีชำระ · ยกเลิก
  const hasPlan = (o: OrderRow) => !!o.installments?.length;
  const orderActions = (o: OrderRow) => {
    // D235 — ปุ่มระดับหัวหน้า (sales.config): พนักงานขายเห็นเป็นปุ่มเทา + เหตุผล 1 บรรทัดท้ายแถว (ไม่ซ่อน · D83/D86)
    //   ไม่เกี่ยวกับสถานะออเดอร์ = ซ่อนเหมือนเดิม · ตัดสินที่ lib/sales/managerButtons (RPC เช็ค sales.config ซ้ำ)
    const grey: ManagerButton[] = [];
    const mgr = (b: ManagerButton, relevant: boolean) => {
      const st = managerButtonState({ canConfig: canCancel, canWrite, relevant });
      if (st === "grey") grey.push(b);
      return st;
    };
    const st = {
      voidDeposit: mgr("voidDeposit", canWrite && !hasPlan(o) && o.status === "รอชำระมัดจำ"),
      creditNote: mgr("creditNote", boot.isVat && o.status === "ปิดการขาย"),
      payments: mgr("payments", canOpenPayments(o)),
      revive: mgr("revive", o.status === "ยกเลิก"),
      cancel: mgr("cancel", o.status !== "ยกเลิก"),
    };
    const reason = managerOnlyText(grey);
    return (
    <>
      {canWrite && o.status === "รอคอนเฟิร์ม" && hasPlan(o) && (
        <ActBtn tone="secondary" icon={<IconEdit size={14} />} onClick={() => onEdit(o)}>แก้ไข</ActBtn>
      )}
      {canWrite && o.status === "รอคอนเฟิร์ม" && !hasPlan(o) && (
        <>
          {/* D170 — เลิกปุ่มมัดจำแบบเดิม (D45) · แผนงวดทำแทนได้ครบ · server กันอีกชั้น (legacyDepositError)
              🚨 ห้ามแค่ซ่อนแล้วเงียบ — บอกว่าไปทำที่ไหนแทน (D92) */}
          <ActBtn tone="primary" icon={<IconDoc size={14} />} onClick={() => setDialog({ order: o, action: "ISSUE_INVOICE_FULL" })}>ใบแจ้งหนี้ (เต็ม)</ActBtn>
          <ActBtn tone="secondary" icon={<IconBox size={14} />} onClick={() => setDialog({ order: o, action: "SEND_TO_WH" })}>ส่งคลัง (เครดิต)</ActBtn>
          <ActBtn tone="secondary" icon={<IconEdit size={14} />} onClick={() => onEdit(o)}>แก้ไข</ActBtn>
          <span className="w-full text-center text-[11px] text-faint">{DEPOSIT_HINT}</span>
        </>
      )}
      {canWrite && o.status === "รอชำระมัดจำ" && !hasPlan(o) && (
        <>
          <ActBtn tone="primary" icon={<IconMoney size={14} />} onClick={() => setDialog({ order: o, action: "DEPOSIT_AND_SEND" })}>รับมัดจำ &amp; ส่งคลัง</ActBtn>
          <ActBtn tone="secondary" icon={<IconMoney size={14} />} onClick={() => setDialog({ order: o, action: "FULL_PAYMENT_AND_SEND" })}>รับเต็ม &amp; ส่งคลัง</ActBtn>
          {st.voidDeposit !== "hidden" && (
            <ActBtn tone="danger" icon={<IconTrash size={14} />} onClick={() => voidDepositInvoice(o)} disabled={st.voidDeposit === "grey"}>ยกเลิกใบแจ้งหนี้มัดจำ</ActBtn>
          )}
        </>
      )}
      {o.status !== "รอคอนเฟิร์ม" && o.status !== "ยกเลิก" && !hasPlan(o) && (
        <ActBtn tone="secondary" icon={<IconPrint size={14} />} onClick={() => doPrintFirst(o)}>พิมพ์ชุดแรก</ActBtn>
      )}
      {canWrite && o.status === "รอชำระเงิน (จ่ายเต็ม)" && !hasPlan(o) && (
        <ActBtn tone="primary" icon={<IconMoney size={14} />} onClick={() => setDialog({ order: o, action: "FULL_PAYMENT_AND_SEND" })}>รับเต็ม &amp; ส่งคลัง</ActBtn>
      )}
      {o.status === "รอคลังจัดส่ง" && (
        <span className="inline-flex items-center gap-1.5 rounded border border-warn-line bg-warn-bg px-2 py-1 text-[11px] font-medium text-warn">
          <IconClock size={13} />รอคลังแพ็ค
        </span>
      )}
      {canWrite && o.status === "ส่งของแล้วรอชำระยอดค้าง" && !hasPlan(o) && (
        <ActBtn tone="primary" icon={<IconMoney size={14} />} onClick={() => setDialog({ order: o, action: "PAY_BALANCE" })}>รับยอดค้าง</ActBtn>
      )}
      {canWrite && o.status.includes("ส่งของแล้วรอชำระเงิน") && !hasPlan(o) && (
        <ActBtn tone="primary" icon={<IconMoney size={14} />} onClick={() => setDialog({ order: o, action: "FULL_PAYMENT_LATER" })}>รับเต็มจำนวน</ActBtn>
      )}
      {o.status === "ปิดการขาย" && !hasPlan(o) && (
        <ActBtn tone="secondary" icon={<IconPrint size={14} />} onClick={() => doPrintClosed(o)}>พิมพ์ใบกำกับฯ</ActBtn>
      )}
      {/* D159 — ยกเลิกแบบออกใบลดหนี้: ใบกำกับเดิมยังใช้ได้ (ไม่ใช่ใบที่ยกเลิก) → พิมพ์ใบลดหนี้แทน */}
      {o.status === "ยกเลิก" && !cnNos[o.quNo]?.some((c) => !c.voided) && (
        <ActBtn tone="secondary" icon={<IconPrint size={14} />} onClick={() => doPrintCancelled(o)}>พิมพ์ใบที่ยกเลิก</ActBtn>
      )}
      {/* D160 — ใบลดหนี้ทุกใบของออเดอร์ (ยกเลิกทั้งออเดอร์ หรือลดหนี้บางส่วนบนออเดอร์ที่ปิดการขาย)
           D232 — กล่องเดียว: พิมพ์ · ยกเลิกใบ · ออกใบใหม่แทน (ใบที่ยกเลิกพิมพ์พร้อมตรา) */}
      {!!cnNos[o.quNo]?.length && (
        <ActBtn tone="secondary" icon={<IconPrint size={14} />} onClick={() => { setMsg(null); setCnList(o); }}>
          ใบลดหนี้{cnNos[o.quNo].length > 1 ? ` (${cnNos[o.quNo].length})` : ""}
        </ActBtn>
      )}
      {/* D234 — ฟื้นออเดอร์ที่ยกเลิกผิด · หัวหน้าฝ่ายขายขึ้นไป (เส้นเดียวกับปุ่มยกเลิก · RPC เช็ค sales.config ซ้ำ)
           ฟื้นได้ไหมตัดสินในป๊อปอัพ (ข้อเท็จจริงจาก DB) — ไม่ได้ = ป๊อปอัพบอกเหตุผล (D83) */}
      {st.revive !== "hidden" && (
        <ActBtn tone="secondary" icon={<IconRefresh size={14} />} onClick={() => { setMsg(null); setReviving(o); }} disabled={st.revive === "grey"}>{REVIVE_BUTTON}</ActBtn>
      )}
      {/* D160 — คืนสินค้าบางรายการ / ลดราคา หลังปิดการขาย · หัวหน้าฝ่ายขายขึ้นไป (RPC เช็ค sales.config ซ้ำ)
           ผู้ไม่จด VAT ไม่มีใบกำกับให้ลดหนี้ → ไม่โชว์ปุ่ม (ถ้ามีบิลเก่าที่มี VAT กล่องจะบอกเอง) */}
      {st.creditNote !== "hidden" && (
        <ActBtn tone="secondary" icon={<IconDoc size={14} />} onClick={() => { setMsg(null); setCrediting(o); }} disabled={st.creditNote === "grey"}>ออกใบลดหนี้</ActBtn>
      )}
      {/* D144 — แก้วิธีชำระของการรับเงินที่บันทึกไปแล้ว · D230 + ยกเลิกการรับเงินครั้งล่าสุด · หัวหน้าฝ่ายขายขึ้นไป (RPC เช็ค sales.config ซ้ำ) */}
      {st.payments !== "hidden" && (
        <ActBtn tone="secondary" icon={<IconEdit size={14} />} onClick={() => setEditPay(o)} disabled={st.payments === "grey"}>
          แก้/ยกเลิกการรับเงิน
        </ActBtn>
      )}
      {st.cancel !== "hidden" && (
        <ActBtn tone="danger" icon={<IconTrash size={14} />} onClick={() => cancel(o)} disabled={st.cancel === "grey"}>ยกเลิก</ActBtn>
      )}
      {reason && <span className="w-full text-xs text-muted">{reason}</span>}
    </>
    );
  };

  /**
   * ปุ่ม "แก้/ยกเลิกการรับเงิน" (D144/D230) — มีการรับเงินอยู่ หรือมีครั้งที่ยกเลิกไปแล้ว (เปิดกล่องเพื่อพิมพ์ใบที่ยกเลิกพร้อมตรา)
   * ★ ออเดอร์ที่ยกเลิกทั้งใบไม่โชว์ — บิลทุกใบถูกยกเลิก แก้วิธีชำระไม่ได้ (fn_sales_edit_payment) · ใบของออเดอร์ใช้ "พิมพ์ใบที่ยกเลิก" แถวออเดอร์
   */
  function canOpenPayments(o: OrderRow): boolean {
    return hasReceivedPayment(o) || (Boolean(o.hasVoidedPayment) && o.status !== "ยกเลิก");
  }

  /** พิมพ์เอกสารรายงวด / ใบแจ้งหนี้-ใบส่งสินค้า ของออเดอร์แบ่งงวด (ข้อมูลล่าสุด · ไม่ cache การรับเงิน) */
  async function doPrintPlanDoc(o: OrderRow, docType: string) {
    const w = openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    const data = await loadForPrint(o, w);
    if (!data) return;
    printSalesDocs(boot.company, data.order, data.items, [docType], w);
  }
  const planPanel = (o: OrderRow) => (
    <PlanPanel
      order={o}
      canWrite={canWrite}
      canConfig={canCancel}
      onReceive={(inst) => setDialog({ order: o, action: "RECEIVE_INSTALLMENT", installment: inst })}
      onShipNow={() => setDialog({ order: o, action: "SHIP_PLAN" })}
      onPrint={(dt) => doPrintPlanDoc(o, dt)}
      onChanged={refresh}
    />
  );

  return (
    <Card>
      {confirmNode}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SegmentedToggle
          look="tab"
          label="สถานะออเดอร์"
          value={tab}
          onChange={setTab}
          options={[
            { value: "open", label: "ยังไม่ปิด" },
            { value: "closed", label: "ปิด / ยกเลิก" },
          ]}
        />
        <div className="relative">
          <IconSearch size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <TextInput placeholder="QU / Order / ลูกค้า" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56 pl-8" />
        </div>
        <Button tone="secondary" onClick={refresh} title="โหลดข้อมูลใหม่">
          <IconRefresh size={15} />รีโหลด
        </Button>
        <span className="ml-auto text-xs text-faint">พบ {filtered.length} รายการ</span>
      </div>
      {tab === "closed" && (
        <div className="mb-3">
          <PeriodPicker value={closedPeriod.value} onChange={closedPeriod.setValue} today={closedPeriod.today} dateLabel="วันที่สร้างใบเสนอราคา" />
        </div>
      )}

      {loading ? (
        <SkeletonCard rows={5} cols={6} what="ออเดอร์" />
      ) : err && filtered.length === 0 ? (
        <LoadError err onRetry={refresh} what="ออเดอร์" />
      ) : filtered.length === 0 ? (
        <div className="p-8 text-center text-faint">ไม่พบออเดอร์</div>
      ) : (
        <>
          {/* Desktop: ตาราง */}
          <div className="hidden overflow-x-auto md:block">
            <table className="tbl min-w-[820px]">
              <thead>
                <tr>
                  <th>วันที่</th>
                  <th>QU / Order</th>
                  <th>ลูกค้า</th>
                  <th className="num">ยอดสุทธิ</th>
                  <th className="num">ค้างชำระ</th>
                  <th className="text-center">สถานะ</th>
                  <th className="text-center" style={{ width: 340 }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <Fragment key={o.quNo}>
                  <tr className={hasPlan(o) && o.status !== "ยกเลิก" ? "hover:bg-raised" : "border-b hover:bg-raised"}>
                    <td className="whitespace-nowrap text-muted">{d.date(o.createdOn)}</td>
                    <td className="whitespace-nowrap font-medium text-ink">
                      <div className="flex items-center gap-1">
                        {o.quNo}
                        <Button tone="secondary" size="sm" onClick={() => doReprintQuotation(o, undefined, o.status === "ยกเลิก")} aria-label="พิมพ์ใบเสนอราคาซ้ำ"><IconPrint size={14} />พิมพ์ซ้ำ</Button>
                      </div>
                      <div className="text-[10px] text-faint">{o.orderNo}{o.quRev > 0 && <span className="ml-1 text-warn">· {revisionLabel(o.quRev)}</span>}</div>
                    </td>
                    <td className="text-ink">{o.customerName}</td>
                    <td className="whitespace-nowrap font-semibold text-brand num">฿{fmt(o.netPayable)}</td>
                    <td className="whitespace-nowrap font-semibold text-crit num">฿{fmt(o.outstandingBalance)}</td>
                    <td className="whitespace-nowrap text-center"><StatusBadge status={o.status} /></td>
                    <td><div className="flex flex-wrap items-center justify-center gap-1">{orderActions(o)}</div></td>
                  </tr>
                  {hasPlan(o) && o.status !== "ยกเลิก" && (
                    <tr className="border-b">
                      <td colSpan={7} className="pt-0">{planPanel(o)}</td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: การ์ด */}
          <div className="space-y-3 md:hidden">
            {filtered.map((o) => (
              <div key={o.quNo} className="rounded-lg border border-line p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 font-medium text-ink">
                      {o.quNo}
                      <Button tone="secondary" size="sm" onClick={() => doReprintQuotation(o, undefined, o.status === "ยกเลิก")} aria-label="พิมพ์ใบเสนอราคาซ้ำ"><IconPrint size={14} />พิมพ์ซ้ำ</Button>
                    </div>
                    <div className="text-[10px] text-faint">{o.orderNo} · {d.date(o.createdOn)}{o.quRev > 0 && <span className="ml-1 text-warn">· {revisionLabel(o.quRev)}</span>}</div>
                    <div className="mt-0.5 truncate text-sm text-muted">{o.customerName}</div>
                  </div>
                  <StatusBadge status={o.status} />
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 text-sm">
                  <span className="text-faint">สุทธิ <b className="text-brand">฿{fmt(o.netPayable)}</b></span>
                  {o.outstandingBalance > 0 && <span className="text-faint">ค้าง <b className="text-crit">฿{fmt(o.outstandingBalance)}</b></span>}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">{orderActions(o)}</div>
                {hasPlan(o) && o.status !== "ยกเลิก" && <div className="mt-2">{planPanel(o)}</div>}
              </div>
            ))}
          </div>
        </>
      )}

      {dialog && (
        <PaymentDialog
          order={dialog.order}
          action={dialog.action}
          installment={dialog.installment}
          /* หาด้วย customerId — ลูกค้าหลายสาขาชื่อเดียวกันมีเครดิตเทอมคนละค่า (dueDate ผิด) · fallback ชื่อสำหรับออเดอร์เก่าที่ไม่มี id */
          creditDays={
            (boot.customers.find((c) => c.id === dialog.order.customerId) ??
              boot.customers.find((c) => c.name === dialog.order.customerName))?.creditTerm ?? 0
          }
          canManual={canCancel}
          hasRevenueAccount={boot.hasRevenueAccount}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMsg({ ok: true, text });
            refresh();
          }}
        />
      )}
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          company={boot.company}
          onClose={() => setCancelling(null)}
          onDone={refresh}
        />
      )}
      {crediting && (
        <CreditNoteDialog
          order={crediting}
          company={boot.company}
          onClose={() => setCrediting(null)}
          onDone={refresh}
        />
      )}
      {cnList && (
        <CreditNoteListDialog
          order={cnList}
          company={boot.company}
          canConfig={canCancel}
          onClose={() => setCnList(null)}
          onChanged={refresh}
          onRevive={cnList.status === "ยกเลิก" ? () => { const o = cnList; setCnList(null); setReviving(o); } : undefined}
        />
      )}
      {reviving && (
        <ReviveOrderDialog
          order={reviving}
          onClose={() => setReviving(null)}
          onDone={refresh}
        />
      )}
      {editPay && (
        <EditPaymentDialog
          order={editPay}
          company={boot.company}
          onClose={() => setEditPay(null)}
          onChanged={refresh}
        />
      )}
    </Card>
  );
}

// 3 ระดับตามความหมาย — ไม่ใช่ 7 สีสุ่ม (D43) · D184: สีชุดเดียวกับ <Button> ทั้งแอป (lib/shared/page)
const ACT_TONES = BTN_TONE;
function ActBtn({
  tone,
  icon,
  onClick,
  children,
  disabled,
  title,
}: {
  tone: keyof typeof ACT_TONES;
  icon?: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
  /** ปุ่มเทาแทนการซ่อน + บอกเหตุผลที่ title (D86 — ซ่อนปุ่มแย่กว่าปุ่มเทา) */
  disabled?: boolean;
  title?: string;
}) {
  // จอสัมผัส: touch target ≥ 44px (หน้านี้ใช้นอกสถานที่จริง — ไปส่งของ/เก็บเงิน) · จอคอมคงขนาดเดิม (D229: ตามนิ้ว ไม่ใช่ตามความกว้าง)
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-[44px] pointer-coarse:px-3 ${ACT_TONES[tone]}`}
    >
      {icon}
      {children}
    </button>
  );
}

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

function PaymentDialog({
  order,
  action,
  creditDays,
  canManual,
  hasRevenueAccount,
  onClose,
  onDone,
  installment,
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
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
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
          <Button onClick={submit} disabled={pending || !!manualErr || !!instErr || !!acctBlock} tone="primary">
            {pending ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
        </>
      }
    >
      <div>
        <div className="space-y-3 text-sm">
          {acctBlock && <div className="rounded bg-warn-bg p-2 text-warn" role="alert">{acctBlock}</div>}
          <div className="rounded bg-raised p-2 text-muted">
            {order.quNo} · {order.customerName}
            <br />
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

          {needsMethod && (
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

          <label className="block">
            <span className="mb-1 block font-bold text-muted">วันที่ออกเอกสาร / วันที่รับเงิน</span>
            <TextInput type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
            {dateNote && <span className="mt-1 block text-xs text-warn">{dateNote}</span>}
          </label>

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

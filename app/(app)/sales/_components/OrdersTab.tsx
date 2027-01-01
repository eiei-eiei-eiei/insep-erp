"use client";

import { showToast } from "@/lib/shared/toast";
import { useConfirm, SegmentedToggle, SearchInput } from "@/lib/shared/ui";
import { Fragment, useEffect, useRef, useState } from "react";
import type { SalesBoot, OrderRow, OrderItem } from "./types";
import { Card, StatusBadge, useSaver, fmt, LoadError } from "./ui";
import { todayISO } from "./ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { getOrdersAction, getOrderItemsAction, getOrderPaymentsAction, getOrderPlanAction, voidDepositInvoiceAction, getCreditNoteNosAction } from "../actions";
import { receivedOf } from "@/lib/sales/docPromptPay";
import { type OrderAction } from "@/lib/sales/orders";
import { printSalesDocs, printQuotation, openPrintWindow, type OrderLike } from "./print";
import { roundTo2 } from "@/lib/sales/calc";
import {
  IconBox, IconClock, IconDoc, IconEdit, IconMoney, IconPrint, IconRefresh, IconSearch, IconTrash,
} from "@/lib/shared/icons";
import { can, toRole } from "@/lib/shared/roles";
import { cancelledDocTypes } from "@/lib/sales/cancelledDocs";
import { originalDateOnRevision, quotationDocDate, revisionLabel } from "@/lib/sales/quotationRevision";
import { DEPOSIT_HINT, nextUnpaid, planTermsLines, type Installment } from "@/lib/sales/installments";
import { closedDocTypes, firstDocTypes, orderDocs } from "@/lib/sales/orderDocs";
import { isOpenOrder, matchOrder, orderSteps, overdueDays, type OrderStep } from "@/lib/sales/orderBoard";
import { PlanPanel } from "./PlanPanel";
import { EditPaymentDialog } from "./EditPaymentDialog";
import { CancelOrderDialog } from "./CancelOrderDialog";
import { ReviveOrderDialog } from "./ReviveOrderDialog";
import { OrderSheet } from "./OrderSheet";
import { OrderDocsSheet, OrdersPhone } from "./OrdersPhone";
import { PaymentDialog } from "./PaymentDialog";
import { hasPlan, orderManagerNote, orderRowActions, type OrderActionKey } from "@/lib/sales/rowActions";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { usePhone } from "@/lib/shared/usePhone";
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

export function OrdersTab({ boot, canWrite, onEdit, onGoWarehouse, active }: {
  boot: SalesBoot; canWrite: boolean; onEdit: (o: OrderRow) => void; active: boolean;
  /** D251 — ปุ่มขั้นถัดไปของออเดอร์ที่รอคลัง (มือถือ) */
  onGoWarehouse: (quNo: string) => void;
}) {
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
  const phone = usePhone();
  /** D244/D251 — แผ่นออเดอร์ · แผ่นเอกสาร (มือถือ) — จำเลขใบ ไม่จำทั้งแถว: รับเงินแล้วแผ่นต้องเห็นสถานะใหม่ */
  const [viewQu, setViewQu] = useState<string | null>(null);
  const [docsQu, setDocsQu] = useState<string | null>(null);
  const byQu = (qu: string | null) => (qu ? orders.find((o) => o.quNo === qu) : undefined);

  const firstLoad = useRef(true);
  function refresh(): Promise<void> {
    itemsCache.clear(); // ล้าง cache รายการสินค้า → พิมพ์หลังแก้ใบเสนอราคาได้รายการล่าสุด (#9)
    if (firstLoad.current) setLoading(true);
    setErr(false);
    return Promise.all([getOrdersAction(), getCreditNoteNosAction()])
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
    if (active) void refresh();
    // ออกจากแท็บ = ปิดแผ่น (แท็บไม่ถูก unmount — กลับมาแล้วแผ่นเด้งเอง + หน้าล็อกเลื่อน)
    else { setViewQu(null); setDocsQu(null); }
  }, [active]);
  /** บันทึกสำเร็จ — โหลดใหม่ + บอกแถบล่างให้อ่านเลขแดงใหม่ (D251) */
  function changed() {
    void refresh();
    emitDataChanged("sales");
  }

  const ended = orders.filter((o) => !isOpenOrder(o) && !closedPeriod.error && (!closedPeriod.range.from && !closedPeriod.range.to ? true : inDateRange(o.createdOn, closedPeriod.range)));
  const filtered = (tab === "closed" ? ended : orders.filter(isOpenOrder)).filter((o) => matchOrder(o, search));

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
    printSalesDocs(boot.company, data.order, data.items, firstDocTypes(o), w);
  }
  async function doPrintClosed(o: OrderRow) {
    const w = openPrintWindow();
    if (!w) { showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — โปรดอนุญาต popup แล้วลองใหม่" }); return; }
    const data = await loadForPrint(o, w);
    if (!data) return;
    printSalesDocs(boot.company, data.order, data.items, closedDocTypes(o), w);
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
        changed();
      } else setMsg({ ok: false, text: r.error ?? "ยกเลิกไม่สำเร็จ" });
    }).catch((e) => setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) }));
  }

  /**
   * D159 — ยกเลิก = กล่อง CancelOrderDialog: ยกเลิกแบบเดิม หรือออกใบลดหนี้ (ตัดสินจากใบกำกับที่ออกไปแล้ว)
   * ★ ข้อความ D153 (เรียกใบเดิมคืน · พิมพ์ใบที่ยกเลิก) และ D91 (เดือนที่ปิดสรรพสามิต) ย้ายไปอยู่ในกล่องนั้น
   */
  function cancel(o: OrderRow) {
    setMsg(null);
    setCancelling(o);
  }

  /**
   * ปุ่มของออเดอร์ — สิทธิ์/สถานะตัดสินที่ lib/sales/rowActions (D244) · ที่นี่แค่จับคู่ key → งาน + ไอคอน
   * จอคอม · หน้าการ์ด · ปัด · ⋮ วาดจากลิสต์เดียวกัน (D235: ปุ่มระดับหัวหน้าเป็นปุ่มเทา + เหตุผล ไม่ซ่อน)
   */
  const actionsOf = (o: OrderRow) => {
    const pay = (action: OrderAction) => () => setDialog({ order: o, action });
    const run: Record<OrderActionKey, { icon: React.ReactNode; onClick: () => void }> = {
      invoiceFull: { icon: <IconDoc size={14} />, onClick: pay("ISSUE_INVOICE_FULL") },
      sendCredit: { icon: <IconBox size={14} />, onClick: pay("SEND_TO_WH") },
      edit: { icon: <IconEdit size={14} />, onClick: () => onEdit(o) },
      depositSend: { icon: <IconMoney size={14} />, onClick: pay("DEPOSIT_AND_SEND") },
      fullSend: { icon: <IconMoney size={14} />, onClick: pay("FULL_PAYMENT_AND_SEND") },
      voidDeposit: { icon: <IconTrash size={14} />, onClick: () => voidDepositInvoice(o) },
      printFirst: { icon: <IconPrint size={14} />, onClick: () => doPrintFirst(o) },
      payBalance: { icon: <IconMoney size={14} />, onClick: pay("PAY_BALANCE") },
      payLater: { icon: <IconMoney size={14} />, onClick: pay("FULL_PAYMENT_LATER") },
      printClosed: { icon: <IconPrint size={14} />, onClick: () => doPrintClosed(o) },
      printCancelled: { icon: <IconPrint size={14} />, onClick: () => doPrintCancelled(o) },
      // D232 — กล่องเดียว: พิมพ์ · ยกเลิกใบ · ออกใบใหม่แทน (ใบที่ยกเลิกพิมพ์พร้อมตรา)
      creditNotes: { icon: <IconPrint size={14} />, onClick: () => { setMsg(null); setCnList(o); } },
      // D234 — ฟื้นได้ไหมตัดสินในป๊อปอัพ (ข้อเท็จจริงจาก DB) — ไม่ได้ = ป๊อปอัพบอกเหตุผล (D83)
      revive: { icon: <IconRefresh size={14} />, onClick: () => { setMsg(null); setReviving(o); } },
      creditNote: { icon: <IconDoc size={14} />, onClick: () => { setMsg(null); setCrediting(o); } },
      payments: { icon: <IconEdit size={14} />, onClick: () => setEditPay(o) },
      cancel: { icon: <IconTrash size={14} />, onClick: () => cancel(o) },
      printQuotation: { icon: <IconPrint size={14} />, onClick: () => doReprintQuotation(o, undefined, o.status === "ยกเลิก") },
    };
    return orderRowActions(o, { canWrite, canConfig: canCancel, isVat: boot.isVat, creditNotes: cnNos[o.quNo] }).map((a) => ({ ...a, ...run[a.key] }));
  };
  type Act = ReturnType<typeof actionsOf>[number];
  const actBtn = (a: Act, className?: string) => (
    <ActBtn key={a.key} tone={a.tone ?? "secondary"} icon={a.icon} onClick={a.onClick} disabled={Boolean(a.reason)} className={className}>{a.label}</ActBtn>
  );
  /** D170 — เลิกปุ่มมัดจำแบบเดิม (D45) · 🚨 ห้ามแค่ซ่อนแล้วเงียบ — บอกว่าไปทำที่ไหนแทน (D92) */
  const depositHint = (acts: Act[]) =>
    acts.some((a) => a.key === "invoiceFull") && <span className="w-full text-center text-[11px] text-faint">{DEPOSIT_HINT}</span>;
  const packingBadge = (o: OrderRow) =>
    o.status === "รอคลังจัดส่ง" && (
      <span className="inline-flex items-center gap-1.5 rounded border border-warn-line bg-warn-bg px-2 py-1 text-[11px] font-medium text-warn">
        <IconClock size={13} />รอคลังแพ็ค
      </span>
    );
  /** ช่องจัดการของตารางจอคอม */
  const orderActions = (o: OrderRow) => {
    const acts = actionsOf(o);
    const note = orderManagerNote(acts);
    return (
      <>
        {packingBadge(o)}
        {acts.filter((a) => a.key !== "printQuotation").map((a) => actBtn(a))}
        {depositHint(acts)}
        {note && <span className="w-full text-xs text-muted">{note}</span>}
      </>
    );
  };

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
      onChanged={changed}
    />
  );

  /* หาด้วย customerId — ลูกค้าหลายสาขาชื่อเดียวกันมีเครดิตเทอมคนละค่า (dueDate ผิด) · fallback ชื่อสำหรับออเดอร์เก่าที่ไม่มี id */
  const creditDaysOf = (o: OrderRow) =>
    (boot.customers.find((c) => c.id === o.customerId) ?? boot.customers.find((c) => c.name === o.customerName))?.creditTerm ?? 0;

  // ── มือถือ (D251) — หน้าตาอยู่ OrdersPhone / OrderSheet · ปุ่มทุกปุ่มยังวิ่งผ่าน actionsOf / dialog ชุดเดียวกับจอคอม
  const today = todayISO();
  const stepsOf = (o: OrderRow) => orderSteps(o, actionsOf(o), { canWrite, credit: creditDaysOf(o) > 0 });
  function runStep(o: OrderRow, s: OrderStep) {
    if (s.key === "warehouse") return onGoWarehouse(o.quNo);
    if (s.key === "receive") {
      const inst = nextUnpaid(o.installments ?? []);
      if (inst) setDialog({ order: o, action: "RECEIVE_INSTALLMENT", installment: inst });
      return;
    }
    actionsOf(o).find((a) => a.key === s.key)?.onClick();
  }
  function openDoc(o: OrderRow, id: string) {
    setDocsQu(null);
    if (id === "quotation") return void doReprintQuotation(o, undefined, o.status === "ยกเลิก");
    if (id === "first") return void doPrintFirst(o);
    if (id === "closed") return void doPrintClosed(o);
    if (id === "cancelled") return void doPrintCancelled(o);
    if (id === "creditNotes") return setCnList(o);
    void doPrintPlanDoc(o, id);
  }
  const viewing = byQu(viewQu);
  const docsFor = byQu(docsQu);
  const periodBox = <PeriodPicker strip={phone} value={closedPeriod.value} onChange={closedPeriod.setValue} today={closedPeriod.today} dateLabel="วันที่สร้างใบเสนอราคา" />;

  return (
    <>
    {phone ? (
      <>
        {err && <LoadError err onRetry={refresh} what="ออเดอร์" />}
        {loading ? <SkeletonCard rows={5} cols={2} what="ออเดอร์" /> : (!err || orders.length > 0) && (
          <OrdersPhone
            orders={orders} ended={ended} today={today} periodPicker={periodBox}
            actionsOf={actionsOf} stepsOf={stepsOf} onStep={runStep}
            onOpen={(o) => setViewQu(o.quNo)} onDocs={(o) => setDocsQu(o.quNo)} onRefresh={refresh}
          />
        )}
      </>
    ) : (
    <>
    <div className="md:hidden"><SkeletonCard rows={5} cols={2} what="ออเดอร์" /></div>
    <div className="max-md:hidden">
    <Card>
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
          <SearchInput placeholder="QU / Order / ลูกค้า" value={search} onChange={setSearch} inputClassName="pl-8" />
        </div>
        <Button tone="secondary" onClick={refresh} title="โหลดข้อมูลใหม่">
          <IconRefresh size={15} />รีโหลด
        </Button>
        <span className="ml-auto text-xs text-faint">พบ {filtered.length} รายการ</span>
      </div>
      {tab === "closed" && (
        <div className="mb-3">
          {periodBox}
        </div>
      )}

      {loading ? (
        <SkeletonCard rows={5} cols={6} what="ออเดอร์" />
      ) : err && filtered.length === 0 ? (
        <LoadError err onRetry={refresh} what="ออเดอร์" />
      ) : filtered.length === 0 ? (
        <div className="p-8 text-center text-faint">ไม่พบออเดอร์</div>
      ) : (
          <div className="overflow-x-auto">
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
      )}

    </Card>
    </div>
    </>
    )}

      {viewing && phone && active && (
        <OrderSheet
          order={viewing}
          steps={stepsOf(viewing)}
          hint={actionsOf(viewing).some((a) => a.key === "invoiceFull") ? DEPOSIT_HINT : undefined}
          overdue={overdueDays(viewing, today)}
          onStep={(s) => runStep(viewing, s)}
          onDocs={() => setDocsQu(viewing.quNo)}
          plan={hasPlan(viewing) && viewing.status !== "ยกเลิก" ? planPanel(viewing) : undefined}
          onClose={() => setViewQu(null)}
        />
      )}
      {docsFor && phone && active && (
        <OrderDocsSheet order={docsFor} docs={orderDocs(docsFor, { isVat: boot.isVat, creditNotes: cnNos[docsFor.quNo] })} onPick={(id) => openDoc(docsFor, id)} onClose={() => setDocsQu(null)} />
      )}
      {dialog && (
        <PaymentDialog
          order={dialog.order}
          action={dialog.action}
          installment={dialog.installment}
          creditDays={creditDaysOf(dialog.order)}
          canManual={canCancel}
          hasRevenueAccount={boot.hasRevenueAccount}
          isVat={boot.isVat}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMsg({ ok: true, text });
            changed();
          }}
        />
      )}
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          company={boot.company}
          onClose={() => setCancelling(null)}
          onDone={changed}
        />
      )}
      {crediting && (
        <CreditNoteDialog
          order={crediting}
          company={boot.company}
          onClose={() => setCrediting(null)}
          onDone={changed}
        />
      )}
      {cnList && (
        <CreditNoteListDialog
          order={cnList}
          company={boot.company}
          canConfig={canCancel}
          onClose={() => setCnList(null)}
          onChanged={changed}
          onRevive={cnList.status === "ยกเลิก" ? () => { const o = cnList; setCnList(null); setReviving(o); } : undefined}
        />
      )}
      {reviving && (
        <ReviveOrderDialog
          order={reviving}
          onClose={() => setReviving(null)}
          onDone={changed}
        />
      )}
      {editPay && (
        <EditPaymentDialog
          order={editPay}
          company={boot.company}
          onClose={() => setEditPay(null)}
          onChanged={changed}
        />
      )}
      {confirmNode}
    </>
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
  className = "",
}: {
  tone: keyof typeof ACT_TONES;
  icon?: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
  /** ปุ่มเทาแทนการซ่อน · เหตุผลอยู่บนจอ (`orderManagerNote` / ใต้ปุ่มใน ⋮) */
  disabled?: boolean;
  className?: string;
}) {
  // จอสัมผัส: touch target ≥ 44px (หน้านี้ใช้นอกสถานที่จริง — ไปส่งของ/เก็บเงิน) · จอคอมคงขนาดเดิม (D229: ตามนิ้ว ไม่ใช่ตามความกว้าง)
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-[44px] pointer-coarse:px-3 ${ACT_TONES[tone]} ${className}`}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </button>
  );
}

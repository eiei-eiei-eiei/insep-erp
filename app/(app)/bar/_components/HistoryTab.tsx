"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { BarBoot } from "../data";
import type { CartLine } from "@/lib/bar/types";
import { barTotals } from "@/lib/bar/totals";
import { buildReceipt } from "@/lib/bar/receipt";
import { customerLabel } from "@/lib/bar/customerName";
import { TextBtn, Card, Field, Badge, Empty, Modal, fmt, useSaver, useConfirm, SearchInput } from "@/lib/shared/ui";
import { IconDoc, IconEdit, IconPrint, IconTrash } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { dayTotals, groupByDay, type DayTotal } from "@/lib/bar/historyDays";
import { thrownText } from "@/lib/shared/dbError";
import { HistoryPhone } from "./HistoryPhone";
import { BAR_MANAGER_ONLY, SALE_LEAD, saleRowActions, saleSwipeKeys, voidLineConfirm, type SaleActionKey } from "@/lib/bar/rowActions";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { searchSalesAction, issueReceiptAction, voidSaleAction, voidLineAction, editSaleAction, voidTaxInvoiceAction, vatFiledMonthsAction, voidCreditNoteAction } from "../actions";
import {
  issueBlockReason,
  sellerMissingFields,
  taxInvoiceFromRow,
  type TaxInvoiceRecord,
} from "@/lib/bar/taxInvoice";
import {
  bangkokDate,
  barCnFromRow,
  barVoidInvoiceReason,
  cnBadgeText,
  cnIssueBlockReason,
  cnVoidBlockReason,
  laterLiveCnNos,
  saleLockText,
  defaultRefundAccount,
  liveCnNos,
  replaceBlockReason,
  type BarCnRecord,
} from "@/lib/bar/creditNote";
import { CreditNoteDialog, ReplaceTaxInvoiceDialog, VoidCreditNoteModal } from "./CreditNoteDialog";
import { showToast } from "@/lib/shared/toast";
import { TaxInvoiceDialog, VoidTaxInvoiceModal } from "./TaxInvoiceDialog";
import { printCreditNoteA4, printTaxInvoice80, printTaxInvoiceA4 } from "./taxInvoicePrint";
import { businessDate } from "@/lib/bar/businessDate";
import { EditSaleModal } from "./EditSaleModal";
import { useReloadWhenShown } from "./useReloadWhenShown";
import { LoadMore } from "@/lib/shared/loadMoreButton";

/** D202 — ค้นบิลบาร์โชว์ทีละเท่านี้ (ตรงกับ SALE_SEARCH_CAP ฝั่ง server) */
const SALE_STEP = 300;
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

type SaleRow = {
  sale_no: string;
  status: "เปิดอยู่" | "ปกติ" | "ยกเลิก";
  tab_name: string | null;
  customer_id: string | null;
  channel: string;
  opened_at: string;
  closed_at: string | null;
  business_date: string | null;
  method: string | null;
  sub_total: number;
  discount: number;
  rounding: number;
  grand_total: number;
  rcpt_no: string | null;
};

type LineRow = {
  sale_no: string;
  line_no: number;
  menu_id: string | null;
  menu_name: string;
  qty: number;
  price: number;
  line_discount: number;
  is_comp: boolean;
  amount: number;
  voided_at: string | null;
};

/**
 * ประวัติบิล (D96)
 *
 * ── สิ่งที่ทำได้ตามสถานะบิล (กติกาข้อ D ของแผน) ──────────────────────────
 * · ยังไม่ออกใบเสร็จ + ยังไม่ลงบัญชี → ยกเลิกรายการทีละแถวได้
 * · 🚨 ออกใบเสร็จแล้ว **หรือ** ลงบัญชีแล้ว → DB บล็อก · ต้องยกเลิกทั้งบิลแล้วออกใหม่
 *   หน้าจอขึ้นปุ่มเทาพร้อมบอกว่าต้องกดอะไรแทน (ซ่อนปุ่มแย่กว่าปุ่มเทา · D86)
 */
export function HistoryTab({
  boot, onReload, active = true,
}: {
  boot: BarBoot;
  onReload: () => Promise<void>;
  /** แท็บนี้กำลังแสดงอยู่ไหม — ใช้ตัดสินจังหวะค้นใหม่ (D163) */
  active?: boolean;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);
  const phone = usePhone();
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง (บาร์มีปุ่ม "วันนี้") · ค่าเริ่มต้นเดือนนี้ (เดิม 7 วันล่าสุด)
  const period = usePeriod(businessDate(new Date(), boot.settings.window), { clampToToday: true });
  const { from, to } = period.range;
  const [q, setQ] = useState("");
  const [total, setTotal] = useState(0);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [lines, setLines] = useState<LineRow[]>([]);
  /** D248 — ยอดรวมทั้งวันจาก server (หัววันบนมือถือ) */
  const [days, setDays] = useState<ReadonlyMap<string, DayTotal>>(new Map());
  /** เบราว์เซอร์ไม่ยอมเปิดหน้าต่างพิมพ์จากการปัด (iPhone) — ให้แตะยืนยันอีกครั้ง */
  const [printBlocked, setPrintBlocked] = useState<{ sale: SaleRow; receipt: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // D163 — แก้วันขาย/วิธีรับเงิน · วันที่ลงบัญชีแล้วมากับผลค้น
  const [posted, setPosted] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<SaleRow | null>(null);
  // D224 — ใบกำกับภาษีเต็มรูปของบิลที่แสดง (ทั้งปกติและยกเลิก) · ป๊อปอัพออกใบ / ยกเลิกใบ
  const [taxInvoices, setTaxInvoices] = useState<TaxInvoiceRecord[]>([]);
  const [issuing, setIssuing] = useState<SaleRow | null>(null);
  const [voidingTax, setVoidingTax] = useState<string | null>(null);
  // D228 — ใบลดหนี้ของบิลที่แสดง · ป๊อปอัพออก/ยกเลิกใบลดหนี้ · เปลี่ยนใบกำกับ
  const [creditNotes, setCreditNotes] = useState<BarCnRecord[]>([]);
  const [crediting, setCrediting] = useState<{ sale: SaleRow; inv: TaxInvoiceRecord } | null>(null);
  const [voidingCn, setVoidingCn] = useState<BarCnRecord | null>(null);
  const [replacing, setReplacing] = useState<{ sale: SaleRow; inv: TaxInvoiceRecord } | null>(null);
  /** งวด ภพ.30 ที่ยื่นแล้ว · undefined = กำลังดู · null = ดูไม่ได้ (ไม่มีสิทธิ์อ่าน — DB ยังตัดสินจริง) */
  const [filedMonths, setFiledMonths] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void vatFiledMonthsAction(entityId).then((r) => {
      if (!alive) return;
      // อ่านพลาด = ไม่รู้ (ไม่เดาว่ายังไม่ยื่น · D89) — ปุ่มยังกดได้ DB ตัดสิน
      setFiledMonths(r.ok ? (r.data as { filedMonths: string[] | null }).filedMonths : null);
    });
    return () => {
      alive = false;
    };
  }, [entityId]);

  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 300 บิล · ค้นใหม่ (เปลี่ยนช่วง/กดค้น) = กลับไปเริ่ม 300 · โหลดซ้ำหลังแก้บิล = คงจำนวนเดิม
  const [limit, setLimit] = useState(SALE_STEP);
  /** ครั้งค้นล่าสุด — ค้นซ้อนกัน (Enter แล้วกด × ทันที) ต้องได้ผลของครั้งสุดท้าย ไม่ใช่ตัวที่ตอบช้ากว่า */
  const searchSeq = useRef(0);
  async function search(lim = SALE_STEP, text = q) {
    if (period.error) return;
    const seq = ++searchSeq.current;
    setLimit(lim);
    setBusy(true);
    setMsg(null);
    try {
      const r = await searchSalesAction(entityId, { from, to, q: text, limit: lim, days: phone });
      if (seq !== searchSeq.current) return;
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ค้นไม่สำเร็จ" });
        return;
      }
      const d = r.data as {
        sales: SaleRow[]; lines: LineRow[]; postedDates?: string[]; total?: number;
        taxInvoices?: Record<string, unknown>[]; creditNotes?: Record<string, unknown>[];
        days?: [string, DayTotal][];
      };
      setSales(d.sales);
      setTotal(d.total ?? d.sales.length);
      // ไม่ได้ขอยอดรายวันมา: คิดเองได้เฉพาะตอนโหลดบิลมาครบ ไม่ครบ = ไม่โชว์ยอด (ห้ามเดา)
      setDays(d.days ? new Map(d.days) : (d.total ?? 0) > d.sales.length ? new Map() : dayTotals(d.sales));
      setLines(d.lines);
      setPosted(new Set(d.postedDates ?? []));
      setTaxInvoices((d.taxInvoices ?? []).map(taxInvoiceFromRow));
      setCreditNotes((d.creditNotes ?? []).map(barCnFromRow));
      setLoaded(true);
    } catch (e) {
      if (seq === searchSeq.current) setMsg({ ok: false, text: thrownText(e, "ค้นบิลไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่") });
    } finally {
      if (seq === searchSeq.current) setBusy(false);
    }
  }

  // D163 — บิลที่ปิดจากแท็บขายต้องโผล่เมื่อกลับมาหน้านี้ (เดิมค้นครั้งเดียวตอนเปิด)
  useReloadWhenShown(active, boot, () => void search(limit));

  // D201 — เปลี่ยนช่วงเวลาแล้วค้นเอง (เหมือนทุกหน้า) · ข้อความค้นยังกด "ค้น"/Enter
  useEffect(() => {
    void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  async function run(fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ทำรายการไม่สำเร็จ" });
        return null;
      }
      await Promise.all([search(limit), onReload()]);
      setMsg({ ok: true, text: okText });
      return r;
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, "ไม่ได้คำตอบจากระบบ — โหลดหน้าใหม่ดูก่อนว่าทำไปแล้วหรือยัง") });
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** รายการ + ยอดของบิลจากค่าที่บันทึกไว้ (R4) — ใช้ทั้งพิมพ์ซ้ำและใบเต็มรูป */
  function billOf(s: SaleRow) {
    const ls: (CartLine & { voidedAt?: string | null })[] = lines
      .filter((l) => l.sale_no === s.sale_no)
      .map((l) => ({
        menuId: l.menu_id,
        menuName: l.menu_name,
        qty: Number(l.qty),
        price: Number(l.price),
        lineDiscount: Number(l.line_discount),
        isComp: l.is_comp,
        voidedAt: l.voided_at,
      }));
    const t = barTotals(ls.filter((l) => !l.voidedAt), { discount: Number(s.discount), savedRounding: Number(s.rounding) });
    return { lines: ls, totals: t };
  }

  /** D224 — พิมพ์ใบเต็มรูป · A4 ต้องเปิดหน้าต่างในจังหวะกด (sync) */
  function printTaxA4(s: SaleRow, rec: TaxInvoiceRecord) {
    const err = printTaxInvoiceA4(rec, { seller: boot.seller, ...billOf(s), dateFormat: df.docFmt });
    if (err) showToast({ ok: false, text: err });
  }
  async function printTax80(s: SaleRow, rec: TaxInvoiceRecord) {
    const err = await printTaxInvoice80(rec, {
      seller: boot.seller, ...billOf(s), dateFormat: df.docFmt,
      layout: boot.layout, footer: boot.settings.footer, channel: s.channel,
    });
    if (err) showToast({ ok: false, text: err });
  }

  /** D228 — บรรทัดของบิลในรูปที่ใบลดหนี้ใช้ (ป๊อปอัพคิดยอด · ใบพิมพ์ตอนลดทั้งใบ) */
  function cnLinesOf(s: SaleRow) {
    return lines
      .filter((l) => l.sale_no === s.sale_no)
      .map((l) => ({ lineNo: l.line_no, name: l.menu_name, qty: Number(l.qty), amount: Number(l.amount), voided: l.voided_at != null }));
  }
  function printCnA4(s: SaleRow, cn: BarCnRecord) {
    const err = printCreditNoteA4(cn, { seller: boot.seller, billLines: cnLinesOf(s), dateFormat: df.docFmt });
    if (err) showToast({ ok: false, text: err });
  }

  async function reprint(s: SaleRow, wantReceipt: boolean) {
    if (!boot.seller) {
      setMsg({ ok: false, text: "ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้" });
      return;
    }
    const ls: (CartLine & { voidedAt?: string | null })[] = lines
      .filter((l) => l.sale_no === s.sale_no)
      .map((l) => ({
        menuId: l.menu_id,
        menuName: l.menu_name,
        qty: Number(l.qty),
        price: Number(l.price),
        lineDiscount: Number(l.line_discount),
        isComp: l.is_comp,
        voidedAt: l.voided_at,
      }));
    // 🔴 R4 (D182) — ยอดบนใบพิมพ์ซ้ำต้องเท่ายอดในบิลที่แช่ไว้ ⇒ ใช้ส่วนลด/ปัดเศษ "ที่บันทึกไว้" ไม่คิดใหม่
    const t = barTotals(ls.filter((l) => !l.voidedAt), { discount: Number(s.discount), savedRounding: Number(s.rounding) });
    const cust = boot.customers.find((c) => c.customerId === s.customer_id) ?? null;
    const doc = buildReceipt({
      status: s.status,
      saleNo: s.sale_no,
      rcptNo: s.rcpt_no,
      wantReceipt,
      lines: ls,
      totals: t,
      seller: boot.seller,
      buyer: cust ? { name: cust.name, address: cust.address, taxId: cust.taxId, branch: cust.branch } : null,
      closedAt: s.closed_at ?? null,
      printedAt: new Date().toISOString(),
      dateFormat: df.docFmt, // D161 เฟส 3
      footer: boot.settings.footer,
      // 🚨 บิลที่ปิดแล้วจะไม่มี QR อยู่แล้วเพราะ `receipt.ts` ตัดสินจาก status
      //    ส่ง payload มาก็ถูกทิ้ง — เขียนแบบนี้เพื่อให้กติกาอยู่ที่เดียวจริง ๆ
      qrPayload: null,
      layout: boot.layout,
      channel: s.channel,
      // D224 Q6 — บิลที่มีใบเต็มรูปปกติ: ใบอย่างย่อที่พิมพ์ซ้ำมีตรา "ถูกแทนด้วย…"
      replacedBy: taxInvoices.find((i) => i.saleNo === s.sale_no && i.status === "ปกติ")?.taxNo ?? null,
    });
    const { receiptHtml, openPrint80, receiptCss } = await import("@/lib/bar/print80");
    if (
      !openPrint80(receiptHtml(doc, null), doc.title, receiptCss(doc.layout.paper, doc.layout.fontLarge), {
        docNo: doc.docNo,
        paper: doc.layout.paper,
      })
    ) {
      if (phone && !printBlocked) setPrintBlocked({ sale: s, receipt: wantReceipt });
      else setMsg({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาต pop-up ให้เว็บนี้ก่อน" });
    }
  }

  /** บรรทัดรองของการ์ดบิล: วันขาย · ช่องทาง · ลูกค้า · วิธีรับเงิน */
  const saleSubText = (s: SaleRow, withDay = true) =>
    [
      withDay && s.business_date && df.date(s.business_date), s.channel,
      customerLabel(boot.customers.find((c) => c.customerId === s.customer_id)), s.method,
      s.rcpt_no && `ใบเสร็จ ${s.rcpt_no}`,
    ].filter(Boolean).join(" · ");

  /** ข้อเท็จจริง + ปุ่มของบิลหนึ่งใบ — ใช้ทั้งแถวตาราง (จอคอม) และการ์ด/แผ่นรายละเอียด (มือถือ · D244) */
  function saleView(s: SaleRow) {
    const mine = lines.filter((l) => l.sale_no === s.sale_no);
    const canEditLines = s.status === "ปกติ" && !s.rcpt_no;
    // D224 — ใบเต็มรูปของบิลนี้ (ใหม่สุดก่อน) · ใบปกติมีได้ใบเดียว
    const invs = taxInvoices.filter((i) => i.saleNo === s.sale_no).reverse();
    const liveInv = invs.find((i) => i.status === "ปกติ") ?? null;
    const dayPosted = Boolean(s.business_date && posted.has(s.business_date));
    const issueWhy = issueBlockReason({
      isVat: Boolean(boot.seller?.isVat),
      sellerMissing: sellerMissingFields(boot.seller),
      fmtDate: df.date,
      status: s.status,
      dayPosted,
      hasLive: Boolean(liveInv),
      canWrite: boot.canWrite,
      businessDate: s.business_date,
      grandTotal: Number(s.grand_total),
    });
    // D228 — ใบลดหนี้ปกติของใบนี้ล็อกการยกเลิก/เปลี่ยนใบ · วันลงแล้วชี้ทางไปใบลดหนี้/เปลี่ยนใบ (ไม่ใช่ถอนเสมอไป)
    const today = bangkokDate();
    const liveCns = liveInv ? liveCnNos(creditNotes, liveInv.taxNo) : [];
    const voidWhy = barVoidInvoiceReason({
      canConfig: boot.canConfig, dayPosted, businessDate: s.business_date, today,
      filedMonths: filedMonths ?? null, liveCnNos: liveCns, fmtDate: df.date,
    });
    const cnLeft = liveInv
      ? Math.round((liveInv.gross - creditNotes.filter((c) => c.taxNo === liveInv.taxNo && c.status === "ปกติ").reduce((t, c) => t + c.total, 0)) * 100) / 100
      : 0;
    const cnWhy = liveInv
      ? cnIssueBlockReason({
          canConfig: boot.canConfig, dayPosted, issueDate: liveInv.issueDate, remainingGross: cnLeft,
          isVat: Boolean(boot.seller?.isVat), fmtDate: df.date,
        })
      : null;
    const replaceWhy = liveInv
      ? replaceBlockReason({ canConfig: boot.canConfig, dayPosted, liveCnNos: liveCns, issueDate: liveInv.issueDate, fmtDate: df.date })
      : null;
    const saleCns = creditNotes.filter((c) => c.saleNo === s.sale_no);
    const badge = cnBadgeText(creditNotes, s.sale_no, fmt);
    // D231 — ตัดสินตามสาเหตุจริง (ใบลดหนี้ / เดือนยื่นแล้ว / ลงบัญชีแล้ว / มีใบเต็มรูป)
    const lockWhy = liveInv && s.status === "ปกติ"
      ? saleLockText({
          taxNo: liveInv.taxNo, liveCnNos: liveCns, dayPosted, businessDate: s.business_date,
          filedMonths: filedMonths ?? null, fmtDate: df.date, fmtMonth: df.month,
        })
      : null;
    const does: Record<SaleActionKey, { icon: React.ReactNode; onClick: () => void }> = {
      reprint: { icon: <IconPrint size={16} />, onClick: () => void reprint(s, false) },
      taxInvoice: { icon: <IconDoc size={16} />, onClick: () => setIssuing(s) },
      receipt: { icon: <IconDoc size={16} />, onClick: () => void issueReceipt(s) },
      edit: { icon: <IconEdit size={16} />, onClick: () => setEditing(s) },
      void: { icon: <IconTrash size={16} />, onClick: () => void voidSale(s) },
    };
    // ★ ปุ่ม + สิทธิ์ตัดสินที่ lib/bar/rowActions — รายละเอียดบิล · ปัด · ⋮ ลิสต์เดียวกัน
    const acts = saleRowActions(
      { status: s.status, rcptNo: s.rcpt_no },
      { canWrite: boot.canWrite, canConfig: boot.canConfig, hasLiveInvoice: Boolean(liveInv), issueWhy, lockWhy },
    ).map((a) => ({ ...a, ...does[a.key] }));
    return { mine, canEditLines, invs, liveInv, issueWhy, voidWhy, cnWhy, replaceWhy, saleCns, badge, lockWhy, acts };
  }

  async function issueReceipt(s: SaleRow) {
    const r = await run(() => issueReceiptAction(entityId, s.sale_no), "ออกใบเสร็จแล้ว");
    if (r) await reprint({ ...s, rcpt_no: (r.data as { rcpt_no?: string })?.rcpt_no ?? null }, true);
  }
  async function voidSale(s: SaleRow) {
    const ok = await ask({
      title: `ยกเลิกบิล ${s.sale_no} ทั้งใบ?`,
      detail: "สต็อกจะถูกคืนกลับทุกรายการ · บิลถูกทำเครื่องหมายว่ายกเลิก ไม่ได้ลบทิ้ง",
      confirmText: "ยกเลิกทั้งบิล",
      cancelText: "กลับ",
      danger: true,
    });
    if (ok) await run(() => voidSaleAction(entityId, s.sale_no), "ยกเลิกบิลแล้ว");
  }

  /** รายละเอียดบิล — แถวกางของตาราง (จอคอม) และแผ่นรายละเอียด (มือถือ) */
  function saleDetail(s: SaleRow, v: ReturnType<typeof saleView>) {
    const { mine, canEditLines, invs, issueWhy, voidWhy, cnWhy, replaceWhy, saleCns, lockWhy, acts } = v;
    return (
      <>
        {mine.map((l) => (
          <div key={l.line_no} className="flex items-center gap-2 py-0.5 text-sm">
            <span className="w-8 text-muted">{l.qty}×</span>
            <span className={`flex-1 ${l.voided_at ? "text-faint line-through" : "text-ink"}`}>
              {l.menu_name}
              {l.is_comp && <span className="ml-1 text-xs text-muted">(แถม)</span>}
            </span>
            <span className="text-ink">{l.is_comp ? "—" : fmt(Number(l.amount))}</span>
            {!l.voided_at && boot.canWrite && (
              <TextBtn tone="inherit"
                type="button"
                disabled={busy || !canEditLines}
                onClick={async () => {
                  // 🪤 D136 — เดิมกดครั้งเดียวยกเลิกทันที (บิลปิดแล้ว · ยอดขายลด · คืนสต็อก) โดยไม่ถาม
                  //    ปุ่มเป็นลิงก์ตัวเล็กติดชื่อเมนู กดพลาดง่าย และกู้กลับไม่ได้
                  const ok = await ask(voidLineConfirm({
                    qty: Number(l.qty), name: l.menu_name, saleLabel: s.sale_no, isComp: l.is_comp, amountText: fmt(Number(l.amount)), closed: true,
                  }));
                  if (ok) void run(() => voidLineAction(entityId, { saleNo: s.sale_no, lineNo: l.line_no }), "ยกเลิกรายการแล้ว");
                }}
                className="text-xs text-crit underline disabled:opacity-40"
              >
                ยกเลิกรายการ
              </TextBtn>
            )}
          </div>
        ))}

        {/* 🚨 ทุกครั้งที่ปิดปุ่ม ต้องบอกว่าผู้ใช้ต้องกดอะไรแทน (D88) */}
        {s.status === "ปกติ" && s.rcpt_no && (
          <p className="mt-2 text-xs text-warn">
            ออกใบเสร็จเลขที่ <b>{s.rcpt_no}</b> ไปแล้ว — แก้รายการไม่ได้เพราะใบอยู่ในมือลูกค้า ·
            ถ้าผิดจริงต้อง <b>ยกเลิกทั้งบิล</b> แล้วเปิดใหม่
          </p>
        )}

        {s.status !== "ปกติ" && boot.canWrite && mine.some((l) => !l.voided_at) && (
          <p className="mt-2 text-xs text-muted">ยกเลิกทีละรายการไม่ได้ — บิลนี้ยังไม่ปิด หรือถูกยกเลิกไปแล้ว</p>
        )}

        {/* ── D224 ใบกำกับภาษีเต็มรูป ── */}
        {invs.map((inv) => (
          <div key={inv.taxNo} className="mt-3 flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm">
            <span className={inv.status === "ยกเลิก" ? "text-faint line-through" : "text-ink"}>
              ใบกำกับภาษีเต็มรูป <b>{inv.taxNo}</b> · {inv.buyer.name}
            </span>
            {inv.status === "ยกเลิก" && <Badge tone="crit">ยกเลิก</Badge>}
            <span className="ml-auto flex flex-wrap gap-2">
              <Button tone="secondary" size="sm" type="button" disabled={busy} onClick={() => printTaxA4(s, inv)}>
                ใบกำกับภาษี (A4)
              </Button>
              <Button tone="secondary" size="sm" type="button" disabled={busy} onClick={() => void printTax80(s, inv)}>
                80 มม.
              </Button>
              {inv.status === "ปกติ" && (
                <Button tone="danger" size="sm" type="button" disabled={busy || Boolean(voidWhy)} onClick={() => setVoidingTax(inv.taxNo)}>
                  ยกเลิกใบ
                </Button>
              )}
            </span>
            {inv.status === "ปกติ" && voidWhy && <p className="w-full text-xs text-muted">ยกเลิกใบไม่ได้: {voidWhy}</p>}
            {inv.status === "ยกเลิก" && inv.voidReason && <p className="w-full text-xs text-faint">เหตุผล: {inv.voidReason}</p>}
            {/* ── D228 ใบลดหนี้ · เปลี่ยนใบ (เฉพาะใบปกติของบิลที่ไม่ยกเลิก) ── */}
            {inv.status === "ปกติ" && s.status === "ปกติ" && (
              <div className="flex w-full flex-wrap gap-2">
                <Button tone="secondary" size="sm" type="button" disabled={busy || Boolean(cnWhy)} onClick={() => setCrediting({ sale: s, inv })}>
                  ออกใบลดหนี้
                </Button>
                <Button tone="secondary" size="sm" type="button" disabled={busy || Boolean(replaceWhy)} onClick={() => setReplacing({ sale: s, inv })}>
                  เปลี่ยนใบกำกับ (ผู้ซื้อผิด)
                </Button>
              </div>
            )}
            {inv.status === "ปกติ" && s.status === "ปกติ" && cnWhy && <p className="w-full text-xs text-muted">ออกใบลดหนี้ไม่ได้: {cnWhy}</p>}
            {inv.status === "ปกติ" && s.status === "ปกติ" && replaceWhy && replaceWhy !== cnWhy && (
              <p className="w-full text-xs text-muted">เปลี่ยนใบไม่ได้: {replaceWhy}</p>
            )}
            {saleCns.filter((c) => c.taxNo === inv.taxNo).map((cn) => {
              const cnVoidWhy = cn.status === "ปกติ"
                ? cnVoidBlockReason({
                    canConfig: boot.canConfig, cnDate: cn.cnDate, filedMonths: filedMonths ?? null, fmtMonth: df.month,
                    // D231 — ยกเลิกได้เฉพาะใบล่าสุดของใบกำกับ (ฝาแฝด fn_bar_void_credit_note 0136)
                    laterLiveCnNos: laterLiveCnNos(creditNotes, cn),
                  })
                : null;
              return (
                <div key={cn.cnNo} className="flex w-full flex-wrap items-center gap-2 border-t border-line pt-2">
                  <span className={cn.status === "ยกเลิก" ? "text-faint line-through" : "text-ink"}>
                    ใบลดหนี้ <b>{cn.cnNo}</b> · {df.date(cn.cnDate)} · −{fmt(cn.total)}
                  </span>
                  {cn.status === "ยกเลิก" && <Badge tone="crit">ยกเลิก</Badge>}
                  <span className="ml-auto flex flex-wrap gap-2">
                    <Button tone="secondary" size="sm" type="button" disabled={busy} onClick={() => printCnA4(s, cn)}>
                      ใบลดหนี้ (A4)
                    </Button>
                    {cn.status === "ปกติ" && (
                      <Button tone="danger" size="sm" type="button" disabled={busy || Boolean(cnVoidWhy)} onClick={() => setVoidingCn(cn)}>
                        ยกเลิกใบลดหนี้
                      </Button>
                    )}
                  </span>
                  {cnVoidWhy && <p className="w-full text-xs text-muted">{cnVoidWhy}</p>}
                  {cn.status === "ยกเลิก" && cn.voidReason && <p className="w-full text-xs text-faint">เหตุผล: {cn.voidReason}</p>}
                </div>
              );
            })}
          </div>
        ))}
        {lockWhy && <p className="mt-2 text-xs text-warn">{lockWhy}</p>}

        <div className="mt-3 flex flex-wrap gap-2">
          {acts.map((a) => (
            <Button key={a.key} tone={a.tone ?? "secondary"} type="button" disabled={busy || Boolean(a.reason)} onClick={a.onClick}>
              {a.label}
            </Button>
          ))}
        </div>
        {/* เหตุผลของปุ่มเทาอยู่บนจอ ไม่ใช่ใน title (D83) · ปุ่มออกใบเต็มรูปซ่อนแค่ตอนมีใบอยู่แล้ว (ปุ่มยกเลิกใบอยู่ข้างบน · D224) */}
        {acts.some((a) => a.key === "taxInvoice" && a.reason) && (
          <p className="mt-2 text-xs text-muted">ออกใบกำกับภาษีเต็มรูปไม่ได้: {issueWhy}</p>
        )}
        {acts.some((a) => a.reason === BAR_MANAGER_ONLY) && <p className="mt-2 text-xs text-muted">{BAR_MANAGER_ONLY}</p>}
      </>
    );
  }

  /** การ์ดบิลหนึ่งใบบนมือถือ (วันขายอยู่ที่หัววันแล้ว) */
  function saleCard(s: SaleRow, first: boolean) {
    const v = saleView(s);
    return (
      <ListCard
        key={s.sale_no}
        flat
        hint={first}
        title={s.tab_name || s.sale_no}
        amount={fmt(Number(s.grand_total))}
        sub={<>{s.tab_name && <>{s.sale_no}<br /></>}{saleSubText(s, false)}</>}
        meta={s.status === "ปกติ" ? undefined : <Badge tone={s.status === "ยกเลิก" ? "crit" : "warn"}>{s.status}</Badge>}
        faded={s.status === "ยกเลิก"}
        onOpen={() => setOpen(s.sale_no)}
        openLabel={`ดูบิล ${s.sale_no}`}
        menuTitle={`บิล ${s.tab_name || s.sale_no}`}
        actions={v.acts.map((a) => ({ ...a, disabled: busy }))}
        swipe={saleSwipeKeys(v.acts)}
        lead={SALE_LEAD}
      >
        {(v.liveInv || v.badge) && (
          <span className="flex flex-wrap gap-1">
            {v.liveInv && <Badge tone="ok">เต็มรูป {v.liveInv.taxNo}</Badge>}
            {v.badge && <Badge tone="warn">{v.badge}</Badge>}
          </span>
        )}
      </ListCard>
    );
  }

  if (!boot.entityId) return null;

  const viewed = phone && active ? sales.find((s) => s.sale_no === open) : undefined;

  return (
    <div className="space-y-4">
      {/* D244 — มือถือ: แตะการ์ด = แผ่นรายละเอียด · ต้องมาก่อนป๊อปอัพอื่นใน DOM (กดปุ่มในแผ่นแล้วป๊อปอัพถัดไปต้องซ้อนทับ ไม่จมข้างล่าง) */}
      {viewed && (
        <Modal title={viewed.tab_name ? `${viewed.tab_name} · ${viewed.sale_no}` : viewed.sale_no} size="lg" onClose={() => setOpen(null)}>
          <div className="mb-3 flex items-start justify-between gap-3 border-b border-line-soft pb-3 text-sm text-muted">
            <span className="min-w-0 break-words">{saleSubText(viewed)}</span>
            <b className="tnum shrink-0 text-base text-ink">{fmt(Number(viewed.grand_total))}</b>
          </div>
          {saleDetail(viewed, saleView(viewed))}
        </Modal>
      )}
      {confirmNode}
      {printBlocked && (
        <Modal
          title={`พิมพ์บิล ${printBlocked.sale.tab_name || printBlocked.sale.sale_no}`}
          onClose={() => setPrintBlocked(null)}
          footer={
            <Button
              tone="primary"
              className="min-h-[48px] w-full text-base"
              onClick={() => { const p = printBlocked; setPrintBlocked(null); void reprint(p.sale, p.receipt); }}
            >
              <IconPrint size={18} /> เปิดหน้าต่างพิมพ์
            </Button>
          }
        >
          <p className="text-sm text-muted">เบราว์เซอร์ขอให้แตะยืนยันก่อนเปิดหน้าต่างใหม่</p>
        </Modal>
      )}
      {issuing && (
        <TaxInvoiceDialog
          entityId={entityId}
          sale={{
            saleNo: issuing.sale_no,
            label: issuing.tab_name || issuing.sale_no,
            businessDate: issuing.business_date,
            grandTotal: Number(issuing.grand_total),
          }}
          customer={boot.customers.find((c) => c.customerId === issuing.customer_id) ?? null}
          onClose={() => setIssuing(null)}
          onIssued={async () => {
            await Promise.all([search(limit), onReload()]);
          }}
          onPrintA4={(rec) => printTaxA4(issuing, rec)}
          onPrint80={(rec) => void printTax80(issuing, rec)}
        />
      )}
      {crediting && (
        <CreditNoteDialog
          entityId={entityId}
          inv={crediting.inv}
          sale={{ label: crediting.sale.tab_name || crediting.sale.sale_no, grandTotal: Number(crediting.sale.grand_total) }}
          lines={cnLinesOf(crediting.sale)}
          creditNotes={creditNotes}
          bankAccounts={boot.bankAccounts}
          defaultAccount={defaultRefundAccount(crediting.sale.method, boot.settings.revenueAccount, boot.settings.cashAccount || null)}
          filedMonths={filedMonths}
          onClose={() => setCrediting(null)}
          onIssued={async () => {
            await Promise.all([search(limit), onReload()]);
          }}
          onPrintA4={(cn) => printCnA4(crediting.sale, cn)}
        />
      )}
      {replacing && (
        <ReplaceTaxInvoiceDialog
          entityId={entityId}
          inv={replacing.inv}
          hasBarCustomer={Boolean(replacing.sale.customer_id)}
          filedMonths={filedMonths}
          onClose={() => setReplacing(null)}
          onReplaced={async () => {
            await Promise.all([search(limit), onReload()]);
          }}
          onPrintA4={(rec) => printTaxA4(replacing.sale, rec)}
        />
      )}
      {voidingCn && (
        <VoidCreditNoteModal
          cn={voidingCn}
          busy={busy}
          onClose={() => setVoidingCn(null)}
          onConfirm={async (reason) => {
            const r = await run(() => voidCreditNoteAction(entityId, { cnNo: voidingCn.cnNo, reason }), `ยกเลิกใบลดหนี้ ${voidingCn.cnNo} แล้ว`);
            if (r) setVoidingCn(null);
          }}
        />
      )}
      {voidingTax && (
        <VoidTaxInvoiceModal
          taxNo={voidingTax}
          busy={busy}
          onClose={() => setVoidingTax(null)}
          onConfirm={async (reason) => {
            const r = await run(() => voidTaxInvoiceAction(entityId, { taxNo: voidingTax, reason }), `ยกเลิกใบกำกับภาษี ${voidingTax} แล้ว`);
            if (r) setVoidingTax(null);
          }}
        />
      )}
      {editing && (
        <EditSaleModal
          sale={editing}
          today={businessDate(new Date(), boot.settings.window)}
          posted={posted}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            const r = await run(
              () => editSaleAction(entityId, { saleNo: editing.sale_no, businessDate: v.businessDate, method: v.method }),
              "แก้บิลแล้ว",
            );
            if (r) setEditing(null);
          }}
        />
      )}

      {phone && (
        <HistoryPhone
          period={period}
          today={businessDate(new Date(), boot.settings.window)}
          yesterday={businessDate(new Date(Date.now() - 86_400_000), boot.settings.window)}
          q={q}
          onQuery={(v) => { setQ(v); if (v === "" && q !== "") void search(SALE_STEP, ""); }}
          onSearch={() => void search()}
          busy={busy}
          loaded={loaded}
          groups={groupByDay(sales, days)}
          card={saleCard}
          more={<LoadMore shown={sales.length} total={total} hasMore={total > sales.length} step={SALE_STEP} onMore={() => void search(limit + SALE_STEP)} pending={busy} unit="บิล" />}
        />
      )}
      {!phone && <Card
        title="ค้นบิล"
        help={
          <>
            กรองด้วย <b>วันขาย</b> (คิดจากรอบขายที่ตั้งไว้) ไม่ใช่เวลาเปิดบิล — บิลที่ข้ามเที่ยงคืนจึงอยู่กับคืนที่มันเกิด
          </>
        }
      >
        <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} withDay clampToToday dateLabel="วันขาย" />
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="ค้น (เลขบิล · ชื่อโต๊ะ · ช่องทาง · เลขใบเสร็จ)">
            <SearchInput
              value={q}
              // D238 — ล้างช่อง (× หรือลบจนหมด) = กลับไปแสดงทุกบิลทันที · Enter = ค้น
              onChange={(v) => { setQ(v); if (v === "" && q !== "") void search(SALE_STEP, ""); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
              enterKeyHint="search"
            />
          </Field>
          <Button
            type="button"
            disabled={busy || !!period.error}
            onClick={() => search()}
            tone="primary"
          >
            ค้น
          </Button>
        </div>
        <p className="mt-1 text-xs text-faint">
          {/* 🚨 บิลที่ยังเปิดอยู่ **ยังไม่มีวันขาย** (เซ็ตตอนปิดบิล) จึงไม่มีวันโผล่ในลิสต์นี้
              ไม่บอกไว้ = ผู้ใช้จะสรุปว่าบิลหาย แล้วไปเปิดใหม่จนได้บิลซ้ำ (ตระกูล D86 ข้อ 2) */}
          บิลที่ <b>ยังเปิดอยู่</b> จะยังไม่มีวันขาย จึงไม่อยู่ในลิสต์นี้ — ดูได้ที่แท็บ <b>ขาย</b>
        </p>
      </Card>}

      {!phone && <Card title={total > sales.length ? `บิล ${total.toLocaleString("en-US")} ใบ · แสดง ${sales.length} ใบล่าสุด` : `บิล ${sales.length} ใบ`}>
        {total > sales.length && <p className="mb-2 text-xs text-warn">แสดง {sales.length} ใบล่าสุดจากทั้งหมด {total.toLocaleString("en-US")} ใบ — ดูต่อได้ที่ปุ่ม &quot;โหลดเพิ่ม&quot; ท้ายตาราง หรือพิมพ์ค้น</p>}
        {loaded && sales.length === 0 && <Empty>— ไม่พบบิลในช่วงนี้ —</Empty>}
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>เลขที่</th>
                <th>วันขาย</th>
                <th>โต๊ะ/ช่องทาง</th>
                <th>ลูกค้า</th>
                <th>รับเงิน</th>
                <th className="text-right">ยอดสุทธิ</th>
                <th>สถานะ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => {
                const v = saleView(s);
                const { liveInv, badge } = v;
                return (
                  // 🐛 D96 — เดิม map คืน <> ซึ่ง **ใส่ key ไม่ได้** → React ฟ้อง
                  //    "unique key prop" ทุกครั้งที่เปิดแท็บนี้ · key ที่ใส่ไว้อยู่ที่ลูก ไม่ใช่ตัวนอกสุด
                  //    (อาการเดียวกับที่ D81 เจอ — คีย์ซ้ำ/หายทำให้ React reuse แถวผิดตัวได้)
                  <Fragment key={s.sale_no}>
                    <tr>
                      <td className="font-medium text-ink">{s.sale_no}</td>
                      <td className="text-sm">{s.business_date ? df.date(s.business_date) : "—"}</td>
                      <td className="text-sm">
                        {s.tab_name || "—"}
                        <div className="text-xs text-faint">{s.channel}</div>
                      </td>
                      {/* 🔴 เดิมไม่มีคอลัมน์นี้เลย ทั้งที่บิลเก็บ customer_id ไว้ครบ
                          ⇒ ย้อนดูว่า "คืนนั้นลูกค้าคนนี้กินอะไร" จากแท็บนี้ไม่ได้
                          ★ ลูกค้าที่ถูกลบไปแล้ว (PDPA) จะหาไม่เจอ → ขึ้น "—" ตามจริง */}
                      <td className="text-sm">
                        {customerLabel(boot.customers.find((c) => c.customerId === s.customer_id)) || "—"}
                      </td>
                      <td className="text-sm">{s.method ?? "—"}</td>
                      <td className="text-right">{fmt(Number(s.grand_total))}</td>
                      <td>
                        <Badge tone={s.status === "ยกเลิก" ? "crit" : s.status === "เปิดอยู่" ? "warn" : "neutral"}>
                          {s.status}
                        </Badge>
                        {s.rcpt_no && <div className="text-xs text-muted">ใบเสร็จ {s.rcpt_no}</div>}
                        {liveInv && (
                          <div className="mt-0.5">
                            <Badge tone="ok">เต็มรูป {liveInv.taxNo}</Badge>
                          </div>
                        )}
                        {badge && (
                          <div className="mt-0.5">
                            <Badge tone="warn">{badge}</Badge>
                          </div>
                        )}
                      </td>
                      <td className="text-right text-xs">
                        <TextBtn tone="inherit" type="button" onClick={() => setOpen(open === s.sale_no ? null : s.sale_no)} className="text-muted underline">
                          รายการ
                        </TextBtn>
                      </td>
                    </tr>
                    {open === s.sale_no && (
                      <tr>
                        <td colSpan={8}>
                          {/* D228 — จอแคบ: กล่องรายละเอียดอยู่ในกรอบเลื่อนแนวนอนของตาราง (กว้าง ~580px) ⇒ ประโยคเหตุผลโดนตัดขวา · ตรึงซ้าย + กว้างไม่เกินจอ */}
                          <div className="sticky left-0 max-w-[calc(100vw-4.5rem)] rounded-lg bg-raised p-3">
                            {saleDetail(s, v)}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <LoadMore shown={sales.length} total={total} hasMore={total > sales.length} step={SALE_STEP} onMore={() => void search(limit + SALE_STEP)} pending={busy} unit="บิล" />
      </Card>}
    </div>
  );
}

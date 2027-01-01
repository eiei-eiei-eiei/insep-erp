"use client";

/**
 * สมองของหน้าขายหน้าร้าน (D251) — ย้ายออกจาก PosTab ทั้งก้อน: บิล · ลูกค้า · ยอด · ขาย · พิมพ์
 * จอคอม (`PosTab`) กับมือถือ (`PosPhone`) ใช้ตัวนี้ตัวเดียว ⇒ ส่งไปบันทึกชุดเดียวกันเสมอ
 */
import { useMemo, useState } from "react";
import type { SalesBoot, CustomerRow, MenuRow, OrderItem } from "./types";
import { fmt, useSaver } from "./ui";
import { posTotals, stockShortages, mergeCart, POS_METHODS } from "@/lib/sales/pos";
import { posSaleAction, savePosWalkinContactAction, getSalesBootstrapAction } from "../actions";
import { printSalesDocs, openPrintWindow } from "./print";
import { can, toRole } from "@/lib/shared/roles";
import { todayISO, useConfirm } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { manualNoError, saleDateError, saleDateNote } from "@/lib/sales/backdate";

export const METHODS: string[] = [...POS_METHODS];

export type PosSale = ReturnType<typeof usePosSale>;

export function usePosSale({ boot, onSold }: { boot: SalesBoot; onSold?: () => void }) {
  // ★ ชื่อ df ไม่ใช่ d — ในไฟล์นี้มี `const d = r.data` ในฟังก์ชันขายอยู่แล้ว (กันชื่อบังกัน)
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const canConfig = can(toRole(boot.role), "sales.config");
  const [menu, setMenu] = useState<MenuRow[]>(boot.menu);
  const [customers, setCustomers] = useState<CustomerRow[]>(boot.customers);
  const [walkinId, setWalkinId] = useState(boot.posWalkinId);

  const [custId, setCustId] = useState(boot.posWalkinId);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [discount, setDiscount] = useState(0);
  const [method, setMethod] = useState(METHODS[0]);
  // D100 เฟส 3 — ลงย้อนหลังตอนระบบล่ม (ซ่อนไว้ปริยาย · ขายปกติยังกดครั้งเดียวจบ)
  const [backOpen, setBackOpen] = useState(false);
  const [saleDate, setSaleDate] = useState(todayISO());
  const [paperNo, setPaperNo] = useState("");
  const dateErr = backOpen ? saleDateError(saleDate, todayISO()) : null;
  const paperErr = backOpen && paperNo.trim() ? manualNoError(paperNo) : null;
  const dateNote = backOpen ? saleDateNote(saleDate, todayISO(), df.date) : null;
  const [search, setSearch] = useState("");
  const { setMsg } = useSaver();
  const [busy, setBusy] = useState(false);
  const { ask, confirmNode } = useConfirm();
  /** บิลที่กดขายแล้วไม่ได้คำตอบ — อาจเข้าแล้ว ต้องถามก่อนกดซ้ำ (แบบเดียวกับขายบูธของบาร์ · D247) */
  const [unsure, setUnsure] = useState("");

  // ตะกร้ามีของ — clearBill() ล้าง items หลังขายสำเร็จ → กลับเป็น false เอง
  useUnsaved(items.length > 0, "บิลหน้าร้านที่กำลังขาย");

  const isVat = boot.isVat;
  const customer = customers.find((c) => c.id === custId) ?? null;
  /** ยังไม่เคยตั้งลูกค้าทั่วไป = กำลังตั้งค่าครั้งแรก (คนละเจตนากับ "เปลี่ยนลูกค้าเฉพาะบิลนี้") */
  const setupMode = !walkinId;

  // 🚨 ตัดสต็อกได้เฉพาะเมนูที่ผูก product_id — เมนูที่ไม่ผูกจะถูก fn_confirm_fulfillment
  //    ข้ามไปเงียบ ๆ (ขายแล้วสต็อกไม่ขยับโดยไม่มีอะไรฟ้อง) → ไม่เอามาโชว์ในหน้านี้
  //    แต่ต้องบอกว่าซ่อนไปกี่ตัวและซ่อนทำไม (D83 — ของที่หายไปต้องมีคำอธิบาย)
  const sellable = useMemo(() => menu.filter((m) => m.itemCode !== ""), [menu]);
  const hiddenCount = menu.length - sellable.length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? sellable.filter((m) => m.name.toLowerCase().includes(q)) : sellable;
  }, [sellable, search]);

  const totals = posTotals(items, discount, isVat);
  const shortages = stockShortages(items, menu);

  function addToCart(m: MenuRow) {
    setMsg(null);
    setItems((prev) => mergeCart([...prev, { name: m.name, price: m.price, qty: 1 }]));
  }
  function setQty(i: number, qty: number) {
    setItems((prev) => prev.map((x, j) => (j === i ? { ...x, qty } : x)));
  }
  /** มือถือ (D251) — จำนวนเหลือ 0 = เอาออก */
  const bump = (name: string, qty: number) => setItems((prev) => prev.flatMap((x) => (x.name !== name ? [x] : qty > 0 ? [{ ...x, qty }] : [])));
  function clearBill() {
    setItems([]);
    setDiscount(0);
    setCustId(walkinId);
  }

  const checks = [
    { label: "ลูกค้า", ok: !!customer },
    { label: "รายการสินค้า", ok: items.length > 0 },
  ];
  const ready = checks.every((c) => c.ok) && !busy && !dateErr && !paperErr;

  async function sell() {
    if (!customer || items.length === 0 || busy) return;
    // 🚨 ขายหน้าร้านไม่มีเลขให้ระบบกันซ้ำ — กดซ้ำ = สองบิล ตัดสต็อกสองรอบ ลงบัญชีสองรอบ
    const what = JSON.stringify([customer.id, items, discount]);
    if (unsure === what) {
      const again = await ask({
        title: "ครั้งก่อนไม่ได้คำตอบ — บิลนี้อาจขายไปแล้ว",
        detail: "เปิดแท็บออเดอร์ดูก่อน ถ้ามีบิลนี้แล้วให้กดยกเลิกแล้วเอารายการออก · ถ้ายังไม่มีค่อยขายอีกครั้ง",
        confirmText: "ดูแล้ว ยังไม่มี — ขายเลย",
        danger: true,
      });
      if (!again) return;
    }
    setMsg(null);
    setBusy(true);
    const snap = [...items];
    const t = totals;
    let sold = false;
    const w = openPrintWindow(); // เปิดก่อน await กัน popup blocker (มือถือ/iPad)
    try {
      const r = await posSaleAction(entityId, {
        customer: { id: customer.id, name: customer.name },
        items: snap,
        discount,
        method,
        docDate: backOpen ? saleDate : undefined,
        manualNo: backOpen && paperNo.trim() ? paperNo.trim() : undefined,
      });
      setUnsure("");
      if (!r.ok) {
        w?.close();
        setMsg({ ok: false, text: r.error ?? "ขายไม่สำเร็จ" });
        return;
      }
      sold = true;
      const d = r.data as {
        quNo: string;
        orderNo: string;
        invNo: string;
        taxNo1: string;
        rcptNo1: string;
        docDate: string;
        warning: string;
      };
      printSalesDocs(
        boot.company,
        {
          quNo: d.quNo,
          invNo: d.invNo,
          taxNo1: d.taxNo1,
          taxNo2: "",
          // D89 — กิจการไม่จด VAT ได้เลขใบเสร็จช่องนี้แทนเลขใบกำกับ
          rcptNo1: d.rcptNo1,
          rcptNo2: "",
          subTotal: t.subTotal,
          discount: t.discountEx, // เอกสารคิด subDiscount = subTotal − discount (รูปก่อน VAT)
          vatAmount: t.vatAmount,
          grandTotal: t.grandTotal,
          netPayable: t.netPayable,
          whtPercent: 0,
          whtAmount: 0,
          deposit: 0,
          outstandingBalance: 0,
          docDate1: d.docDate,
          docDate2: "",
          checkDetail1: "",
          checkDetail2: "",
          paymentMethod: method,
          customerName: customer.name,
          customerAddress: customer.address,
          customerTaxId: customer.taxId,
          customerBranch: customer.branch,
        },
        snap,
        ["tax-invoice-receipt-do"],
        w,
      );
      setPaperNo(""); // เลขบนกระดาษใช้ได้ใบเดียว · วันที่คงไว้ (ลงย้อนหลังหลายบิลของวันเดียวกัน)
      // 🚨 ตัดสต็อกไม่สำเร็จ = สำเร็จบางส่วน ห้ามขึ้นเขียว (บทเรียน D79)
      setMsg(
        d.warning
          ? { ok: true, warn: true, text: d.warning }
          : { ok: true, text: `ขายสำเร็จ — ${d.orderNo} · ฿${fmt(t.grandTotal)}` },
      );
      clearBill();
      emitDataChanged("sales");
      onSold?.();
      // ดึงสต็อกใหม่ ไม่งั้นบิลถัดไปเตือนจากตัวเลขเก่า
      try {
        setMenu((await getSalesBootstrapAction(entityId)).menu);
      } catch {
        // ขายเข้าแล้ว — ห้ามขึ้นว่าขายไม่สำเร็จ (จะถูกกดขายซ้ำ)
        setMsg({ ok: true, warn: true, text: `${d.warning || `ขายสำเร็จ — ${d.orderNo}`} · โหลดยอดสต็อกใหม่ไม่ได้ ตัวเลขคงเหลืออาจเก่า` });
      }
    } catch (e) {
      // 🚨 ไม่ได้คำตอบ ≠ ขายไม่สำเร็จ (D247/D250) — บอกให้ดูก่อนกดซ้ำ ไม่งั้นขายซ้ำสองบิล
      w?.close();
      if (!sold) setUnsure(what);
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
    } finally {
      setBusy(false);
    }
  }

  function saveWalkin(id: string) {
    savePosWalkinContactAction(entityId, id).then((r) => {
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return;
      }
      setWalkinId(id);
      setCustId(id);
      setMsg({ ok: true, text: "ตั้งลูกค้าทั่วไปแล้ว" });
    }).catch((e) => setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) }));
  }

  /** เพิ่มลูกค้าใหม่จากหน้าขาย */
  function addCustomer(c: CustomerRow) {
    setCustomers((prev) => [...prev, c]);
    setCustId(c.id);
    // ยังไม่เคยตั้งลูกค้าทั่วไป + เพิ่งสร้างคู่ค้าจากการ์ดตั้งค่า = เจตนาชัดว่าจะใช้รายนี้
    // → ตั้งให้เลย ไม่ต้องให้ไปกดปุ่มอีกทีที่เพิ่งโผล่ขึ้นมา
    if (setupMode && canConfig) saveWalkin(c.id);
  }

  return {
    isVat, canConfig, customers, customer, custId, setCustId, walkinId, setupMode, addCustomer, saveWalkin,
    items, setItems, addToCart, setQty, bump, discount, setDiscount, method, setMethod,
    backOpen, setBackOpen, saleDate, setSaleDate, paperNo, setPaperNo, dateErr, paperErr, dateNote,
    search, setSearch, sellable, hiddenCount, shown, totals, shortages, checks, ready, busy, sell, confirmNode,
  };
}

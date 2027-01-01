"use client";

/**
 * สมองของหน้าใบเสนอราคา (D251) — ย้ายออกจาก QuotationTab ทั้งก้อน: ข้อมูลในใบ · ยอด · ตรวจ · บันทึก · พิมพ์
 * จอคอม (`QuotationTab`) กับมือถือ (`QuotationPhone`) ใช้ตัวนี้ตัวเดียว ⇒ ส่งไปบันทึกชุดเดียวกันเสมอ
 */
import { useEffect, useRef, useState } from "react";
import type { SalesBoot, CustomerRow, MenuRow, OrderRow, OrderItem } from "./types";
import { useSaver } from "./ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { quotationTotals } from "@/lib/sales/calc";
import {
  saveQuotationAction,
  updateQuotationAction,
  getOrderItemsAction,
  getOrderPlanAction,
  type QuotationPayload,
} from "../actions";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { amountsVat } from "@/lib/sales/docVat";
import { defaultPlanRows, planError, planRowAmounts, planTermsLines, rowPercent, rowsFromPlan, type PlanRowInput } from "@/lib/sales/installments";
import { printQuotation, openPrintWindow } from "./print";
import { defaultRevenueCat, revenueCatHint, revenueCatOptions } from "@/lib/sales/revenueCats";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { revisionLabel } from "@/lib/sales/quotationRevision";

export type Quotation = ReturnType<typeof useQuotation>;

export function useQuotation({ boot, editOrder, onDoneEdit, onSaved }: {
  boot: SalesBoot;
  editOrder: OrderRow | null;
  onDoneEdit: () => void;
  onSaved?: (quNo: string) => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const [customers, setCustomers] = useState<CustomerRow[]>(boot.customers);
  const [selCustId, setSelCustId] = useState("");
  const [items, setItems] = useState<OrderItem[]>([]);
  const [discount, setDiscount] = useState(0);
  // D148 — ประเภทรายได้ = หมวดหมู่รายรับของบัญชี (ยังไม่ตั้ง = 4 ตัวเดิม)
  const defaultCat = defaultRevenueCat(boot.revenueCats);
  const [category, setCategory] = useState(defaultCat);
  const [isWht, setIsWht] = useState(false);
  const [whtPct, setWhtPct] = useState(3);
  // D146 — แผนงวดแทนช่องติ๊กมัดจำ (มัดจำเดิม = แผน 2 งวด · ผู้ใช้ตัดสิน)
  const [planOn, setPlanOn] = useState(false);
  const [planRows, setPlanRows] = useState<PlanRowInput[]>(() => defaultPlanRows());
  const [remarks, setRemarks] = useState("");
  const [saleName, setSaleName] = useState("");
  const { pending, run, setMsg } = useSaver();
  /** บันทึกสำเร็จ — แถบล่างอ่านเลขแดงใหม่ + หน้ามือถือปิดแผ่น */
  const saved = (quNo: string) => { emitDataChanged("sales"); onSaved?.(quNo); };

  // ตะกร้ามีของ (รวมโหมดแก้ไขใบเดิม) — reset() ล้าง items หลังบันทึก/เลิกแก้ → กลับเป็น false เอง
  useUnsaved(items.length > 0, editOrder ? `แก้ไขใบเสนอราคา ${editOrder.quNo}` : "ตะกร้าใบเสนอราคา");

  const customer = customers.find((c) => c.id === selCustId);
  const catHint = revenueCatHint(boot.revenueCats, category, boot.hasAccounting);

  // โหลดออเดอร์ที่จะแก้ไข → prefill "ทุก field" (ไม่งั้นค่าที่ไม่ถูก prefill จะทับของเดิมตอนอัปเดต)
  const editing = useRef(false);
  useEffect(() => {
    if (!editOrder) { editing.current = false; return; }
    editing.current = true;
    setMsg(null);
    setSelCustId(editOrder.customerId);
    setDiscount(editOrder.discount || 0);
    setCategory(editOrder.category || defaultCat);
    setRemarks(editOrder.remarks || "");
    setIsWht((editOrder.whtPercent || 0) > 0);
    setWhtPct(editOrder.whtPercent > 0 ? editOrder.whtPercent : 3);
    setSaleName(editOrder.saleName || "");
    // 🚨 D245 — ล้างตะกร้าก่อนโหลด: เดิมโหลดไม่ได้แล้วของในตะกร้าใบก่อนหน้ายังอยู่ กดบันทึก = ทับรายการของออเดอร์นี้
    //    ตะกร้าว่าง = ปุ่มบันทึกเทาอยู่แล้ว
    let alive = true;
    setItems([]);
    // แผนงวดเดิม → เติมกลับ · ใบเสนอราคาเก่าที่ติ๊กมัดจำไว้ (ยังไม่มีแผน) → แปลงเป็นแผน 2 งวด
    setPlanOn(editOrder.isDeposit);
    setPlanRows(defaultPlanRows(editOrder.depositPercent));
    // 🚨 D251 — รายการกับแผนงวดต้องอ่านได้ครบคู่ก่อนเติมตะกร้า (ตะกร้าว่าง = บันทึกไม่ได้)
    //    เดิมรายการมาก่อน ปุ่มบันทึกกดได้ทั้งที่แผนยังมาไม่ถึง/อ่านไม่ได้ ⇒ บันทึกแล้วแผนงวดเดิมถูกลบ
    Promise.all([getOrderItemsAction(editOrder.quNo), getOrderPlanAction(editOrder.quNo)])
      .then(([its, plan]) => {
        if (!alive) return;
        if (plan.length) {
          const net = editOrder.netPayable || editOrder.grandTotal;
          setPlanOn(true);
          setPlanRows(rowsFromPlan(plan, net, { isVat: amountsVat(editOrder, boot.isVat), whtPct: editOrder.whtPercent || 0 })); // D164 — งวดที่กรอกเป็นเงินโหลดกลับเป็นเงิน
        }
        setItems(its.map((i) => ({ ...i })));
      })
      .catch(() => { if (alive) setMsg({ ok: false, text: `โหลดรายการ/แผนงวดของ ${editOrder.quNo} ไม่สำเร็จ — ปิดแล้วเปิดแก้ใหม่` }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editOrder?.quNo]);

  // เปลี่ยนลูกค้าเอง → เติมผู้เสนอราคาประจำลูกค้า (ไม่ทับค่าที่ prefill มาจากออเดอร์ที่กำลังแก้)
  useEffect(() => {
    if (editing.current) { editing.current = false; return; }
    if (customer && !saleName) setSaleName(customer.saleName || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selCustId]);

  // 4.3 — กิจการที่ออกเอกสารไม่จด VAT → ไม่ถอด VAT และไม่โชว์บรรทัด VAT
  const isVat = boot.isVat;
  const totals = quotationTotals({ items, discount, isWhtRequired: isWht, whtPercent: whtPct, isDepositRequired: false, depositPercent: 0 }, isVat);
  // D164 — VAT/หัก ณ ที่จ่ายของใบนี้ (งวดที่กรอกเป็นเงินเก็บยอดก่อน VAT · ยอดชำระคิดใหม่เมื่อติ๊ก/แก้ WHT)
  const planCtx = { isVat, whtPct: isWht ? whtPct : 0 };
  const planErr = planOn && totals.netPayable > 0 ? planError(planRows, totals.netPayable, totals.netPayable, false, planCtx) : null;
  // D169 — เงื่อนไขการชำระที่จะพิมพ์บนใบเสนอราคา · โชว์ใต้ตารางงวดก่อนกดออกใบ
  //   ★ คิดแบบเดียวกับตอนพิมพ์ใน submit() (planRowAmounts + planTermsLines ตัวเดียวกัน)
  const termsAmts = planOn && !planErr && totals.netPayable > 0 ? planRowAmounts(totals.netPayable, planRows, totals.netPayable, planCtx) : [];
  const termsLines = termsAmts.length
    ? planTermsLines(planRows.map((r, i) => ({ seq: i + 1, label: r.label, percent: rowPercent(r, totals.netPayable, planCtx), amount: termsAmts[i] })), planCtx)
    : [];

  function addRawItem(name: string, price: number) {
    setItems((prev) => {
      const ex = prev.find((i) => i.name === name);
      if (ex) return prev.map((i) => (i.name === name ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { name, price, qty: 1 }];
    });
  }
  /** ของหมดก็ใส่ได้ — ใบเสนอราคายังไม่ตัดสต็อก · เตือนที่บรรทัดด้วย `stockShortText` (จอคอม = มือถือ · เจ้าของสั่ง 2026-12-30) */
  const addToCart = (m: MenuRow) => addRawItem(m.name, m.price);
  /** มือถือ (D251) — แก้ 1 บรรทัด · จำนวนเหลือ 0 = เอาออก */
  function setItem(i: number, p: Partial<Pick<OrderItem, "qty" | "price">>) {
    setItems((prev) => prev.flatMap((x, j) => {
      if (j !== i) return [x];
      const n = { ...x, ...p };
      return n.qty > 0 ? [n] : [];
    }));
  }

  function reset() {
    setItems([]);
    setDiscount(0);
    setRemarks("");
    setIsWht(false);
    setPlanOn(false);
    setPlanRows(defaultPlanRows());
    setSelCustId("");
    setCategory(defaultCat);
    onDoneEdit();
  }

  function submit() {
    if (!customer || items.length === 0 || !saleName.trim() || planErr) return;
    const plan = planOn ? planRows.map((r) => ({ ...r, label: r.label.trim() })) : [];
    const payload: QuotationPayload = {
      customer: { id: customer.id, name: customer.name, address: customer.address, taxId: customer.taxId, branch: customer.branch, creditTerm: customer.creditTerm },
      items,
      discount,
      isWhtRequired: isWht,
      whtPercent: whtPct,
      isDepositRequired: false, // D146 — มัดจำแบบเดิมถูกแทนด้วยแผนงวด
      depositPercent: 0,
      saleName,
      category,
      remarks,
      plan,
    };
    const snapItems = [...items];
    // เงื่อนไขงวดบนใบเสนอราคา — ยอดคิดด้วยฟังก์ชันเดียวกับที่ server บันทึก
    const amts = plan.length ? planRowAmounts(totals.netPayable, plan, totals.netPayable, planCtx) : [];
    const planTerms = planTermsLines(plan.map((r, i) => ({ seq: i + 1, label: r.label, percent: rowPercent(r, totals.netPayable, planCtx), amount: amts[i] })), planCtx);
    // D79 — แผนงวดบันทึกไม่สำเร็จ = เหลือง ไม่ใช่เขียว
    const warnIfAny = (data: unknown) => {
      const w = (data as { warning?: string } | undefined)?.warning;
      if (w) setMsg({ ok: true, warn: true, text: w });
    };
    if (editOrder) {
      run(() => updateQuotationAction(entityId, editOrder.quNo, payload), `อัปเดต ${editOrder.quNo} แล้ว (ไม่มีอะไรเปลี่ยน — ยังเป็นฉบับเดิม)`, (data) => {
        // D168 — บอกว่ากลายเป็นฉบับไหน · ไม่มีอะไรเปลี่ยน = ข้อความปริยายข้างบน
        const d = data as { warning?: string; rev?: number } | undefined;
        if (d?.warning) warnIfAny(data);
        else if (d?.rev && d.rev > editOrder.quRev) setMsg({ ok: true, text: `อัปเดต ${editOrder.quNo} แล้ว — เป็น${revisionLabel(d.rev)} พิมพ์ใบใหม่ส่งลูกค้าได้ที่หน้าจัดการออเดอร์` });
        saved(editOrder.quNo);
        reset();
      });
    } else {
      const w = openPrintWindow(); // เปิดก่อน await กัน popup blocker (มือถือ/iPad)
      run(() => saveQuotationAction(entityId, payload), "สร้างใบเสนอราคาแล้ว", (data) => {
        warnIfAny(data);
        const res = data as { qu_no: string; qu_expire: string };
        printQuotation(boot.company, {
          quNo: res.qu_no,
          dateISO: bangkokDateISO(), // D161 เฟส 3 — เดิม toLocaleDateString = `6/11/2569` (ไม่เติมศูนย์ ต่างจากใบพิมพ์ซ้ำ)
          quExp: res.qu_expire,
          customerName: customer.name,
          customerAddress: customer.address,
          customerTaxId: customer.taxId,
          customerBranch: customer.branch,
          creditTerm: customer.creditTerm,
          items: snapItems,
          subTotal: totals.subTotal,
          discount: Math.round(discount * 100) / 100,
          subDiscount: totals.subDiscount,
          vat: totals.vatAmount,
          grandTotal: totals.grandTotal,
          whtPercent: isWht ? whtPct : 0,
          whtAmount: totals.whtAmount,
          netPayable: totals.netPayable,
          remarks,
          saleName,
          planTerms,
          // D222 — QR พร้อมเพย์: แบ่งงวด = ยอดงวดที่ 1 (ตัวเดียวกับบรรทัดเงื่อนไขงวด) · ไม่แบ่ง = ยอดชำระสุทธิ
          firstInstallment: plan.length ? amts[0] : null,
        }, w);
        saved(res.qu_no);
        reset();
      });
    }
  }

  /** เพิ่มลูกค้าใหม่แล้วเลือกให้เลย */
  function addCustomer(c: CustomerRow) {
    setCustomers((prev) => [...prev, c]);
    setSelCustId(c.id);
  }
  /** ยังขาดอะไรถึงจะบันทึกได้ (ปุ่มเทา + ประโยคใต้ปุ่ม ใช้ลิสต์เดียวกัน) */
  const checks = [
    { label: "ลูกค้า", ok: !!selCustId },
    { label: "รายการในตะกร้า", ok: items.length > 0 },
    { label: "ผู้เสนอราคา", ok: !!saleName.trim() },
    { label: "แผนงวดให้ถูกต้อง", ok: !planErr },
  ];

  return {
    editOrder, customers, customer, selCustId, setSelCustId, addCustomer,
    items, setItems, addRawItem, addToCart, setItem,
    discount, setDiscount, category, setCategory, catOptions: revenueCatOptions(boot.revenueCats, category), catHint,
    isWht, setIsWht, whtPct, setWhtPct, planOn, setPlanOn, planRows, setPlanRows, planCtx, planErr, termsLines,
    remarks, setRemarks, saleName, setSaleName,
    isVat, totals, checks, pending, submit, reset,
  };
}

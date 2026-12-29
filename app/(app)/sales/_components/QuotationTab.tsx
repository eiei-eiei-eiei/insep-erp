"use client";

import { useEffect, useRef, useState } from "react";
import type { SalesBoot, CustomerRow, MenuRow, OrderRow, OrderItem } from "./types";
import { Card, Combobox, MissingHint, NumBox, Select, TextInput, useSaver, fmt } from "./ui";
import { Modal, ModalCancel, NumInput, TextArea, TextBtn } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { quotationTotals, inclFromExVat } from "@/lib/sales/calc";
import {
  saveQuotationAction,
  updateQuotationAction,
  getOrderItemsAction,
  getOrderPlanAction,
  type QuotationPayload,
} from "../actions";
import { InstallmentEditor } from "./InstallmentEditor";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { amountsVat } from "@/lib/sales/docVat";
import { defaultPlanRows, planError, planRowAmounts, planTermsLines, rowPercent, rowsFromPlan, type PlanRowInput } from "@/lib/sales/installments";
import { printQuotation, openPrintWindow } from "./print";
import { IconCart, IconPlus } from "@/lib/shared/icons";
import { AddCustomerModal } from "./CustomerFields";
import { defaultRevenueCat, revenueCatHint, revenueCatOptions } from "@/lib/sales/revenueCats";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { revisionLabel } from "@/lib/sales/quotationRevision";
import { Button } from "@/lib/shared/page";

export function QuotationTab({
  boot,
  canWrite,
  editOrder,
  onDoneEdit,
}: {
  boot: SalesBoot;
  canWrite: boolean;
  editOrder: OrderRow | null;
  onDoneEdit: () => void;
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
  const [showAddCust, setShowAddCust] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const { pending, run, setMsg } = useSaver();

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
    getOrderItemsAction(editOrder.quNo)
      .then((its) => { if (alive) setItems(its.map((i) => ({ ...i }))); })
      .catch(() => { if (alive) setMsg({ ok: false, text: `โหลดรายการของ ${editOrder.quNo} ไม่สำเร็จ — ปิดแล้วเปิดแก้ใหม่` }); });
    // แผนงวดเดิม → เติมกลับ · ใบเสนอราคาเก่าที่ติ๊กมัดจำไว้ (ยังไม่มีแผน) → แปลงเป็นแผน 2 งวด
    setPlanOn(editOrder.isDeposit);
    setPlanRows(defaultPlanRows(editOrder.depositPercent));
    getOrderPlanAction(editOrder.quNo)
      .then((plan) => {
        if (!plan.length) return;
        const net = editOrder.netPayable || editOrder.grandTotal;
        setPlanOn(true);
        setPlanRows(rowsFromPlan(plan, net, { isVat: amountsVat(editOrder, boot.isVat), whtPct: editOrder.whtPercent || 0 })); // D164 — งวดที่กรอกเป็นเงินโหลดกลับเป็นเงิน
      })
      .catch(() => setMsg({ ok: false, text: `โหลดแผนงวดของ ${editOrder.quNo} ไม่สำเร็จ — ปิดแล้วเปิดแก้ใหม่` }));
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
  function addToCart(m: MenuRow) {
    if (m.stockQty === 0) return;
    addRawItem(m.name, m.price);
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
        reset();
      });
    }
  }

  const cartRef = useRef<HTMLDivElement>(null);

  if (!canWrite) return <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">ไม่มีสิทธิ์สร้างใบเสนอราคา</div>;

  return (
    <div className={`grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:pb-0 ${items.length > 0 ? "pb-16" : ""}`}>
      {/* ซ้าย: ลูกค้า + เมนู */}
      <div className="space-y-4">
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold text-ink">เลือกลูกค้า</h2>
            <Button tone="secondary" size="sm" onClick={() => setShowAddCust(true)}><IconPlus size={15} className="mr-1 inline align-[-2px]" />เพิ่มลูกค้าใหม่
            </Button>
          </div>
          <Combobox
            value={selCustId}
            onChange={setSelCustId}
            placeholder="พิมพ์ชื่อ/รหัสลูกค้าเพื่อค้นหา…"
            options={customers.map((c) => ({ value: c.id, label: `${c.id} | ${c.name}` }))}
          />
          {customer && (
            <div className="mt-2 text-xs text-muted">
              Tax ID: {customer.taxId || "-"} · เครดิต {customer.creditTerm} วัน {customer.isExport && <span className="text-warn">· ส่งออก</span>}
            </div>
          )}
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-ink">รายการสินค้า{isVat ? " (ราคารวม VAT)" : ""}</h2>
            <Button
              onClick={() => setShowCustom(true)}
              disabled={!selCustId}
              tone="primary" size="sm"
            ><IconPlus size={15} className="mr-1 inline align-[-2px]" />สินค้านอกระบบ/สั่งทำ
            </Button>
          </div>
          {!selCustId ? (
            <div className="py-8 text-center text-sm text-faint">เลือกลูกค้าก่อนเพื่อเริ่มจัดออเดอร์</div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {boot.menu.map((m) => (
                <button
                  key={m.name}
                  onClick={() => addToCart(m)}
                  disabled={m.stockQty === 0}
                  className={`flex h-24 flex-col justify-between rounded-lg border p-3 text-left transition ${m.stockQty === 0 ? "cursor-not-allowed border-line bg-raised opacity-60" : "border-line bg-card hover:border-brand hover:shadow"}`}
                >
                  <div className="line-clamp-2 text-xs font-medium text-ink">{m.name}</div>
                  <div className="flex items-end justify-between">
                    <span className="text-sm font-bold text-warn">฿{fmt(m.price)}</span>
                    {m.stockQty !== null && (
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${m.stockQty === 0 ? "bg-crit-bg text-crit" : m.stockQty <= 5 ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok"}`}>
                        {m.stockQty === 0 ? "หมด" : m.stockQty}
                        
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* ขวา: ตะกร้า + สรุป */}
      <div ref={cartRef} className="scroll-mt-4">
      <Card className="h-fit">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold text-warn">ออเดอร์ (B2B)</h2>
          {editOrder && <span className="rounded bg-warn-bg px-2 py-0.5 text-xs text-warn">แก้ไข {editOrder.quNo}</span>}
        </div>
        <div className="mb-3 max-h-56 overflow-y-auto">
          {items.length === 0 ? (
            <div className="py-6 text-center text-sm text-faint">ยังไม่มีรายการ</div>
          ) : (
            items.map((it, i) => (
              <div key={i} className="flex items-center gap-2 border-b py-2 text-sm">
                <div className="flex-1">
                  <div className="whitespace-pre-wrap font-medium text-ink">{it.name}</div>
                  <div className="text-xs text-faint">฿{fmt(it.price)} / หน่วย</div>
                </div>
                <input
                  type="number"
                  min={1}
                  value={it.qty}
                  onChange={(e) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) || 0 } : x)))}
                  className="w-14 rounded border bg-raised p-1 text-center text-sm font-bold outline-none pointer-coarse:min-h-[44px]"
                />
                <div className="w-20 text-right text-sm font-semibold">฿{fmt(it.price * it.qty)}</div>
                <TextBtn onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))} tone="crit">
                  ✕
                </TextBtn>
              </div>
            ))
          )}
        </div>

        <div className="space-y-2 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-muted">ประเภทรายได้ (สำหรับบัญชี)</span>
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {revenueCatOptions(boot.revenueCats, category).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
            {catHint && <span className="mt-1 block text-[11px] text-faint">{catHint}</span>}
          </label>

          {/* D146 — แบ่งชำระเป็นงวด (แทน "กำหนดเงื่อนไขมัดจำ" · มัดจำ = แผน 2 งวดที่เปิดมาให้) */}
          <label className="flex items-center gap-2 border-t pt-2 text-sm font-bold text-muted">
            <input type="checkbox" checked={planOn} onChange={(e) => setPlanOn(e.target.checked)} /> แบ่งชำระเป็นงวด (มัดจำ / หลายงวด)
          </label>
          {planOn && (
            <div className="rounded border border-warn-line bg-warn-bg p-2">
              <InstallmentEditor rows={planRows} onChange={setPlanRows} net={totals.netPayable} remain={totals.netPayable} ctx={planCtx} />
              <p className="mt-1 text-[11px] text-faint">กรอกได้ทั้ง % หรือจำนวนเงิน · % คิดจากยอดชำระสุทธิ{isWht ? " (หลังหัก ณ ที่จ่าย)" : ""} · ปรับงวดทีหลังได้ที่หน้าจัดการออเดอร์</p>
              {termsLines.length > 0 && (
                <div className="mt-2 rounded border border-line bg-raised p-2 text-[11px] text-muted">
                  <div className="mb-0.5 font-semibold text-ink">เงื่อนไขการชำระที่จะพิมพ์บนใบเสนอราคา</div>
                  {termsLines.map((l) => <div key={l}>{l}</div>)}
                </div>
              )}
            </div>
          )}

          <label className="flex items-center gap-2 border-t pt-2 text-sm font-bold text-muted">
            <input type="checkbox" checked={isWht} onChange={(e) => setIsWht(e.target.checked)} /> หัก ณ ที่จ่าย (WHT)
          </label>
          {isWht && (
            <div className="flex items-center gap-2 rounded border border-brand-line bg-brand-soft p-2 text-xs">
              <span>% หัก:</span>
              <div className="w-20"><NumInput min={0} max={100} value={whtPct} onChange={(e) => setWhtPct(Number(e.target.value) || 0)} /></div>
              <span className="ml-auto font-bold text-brand">- ฿{fmt(totals.whtAmount)}</span>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs text-faint">หมายเหตุ / เงื่อนไข</span>
            <TextArea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={2} />
          </label>

          <div className="flex items-center justify-between">
            <span className="text-muted">ผู้เสนอราคา</span>
            <TextInput value={saleName} onChange={(e) => setSaleName(e.target.value)} className="w-40" placeholder="ชื่อผู้ขาย" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted">ส่วนลดพิเศษ (บาท{isVat ? ", รวม VAT" : ""})</span>
            <NumBox value={discount} blankZero onChange={(v) => setDiscount(v === "" ? 0 : v)} className="w-28 text-right" />
          </div>

          <div className="space-y-1 border-t pt-2 text-muted">
            <Row label={isVat ? "รวมเป็นเงิน (รวม VAT)" : "รวมเป็นเงิน"} value={totals.grandIncl} />
            {discount > 0 && <Row label={isVat ? "หักส่วนลด (รวม VAT)" : "หักส่วนลด"} value={-discount} />}
            {/* กิจการไม่จด VAT: ไม่มีอะไรให้ถอด → ไม่ render 2 บรรทัดนี้เลย (ไม่ใช่โชว์ 0.00) */}
            {isVat && <Row label="มูลค่าก่อน VAT" value={totals.subDiscount} />}
            {isVat && <Row label="VAT 7% (รวมในราคาแล้ว)" value={totals.vatAmount} />}
            <div className="flex justify-between border-t pt-1 font-bold text-ink">
              <span>ยอดรวมทั้งสิ้น</span>
              <span>฿{fmt(totals.grandTotal)}</span>
            </div>
            {isWht && (
              <>
                <Row label={`หัก ณ ที่จ่าย ${whtPct}%`} value={-totals.whtAmount} tone="blue" />
                <div className="flex justify-between border-t pt-1 text-base font-bold text-warn">
                  <span>ยอดชำระสุทธิ</span>
                  <span>฿{fmt(totals.netPayable)}</span>
                </div>
              </>
            )}
          </div>

          <button
            onClick={submit}
            disabled={pending || items.length === 0 || !selCustId || !saleName.trim() || !!planErr}
            className={`w-full rounded-lg py-3 font-bold text-on-brand transition disabled:cursor-not-allowed disabled:opacity-50 ${editOrder ? "bg-brand hover:opacity-90" : "bg-brand hover:opacity-90"}`}
          >
            {pending ? "กำลังทำงาน…" : editOrder ? "อัปเดตใบเสนอราคา" : "ออกใบเสนอราคา (A4)"}
          </button>
          <MissingHint
            checks={[
              { label: "ลูกค้า", ok: !!selCustId },
              { label: "รายการในตะกร้า", ok: items.length > 0 },
              { label: "ผู้เสนอราคา", ok: !!saleName.trim() },
              { label: "แผนงวดให้ถูกต้อง", ok: !planErr },
            ]}
          />
          {editOrder && (
            <Button tone="secondary" onClick={reset} className="w-full">
              ✕ ยกเลิกการแก้ไข
            </Button>
          )}
        </div>
      </Card>
      </div>

      {showAddCust && (
        <AddCustomerModal
          hasProduction={boot.hasProduction}
          onClose={() => setShowAddCust(false)}
          onAdded={(c) => {
            setCustomers((prev) => [...prev, c]);
            setSelCustId(c.id);
            setShowAddCust(false);
          }}
        />
      )}

      {showCustom && (
        <CustomItemModal
          onClose={() => setShowCustom(false)}
          isVat={isVat}
          onAdd={(name, price) => {
            addRawItem(name, price);
            setShowCustom(false);
          }}
        />
      )}

      {/* Mobile: แถบตะกร้าลอยล่างจอ (เพิ่มของแล้วเห็นยอด + กระโดดไปตะกร้า) */}
      {items.length > 0 && (
        <div className="fixed inset-x-0 bottom-(--tabbar) z-30 flex items-center justify-between gap-2 border-t border-line bg-card/95 px-4 py-2 shadow-lg backdrop-blur lg:hidden">
          <span className="text-sm text-muted"><IconCart size={14} className="mr-1 inline align-[-2px]" />{items.length} รายการ · <b className="text-warn">฿{fmt(totals.grandTotal)}</b></span>
          <Button onClick={() => cartRef.current?.scrollIntoView({ behavior: "smooth" })} tone="primary">ดูตะกร้า / บันทึก</Button>
        </div>
      )}
    </div>
  );
}

function CustomItemModal({ onClose, onAdd, isVat }: { onClose: () => void; onAdd: (name: string, priceIncl: number) => void; isVat: boolean }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number | "">("");
  const [vatType, setVatType] = useState<"incl" | "excl">("incl");
  const [err, setErr] = useState("");

  // แปลงเป็นราคารวม VAT ก่อนใส่ตะกร้า (ระบบทำงานแบบ inclusive)
  // ไม่จด VAT: ไม่มีตัวเลือก "ก่อน VAT" ให้เลือก → ราคาที่กรอกคือราคาที่ลูกค้าจ่าย
  const priceIncl = price === "" ? 0 : vatType === "excl" ? inclFromExVat(Number(price), isVat) : Number(price);

  function add() {
    const p = Number(price);
    if (!name.trim() || isNaN(p) || p <= 0) { setErr("กรอกรายละเอียดสินค้า + ราคาให้ถูกต้อง (มากกว่า 0)"); return; }
    onAdd(name.trim(), priceIncl);
  }

  return (
    <Modal
      title={<><IconPlus size={15} className="mr-1 inline align-[-2px]" />เพิ่มสินค้านอกระบบ / สั่งทำ</>}
      onClose={onClose}
      backdropClose={false}
      size="md"
      onSubmit={add}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button onClick={add} tone="primary">
            เพิ่มลงตะกร้า
          </Button>
        </>
      }
    >
      <div>
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block font-bold text-muted">รายละเอียดสินค้า/บริการ</span>
            <TextArea value={name} onChange={(e) => setName(e.target.value)} rows={4} placeholder="ระบุรายละเอียด (ขึ้นบรรทัดใหม่ได้)" />
          </label>
          <div>
            <span className="mb-1 block font-bold text-muted">ราคาต่อหน่วย (บาท)</span>
            <div className="flex gap-2">
              <NumBox value={price} blankZero onChange={(v) => setPrice(v)} className="flex-1" />
              {isVat && (
                <div className="w-36 shrink-0">
                  <Select value={vatType} onChange={(e) => setVatType(e.target.value as "incl" | "excl")}>
                    <option value="incl">รวม VAT แล้ว</option>
                    <option value="excl">ก่อน VAT</option>
                  </Select>
                </div>
              )}
            </div>
            {isVat && price !== "" && vatType === "excl" && <div className="mt-1 text-xs text-faint">= รวม VAT ฿{fmt(priceIncl)} (จะใส่ราคานี้ลงตะกร้า)</div>}
          </div>
          <div className="text-xs text-faint">สินค้านอกระบบไม่ตัดสต็อก (ไม่มีในเมนูขาย) — ใช้กับงานสั่งทำ/บริการ</div>
          {err && <div className="rounded-lg bg-crit-bg px-3 py-2 text-xs text-crit">{err}</div>}
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, value, tone }: { label: string; value: number; tone?: "blue" }) {
  return (
    <div className={`flex justify-between text-sm ${tone === "blue" ? "font-bold text-brand" : ""}`}>
      <span>{label}</span>
      <span>฿{fmt(value)}</span>
    </div>
  );
}

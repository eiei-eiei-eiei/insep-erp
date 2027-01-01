"use client";

/** ใบเสนอราคา — หน้าตาจอคอม · สมองอยู่ `useQuotation` (ใช้ร่วมกับมือถือ `QuotationPhone` · D251) */
import { useRef, useState } from "react";
import type { SalesBoot, OrderRow } from "./types";
import { Card, Combobox, MissingHint, NumBox, Select, TextInput, fmt } from "./ui";
import { NumInput, TextArea, TextBtn } from "@/lib/shared/ui";
import { usePhone } from "@/lib/shared/usePhone";
import { InstallmentEditor } from "./InstallmentEditor";
import { IconCart, IconPlus } from "@/lib/shared/icons";
import { AddCustomerModal } from "./CustomerFields";
import { CustomItemModal } from "./CustomItemModal";
import { QuotationPhone } from "./QuotationPhone";
import { useQuotation } from "./useQuotation";
import { stockShortText } from "@/lib/sales/shipCheck";
import { Button, SkeletonCard } from "@/lib/shared/page";

export function QuotationTab({
  boot,
  canWrite,
  editOrder,
  onDoneEdit,
  onSaved,
  active,
}: {
  boot: SalesBoot;
  canWrite: boolean;
  editOrder: OrderRow | null;
  onDoneEdit: () => void;
  /** มือถือ (D251) — บันทึกแล้วไปดูใบนั้นในหน้าออเดอร์ */
  onSaved: (quNo: string) => void;
  active: boolean;
}) {
  const phone = usePhone();
  const q = useQuotation({ boot, editOrder, onDoneEdit, onSaved: phone ? onSaved : undefined });
  const {
    customers, customer, selCustId, setSelCustId, addCustomer, items, setItems, addRawItem, addToCart,
    discount, setDiscount, category, setCategory, catOptions, catHint, isWht, setIsWht, whtPct, setWhtPct,
    planOn, setPlanOn, planRows, setPlanRows, planCtx, planErr, termsLines, remarks, setRemarks, saleName, setSaleName,
    isVat, totals, checks, pending, submit, reset,
  } = q;
  const [showAddCust, setShowAddCust] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const cartRef = useRef<HTMLDivElement>(null);

  if (!canWrite) return <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">ไม่มีสิทธิ์สร้างใบเสนอราคา</div>;

  if (phone) return <QuotationPhone q={q} boot={boot} active={active} />;

  return (
    <>
    <div className="md:hidden"><SkeletonCard rows={5} cols={2} what="ใบเสนอราคา" /></div>
    <div className="max-md:hidden">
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
                  className={`flex h-24 flex-col justify-between rounded-lg border border-line p-3 text-left transition hover:border-brand hover:shadow ${m.stockQty !== null && m.stockQty <= 0 ? "bg-raised" : "bg-card"}`}
                >
                  <div className="line-clamp-2 text-xs font-medium text-ink">{m.name}</div>
                  <div className="flex items-end justify-between">
                    <span className="text-sm font-bold text-warn">฿{fmt(m.price)}</span>
                    {m.stockQty !== null && (
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${m.stockQty <= 0 ? "bg-crit-bg text-crit" : m.stockQty <= 5 ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok"}`}>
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
            items.map((it, i) => {
              const short = stockShortText(boot.menu, it);
              return (
              <div key={i} className="flex items-center gap-2 border-b py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="whitespace-pre-wrap break-words font-medium text-ink">{it.name}</div>
                  <LinePrice name={it.name} price={it.price} onChange={(price) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, price } : x)))} />
                  {short && <div className="mt-0.5 text-xs text-warn">{short}</div>}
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
              );
            })
          )}
        </div>
        {items.length > 0 && <p className="-mt-2 mb-3 text-xs text-muted">แก้ราคาต่อหน่วยได้ — มีผลเฉพาะใบนี้ ราคาในเมนูขายไม่เปลี่ยน</p>}

        <div className="space-y-2 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-muted">ประเภทรายได้ (สำหรับบัญชี)</span>
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {catOptions.map((c) => (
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
          <MissingHint checks={checks} />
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
            addCustomer(c);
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
    </div>
    </>
  );
}

/**
 * ราคาต่อหน่วยของบรรทัดนี้ (แก้เฉพาะใบนี้ · กติกาเดียวกับแผ่น "แก้รายการ" บนมือถือ: ต้องมากกว่า 0)
 * ลบเลขทิ้งแล้วออกจากช่อง = กลับเป็นราคาก่อนแก้ — ใบไม่มีวันถูกบันทึกด้วยราคาที่พิมพ์ค้างไว้ครึ่งเดียว
 */
function LinePrice({ name, price, onChange }: { name: string; price: number; onChange: (v: number) => void }) {
  const before = useRef(price);
  const bad = useRef(false);
  return (
    <label className="mt-0.5 flex items-center gap-1 text-xs text-muted"
      onFocus={() => { before.current = price; bad.current = false; }}
      onBlur={() => { if (bad.current) onChange(before.current); }}
    >
      ฿<NumBox value={price} aria-label={`ราคาต่อหน่วย ${name}`} className="!w-24 !px-2 !py-1 text-sm"
        onChange={(v) => { bad.current = v === "" || v <= 0; if (v !== "" && v > 0) onChange(v); }} />
      / หน่วย
    </label>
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

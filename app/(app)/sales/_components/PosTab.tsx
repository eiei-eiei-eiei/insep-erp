"use client";

import { salesProductionText } from "@/lib/sales/productionText";
import { useState } from "react";
import type { SalesBoot } from "./types";
import { Card, Combobox, MissingHint, NumInput, Select, TextInput, fmt } from "./ui";
import { AddCustomerModal } from "./CustomerFields";
import { IconCart, IconPlus } from "@/lib/shared/icons";
import { todayISO, TextBtn, TOUCH_44, SearchInput } from "@/lib/shared/ui";
import { usePhone } from "@/lib/shared/usePhone";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { METHODS, usePosSale } from "./usePosSale";
import { PosPhone } from "./PosPhone";

/**
 * ขายหน้าร้าน (POS · D86) — กดครั้งเดียวได้ครบ: ออกใบกำกับ/ใบเสร็จ · ลงบัญชี · ตัดสต็อก
 *
 * ★ ภายในยังเป็นโฟลว์ B2B ตัวเดิมเป๊ะ (ใบเสนอราคา → รับเต็ม & ส่งคลัง → ยืนยันจัดส่ง)
 *   แค่รวบให้เป็นปุ่มเดียว — ออเดอร์ที่ได้จึงแก้/ยกเลิก/พิมพ์ซ้ำได้จากแท็บจัดการออเดอร์เหมือนกันหมด
 */
export function PosTab({ boot, canWrite, active }: { boot: SalesBoot; canWrite: boolean; active: boolean }) {
  const phone = usePhone();
  // ★ บิล/ยอด/การขายอยู่ `usePosSale` — จอคอมกับมือถือใช้ตัวเดียวกัน (D251)
  const p = usePosSale({ boot });
  const {
    isVat, canConfig, customers, customer, custId, setCustId, walkinId, setupMode, addCustomer, saveWalkin,
    items, setItems, addToCart, setQty, discount, setDiscount, method, setMethod,
    backOpen, setBackOpen, saleDate, setSaleDate, paperNo, setPaperNo, dateErr, paperErr, dateNote,
    search, setSearch, sellable, hiddenCount, shown, totals, shortages, checks, ready, busy, sell,
  } = p;
  const [showAdd, setShowAdd] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);

  if (!canWrite) {
    return <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">ไม่มีสิทธิ์ขายหน้าร้าน</div>;
  }

  // ★ กล่องถามต้องอยู่หลังแผ่นรับเงิน — ลำดับใน DOM ตัดสินว่าใครอยู่บน
  if (phone) return <><PosPhone p={p} boot={boot} active={active} />{active && p.confirmNode}</>;

  return (
    <>
    {p.confirmNode}
    {/* D251 — ก่อนรู้ว่าเป็นมือถือ (รอบแรกจาก server) โชว์โครงร่าง ไม่ให้จอคอมกะพริบบนมือถือ */}
    <div className="md:hidden"><SkeletonCard rows={5} cols={2} what="หน้าขาย" /></div>
    <div className="max-md:hidden">
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* ── ซ้าย: เลือกสินค้า ─────────────────────────────────────────────── */}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-ink">สินค้า{isVat ? " (ราคารวม VAT)" : ""}</h2>
          <div className="w-44">
            <SearchInput value={search} onChange={setSearch} placeholder="ค้นหาสินค้า…" />
          </div>
        </div>

        {hiddenCount > 0 && (
          <p className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
            ซ่อนเมนูไว้ {hiddenCount} รายการ เพราะยังไม่ได้ผูกรหัสสินค้า — ขายผ่านหน้านี้แล้ว
            <b> สต็อกจะไม่ถูกตัด</b> · ไปผูกได้ที่แท็บ &ldquo;จัดการข้อมูล&rdquo;
          </p>
        )}

        {shown.length === 0 ? (
          <div className="py-10 text-center text-sm text-faint">
            {sellable.length === 0
              ? "ยังไม่มีสินค้าที่ผูกรหัสไว้ — ไปเพิ่มที่แท็บ “จัดการข้อมูล”"
              : "ไม่พบสินค้าที่ค้นหา"}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {shown.map((m) => (
              <button
                key={m.name}
                onClick={() => addToCart(m)}
                className="flex h-24 flex-col justify-between rounded-lg border border-line bg-card p-3 text-left transition hover:border-brand hover:shadow"
              >
                <div className="line-clamp-2 text-xs font-medium text-ink">{m.name}</div>
                <div className="flex items-end justify-between">
                  <span className="text-sm font-bold text-warn">฿{fmt(m.price)}</span>
                  {m.stockQty !== null && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${m.stockQty <= 0 ? "bg-crit-bg text-crit" : m.stockQty <= 5 ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok"}`}
                    >
                      {m.stockQty <= 0 ? "หมด" : m.stockQty}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      {/* ── ขวา: บิลปัจจุบัน ──────────────────────────────────────────────── */}
      <Card className="h-fit">
        <div className="mb-2 flex items-center gap-2">
          <IconCart size={18} className="text-brand" />
          <h2 className="font-semibold text-ink">บิลหน้าร้าน</h2>
        </div>

        {/* ลูกค้า */}
        {!walkinId && !pickCustomer ? (
          <div className="mb-3 rounded-lg border border-warn-line bg-warn-bg p-3 text-xs text-warn">
            <b>ยังไม่ได้ตั้ง &ldquo;ลูกค้าทั่วไป&rdquo;</b> — บิลหน้าร้านต้องมีลูกค้าเสมอ เพราะชื่อ/ที่อยู่/เลขภาษี
            บนใบกำกับอ่านจากทะเบียนคู่ค้า
            <button
              onClick={() => setPickCustomer(true)}
              className={`mt-2 block w-full rounded-lg bg-brand py-1.5 font-bold text-on-brand hover:opacity-90 ${TOUCH_44}`}
            >
              เลือก/สร้างลูกค้าทั่วไป
            </button>
            {!canConfig && <p className="mt-2">ตั้งค่านี้ต้องใช้สิทธิ์หัวหน้าฝ่ายขาย</p>}
          </div>
        ) : (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-raised px-3 py-2 text-sm">
            <span className="truncate text-ink">{customer ? customer.name : "— ยังไม่ได้เลือกลูกค้า —"}</span>
            <TextBtn
              onClick={() => setPickCustomer((v) => !v)}
              tone="brand" className="shrink-0 text-xs font-medium hover:underline"
            >
              {pickCustomer ? "ปิด" : "เปลี่ยน"}
            </TextBtn>
          </div>
        )}

        {pickCustomer && (
          <div className="mb-3 space-y-2 rounded-lg border border-line p-3">
            <p className="text-xs text-faint">
              {setupMode
                ? "เลือกคู่ค้าที่จะใช้เป็น “ลูกค้าทั่วไป” ของทุกบิลหน้าร้าน — ยังไม่มีในทะเบียนให้กดเพิ่มลูกค้าใหม่ (ระบบจะตั้งให้เลย)"
                : "ลูกค้าขอใบกำกับภาษีเต็มรูป → เลือกหรือเพิ่มลูกค้ารายนั้น (ที่อยู่/เลขภาษีบนเอกสารมาจากตรงนี้)"}
            </p>
            <Combobox
              value={custId}
              onChange={setCustId}
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="ค้นหาลูกค้า…"
            />
            <div className="flex gap-2">
              <Button tone="secondary" size="sm"
                onClick={() => setShowAdd(true)}
                className="flex-1">
                <IconPlus size={14} className="mr-1 inline align-[-2px]" />
                เพิ่มลูกค้าใหม่
              </Button>
              {/* 🚨 ปุ่มนี้ต้อง **โผล่เสมอ** แล้วค่อย disable — ของเดิมซ่อนจนกว่าจะเลือกลูกค้า
                  = หายไปพอดีตอนที่ผู้ใช้กำลังหามันอยู่ (ตระกูล D83: ปุ่มที่ไม่มีต้องมีคำอธิบาย) */}
              {canConfig && (
                <button
                  onClick={() => saveWalkin(custId)}
                  disabled={!custId || custId === walkinId}
                  // 🪤 ต้องเช็ค custId ก่อน — ตอนยังไม่เลือกใครและยังไม่เคยตั้ง ทั้งคู่เป็น ""
                  //    แล้ว "" === "" เป็น true → ปุ่มบอกว่า "รายนี้เป็นลูกค้าทั่วไปอยู่แล้ว"
                  //    ทั้งที่เหตุผลจริงคือยังไม่ได้เลือกใคร (คนละเหตุผลกับที่ปุ่มถูกปิด)
                  title={custId && custId === walkinId ? "รายนี้เป็นลูกค้าทั่วไปอยู่แล้ว" : undefined}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${TOUCH_44} ${
                    setupMode
                      ? "bg-brand font-bold text-on-brand hover:opacity-90"
                      : "border border-line text-ink hover:border-brand"
                  }`}
                >
                  {setupMode ? "ใช้รายนี้เป็นลูกค้าทั่วไป" : "ตั้งเป็นลูกค้าทั่วไป"}
                </button>
              )}
            </div>
            {canConfig && <MissingHint checks={[{ label: "ลูกค้าที่จะตั้งเป็นลูกค้าทั่วไป", ok: !!custId }]} prefix="ยังไม่ได้เลือก" />}
            {canConfig && custId && custId === walkinId && <p className="mt-1 text-xs text-muted">รายนี้เป็นลูกค้าทั่วไปอยู่แล้ว</p>}
          </div>
        )}

        {/* รายการ */}
        <div className="mb-3 max-h-64 overflow-y-auto">
          {items.length === 0 ? (
            <div className="py-6 text-center text-sm text-faint">แตะสินค้าทางซ้ายเพื่อเริ่มบิล</div>
          ) : (
            items.map((it, i) => (
              <div key={it.name} className="flex items-center gap-2 border-b border-line py-2 text-sm">
                <div className="flex-1">
                  <div className="font-medium text-ink">{it.name}</div>
                  <div className="text-xs text-faint">฿{fmt(it.price)} / หน่วย</div>
                </div>
                <div className="flex items-center gap-1">
                  <TextBtn
                    onClick={() => setQty(i, Math.max(1, it.qty - 1))}
                    tone="ink"
                    className="h-7 w-7 rounded border border-line hover:border-brand"
                  >
                    −
                  </TextBtn>
                  <input
                    type="number"
                    min={1}
                    value={it.qty}
                    onChange={(e) => setQty(i, Number(e.target.value) || 0)}
                    className="w-12 rounded border border-line bg-raised p-1 text-center text-sm font-bold outline-none pointer-coarse:min-h-[44px]"
                  />
                  <TextBtn
                    onClick={() => setQty(i, it.qty + 1)}
                    tone="ink"
                    className="h-7 w-7 rounded border border-line hover:border-brand"
                  >
                    +
                  </TextBtn>
                </div>
                <div className="w-20 text-right text-sm font-semibold text-ink">฿{fmt(it.price * it.qty)}</div>
                <TextBtn onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))} tone="crit">
                  ✕
                </TextBtn>
              </div>
            ))
          )}
        </div>

        {/* 🟡 เตือนอย่างเดียว ไม่บล็อก — ของจริงอาจมีในโรงแต่ยังไม่ได้คีย์ (มติ D86) */}
        {shortages.length > 0 && (
          <div className="mb-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn">
            <b>สต็อกไม่พอ</b> — ขายได้ แต่ยอดคงเหลือจะติดลบ
            {shortages.map((s) => (
              <div key={s.name}>
                • {s.name}: สั่ง {s.want} มี {s.have}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-muted">
              ส่วนลดท้ายบิล (บาท{isVat ? " รวม VAT" : ""})
            </span>
            <NumInput min={0} step="0.01" value={discount || ""} onChange={(e) => setDiscount(Number(e.target.value) || 0)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-muted">ช่องทางชำระ</span>
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </label>

          {/* D100 เฟส 3 — ระบบล่มในวันที่ขาย แล้วมาลงทีหลัง: เลขใบเสร็จ บัญชี และฟอร์ม ภส. เป็นของวันนั้น */}
          <div className="rounded border border-line p-2 text-sm">
            <label className="flex items-center gap-2 text-muted">
              <input type="checkbox" checked={backOpen} onChange={(e) => setBackOpen(e.target.checked)} />
              ลงรายการย้อนหลัง (ระบบล่มในวันที่ขาย)
            </label>
            {backOpen && (
              <div className="mt-2 space-y-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-bold text-muted">วันที่ขาย</span>
                  <TextInput type="date" value={saleDate} max={todayISO()} onChange={(e) => setSaleDate(e.target.value)} />
                </label>
                {dateErr && <p className="text-xs text-crit">{dateErr}</p>}
                {dateNote && <p className="text-xs text-warn">{dateNote}</p>}
                <label className="block">
                  <span className="mb-1 block text-xs font-bold text-muted">เลขใบเสร็จที่เขียนไปแล้ว (ว่าง = ให้ระบบออก)</span>
                  <TextInput value={paperNo} disabled={!canConfig} onChange={(e) => setPaperNo(e.target.value)} className="disabled:opacity-50" />
                </label>
                {!canConfig && <p className="text-xs text-faint">กรอกเลขเอกสารเองได้เฉพาะหัวหน้าฝ่ายขาย</p>}
                {paperErr && <p className="text-xs text-crit">{paperErr}</p>}
              </div>
            )}
          </div>

          {/* ★ เรียงลำดับเดียวกับบนกระดาษ — ผู้ใช้จะได้กระทบยอดกับใบเสร็จได้ทีละบรรทัด */}
          <div className="space-y-1 border-t border-line pt-2">
            {discount > 0 && <Row label="รวมสินค้า" value={totals.grandIncl} />}
            {discount > 0 && <Row label="ส่วนลด" value={discount} negative />}
            {isVat && (
              <>
                <Row label="มูลค่าก่อน VAT" value={totals.subDiscount} />
                <Row label="ภาษีมูลค่าเพิ่ม 7%" value={totals.vatAmount} />
              </>
            )}
            <div className="flex justify-between border-t border-line pt-1 text-base font-bold text-brand">
              <span>รวมรับเงิน</span>
              <span>฿{fmt(totals.grandTotal)}</span>
            </div>
          </div>

          <button
            onClick={sell}
            disabled={!ready}
            className="w-full rounded-lg bg-brand py-3 text-base font-bold text-on-brand transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "กำลังบันทึก…" : `ขาย & พิมพ์ ฿${fmt(totals.grandTotal)}`}
          </button>
          <MissingHint checks={checks} />
          <p className="text-center text-[11px] text-faint">
            ลงบัญชีรายรับ · ตัดสต็อก · ออก{isVat ? "ใบกำกับภาษี/ใบเสร็จ" : "ใบเสร็จรับเงิน"}/ใบส่งของ ให้อัตโนมัติ
            <br />
            {/* D100 เฟส 3 — เดิมเขียนว่า "ขายย้อนวันไม่ได้" (D86) ซึ่งขัดกับกล่องลงย้อนหลังด้านบน */}
            {salesProductionText(boot.hasProduction).posBackdate}
          </p>
        </div>
      </Card>

      {showAdd && (
        <AddCustomerModal
          hasProduction={boot.hasProduction}
          onClose={() => setShowAdd(false)}
          onAdded={(c) => {
            addCustomer(c);
            setShowAdd(false);
          }}
        />
      )}
    </div>
    </div>
    </>
  );
}

function Row({ label, value, negative }: { label: string; value: number; negative?: boolean }) {
  return (
    <div className="flex justify-between text-sm text-muted">
      <span>{label}</span>
      <span>
        {negative ? "−" : ""}฿{fmt(value)}
      </span>
    </div>
  );
}

"use client";

/**
 * ขายหน้าร้านบนมือถือ (D251) — แตะสินค้าเพิ่ม → รับเงิน → ออกใบ
 *
 * บิล/ยอด/การขายอยู่ `usePosSale` (ตัวเดียวกับจอคอม) — ไฟล์นี้แค่วาง ห้ามคิดยอดเอง
 */
import { useEffect, useState } from "react";
import { Modal } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BIG, Dock, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { salesProductionText } from "@/lib/sales/productionText";
import type { SalesBoot } from "./types";
import { METHODS, type PosSale } from "./usePosSale";
import { AddCustomerModal } from "./CustomerFields";
import { MenuPicker } from "./QuotationPhone";
import { BigMoney, CheckRow, Chips, DateChips, Lab, QtyRow, SumLine } from "./phoneParts";
import { MissingHint, NumInput, TextInput, fmt, todayISO } from "./ui";

export function PosPhone({ p, boot, active }: { p: PosSale; boot: SalesBoot; active: boolean }) {
  const [sheet, setSheet] = useState(false);
  const [over, setOver] = useState<"customer" | "newCustomer" | null>(null);

  // ออกจากแท็บ / บิลว่างแล้ว (ขายเสร็จ) = ปิดแผ่น
  const empty = p.items.length === 0;
  useEffect(() => { if (!active || empty) setSheet(false); if (!active) setOver(null); }, [active, empty]);

  const pieces = p.items.reduce((s, i) => s + i.qty, 0);
  const isWalkin = Boolean(p.custId) && p.custId === p.walkinId;
  /** ปุ่มตั้งลูกค้าทั่วไป — โผล่เสมอ เทาพร้อมเหตุผล (D83/D86) */
  const walkinWhy = !p.canConfig ? "ตั้งค่านี้ต้องใช้สิทธิ์หัวหน้าฝ่ายขาย" : !p.custId ? "ยังไม่ได้เลือกลูกค้าที่จะตั้งเป็นลูกค้าทั่วไป" : isWalkin ? "รายนี้เป็นลูกค้าทั่วไปอยู่แล้ว" : null;
  const customerRow = (
    <PickRow label="ลูกค้า" value={p.customer?.name} empty="เลือกลูกค้า" miss
      note={p.setupMode ? "เลือกคู่ค้าที่จะใช้เป็น “ลูกค้าทั่วไป” ของทุกบิลหน้าร้าน" : isWalkin ? undefined : "ชื่อ/ที่อยู่/เลขภาษีบนเอกสารมาจากลูกค้ารายนี้"}
      onClick={() => setOver("customer")} />
  );

  return (
    <>
      {p.setupMode && (
        <div className="mb-2 rounded-xl border border-warn-line bg-warn-bg p-3 text-sm text-warn">
          <b>ยังไม่ได้ตั้ง “ลูกค้าทั่วไป”</b> — บิลหน้าร้านต้องมีลูกค้าเสมอ เพราะชื่อ/ที่อยู่/เลขภาษีบนใบกำกับอ่านจากทะเบียนคู่ค้า
          <div className="mt-2 rounded-lg bg-card px-3">{customerRow}</div>
          <Button tone="primary" className="mt-2 min-h-[48px] w-full" disabled={walkinWhy !== null} onClick={() => p.saveWalkin(p.custId)}>ใช้รายนี้เป็นลูกค้าทั่วไป</Button>
          {walkinWhy && <p className="mt-1">{walkinWhy}</p>}
        </div>
      )}
      {p.hiddenCount > 0 && (
        <p className="mb-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ซ่อนเมนูไว้ {p.hiddenCount} รายการ เพราะยังไม่ได้ผูกรหัสสินค้า — ขายผ่านหน้านี้แล้ว<b> สต็อกจะไม่ถูกตัด</b> · ไปผูกได้ที่แท็บ “จัดการข้อมูล”
        </p>
      )}
      <MenuPicker menu={p.sellable} countOf={(m) => p.items.find((i) => i.name === m.name)?.qty ?? 0}
        onAdd={p.addToCart} onLess={(m) => p.bump(m.name, (p.items.find((i) => i.name === m.name)?.qty ?? 0) - 1)} />

      <Dock show={active}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="tnum text-lg font-bold text-ink">{fmt(p.totals.grandTotal)}</div>
            <div className={`truncate text-xs ${!empty && !p.customer ? "font-semibold text-warn" : "text-muted"}`}>
              {empty ? "แตะสินค้าเพื่อเพิ่ม" : !p.customer ? "ยังไม่ได้เลือกลูกค้า" : `${pieces} ชิ้น · ${p.customer.name}`}
            </div>
          </div>
          <Button tone="primary" className="min-h-[48px] shrink-0 px-6 text-base" disabled={empty} onClick={() => setSheet(true)}>รับเงิน</Button>
        </div>
      </Dock>

      {sheet && active && (
        <Modal title="รับเงินหน้าร้าน" size="lg" busy={p.busy} onClose={() => setSheet(false)}
          footer={
            <div className="w-full">
              <MissingHint checks={p.checks} />
              <Button tone="primary" className={`${BIG} w-full`} disabled={!p.ready} onClick={() => void p.sell()}>
                {p.busy ? "กำลังบันทึก…" : `ขาย & พิมพ์ ${fmt(p.totals.grandTotal)}`}
              </Button>
            </div>
          }>
          <BigMoney top="รวมรับเงิน" value={fmt(p.totals.grandTotal)} />
          <Lab>รับทาง</Lab>
          <Chips label="ช่องทางชำระ" options={METHODS.map((m) => ({ value: m, label: m }))} value={p.method} onChange={p.setMethod} />

          {p.shortages.length > 0 && (
            <div className="mt-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">
              <b>สต็อกไม่พอ</b> — ขายได้ แต่ยอดคงเหลือจะติดลบ
              {p.shortages.map((s) => <div key={s.name}>• {s.name}: สั่ง {s.want} มี {s.have}</div>)}
            </div>
          )}
          <Group label={`รายการ${p.isVat ? " (ราคารวม VAT)" : ""}`}>
            {p.items.map((it) => (
              <QtyRow key={it.name} name={it.name} sub={`${fmt(it.price)} × ${it.qty} = ${fmt(it.price * it.qty)}`} qty={it.qty} onQty={(n) => p.bump(it.name, n)} />
            ))}
          </Group>
          <Group>
            {customerRow}
            {!p.setupMode && !isWalkin && (
              <div className="border-t border-line-soft py-2">
                <Button className="min-h-[44px] w-full" disabled={walkinWhy !== null} onClick={() => p.saveWalkin(p.custId)}>ตั้งเป็นลูกค้าทั่วไป</Button>
                {walkinWhy && <p className="mt-1 text-sm text-muted">{walkinWhy}</p>}
              </div>
            )}
            <label className="flex min-h-[52px] items-center gap-3 border-t border-line-soft py-2">
              <span className="min-w-0 flex-1 text-sm text-muted">ส่วนลดท้ายบิล (บาท{p.isVat ? " รวม VAT" : ""})</span>
              <span className="w-28 shrink-0"><NumInput min={0} step="0.01" value={p.discount || ""} placeholder="0" onChange={(e) => p.setDiscount(Number(e.target.value) || 0)} className="text-right" /></span>
            </label>
            <CheckRow label="ลงรายการย้อนหลัง" note="ระบบล่มในวันที่ขาย" checked={p.backOpen} onChange={p.setBackOpen} />
            {p.backOpen && (
              <div className="space-y-2 border-t border-line-soft py-2">
                <DateChips label="วันที่ขาย" value={p.saleDate} today={todayISO()} max={todayISO()} onChange={p.setSaleDate} />
                {p.dateErr && <p className="text-sm text-crit">{p.dateErr}</p>}
                {p.dateNote && <p className="text-sm text-warn">{p.dateNote}</p>}
                <label className="block">
                  <Lab>เลขใบเสร็จที่เขียนไปแล้ว (ว่าง = ให้ระบบออก)</Lab>
                  <TextInput value={p.paperNo} disabled={!p.canConfig} onChange={(e) => p.setPaperNo(e.target.value)} className="disabled:opacity-50" />
                </label>
                {!p.canConfig && <p className="text-sm text-muted">กรอกเลขเอกสารเองได้เฉพาะหัวหน้าฝ่ายขาย</p>}
                {p.paperErr && <p className="text-sm text-crit">{p.paperErr}</p>}
              </div>
            )}
          </Group>

          <div className="mt-3 rounded-xl bg-raised px-3 py-2">
            {p.discount > 0 && <SumLine label="รวมสินค้า" value={p.totals.grandIncl} />}
            {p.discount > 0 && <SumLine label="ส่วนลด" value={-p.discount} />}
            {p.isVat && <SumLine label="มูลค่าก่อน VAT" value={p.totals.subDiscount} />}
            {p.isVat && <SumLine label="ภาษีมูลค่าเพิ่ม 7%" value={p.totals.vatAmount} />}
            <SumLine label="รวมรับเงิน" value={p.totals.grandTotal} strong />
          </div>
          <p className="mt-3 text-center text-sm text-muted">
            ลงบัญชีรายรับ · ตัดสต็อก · ออก{p.isVat ? "ใบกำกับภาษี/ใบเสร็จ" : "ใบเสร็จรับเงิน"}/ใบส่งของ ให้อัตโนมัติ
            <br />{salesProductionText(boot.hasProduction).posBackdate}
          </p>
        </Modal>
      )}

      {active && over === "customer" && (
        <PickSheet title="เลือกลูกค้า" placeholder="พิมพ์ชื่อ รหัส หรือเลขภาษี" value={p.custId} empty="ไม่พบลูกค้า"
          options={p.customers.map((c) => ({ value: c.id, label: c.name, find: `${c.id} ${c.taxId}`, sub: c.id === p.walkinId ? "ลูกค้าทั่วไป" : c.taxId || undefined }))}
          onPick={p.setCustId} onClose={() => setOver((o) => (o === "customer" ? null : o))}
          footer={<Button className={BIG} onClick={() => setOver("newCustomer")}>+ เพิ่มลูกค้าใหม่</Button>} />
      )}
      {active && over === "newCustomer" && (
        <AddCustomerModal hasProduction={boot.hasProduction} onClose={() => setOver(null)} onAdded={(c) => { p.addCustomer(c); setOver(null); }} />
      )}
    </>
  );
}

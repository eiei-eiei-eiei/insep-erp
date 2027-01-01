"use client";

/**
 * ใบเสนอราคาบนมือถือ (D251) — แตะสินค้าเพิ่ม แล้วกด "ตรวจใบ" ดูครบทุกช่องในแผ่นเดียว
 *
 * · ข้อมูลในใบ/ยอด/การบันทึกอยู่ `useQuotation` (ตัวเดียวกับจอคอม) — ไฟล์นี้แค่วาง ห้ามคิดยอดเอง
 * · ของหมดยังเสนอได้ (เตือน ไม่บล็อก) · แตะชื่อรายการในแผ่น = แก้ราคา/จำนวนของใบนี้ (ราคาในเมนูขายไม่เปลี่ยน)
 */
import { useEffect, useRef, useState } from "react";
import { Empty, Modal, ModalCancel, TextArea, useConfirm } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BIG, Dock, FilterStrip, Group, PickRow, PickSheet, Stepper } from "@/lib/shared/phoneBits";
import { stockShortText } from "@/lib/sales/shipCheck";
import type { MenuRow, SalesBoot } from "./types";
import type { Quotation } from "./useQuotation";
import { InstallmentEditor } from "./InstallmentEditor";
import { AddCustomerModal } from "./CustomerFields";
import { CustomItemModal } from "./CustomItemModal";
import { BigMoney, CheckRow, MenuTiles, QtyRow, SumLine, menuCats } from "./phoneParts";
import { MissingHint, NumBox, TextInput, fmt } from "./ui";

const ALL = "";

export function QuotationPhone({ q, boot, active }: { q: Quotation; boot: SalesBoot; active: boolean }) {
  const [sheet, setSheet] = useState(false);
  const [over, setOver] = useState<"customer" | "newCustomer" | "custom" | "category" | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const { ask, confirmNode } = useConfirm();

  // ออกจากแท็บ / ใบว่างแล้ว (บันทึกเสร็จ) = ปิดแผ่น
  const empty = q.items.length === 0;
  useEffect(() => { if (!active || empty) { setSheet(false); setLine(null); } if (!active) setOver(null); }, [active, empty]);

  async function stopEdit() {
    if (await ask({ title: "เลิกแก้ใบนี้?", detail: "สิ่งที่แก้ไว้จะหาย ใบเดิมไม่เปลี่ยน", confirmText: "เลิกแก้", cancelText: "แก้ต่อ", danger: true })) q.reset();
  }

  const customerRow = (
    <PickRow label="ลูกค้า" value={q.customer?.name} empty="เลือกลูกค้า" miss={!empty}
      note={q.customer && <>Tax ID: {q.customer.taxId || "-"} · เครดิต {q.customer.creditTerm} วัน{q.customer.isExport && <span className="text-warn"> · ส่งออก</span>}</>}
      onClick={() => setOver("customer")} />
  );
  const pieces = q.items.reduce((s, i) => s + i.qty, 0);

  return (
    <>
      {q.editOrder && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-warn-bg px-3 py-1 text-sm text-warn">
          <span className="min-w-0 break-words">กำลังแก้ไข {q.editOrder.quNo}</span>
          <Button size="sm" className="shrink-0" onClick={() => void stopEdit()}>เลิกแก้</Button>
        </div>
      )}
      <Group>{customerRow}</Group>
      <MenuPicker menu={boot.menu}
        countOf={(m) => q.items.find((i) => i.name === m.name)?.qty ?? 0}
        onAdd={(m) => q.addRawItem(m.name, m.price)}
        onLess={(m) => { const i = q.items.findIndex((x) => x.name === m.name); if (i >= 0) q.setItem(i, { qty: q.items[i].qty - 1 }); }} />
      <Button className="mt-3 min-h-[48px] w-full" onClick={() => setOver("custom")}>+ สินค้านอกระบบ/สั่งทำ</Button>

      <Dock show={active}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="tnum text-lg font-bold text-ink">{fmt(q.totals.netPayable)}</div>
            <div className={`text-xs ${!empty && !q.customer ? "font-semibold text-warn" : "text-muted"}`}>
              {empty ? "แตะสินค้าเพื่อเพิ่ม" : !q.customer ? "ยังไม่ได้เลือกลูกค้า" : `${q.items.length} รายการ · ${pieces} ชิ้น`}
            </div>
          </div>
          <Button tone="primary" className="min-h-[48px] shrink-0 px-6 text-base" disabled={empty} onClick={() => setSheet(true)}>ตรวจใบ</Button>
        </div>
      </Dock>

      {sheet && active && (
        <Modal
          title={q.editOrder ? `แก้ใบเสนอราคา ${q.editOrder.quNo}` : "ใบเสนอราคา"}
          size="lg"
          busy={q.pending}
          onClose={() => setSheet(false)}
          footer={
            <div className="w-full">
              <MissingHint checks={q.checks} />
              <Button tone="primary" className={`${BIG} mt-1 w-full`} disabled={q.pending || q.checks.some((c) => !c.ok)} onClick={q.submit}>
                {q.pending ? "กำลังทำงาน…" : q.editOrder ? "อัปเดตใบเสนอราคา" : `ออกใบเสนอราคา ${fmt(q.totals.netPayable)}`}
              </Button>
            </div>
          }
        >
          <Group>{customerRow}</Group>

          <Group label={`รายการ${q.isVat ? " (ราคารวม VAT)" : ""} · แตะชื่อเพื่อแก้ราคา`}>
            {q.items.map((it, i) => (
              <QtyRow key={i} name={it.name} sub={`${fmt(it.price)} × ${it.qty} = ${fmt(it.price * it.qty)}`} qty={it.qty}
                warn={stockShortText(boot.menu, it)} onQty={(n) => q.setItem(i, { qty: n })} onOpen={() => setLine(i)} />
            ))}
          </Group>
          <div className="mt-2 flex gap-2">
            <Button className="min-h-[44px] flex-1" onClick={() => setSheet(false)}>+ เพิ่มสินค้า</Button>
            <Button className="min-h-[44px] flex-1" onClick={() => setOver("custom")}>+ นอกระบบ/สั่งทำ</Button>
          </div>

          <Group label="การชำระ">
            <CheckRow label="แบ่งชำระเป็นงวด" note="มัดจำ / หลายงวด" checked={q.planOn} onChange={q.setPlanOn} />
            {q.planOn && (
              <div className="border-t border-line-soft py-2">
                <InstallmentEditor rows={q.planRows} onChange={q.setPlanRows} net={q.totals.netPayable} remain={q.totals.netPayable} ctx={q.planCtx} />
                <p className="mt-1 text-xs text-faint">กรอกได้ทั้ง % หรือจำนวนเงิน · % คิดจากยอดชำระสุทธิ{q.isWht ? " (หลังหัก ณ ที่จ่าย)" : ""} · ปรับงวดทีหลังได้ที่หน้าจัดการออเดอร์</p>
                {q.termsLines.length > 0 && (
                  <div className="mt-2 rounded-lg bg-raised p-2 text-xs text-muted">
                    <div className="mb-0.5 font-semibold text-ink">เงื่อนไขการชำระที่จะพิมพ์บนใบเสนอราคา</div>
                    {q.termsLines.map((l) => <div key={l}>{l}</div>)}
                  </div>
                )}
              </div>
            )}
            <CheckRow label="ลูกค้าหัก ณ ที่จ่าย (WHT)" note={q.isWht ? `หักไว้ ${fmt(q.totals.whtAmount)}` : undefined} checked={q.isWht} onChange={q.setIsWht} />
            {q.isWht && <NumLine label="% หัก" value={q.whtPct} onChange={(v) => q.setWhtPct(v === "" ? 0 : v)} />}
            <NumLine label={`ส่วนลดพิเศษ (บาท${q.isVat ? ", รวม VAT" : ""})`} value={q.discount} onChange={(v) => q.setDiscount(v === "" ? 0 : v)} />
          </Group>

          <Group label="ข้อมูลบนใบ">
            <label className="flex min-h-[52px] items-center gap-3 py-2">
              <span className="shrink-0 text-sm text-muted">ผู้เสนอราคา</span>
              <TextInput value={q.saleName} onChange={(e) => q.setSaleName(e.target.value)} placeholder="ชื่อผู้ขาย" className="min-w-0 flex-1 text-right" />
            </label>
            <PickRow label="ประเภทรายได้" value={q.category} note={q.catHint} onClick={() => setOver("category")} />
            <label className="block border-t border-line-soft py-2">
              <span className="mb-1 block text-sm text-muted">หมายเหตุ / เงื่อนไข</span>
              <TextArea value={q.remarks} onChange={(e) => q.setRemarks(e.target.value)} rows={2} />
            </label>
          </Group>

          <div className="mt-3 rounded-xl bg-raised px-3 py-2">
            <SumLine label={q.isVat ? "รวมเป็นเงิน (รวม VAT)" : "รวมเป็นเงิน"} value={q.totals.grandIncl} />
            {q.discount > 0 && <SumLine label={q.isVat ? "หักส่วนลด (รวม VAT)" : "หักส่วนลด"} value={-q.discount} />}
            {q.isVat && <SumLine label="มูลค่าก่อน VAT" value={q.totals.subDiscount} />}
            {q.isVat && <SumLine label="VAT 7% (รวมในราคาแล้ว)" value={q.totals.vatAmount} />}
            <SumLine label="ยอดรวมทั้งสิ้น" value={q.totals.grandTotal} strong />
            {q.isWht && <SumLine label={`หัก ณ ที่จ่าย ${q.whtPct}%`} value={-q.totals.whtAmount} tone="text-brand" />}
            {q.isWht && <SumLine label="ยอดชำระสุทธิ" value={q.totals.netPayable} strong />}
          </div>
        </Modal>
      )}

      {line !== null && q.items[line] && active && (
        <LineSheet key={line} item={q.items[line]} isVat={q.isVat} onClose={() => setLine(null)}
          onSave={(p) => { q.setItem(line, p); setLine(null); }} />
      )}
      {active && over === "customer" && (
        <PickSheet title="เลือกลูกค้า" placeholder="พิมพ์ชื่อ รหัส หรือเลขภาษี" value={q.selCustId} empty="ไม่พบลูกค้า"
          options={q.customers.map((c) => ({ value: c.id, label: c.name, find: `${c.id} ${c.taxId}`, sub: `${c.id} · เครดิต ${c.creditTerm} วัน${c.isExport ? " · ส่งออก" : ""}` }))}
          onPick={q.setSelCustId} onClose={() => setOver((o) => (o === "customer" ? null : o))}
          footer={<Button className={BIG} onClick={() => setOver("newCustomer")}>+ เพิ่มลูกค้าใหม่</Button>} />
      )}
      {active && over === "category" && (
        <PickSheet title="ประเภทรายได้ (สำหรับบัญชี)" value={q.category} options={q.catOptions.map((c) => ({ value: c, label: c }))} onPick={q.setCategory} onClose={() => setOver(null)} />
      )}
      {active && over === "newCustomer" && (
        <AddCustomerModal hasProduction={boot.hasProduction} onClose={() => setOver(null)} onAdded={(c) => { q.addCustomer(c); setOver(null); }} />
      )}
      {active && over === "custom" && (
        <CustomItemModal isVat={q.isVat} onClose={() => setOver(null)} onAdd={(name, price) => { q.addRawItem(name, price); setOver(null); }} />
      )}
      {confirmNode}
    </>
  );
}

/** ตารางสินค้า + หมวด + ค้น (ใบเสนอราคา · ขายหน้าร้าน) */
export function MenuPicker({ menu, countOf, onAdd, onLess }: {
  menu: readonly MenuRow[]; countOf: (m: MenuRow) => number; onAdd: (m: MenuRow) => void; onLess: (m: MenuRow) => void;
}) {
  const [cat, setCat] = useState(ALL);
  const [finding, setFinding] = useState(false);
  const [find, setFind] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const cats = menuCats(menu);
  const text = find.trim().toLowerCase();
  const shown = finding ? menu.filter((m) => `${m.name} ${m.itemCode}`.toLowerCase().includes(text)) : menu.filter((m) => cat === ALL || m.category === cat);
  return (
    <>
      <FilterStrip what="สินค้า" placeholder="ค้นสินค้า" list={list} on={cat} onPick={setCat} finding={finding} onFinding={setFinding} q={find} onQuery={setFind}
        chips={[{ value: ALL, label: "ทั้งหมด", n: menu.length }, ...cats.map((c) => ({ value: c, label: c, n: menu.filter((m) => m.category === c).length }))]} />
      <div ref={list} className="pt-2"><MenuTiles menu={shown} countOf={countOf} onAdd={onAdd} onLess={onLess} /></div>
      {shown.length === 0 && <Empty>{menu.length === 0 ? "ยังไม่มีเมนูขาย เพิ่มได้ที่ จัดการข้อมูล" : "ไม่พบสินค้า"}</Empty>}
    </>
  );
}

function NumLine({ label, value, onChange }: { label: string; value: number; onChange: (v: number | "") => void }) {
  return (
    <label className="flex min-h-[52px] items-center gap-3 border-t border-line-soft py-2">
      <span className="min-w-0 flex-1 break-words text-sm text-muted">{label}</span>
      <span className="w-28 shrink-0"><NumBox value={value} blankZero placeholder="0" onChange={onChange} className="min-h-[44px] text-right text-base" /></span>
    </label>
  );
}

/** แก้ 1 รายการของใบนี้: ราคา · จำนวน · เอาออก */
function LineSheet({ item, isVat, onSave, onClose }: {
  item: { name: string; qty: number; price: number }; isVat: boolean; onSave: (p: { qty: number; price: number }) => void; onClose: () => void;
}) {
  const [qty, setQty] = useState<number | "">(item.qty);
  const [price, setPrice] = useState<number | "">(item.price);
  const why = price === "" || (price <= 0 && price !== item.price) ? "ใส่ราคามากกว่า 0" : qty === "" || qty <= 0 ? "ใส่จำนวนมากกว่า 0" : null;
  return (
    <Modal title="แก้รายการ" onClose={onClose} backdropClose={false}
      footer={<><ModalCancel onClick={onClose} /><Button tone="primary" className={BIG} disabled={why !== null} onClick={() => onSave({ qty: Number(qty), price: Number(price) })}>ใช้ค่านี้</Button></>}>
      <p className="whitespace-pre-wrap break-words font-medium text-ink">{item.name}</p>
      <BigMoney value={fmt(Number(qty) * Number(price))} />
      <div className="space-y-4">
        <Stepper label="จำนวน" value={qty} onChange={setQty} min={1} />
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">ราคาต่อหน่วย (บาท{isVat ? ", รวม VAT" : ""})</span>
          <NumBox value={price} blankZero onChange={setPrice} className="min-h-[48px] text-center text-xl font-semibold" />
          <span className="mt-1 block text-sm text-muted">แก้เฉพาะใบนี้ ราคาในเมนูขายไม่เปลี่ยน</span>
        </label>
        {why && <p className="text-sm text-warn">{why}</p>}
        <Button tone="danger" className="min-h-[44px] w-full" onClick={() => onSave({ qty: 0, price: item.price })}>เอารายการนี้ออก</Button>
      </div>
    </Modal>
  );
}

"use client";

/** ชิ้นส่วนมือถือที่ใช้หลายหน้าของแอปขาย (D251) — วางอย่างเดียว ไม่อ่าน/เขียนข้อมูล · ของที่ใช้ทุกแอปอยู่ `lib/shared/phoneBits` */
import { TextBtn } from "@/lib/shared/ui";
import type { MenuRow } from "./types";
import { NumBox, fmt } from "./ui";
export { Chips, DateChips, Lab } from "@/lib/shared/phoneBits";

/** ยอดเงินตัวใหญ่หัวแผ่น */
export function BigMoney({ top, value, bottom }: { top?: React.ReactNode; value: React.ReactNode; bottom?: React.ReactNode }) {
  return (
    <div className="py-1 text-center">
      {top && <div className="text-sm text-muted">{top}</div>}
      <div className="tnum text-3xl font-bold text-ink">{value}</div>
      {bottom && <div className="mt-0.5 text-sm text-muted">{bottom}</div>}
    </div>
  );
}

/**
 * ตารางสินค้าแบบแตะเพิ่ม (ใบเสนอราคา + ขายหน้าร้าน) — แตะ = +1 · มุมซ้ายล่าง = −1
 * ของหมด/ไม่พอ = บอก ไม่บล็อก (ระบบจริงให้ติดลบได้ · D251)
 */
export function MenuTiles({ menu, countOf, onAdd, onLess }: {
  menu: readonly MenuRow[];
  countOf: (m: MenuRow) => number;
  onAdd: (m: MenuRow) => void;
  onLess: (m: MenuRow) => void;
}) {
  return (
    <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
      {menu.map((m) => {
        const n = countOf(m);
        const left = m.stockQty;
        return (
          <div key={m.name} className={`relative rounded-xl border ${n > 0 ? "border-brand bg-brand-soft" : "border-line bg-card"}`}>
            {n > 0 && <span aria-label={`ในใบ ${n}`} className="absolute -right-1 -top-1 z-10 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-on-brand shadow">{n}</span>}
            <TextBtn tone="inherit" onClick={() => onAdd(m)} aria-label={`เพิ่ม ${m.name} ${fmt(m.price)} บาท`} className="flex h-full min-h-[96px] w-full flex-col rounded-xl px-3 pb-11 pt-2.5 text-left active:bg-raised">
              <span className="line-clamp-2 break-words text-[15px] font-medium leading-snug text-ink">{m.name}</span>
              {left !== null && <span className={`mt-0.5 text-xs ${left <= 0 || n > left ? "font-semibold text-crit" : left <= 5 ? "text-warn" : "text-faint"}`}>{left <= 0 ? "หมด" : `เหลือ ${left}`}</span>}
            </TextBtn>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex min-h-[44px] items-center">
              {n > 0 && <TextBtn aria-label={`ลด ${m.name}`} onClick={() => onLess(m)} className="pointer-events-auto text-2xl font-bold">−</TextBtn>}
              <span className={`tnum flex-1 pr-3 text-sm font-semibold text-ink ${n > 0 ? "text-right" : "pl-3"}`}>{fmt(m.price)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** จำนวน − n + แถวสินค้าในแผ่น (พิมพ์เลขก็ได้) */
export function QtyRow({ name, sub, qty, onQty, onOpen, warn }: {
  name: string; sub: React.ReactNode; qty: number; onQty: (n: number) => void;
  /** แตะชื่อ = แผ่นแก้รายการ */
  onOpen?: () => void;
  warn?: React.ReactNode;
}) {
  const text = <><span className="block whitespace-pre-wrap break-words text-ink">{name}</span><span className="tnum block text-sm text-muted">{sub}</span>{warn && <span className="block text-sm text-crit">{warn}</span>}</>;
  return (
    <div className="flex items-center gap-2 border-t border-line-soft py-2 first:border-t-0">
      {onOpen
        ? <TextBtn tone="inherit" onClick={onOpen} aria-label={`แก้ ${name}`} className="min-w-0 flex-1 text-left">{text}</TextBtn>
        : <div className="min-w-0 flex-1">{text}</div>}
      <div role="group" aria-label={`จำนวน ${name}`} className="flex shrink-0 items-center">
        <TextBtn aria-label={`ลด ${name}`} onClick={() => onQty(qty - 1)} className="w-11 text-2xl font-bold">−</TextBtn>
        <label className="block w-14 shrink-0"><span className="sr-only">จำนวน {name}</span><NumBox value={qty} blankZero onChange={(v) => { if (v !== "" && v > 0) onQty(v); }} className="min-h-[44px] px-1 text-center text-base font-semibold" /></label>
        <TextBtn aria-label={`เพิ่ม ${name}`} onClick={() => onQty(qty + 1)} className="w-11 text-2xl font-bold">+</TextBtn>
      </div>
    </div>
  );
}

/** หมวด + ช่องค้นของตารางสินค้า — หมวดขึ้นเมื่อมีมากกว่า 1 หมวด */
export const menuCats = (menu: readonly MenuRow[]) => [...new Set(menu.map((m) => m.category).filter(Boolean))];

/** ช่องติ๊กทั้งแถว (แตะได้ทั้งแถบ) */
export function CheckRow({ label, checked, onChange, note }: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; note?: React.ReactNode }) {
  return (
    <label className="flex min-h-[48px] items-center gap-3 border-t border-line-soft py-2 first:border-t-0">
      <span className="min-w-0 flex-1 break-words text-ink">{label}{note && <span className="block text-sm text-muted">{note}</span>}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0" />
    </label>
  );
}

/** บรรทัดยอดเงิน (ตัวเลขมาจาก lib — ที่นี่แค่วาง) */
export function SumLine({ label, value, strong, tone = "" }: { label: React.ReactNode; value: number; strong?: boolean; tone?: string }) {
  return (
    <div className={`flex justify-between gap-3 py-0.5 ${strong ? "border-t border-line pt-1.5 text-base font-bold text-ink" : `text-sm ${tone || "text-muted"}`}`}>
      <span>{label}</span><span className="tnum">{fmt(value)}</span>
    </div>
  );
}

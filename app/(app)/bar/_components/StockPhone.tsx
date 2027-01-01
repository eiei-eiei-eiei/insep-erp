"use client";

/**
 * รายการวัตถุดิบบนมือถือ (D248 · รอบ 3)
 *
 * · ชิปกรอง (ทั้งหมด · ใกล้หมด · จุดเก็บ …) ค้างใต้แถบบน · จัดกลุ่มตามจุดเก็บ
 * · แตะ = ประวัติ · ปัดขวา = ฟอร์มรับของเข้า · ปัดซ้าย = ของเสีย/ประวัติ · ⋮ = ครบทุกอย่าง
 * · "ตั้งจุดเก็บ" = เลือกหลายตัวแล้วย้ายทีเดียว
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { BarBoot } from "../data";
import type { BarItem } from "@/lib/bar/types";
import { isLowStock, numText, stockText } from "@/lib/bar/units";
import { bottleSize } from "@/lib/bar/countDraft";
import { itemPasses, noMatchText } from "@/lib/bar/stockNav";
import { groupByPlace, NO_PLACE, placesInUse } from "@/lib/bar/places";
import { STOCK_LEAD, STOCK_SWIPE, stockItemActions, type StockItemActionKey } from "@/lib/bar/rowActions";
import { addBackLayer } from "@/lib/shared/backClose";
import { IconPlus } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Badge, Empty, TextBtn, fmt } from "@/lib/shared/ui";
import { FilterStrip } from "@/lib/shared/phoneBits";
import { PlaceSheet, ReceiveSheet, WasteSheet } from "./StockSheets";

/** ทั้งหมด · ใกล้หมด · เลิกใช้ · จุดเก็บ ("p:" = ยังไม่ตั้ง) */
type Chip = "all" | "low" | "inactive" | `p:${string}`;
type Sheet = { kind: "receive" | "waste"; id: string } | { kind: "place"; ids: string[] };

/** จำนวนแบบสั้นในแถว: ขวดบอกเป็นขวด (คนนับเป็นขวด) ที่เหลือบอกตามหน่วยที่สูตรใช้ */
const shortQty = (i: BarItem) => {
  const size = bottleSize(i);
  return size && size !== 1 ? `${numText(i.qty / size, 1)} ขวด` : `${numText(i.qty)} ${i.unit}`;
};

export function StockPhone({ boot, onReload, onOpen, onAdd, onEdit, picking, onPicking }: {
  boot: BarBoot;
  onReload: () => Promise<void>;
  /** เปิดประวัติของวัตถุดิบ */
  onOpen: (itemId: string) => void;
  onAdd: () => void;
  onEdit: () => void;
  /** โหมดเลือกหลายตัวเพื่อย้ายจุดเก็บ (หน้านับเปิดเข้ามาได้ด้วย) */
  picking: boolean;
  onPicking: (on: boolean) => void;
}) {
  const { items, canWrite, canSeeCost } = boot;
  const [chip, setChip] = useState<Chip>("all");
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!picking) { setSel(new Set()); return; }
    return addBackLayer({ level: 1, onBack: () => onPicking(false) });
  }, [picking, onPicking]);

  const places = useMemo(() => placesInUse(items), [items]);
  const live = items.filter((i) => i.active !== false);
  const chips: { value: Chip; label: string; n: number }[] = [
    { value: "all", label: "ทั้งหมด", n: items.length },
    { value: "low", label: "ใกล้หมด", n: live.filter(isLowStock).length },
    ...places.map((p) => ({ value: `p:${p}` as Chip, label: p, n: items.filter((i) => i.place === p).length })),
    ...(places.length > 0 ? [{ value: "p:" as Chip, label: NO_PLACE, n: items.filter((i) => !i.place).length }] : []),
    { value: "inactive", label: "เลิกใช้", n: items.length - live.length },
  ];
  // ชิปที่ไม่มีของแล้ว (ย้ายออกหมด) หายไป — จอต้องไม่ค้างว่างเปล่า
  const seen = chips.filter((c) => c.value === "all" || c.n > 0);
  const on = seen.some((c) => c.value === chip) ? chip : "all";
  const shown = items.filter((i) =>
    finding ? itemPasses(i, q, "all")
      : on.startsWith("p:") ? (i.place ?? "") === on.slice(2)
        : itemPasses(i, "", on as "all" | "low" | "inactive"));
  const groups = groupByPlace(shown);
  const heads = places.length > 0 && !(on.startsWith("p:") && !finding);

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const run: Record<StockItemActionKey, (id: string) => void> = {
    receive: (id) => setSheet({ kind: "receive", id }),
    waste: (id) => setSheet({ kind: "waste", id }),
    history: onOpen,
    place: (id) => setSheet({ kind: "place", ids: [id] }),
  };
  const badge = (i: BarItem) => i.active === false ? <Badge tone="neutral">เลิกใช้</Badge> : isLowStock(i) ? <Badge tone="warn">ใกล้หมด</Badge> : null;
  const sheetItem = sheet && sheet.kind !== "place" ? items.find((i) => i.itemId === sheet.id) : undefined;
  const allShown = shown.length > 0 && shown.every((i) => sel.has(i.itemId));

  return (
    <div className={picking ? "pb-24" : ""}>
      <FilterStrip what="วัตถุดิบ" placeholder="ค้นชื่อวัตถุดิบ…" chips={seen} on={on} onPick={setChip}
        finding={finding} onFinding={setFinding} q={q} onQuery={setQ} list={list} />

      {canWrite && !picking && (
        <div className="flex gap-1 py-1">
          <TextBtn onClick={onAdd} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> เพิ่มวัตถุดิบ</TextBtn>
          {items.length > 0 && (
            <>
              <TextBtn tone="muted" onClick={() => onPicking(true)} className="ml-auto px-2 text-sm">ตั้งจุดเก็บ</TextBtn>
              <TextBtn tone="muted" onClick={onEdit} className="px-2 text-sm">แก้ไข</TextBtn>
            </>
          )}
        </div>
      )}
      {picking && (
        <div className="flex items-center gap-2 py-1 text-sm text-muted">
          <span className="min-w-0 flex-1">แตะเลือกวัตถุดิบ แล้วย้ายไปจุดเก็บทีเดียว</span>
          {shown.length > 0 && (
            <TextBtn
              onClick={() => setSel((s) => { const n = new Set(s); for (const i of shown) { if (allShown) n.delete(i.itemId); else n.add(i.itemId); } return n; })}
              className="shrink-0 px-2"
            >
              {allShown ? "ไม่เลือกชุดนี้" : `เลือก ${shown.length} ตัวนี้`}
            </TextBtn>
          )}
        </div>
      )}

      <div ref={list}>
      {groups.map((g, gi) => (
        <section key={g.label} aria-label={heads ? g.label : undefined} className="mb-3">
          {heads && <h3 className="px-1 pb-1 pt-2 text-sm font-semibold text-muted">{g.label} · {g.items.length} ตัว</h3>}
          <div className="rounded-xl border border-line bg-card px-3">
            {g.items.map((i, n) => picking ? (
              <label key={i.itemId} className="flex min-h-[52px] items-center gap-3 border-b border-line-soft py-2 last:border-b-0">
                <input type="checkbox" checked={sel.has(i.itemId)} onChange={() => toggle(i.itemId)} className="h-5 w-5 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{i.name} {badge(i)}</span>
                <span className="shrink-0 text-xs text-faint">{i.place ?? "—"}</span>
              </label>
            ) : (
              <ListCard
                key={i.itemId}
                flat
                hint={gi === 0 && n === 0}
                title={<>{i.name} {badge(i)}</>}
                menuTitle={i.name}
                amount={<span className={i.qty <= 0 ? "text-crit" : undefined}>{shortQty(i)}</span>}
                sub={i.lowQty != null ? `เตือนเมื่อเหลือ ${shortQty({ ...i, qty: i.lowQty })}` : undefined}
                meta={canSeeCost ? `ทุน ${fmt(i.costPerUnit)}/${i.unit}` : undefined}
                faded={i.active === false}
                onOpen={() => onOpen(i.itemId)}
                openLabel={`ดูประวัติ ${i.name} คงเหลือ ${stockText(i)}`}
                actions={stockItemActions(i, canWrite).map((a) => ({ ...a, onClick: () => run[a.key](i.itemId) }))}
                swipe={STOCK_SWIPE}
                lead={canWrite ? STOCK_LEAD : undefined}
              />
            ))}
          </div>
        </section>
      ))}
      </div>
      {items.length === 0 ? <Empty>— ยังไม่มีวัตถุดิบ —</Empty> : shown.length === 0 && <Empty>{noMatchText(items.length)}</Empty>}

      {picking && (
        <div className="fixed inset-x-0 bottom-(--tabbar) z-30 flex items-center gap-2 border-t border-line bg-card px-3 py-2 shadow-lg">
          <Button onClick={() => onPicking(false)} className="min-h-[48px]">ยกเลิก</Button>
          <Button tone="primary" disabled={sel.size === 0} onClick={() => setSheet({ kind: "place", ids: [...sel] })} className="min-h-[48px] flex-1 text-base">
            {sel.size === 0 ? "ยังไม่ได้เลือก" : `ย้าย ${sel.size} ตัวไปจุดเก็บ…`}
          </Button>
        </div>
      )}

      {sheet?.kind === "receive" && sheetItem && <ReceiveSheet boot={boot} item={sheetItem} onSaved={onReload} onClose={() => setSheet(null)} />}
      {sheet?.kind === "waste" && sheetItem && <WasteSheet item={sheetItem} onSaved={onReload} onClose={() => setSheet(null)} />}
      {sheet?.kind === "place" && <PlaceSheet boot={boot} ids={sheet.ids} onSaved={async () => { setSel(new Set()); await onReload(); }} onClose={() => setSheet(null)} />}
    </div>
  );
}

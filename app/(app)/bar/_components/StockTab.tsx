"use client";

import { showToast } from "@/lib/shared/toast";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { BarBoot } from "../data";
import type { BarItem } from "@/lib/bar/types";
import { refsOf } from "@/lib/bar/houseSlot";
import { stockText, isLowStock, packToBase, numText } from "@/lib/bar/units";
import {
  planReceive, receivePriceNotes, receiveTotalLabel, planNewItems, planCount, planItemEdits, errorsText, ADJUST_REASONS,
  blankReceive, blankNewItem, countItems, countDrafts, countPreview, editDrafts,
  recipeUseCount, slotNamesByItem, unitLockReason, unitLabel, lowToBase,
  type ReceiveDraft, type NewItemDraft, type NewItemRow, type CountDraft, type ItemEditDraft, type QtyUnit,
} from "@/lib/bar/stockBatch";
import {
  CellCheck, TextBtn, Card, TextInput, NumBox, Select, Field, Badge, Empty, Modal, ModalCancel, Combobox, SuggestInput, fmt, useConfirm, useSaver, SearchInput,
} from "@/lib/shared/ui";
import {
  STOCK_VIEW_LABEL, STOCK_VIEW_SHORT, parseStockView, itemPasses, countPasses, countRowFilled, visibleRows,
  hiddenPendingCount, hiddenPendingText, noMatchText,
  ITEM_FILTER_LABEL, COUNT_FILTER_LABEL,
  type StockView, type ItemFilter, type CountFilter,
} from "@/lib/bar/stockNav";
import {
  receiveBatchAction, countAction, addItemsAction, updateItemsAction,
} from "../actions";
import { reviewCount, savedText, type CountResultRow } from "@/lib/bar/countDraft";
import { placeOptions } from "@/lib/bar/places";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { CountPhone } from "./CountPhone";
import { useCount } from "./useCount";
import { StockPhone } from "./StockPhone";
import { ReceiveSheet, UNSURE_CLOSE } from "./StockSheets";
import { UnsureNote, useKeyedSave } from "./useKeyedSave";
import { ItemHistoryModal } from "./ItemHistoryModal";
import { PrepView } from "./PrepTab";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { arrive } from "@/lib/shared/scrollMemory";

/**
 * สต็อกบาร์ (D96 · D103 · D104)
 *
 * 🚨 **`qty` และ `cost_per_unit` แก้ตรง ๆ ไม่ได้** — ขยับได้ทางเดียวคือผ่าน
 *    รับของ / นับสต็อก ซึ่งเขียน `bar_move` คู่กันเสมอ
 *    (หลักเดียวกับ D93 ที่ไม่ยอมให้แก้ตัวเลขบน log_distill ตรง ๆ — ตัวเลขต้องมีร่องรอย)
 *    โหมด "แก้ไข" ของตารางวัตถุดิบจึงไม่มีช่องยอดคงเหลือ/ต้นทุน
 *
 * ── D128: แถบสลับส่วน + ช่องค้น ───────────────────────────────────────────────
 * · แสดงทีละส่วน (วัตถุดิบ | รับของเข้า | นับสต็อก) ผูกกับ URL `?view=` (ผู้ใช้เลือกแบบ B)
 * · 🚨 ทุกส่วน **mount ค้างไว้ แค่ซ่อนด้วย CSS** — สลับส่วนแล้วของที่กรอกค้างต้องไม่หาย
 *   ส่วนที่มีของค้างขึ้นจุดเหลืองบนแถบ (การ์ดรายงานขึ้นมาผ่าน `onDirty`)
 * · การกรอง/ตัดสินทั้งหมดอยู่ที่ lib/bar/stockNav.ts (golden B25) — ที่นี่แค่วาด
 */
export function StockTab({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const data = boot;
  const { setMsg } = useSaver();
  const [busy, setBusy] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  // ช่องค้น/ตัวกรองของตารางวัตถุดิบ — ใช้ร่วมทั้งโหมดดูและโหมดแก้ไข (สลับโหมดแล้วไม่ต้องพิมพ์ใหม่)
  const [itemQuery, setItemQuery] = useState("");
  const [itemFilter, setItemFilter] = useState<ItemFilter>("all");

  const canWrite = data.canWrite;
  // ส่วนรับของ/นับสต็อกมีเฉพาะคนที่เขียนได้ — ลิงก์ ?view=count ของคนดูอย่างเดียว ตกกลับไปวัตถุดิบ
  const views: StockView[] = canWrite ? ["items", "receive", "count", "prep"] : ["items"];
  const sp = useSearchParams();
  const [view, setViewState] = useState<StockView>(() => {
    const v = parseStockView(sp.get("view"));
    return views.includes(v) ? v : "items";
  });
  const setView = (v: StockView) => {
    setViewState(v);
    // ★ อ่านจาก location ปัจจุบัน ไม่ใช่ `sp` ที่ถือไว้ (แท็บของบาร์เขียน ?tab= ทับด้วย replaceState)
    const params = new URLSearchParams(window.location.search);
    params.set("view", v);
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  };
  // D246 — แถบล่างของมือถือพาเข้าส่วนตรง ๆ ด้วย ?tab=stock&view=… (แท็บนี้ mount ค้างอยู่ ต้องตาม URL เอง)
  //   · มาแท็บสต็อกแบบไม่ระบุส่วน = คงส่วนที่เปิดค้างไว้ แล้วเขียนลง URL ให้แถบล่างเน้นปุ่มถูกอัน
  const onStock = sp.get("tab") === "stock";
  const urlView = sp.get("view");
  useEffect(() => {
    if (!onStock || !canWrite) return;
    if (urlView === null) setView(view);
    else {
      const v = parseStockView(urlView);
      if (views.includes(v)) setViewState(v);
    }
    // ตามเฉพาะตอน URL เปลี่ยน — ใส่ view ด้วย = เขียน URL ทับส่วนที่เพิ่งกดในหน้า
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onStock, urlView, canWrite]);
  useLayoutEffect(() => { arrive(); }, [view]);
  const [dirty, setDirty] = useState<Record<StockView, boolean>>({ items: false, receive: false, count: false, prep: false });
  const markDirty = useCallback(
    (v: StockView, d: boolean) => setDirty((p) => (p[v] === d ? p : { ...p, [v]: d })),
    [],
  );
  // 🪤 ต้องคงที่ — การ์ดเรียกใน useEffect (มี cleanup) ถ้าเป็น arrow ใหม่ทุก render = วนตั้ง false/true ไม่จบ
  useUnsaved(Object.values(dirty).some(Boolean), "สต็อกบาร์ที่กรอกค้างไว้");
  const dirtyItems = useCallback((d: boolean) => markDirty("items", d), [markDirty]);
  const dirtyReceive = useCallback((d: boolean) => markDirty("receive", d), [markDirty]);
  const dirtyCount = useCallback((d: boolean) => markDirty("count", d), [markDirty]);
  /** D248 — ที่นับค้างในมือถือเก็บอยู่ในเครื่อง: ขึ้นจุดเหลือง แต่ไม่ต้องเตือนตอนออกจากหน้า (ไม่หาย) */
  const [kept, setKept] = useState(false);
  const [picking, setPicking] = useState(false);
  const [receiving, setReceiving] = useState<string | null>(null);
  const receiveItem = data.items.find((i) => i.itemId === receiving);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        // ★ โหลดข้อมูลใหม่แม้ล้ม (D103) — สาเหตุที่ชุดล้มบ่อยสุดคือยอดถูกแก้จากอีกเครื่อง
        //   ไม่โหลด = คอลัมน์ "ระบบเก็บอยู่" ยังเป็นค่าเก่า กดใหม่ก็ล้มซ้ำแบบเดิมไม่รู้จบ
        //   แถวที่กรอกไว้อยู่ใน state ของการ์ด ไม่หายไปกับการโหลด
        await onReload().catch(() => undefined);
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return false;
      }
      await onReload();
      if (okText) setMsg({ ok: true, text: okText });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const phone = usePhone();
  const low = data.items.filter((i) => i.active !== false && isLowStock(i));
  /** ป้ายหลังชื่อ · ตัวที่เลิกใช้ไม่ขึ้น "ใกล้หมด" — ให้ตรงกับแถบเตือนด้านบนที่กรองเฉพาะตัวที่ยังใช้อยู่ */
  const badgeOf = (i: BarItem) =>
    i.active === false ? <Badge tone="neutral">เลิกใช้</Badge> : isLowStock(i) ? <Badge tone="warn">ใกล้หมด</Badge> : null;

  if (!data.entityId) return null;

  return (
    <div className="space-y-4">

      {/* มือถือ: ชิป "ใกล้หมด N" ในรายการแทนแล้ว ไม่กินที่ทั้งบล็อก */}
      {!phone && low.length > 0 && (
        <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ของใกล้หมด {low.length} รายการ: {low.map((i) => i.name).join(" · ")}
        </div>
      )}

      {views.length > 1 && (
        <div className={`grid overflow-hidden rounded-lg border border-line bg-card ${phone ? "grid-cols-[repeat(4,minmax(0,1fr))]" : "grid-cols-2 sm:grid-cols-4"}`} role="tablist">
          {views.map((v) => (
            <TextBtn tone="inherit"
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`${phone ? "px-1 whitespace-nowrap" : "px-2"} py-2 text-sm ${
                view === v ? "bg-brand-soft font-semibold text-brand" : "text-muted hover:bg-raised"
              }`}
            >
              {phone ? STOCK_VIEW_SHORT[v] : STOCK_VIEW_LABEL[v]}
              {!phone && v === "items" && <span className="text-faint"> ({data.items.length})</span>}
              {/* 🚨 ส่วนที่ซ่อนอยู่มีของกรอกค้าง — สลับไปแล้วของไม่หาย แต่ต้องรู้ว่ายังไม่ได้บันทึก */}
              {(dirty[v] || (v === "count" && phone && kept)) && (
                <span className="ml-1 inline-block h-2 w-2 rounded-full bg-warn align-middle" title="มีที่กรอกไว้ ยังไม่ได้บันทึก" />
              )}
            </TextBtn>
          ))}
        </div>
      )}

      <div className={view === "items" ? "" : "hidden"}>
      {phone && !editing ? (
        <StockPhone
          boot={data}
          onReload={onReload}
          onOpen={setOpenItem}
          onAdd={() => setAdding(true)}
          onEdit={() => { setOpenItem(null); setEditing(true); }}
          picking={picking}
          onPicking={setPicking}
        />
      ) : (
      <Card title="วัตถุดิบในบาร์">
        <SearchBar
          query={itemQuery}
          onQuery={setItemQuery}
          filter={itemFilter}
          onFilter={setItemFilter}
          labels={ITEM_FILTER_LABEL}
          shown={data.items.filter((i) => itemPasses(i, itemQuery, itemFilter)).length}
          total={data.items.length}
        />
        {editing ? (
          <ItemsEditor
            boot={data}
            busy={busy}
            query={itemQuery}
            filter={itemFilter}
            onDirty={dirtyItems}
            onCancel={() => setEditing(false)}
            onRun={run}
            onDone={() => setEditing(false)}
          />
        ) : (
          <>
            {canWrite && (
              <div className="mb-3 flex flex-wrap gap-2">
                <Button tone="primary"
                  type="button"
                  onClick={() => setAdding(true)}>
                  ＋ เพิ่มวัตถุดิบ
                </Button>
                {data.items.length > 0 && (
                  <Button tone="secondary"
                    type="button"
                    onClick={() => {
                      setOpenItem(null);
                      setEditing(true);
                    }}>
                    แก้ไข
                  </Button>
                )}
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>ชื่อ</th>
                    <th>คงเหลือ</th>
                    <th>เตือนเมื่อเหลือ</th>
                    {data.canSeeCost && <th className="text-right">ต้นทุน/หน่วย</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.filter((i) => itemPasses(i, itemQuery, itemFilter)).map((i) => (
                    <tr key={i.itemId}>
                      <td>
                        <span className="text-ink">{i.name}</span> {badgeOf(i)}
                      </td>
                      <td>{stockText(i)}</td>
                      <td className="text-sm text-muted">
                        {i.lowQty != null ? stockText({ ...i, qty: i.lowQty }) : "—"}
                      </td>
                      {/* 🚨 ต้นทุนไม่ได้ถูกส่งมาให้พนักงานบาร์ตั้งแต่ชั้น data.ts — ไม่ใช่ซ่อนด้วย CSS */}
                      {data.canSeeCost && <td className="text-right">{fmt(i.costPerUnit)}</td>}
                      <td className="text-right">
                        <TextBtn tone="inherit" type="button" onClick={() => setOpenItem(i.itemId)} className="text-xs text-muted underline">
                          ประวัติ
                        </TextBtn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.items.length === 0 && <Empty>— ยังไม่มีวัตถุดิบ —</Empty>}
            {data.items.length > 0 && !data.items.some((i) => itemPasses(i, itemQuery, itemFilter)) && (
              <Empty>{noMatchText(data.items.length)}</Empty>
            )}

          </>
        )}
      </Card>
      )}
      </div>

      {openItem && (
        <ItemHistoryModal
          item={data.items.find((i) => i.itemId === openItem) ?? null}
          canSeeCost={data.canSeeCost}
          onReceive={phone && canWrite ? () => { setReceiving(openItem); setOpenItem(null); } : undefined}
          onClose={() => setOpenItem(null)}
        />
      )}
      {receiveItem && <ReceiveSheet boot={data} item={receiveItem} onSaved={onReload} onClose={() => setReceiving(null)} />}

      {/* ★ mount ค้างไว้ทั้งคู่ แค่ซ่อน — สลับส่วนแล้วแถวที่กรอกไว้ต้องอยู่ครบ */}
      {canWrite && (
        <div className={view === "receive" ? "" : "hidden"}>
          <ReceiveCard boot={data} busy={busy} onRun={run} onDirty={dirtyReceive} />
        </div>
      )}
      {canWrite && (
        <div className={view === "count" ? "" : "hidden"}>
          {phone ? (
            <CountOnPhone boot={data} active={onStock && view === "count"} onReload={onReload} onKept={setKept} onSetPlaces={() => { setView("items"); setPicking(true); }} />
          ) : (
            <CountCard boot={data} busy={busy} onRun={run} onDirty={dirtyCount} />
          )}
        </div>
      )}
      {/* D130 — ของทำเองในร้าน · ฟอร์มอยู่ในป๊อปอัพ ไม่มีของกรอกค้างบนหน้า ⇒ โหลดใหม่ทุกครั้งที่เปิดส่วนนี้ */}
      {canWrite && view === "prep" && <PrepView boot={data} onReload={onReload} />}

      {adding && (
        <NewItemsModal
          boot={data}
          busy={busy}
          onClose={() => setAdding(false)}
          onSave={async (rows) => {
            setBusy(true);
            setMsg(null);
            try {
              const r = await addItemsAction(entityId, rows);
              if (r.ok) {
                await onReload();
                setMsg({ ok: true, text: `เพิ่มวัตถุดิบแล้ว ${rows.length} รายการ` });
              }
              return r;
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}

/**
 * ช่องค้น + ชิปตัวกรอง ของแต่ละส่วน (D128) — ★ ประกาศนอกคอมโพเนนต์อื่นเสมอ (D71)
 * แสดง "แสดง X จาก Y" เมื่อกรองอยู่ ให้รู้ว่ายังมีแถวที่มองไม่เห็น
 */
function SearchBar<F extends string>({
  query, onQuery, filter, onFilter, labels, shown, total,
}: {
  query: string;
  onQuery: (q: string) => void;
  filter: F;
  onFilter: (f: F) => void;
  labels: Record<F, string>;
  shown: number;
  total: number;
}) {
  const filtering = query.trim() !== "" || filter !== (Object.keys(labels)[0] as F);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="min-w-48 flex-1">
        <SearchInput value={query} onChange={onQuery} placeholder="ค้นชื่อวัตถุดิบ…" aria-label="ค้นชื่อวัตถุดิบ" />
      </div>
      <div className="flex flex-wrap gap-1">
        {(Object.keys(labels) as F[]).map((f) => (
          <TextBtn tone="inherit"
            key={f}
            type="button"
            onClick={() => onFilter(f)}
            className={`rounded-full border px-3 py-1 text-xs ${
              filter === f ? "border-brand-line bg-brand-soft text-brand" : "border-line bg-card text-muted hover:bg-raised"
            }`}
          >
            {labels[f]}
          </TextBtn>
        ))}
      </div>
      {filtering && (
        <span className="text-xs text-faint">
          แสดง {shown} จาก {total}
        </span>
      )}
    </div>
  );
}

/**
 * ปุ่มสลับหน่วยที่กรอก [ลูก | ml] (D104)
 * ★ ประกาศนอกคอมโพเนนต์อื่นเสมอ (ประกาศข้างใน = input ถูกทำลายทุกตัวอักษร · D71)
 * ไม่มีหน่วยซื้อ = โชว์แค่ชื่อหน่วยฐาน (ไม่มีอะไรให้สลับ)
 */
function UnitToggle({
  item, value, onChange,
}: {
  item: Pick<BarItem, "unit" | "packLabel"> & { packSize?: number | "" | null };
  value: QtyUnit;
  onChange: (u: QtyUnit) => void;
}) {
  const hasPack = typeof item.packSize === "number" && item.packSize > 0;
  if (!hasPack) return <span className="text-xs text-muted">{item.unit}</span>;
  return (
    <div className="inline-flex overflow-hidden rounded border border-line text-xs">
      {(["pack", "base"] as const).map((u) => (
        <TextBtn tone="inherit"
          key={u}
          type="button"
          onClick={() => onChange(u)}
          className={`px-2 py-1 ${value === u ? "bg-brand text-on-brand" : "bg-input text-muted"}`}
        >
          {unitLabel(item, u)}
        </TextBtn>
      ))}
    </div>
  );
}

/**
 * โหมดแก้ไขของตารางวัตถุดิบ — แก้ทุกรายการแล้วบันทึกทีเดียว (D104)
 * · ส่งเฉพาะแถวที่เปลี่ยน · upsert คำสั่งเดียว เข้าหมดหรือไม่เข้าเลย
 * · 🚨 ช่องหน่วยที่สูตรใช้ล็อกเมื่อมียอดหรืออยู่ในสูตร — เทาพร้อมเหตุผล (D86: ปุ่มเทาดีกว่าซ่อน)
 * · ค่าเตือนกรอกเป็นหน่วยซื้อได้ ระบบแปลงเก็บเป็นหน่วยฐาน
 */
function ItemsEditor({
  boot, busy, query, filter, onDirty, onCancel, onRun, onDone,
}: {
  boot: BarBoot;
  busy: boolean;
  query: string;
  filter: ItemFilter;
  onDirty: (d: boolean) => void;
  onCancel: () => void;
  onRun: OnRun;
  onDone: () => void;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const [rows, setRows] = useState<ItemEditDraft[]>(() => editDrafts(boot.items));
  // ★ D127: นับเมนูที่ใช้ผ่านช่องเหล้าประจำบ้านด้วย + บอกทางแก้ให้ถูก (เปลี่ยนขวดของช่อง)
  const used = recipeUseCount(boot.menus, refsOf(boot));
  const via = slotNamesByItem(boot.menus, refsOf(boot));
  const plan = planItemEdits(rows, boot.items, used, via);
  const places = placeOptions(boot.items);
  const set = (idx: number, patch: Partial<ItemEditDraft>) =>
    setRows((rs) => rs.map((r, j) => (j === idx ? { ...r, ...patch } : r)));
  // D128 — กรองด้วยข้อมูลที่บันทึกไว้ (ชื่อเดิม) ไม่ใช่ชื่อที่กำลังพิมพ์แก้ ⇒ แถวไม่หายไปกลางคันตอนแก้ชื่อ
  const byId = new Map(boot.items.map((i) => [i.itemId, i]));
  const shown = visibleRows(rows, (r) => itemPasses(byId.get(r.itemId)!, query, filter));
  const hidden = hiddenPendingCount(plan.rows.map((r) => r.itemId), shown.map((x) => x.row.itemId));
  const isDirty = plan.rows.length > 0;
  useEffect(() => {
    onDirty(isDirty);
  }, [isDirty, onDirty]);
  // ออกจากโหมดแก้ไข (ยกเลิก/บันทึกเสร็จ) = ไม่มีของค้างแล้ว
  useEffect(() => () => onDirty(false), [onDirty]);

  return (
    <>
      <p className="mb-2 text-xs text-faint">
        ยอดคงเหลือและต้นทุนแก้ที่นี่ไม่ได้ — ต้องผ่าน <b>รับของ</b> หรือ <b>นับสต็อก</b> เพื่อให้ทุกการเปลี่ยนแปลงมีร่องรอยใน ประวัติ
      </p>
      <div className="overflow-x-auto">
        <table className="tbl tbl-cards">
          <thead>
            <tr>
              <th>#</th>
              <th>ชื่อ</th>
              <th>หน่วยที่สูตรใช้</th>
              <th className="text-right">1 หน่วยซื้อ = กี่หน่วยฐาน</th>
              <th>ป้ายหน่วยซื้อ</th>
              <th>เตือนเมื่อเหลือน้อยกว่า</th>
              <th>จุดเก็บ</th>
              <th>ใช้อยู่</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ row: r, no }) => {
              const idx = no - 1;
              const item = boot.items.find((i) => i.itemId === r.itemId)!;
              const lock = unitLockReason(item, used.get(r.itemId) ?? 0, via.get(r.itemId));
              const lowBase = lowToBase(r.lowQty, r.lowUnit, r.packSize);
              return (
                <tr key={r.itemId}>
                  {/* 🚨 เลขแถวเดิมแม้กรองอยู่ — ข้อความ error อ้างเลขนี้ (B25) */}
                  <td className="text-sm text-faint max-md:hidden">{no}</td>
                  <td className="c-n">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-faint md:hidden">{no}</span>
                      <div className="min-w-0 flex-1 md:w-44 md:flex-none">
                        <TextInput value={r.name} onChange={(e) => set(idx, { name: e.target.value })} aria-label="ชื่อ" />
                      </div>
                    </div>
                  </td>
                  <td className="c-f" data-l="หน่วยที่สูตรใช้">
                    <div className="md:w-20">
                      <TextInput
                        value={r.unit}
                        disabled={!!lock}
                        title={lock ?? undefined}
                        onChange={(e) => set(idx, { unit: e.target.value })}
                        className="disabled:opacity-60"
                      />
                    </div>
                    {lock && <div className="text-xs text-faint md:max-w-[10rem]">🔒 {lock}</div>}
                  </td>
                  <td className="c-f" data-l="1 หน่วยซื้อ = กี่หน่วยฐาน">
                    <div className="md:ml-auto md:w-24">
                      <NumBox value={r.packSize} onChange={(v) => set(idx, { packSize: v })} blankZero placeholder="เช่น 700" />
                    </div>
                  </td>
                  <td className="c-f" data-l="ป้ายหน่วยซื้อ">
                    <div className="md:w-36">
                      <TextInput
                        value={r.packLabel}
                        onChange={(e) => set(idx, { packLabel: e.target.value })}
                        placeholder="เช่น ขวด (700 ml)"
                      />
                    </div>
                  </td>
                  <td className="c-f" data-l="เตือนเมื่อเหลือน้อยกว่า">
                    <div className="flex flex-wrap items-center gap-1 md:flex-nowrap">
                      <div className="min-w-16 flex-1 md:w-20 md:flex-none">
                        <NumBox value={r.lowQty} onChange={(v) => set(idx, { lowQty: v })} blankZero placeholder="ไม่เตือน" />
                      </div>
                      <UnitToggle item={{ ...item, unit: r.unit, packSize: r.packSize, packLabel: r.packLabel }} value={r.lowUnit} onChange={(u) => set(idx, { lowUnit: u })} />
                    </div>
                    {lowBase !== null && r.lowUnit === "pack" && (
                      <div className="text-xs text-faint">= {numText(lowBase)} {r.unit}</div>
                    )}
                  </td>
                  <td className="c-f" data-l="จุดเก็บ">
                    <div className="md:w-32">
                      <SuggestInput value={r.place} onChange={(v) => set(idx, { place: v })} options={places} placeholder="เช่น ตู้เย็น" aria-label="จุดเก็บ" />
                    </div>
                  </td>
                  <td className="c-d text-center">
                    <CellCheck checked={r.active} onChange={(e) => set(idx, { active: e.target.checked })} aria-label={`ใช้งาน ${r.name}`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {shown.length === 0 && <Empty>{noMatchText(rows.length)}</Empty>}
      {hidden > 0 && <p className="mt-2 text-xs text-warn">{hiddenPendingText(hidden)}</p>}
      {plan.errors.length > 0 && <p className="mt-2 text-xs text-warn">ยังบันทึกไม่ได้ — {errorsText(plan.errors)}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={busy || plan.rows.length === 0 || plan.errors.length > 0}
          onClick={async () => {
            const n = plan.rows.length;
            if (await onRun(() => updateItemsAction(entityId, plan.rows), `บันทึกวัตถุดิบแล้ว ${n} รายการ`)) onDone();
          }}
          tone="primary"
        >
          {plan.rows.length > 0 ? `บันทึก ${plan.rows.length} รายการ` : "บันทึก"}
        </Button>
        <Button tone="secondary" type="button" onClick={onCancel}>
          ยกเลิก
        </Button>
        {plan.rows.length === 0 && plan.errors.length === 0 && (
          <span className="text-xs text-faint">ยังไม่ได้แก้อะไร</span>
        )}
      </div>
    </>
  );
}

type OnRun = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) => Promise<boolean>;

const iconBtn =
  "grid h-7 w-7 place-items-center rounded text-muted hover:bg-raised hover:text-crit disabled:opacity-30";

/** ตัวเลือกวัตถุดิบในแถวหนึ่ง — ซ่อนตัวที่แถวอื่นเลือกไปแล้ว (ซ้ำในชุดเดียว = error อยู่ดี · stockBatch) */
function itemOptions(items: readonly BarItem[], rows: readonly { itemId: string }[], idx: number, activeOnly: boolean) {
  const taken = new Set(rows.filter((_, j) => j !== idx).map((r) => r.itemId).filter(Boolean));
  return items.filter((i) => (!activeOnly || i.active !== false) && !taken.has(i.itemId));
}

/** เปลี่ยนแถว idx แล้ว ถ้าเป็นแถวสุดท้ายและเพิ่งถูกกรอก → ต่อแถวว่างให้เอง (กรอกต่อได้ไม่ต้องกดเพิ่มแถว) */
function patchRow<T>(rows: T[], idx: number, patch: Partial<NoInfer<T>>, blank: () => NoInfer<T>, filled: (r: T) => boolean): T[] {
  const next = rows.map((r, j) => (j === idx ? { ...r, ...patch } : r));
  if (idx === next.length - 1 && filled(next[idx])) next.push(blank());
  return next;
}

/** ลบแถว — เหลือแถวเดียวแล้วลบ = ล้างเป็นแถวว่าง (ตารางไม่หายไปทั้งตาราง) */
function dropRow<T>(rows: T[], idx: number, blank: () => T): T[] {
  const next = rows.filter((_, j) => j !== idx);
  return next.length > 0 ? next : [blank()];
}

/**
 * key ของแถวต้องคงที่ — 🪤 ใช้ index เป็น key แล้วลบแถวกลาง ช่อง NumBox (เก็บ buffer ข้อความเอง)
 * จะโชว์ค่าของแถวที่ถูกลบค้างอยู่ในแถวถัดไป
 */
let seq = 0;
type K<T> = T & { k: number };
const keyed = <T,>(blank: () => T) => (): K<T> => ({ ...blank(), k: ++seq });
const newReceive = keyed(blankReceive);
const newItem = keyed(blankNewItem);
const blanks = <T,>(n: number, blank: () => T) => Array.from({ length: n }, blank);

/**
 * รับของเข้าบาร์ — หลายรายการ บันทึกทีเดียว (D103)
 * ★ ช่องราคามีปุ่ม "ใช้ราคาล็อตก่อน" → กดผ่านเลยก็ได้พฤติกรรม "ราคากลาง"
 * 🚨 ทั้งชุดเข้าหมดหรือไม่เข้าเลย — ล้มแล้วแถวยังอยู่ครบ แก้แถวที่ error บอกแล้วกดใหม่
 */
function ReceiveCard({
  boot, busy, onRun, onDirty,
}: {
  boot: BarBoot;
  busy: boolean;
  onRun: OnRun;
  onDirty: (d: boolean) => void;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const [rows, setRows] = useState<K<ReceiveDraft>[]>(() => blanks(3, newReceive));
  const [source, setSource] = useState("");
  // D248 — สัญญาณหลุดก่อนได้คำตอบ: ล็อกฟอร์มไว้ ส่งชุดเดิมซ้ำได้ ของไม่เข้าสองรอบ
  const { send, unsure, reset } = useKeyedSave();
  const { ask, confirmNode } = useConfirm();
  const isDirty = rows.some((r) => r.itemId || r.qtyPack !== "" || r.costTotal !== "");
  useEffect(() => {
    onDirty(isDirty);
  }, [isDirty, onDirty]);

  const plan = planReceive(rows, boot.items);
  // D213 — ราคาว่าง (null) ไม่นับในยอดรวม · ไม่ใช่ของฟรี (ป้ายตัดสินใน lib)
  const totalLabel = receiveTotalLabel(plan.rows, fmt);
  const notes = receivePriceNotes(plan.rows, boot.items);
  const set = (idx: number, patch: Partial<ReceiveDraft>) =>
    setRows((rs) => patchRow(rs, idx, patch, newReceive, (r) => !!r.itemId));

  return (
    <Card title="รับของเข้าบาร์">
      <fieldset disabled={unsure} className="contents">
      {/*
        D128 — ช่องวัตถุดิบเป็น Combobox (พิมพ์ค้นแล้วกดเลือกจากรายการ · ตัวเดียวกับหน้าขาย)
        🚨 ไม่เลือกให้เอง: พิมพ์ค้างไว้แล้วกดที่อื่นโดยไม่แตะรายการ = ช่องยังว่าง (เดาผิด = ของเข้าผิดขวดเงียบ ๆ)
        🪤 เลิกใช้ตาราง: กล่องห่อตารางเลื่อนแนวนอนได้ (overflow) ⇒ ตัดป๊อปอัพรายการของ Combobox ทิ้ง
           ใช้แถวแบบ flex ที่ตัดบรรทัดเองบนจอแคบแทน
      */}
      <div className="hidden gap-2 border-b border-line-soft pb-1 text-xs text-faint sm:flex">
        <span className="w-6">#</span>
        <span className="min-w-48 flex-1">วัตถุดิบ</span>
        <span className="w-24 text-right">จำนวน (หน่วยซื้อ)</span>
        <span className="w-28">เป็นหน่วยฐาน</span>
        <span className="w-32 text-right">ราคาที่จ่ายจริง (บาท)</span>
        <span className="w-7" />
      </div>
      {rows.map((r, idx) => {
        const item = boot.items.find((i) => i.itemId === r.itemId);
        const qtyBase = item && r.qtyPack !== "" ? packToBase(r.qtyPack, item.packSize) : 0;
        // ราคาล็อตล่าสุดต่อหน่วย × ปริมาณที่กำลังจะรับ
        const suggested = item ? Math.round(item.costPerUnit * qtyBase * 100) / 100 : 0;
        return (
          // มือถือ: ชื่อ + ✕ แถวบน · จำนวน + ราคา แถวล่าง (D248)
          <div key={r.k} className="flex flex-wrap items-start gap-2 border-b border-line-soft py-2 max-md:grid max-md:grid-cols-[repeat(2,minmax(0,1fr))_44px]">
            <span className="w-6 pt-2 text-sm text-faint max-md:hidden">{idx + 1}</span>
            <div className="min-w-48 flex-1 max-md:col-span-2 max-md:min-w-0">
              <Combobox
                value={r.itemId}
                onChange={(v) => set(idx, { itemId: v, costTotal: "" })}
                options={itemOptions(boot.items, rows, idx, true).map((i) => ({
                  value: i.itemId,
                  label: `${i.name} (${i.unit})`,
                }))}
                placeholder="พิมพ์ค้นวัตถุดิบ แล้วกดเลือก…"
              />
            </div>
            <div className="w-24 max-md:col-start-1 max-md:w-auto">
              <NumBox value={r.qtyPack} onChange={(v) => set(idx, { qtyPack: v })} blankZero placeholder="จำนวน" />
              {item?.packLabel && <div className="text-right text-xs text-faint">{item.packLabel}</div>}
            </div>
            <div className={`w-28 pt-2 text-sm text-muted max-md:col-span-3 max-md:row-start-3 max-md:w-auto max-md:pt-0 ${item && qtyBase > 0 ? "" : "max-md:hidden"}`}>
              {item && qtyBase > 0 ? `${numText(qtyBase)} ${item.unit}` : "—"}
            </div>
            <div className="w-32 max-md:col-start-2 max-md:row-start-2 max-md:w-auto">
              <NumBox value={r.costTotal} onChange={(v) => set(idx, { costTotal: v })} blankZero placeholder="ราคา" />
              {boot.canSeeCost && suggested > 0 && r.costTotal === "" && (
                <TextBtn tone="inherit"
                  type="button"
                  onClick={() => set(idx, { costTotal: suggested })}
                  className="block w-full text-right text-xs text-muted underline"
                >
                  ใช้ราคาล็อตก่อน ({fmt(suggested)})
                </TextBtn>
              )}
            </div>
            <TextBtn tone="inherit"
              type="button"
              aria-label="ลบแถว"
              onClick={() => setRows((rs) => dropRow(rs, idx, newReceive))}
              className={`${iconBtn} mt-1.5 max-md:col-start-3 max-md:row-start-1 max-md:mt-0`}
            >
              ✕
            </TextBtn>
          </div>
        );
      })}
      <TextBtn tone="inherit"
        type="button"
        onClick={() => setRows((rs) => [...rs, newReceive()])}
        className="mt-2 block text-sm text-muted underline"
      >
        ＋ เพิ่มแถว
      </TextBtn>

      <div className="mt-3 max-w-sm">
        <Field label="ซื้อจาก (ใช้กับทุกรายการในชุดนี้)">
          <TextInput value={source} onChange={(e) => setSource(e.target.value)} placeholder="โรงกลั่น / 7-11" />
        </Field>
      </div>
      </fieldset>

      {/* ⚠️ คีย์ 0 = ของฟรี · ถูกตามเลขคณิต แต่จะทำให้กำไรบาร์ดูดีเกินจริง */}
      {notes.free.length > 0 && (
        <p className="mt-2 text-xs text-warn">
          ราคาเป็น 0: {notes.free.join(" · ")} — ต้นทุนเฉลี่ยจะลดลงและกำไรจะดูดีกว่าความจริง
          ถ้าโรงกลั่นให้ฟรี แนะนำคีย์ราคาส่งไปเลยแล้วหักกลบหลังบ้าน
        </p>
      )}
      {/* D213 — เว้นว่าง = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนคงเดิม (fn_bar_receive 0129) */}
      {notes.blank.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          ไม่ได้กรอกราคา: {notes.blank.join(" · ")} — ต้นทุนต่อหน่วยคงเดิม (ไม่นับเป็นของฟรี) · ได้ฟรีจริงให้พิมพ์ 0
        </p>
      )}
      {notes.noCost.length > 0 && (
        <p className="mt-2 text-xs text-warn">
          ไม่ได้กรอกราคา และยังไม่เคยมีต้นทุน: {notes.noCost.join(" · ")} — ต้นทุนจะยังเป็น 0 (กำไรดูดีเกินจริง)
          จนกว่าจะรับของที่กรอกราคา · แนะนำกรอกราคาที่จ่ายจริงตอนนี้
        </p>
      )}
      {plan.errors.length > 0 && <p className="mt-2 text-xs text-warn">ยังบันทึกไม่ได้ — {errorsText(plan.errors)}</p>}

      {unsure && <UnsureNote />}
      {/* มือถือ: ปุ่มบันทึกค้างเหนือแถบล่าง ไม่ต้องเลื่อนหาหลังกรอกหลายแถว */}
      <div className="max-md:sticky max-md:bottom-(--tabbar) max-md:z-20 max-md:-mx-4 max-md:mt-3 max-md:border-t max-md:border-line max-md:bg-card max-md:px-4 max-md:py-2">
      <Button
        type="button"
        disabled={busy || plan.rows.length === 0 || plan.errors.length > 0}
        onClick={async () => {
          const n = plan.rows.length;
          if (await onRun(() => send((key) => receiveBatchAction(entityId, { key, rows: plan.rows, source })), `รับของเข้าแล้ว ${n} รายการ`)) {
            setRows(blanks(3, newReceive));
          }
        }}
        tone="primary" className="mt-3 max-md:mt-0 max-md:min-h-[48px] max-md:w-full"
      >
        {unsure ? "ส่งอีกครั้ง" : plan.rows.length > 0 ? `รับเข้า ${plan.rows.length} รายการ` : "รับเข้า"}
        {totalLabel && boot.canSeeCost && ` · ${totalLabel}`}
      </Button>
      </div>
      {unsure && (
        <TextBtn
          tone="muted"
          disabled={busy}
          onClick={async () => { if (await ask({ ...UNSURE_CLOSE, confirmText: "แก้ฟอร์มต่อ" })) reset(); }}
          className="mt-1 block text-sm underline"
        >
          ไม่ส่งชุดนี้แล้ว — กลับไปแก้
        </TextBtn>
      )}
      {confirmNode}
      {plan.rows.length === 0 && plan.errors.length === 0 && (
        <p className="mt-1 text-xs text-faint">เลือกวัตถุดิบอย่างน้อย 1 แถว</p>
      )}
    </Card>
  );
}

/**
 * นับสต็อก / ปรับยอด / ของเสีย / ชิม — แสดงวัตถุดิบครบทุกรายการเสมอ (D104)
 * ★ ช่องว่าง = ใช้ค่าในระบบ (ข้าม) · กรอกเฉพาะตัวที่นับแล้วไม่ตรง
 * ★ เลือกหน่วยที่กรอกได้ทีละแถว (ลูก/ขวด หรือ ml) ระบบแปลงเก็บเป็นหน่วยฐาน
 * ★ เก็บค่าที่กรอกไว้ตาม itemId ไม่ใช่ตามลำดับ — เพิ่มวัตถุดิบใหม่ระหว่างนับแล้วค่าไม่เลื่อนแถว
 */
function CountCard({
  boot, busy, onRun, onDirty,
}: {
  boot: BarBoot;
  busy: boolean;
  onRun: OnRun;
  onDirty: (d: boolean) => void;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const [edits, setEdits] = useState<Record<string, CountDraft>>({});
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CountFilter>("all");
  const at = useRef<Record<string, number>>({});
  const items = countItems(boot.items);
  const defaults = new Map(countDrafts(boot.items).map((d) => [d.itemId, d]));
  const rows = items.map((i) => edits[i.itemId] ?? defaults.get(i.itemId)!);
  const plan = planCount(rows, boot.items);
  const set = (d: CountDraft, patch: Partial<CountDraft>) => {
    // เวลาที่นับ = ตอนที่พิมพ์ยอด (D248) — ขายไปหลังจากนั้น ระบบหักให้เอง ไม่ทับ
    if (patch.value !== undefined || patch.unit) at.current[d.itemId] = Date.now();
    setEdits((e) => ({ ...e, [d.itemId]: { ...d, ...patch } }));
  };
  const counted = plan.rows.length + plan.equal.length;
  async function save() {
    const rows = [...plan.rows, ...plan.equal].map((r) => ({
      item: r.itemId, qty: r.qtyAfter, reason: r.reason, note: r.note ?? "",
      ago: Math.max(0, (Date.now() - (at.current[r.itemId] ?? Date.now())) / 1000),
    }));
    let done: ReturnType<typeof savedText> | null = null;
    const ok = await onRun(async () => {
      const r = await countAction(entityId, rows);
      if (r.ok) done = savedText(reviewCount({}, boot.items, (r.data as { rows: CountResultRow[] }).rows));
      return r;
    }, "");
    if (!ok) return;
    setEdits({});
    const res = done as ReturnType<typeof savedText> | null;
    if (res) showToast({ ok: true, warn: res.partial, text: res.text });
  }
  // D128 — กรองแค่ซ่อนแถวบนจอ · planCount ยังคิดจากทุกแถว (ของที่กรอกไว้แล้วถูกซ่อนก็ยังบันทึก)
  const byId = new Map(boot.items.map((i) => [i.itemId, i]));
  const shown = visibleRows(rows, (r) => countPasses(r, byId.get(r.itemId)!, query, filter));
  const filled = rows.filter(countRowFilled).map((r) => r.itemId);
  const hidden = hiddenPendingCount(filled, shown.map((x) => x.row.itemId));
  const isDirty = filled.length > 0;
  useEffect(() => {
    onDirty(isDirty);
  }, [isDirty, onDirty]);

  return (
    <Card title="นับสต็อก / ของเสีย / ชิม">
      <p className="mb-2 text-xs text-faint">
        กรอกเฉพาะตัวที่นับแล้วไม่ตรง — <b>ช่องที่เว้นว่างไว้ใช้ค่าในระบบ</b> · 0 = นับแล้วหมด
      </p>
      <SearchBar
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        labels={COUNT_FILTER_LABEL}
        shown={shown.length}
        total={rows.length}
      />
      <div className="overflow-x-auto">
        <table className="tbl tbl-cards">
          <thead>
            <tr>
              <th>#</th>
              <th>วัตถุดิบ</th>
              <th className="text-right">ระบบเก็บอยู่</th>
              <th>ยอดที่นับได้จริง</th>
              <th className="text-right">เปลี่ยน</th>
              <th>เหตุผล</th>
              <th>หมายเหตุ</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ row: r, no }) => {
              const item = boot.items.find((i) => i.itemId === r.itemId)!;
              const pv = countPreview(r, item);
              return (
                <tr key={r.itemId}>
                  {/* 🚨 เลขแถวเดิมแม้กรองอยู่ — ข้อความ error ของ planCount อ้างเลขนี้ (B25) */}
                  <td className="text-sm text-faint max-md:hidden">{no}</td>
                  <td className="c-t text-sm text-ink">
                    <span className="text-xs font-normal text-faint md:hidden">{no}. </span>
                    {item.name}
                    {item.active === false && (
                      <>
                        {" "}
                        <Badge tone="neutral">เลิกใช้</Badge>
                      </>
                    )}
                  </td>
                  <td className="c-a text-right text-sm text-muted">{stockText(item)}</td>
                  <td className="c-x">
                    <div className="flex items-center gap-1">
                      {/* ★ ไม่ใส่ blankZero — 0 คือคำตอบจริง (นับแล้วหมดเกลี้ยง) · ว่างคือใช้ค่าในระบบ */}
                      <span className="text-xs text-faint md:hidden">นับได้</span>
                      <div className="min-w-0 flex-1 md:w-24 md:flex-none">
                        <NumBox value={r.value} onChange={(v) => set(r, { value: v })} placeholder="ตามระบบ" />
                      </div>
                      <UnitToggle item={item} value={r.unit} onChange={(u) => set(r, { unit: u })} />
                    </div>
                    {pv && r.unit === "pack" && (
                      <div className="text-xs text-faint">= {numText(pv.after)} {item.unit}</div>
                    )}
                  </td>
                  <td className={pv ? "text-sm md:text-right" : "text-right text-sm max-md:hidden"}>
                    {!pv ? (
                      ""
                    ) : pv.diff === 0 ? (
                      <span className="text-faint">เท่าเดิม</span>
                    ) : (
                      <span className={pv.diff < 0 ? "text-crit" : "text-ok"}>
                        {pv.diff > 0 ? "+" : ""}
                        {numText(pv.diff)} {item.unit}
                      </span>
                    )}
                  </td>
                  <td className={pv ? "c-f" : "max-md:hidden"} data-l="เหตุผล">
                    <div className="md:w-32">
                      <Select value={r.reason} onChange={(e) => set(r, { reason: e.target.value })}>
                        {ADJUST_REASONS.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </Select>
                    </div>
                  </td>
                  <td className={pv || r.note ? "c-f" : "max-md:hidden"} data-l="หมายเหตุ">
                    <div className="md:w-40">
                      <TextInput value={r.note} onChange={(e) => set(r, { note: e.target.value })} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {items.length === 0 && <Empty>— ยังไม่มีวัตถุดิบ —</Empty>}
      {items.length > 0 && shown.length === 0 && <Empty>{noMatchText(items.length)}</Empty>}

      {hidden > 0 && <p className="mt-2 text-xs text-warn">{hiddenPendingText(hidden)}</p>}
      {plan.errors.length > 0 && <p className="mt-2 text-xs text-warn">ยังบันทึกไม่ได้ — {errorsText(plan.errors)}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={busy || counted === 0 || plan.errors.length > 0}
          onClick={() => void save()}
          tone="primary"
        >
          {counted > 0 ? `บันทึกการนับ ${counted} รายการ` : "บันทึกการนับ"}
        </Button>
        {Object.keys(edits).length > 0 && (
          <TextBtn tone="inherit" type="button" onClick={() => setEdits({})} className="text-sm text-muted underline">
            ล้างที่กรอก
          </TextBtn>
        )}
      </div>
      {plan.same > 0 && (
        <p className="mt-1 text-xs text-faint">กรอกไว้ตรงกับระบบ {plan.same} รายการ — ยอดไม่เปลี่ยน จดไว้ว่านับแล้ว</p>
      )}
      {plan.rows.length === 0 && plan.same === 0 && plan.errors.length === 0 && (
        <p className="mt-1 text-xs text-faint">ยังไม่ได้กรอกยอดที่นับได้สักรายการ</p>
      )}
    </Card>
  );
}

/** หน้านับบนมือถือ (D248) — แยกคอมโพเนนต์ให้สมองของการนับอยู่เฉพาะตอนที่ใช้จริง */
function CountOnPhone({ boot, active, onReload, onKept, onSetPlaces }: {
  boot: BarBoot;
  active: boolean;
  onReload: () => Promise<void>;
  onKept: (kept: boolean) => void;
  onSetPlaces: () => void;
}) {
  const c = useCount({ boot, active, onReload });
  const kept = Object.keys(c.book).some((id) => c.byId.has(id));
  useEffect(() => { onKept(kept); return () => onKept(false); }, [kept, onKept]);
  return <CountPhone c={c} onSetPlaces={onSetPlaces} />;
}

/** เพิ่มวัตถุดิบหลายรายการในป๊อปอัพเดียว (D103) — แก้รายการเดิมยังใช้ ItemModal ตัวเดิม */
function NewItemsModal({
  boot, busy, onClose, onSave,
}: {
  boot: BarBoot;
  busy: boolean;
  onClose: () => void;
  onSave: (rows: NewItemRow[]) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [rows, setRows] = useState<K<NewItemDraft>[]>(() => blanks(3, newItem));
  const plan = planNewItems(rows, boot.items);
  const places = placeOptions(boot.items);
  const set = (idx: number, patch: Partial<NewItemDraft>) =>
    setRows((rs) => patchRow(rs, idx, patch, newItem, (r) => !!r.name.trim()));

  const save = async () => {
    if (busy || plan.rows.length === 0 || plan.errors.length > 0) return;
    const r = await onSave(plan.rows);
    if (r.ok) onClose();
    else showToast({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
  };

  return (
    <Modal
      title="เพิ่มวัตถุดิบ"
      onClose={onClose}
      onSubmit={() => void save()}
      busy={busy}
      size="xl"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            type="button"
            disabled={busy || plan.rows.length === 0 || plan.errors.length > 0}
            onClick={() => void save()}
            tone="primary"
          >
            {plan.rows.length > 0 ? `บันทึก ${plan.rows.length} รายการ` : "บันทึก"}
          </Button>
        </>
      }
    >
      <div>
        <p className="mb-3 text-xs text-faint">
          🚨 <b>หน่วยที่สูตรใช้</b> คือหน่วยที่สูตรกิน ไม่ใช่หน่วยที่ซื้อ — เหล้าควรเป็น <b>ml</b> ไม่ใช่ขวด
          ไม่งั้นขาย 1 แก้วแล้วสต็อกกลายเป็นเศษทศนิยมของขวด · ยอดคงเหลือเริ่มที่ 0 แล้วค่อย <b>รับของเข้า</b>
        </p>
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th>#</th>
                <th>ชื่อ</th>
                <th>หน่วยที่สูตรใช้</th>
                <th className="text-right">1 หน่วยซื้อ = กี่หน่วยฐาน</th>
                <th>ป้ายหน่วยซื้อ</th>
                <th className="text-right">เตือนเมื่อเหลือน้อยกว่า</th>
                <th>จุดเก็บ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => (
                <tr key={r.k}>
                  <td className="text-sm text-faint max-md:hidden">{idx + 1}</td>
                  <td className="c-n">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-faint md:hidden">{idx + 1}</span>
                      <div className="min-w-0 flex-1 md:w-36 md:flex-none">
                        <TextInput value={r.name} onChange={(e) => set(idx, { name: e.target.value })} aria-label="ชื่อ" placeholder="ชื่อวัตถุดิบ" />
                      </div>
                    </div>
                  </td>
                  <td className="c-f" data-l="หน่วยที่สูตรใช้">
                    <div className="md:w-16">
                      <TextInput value={r.unit} onChange={(e) => set(idx, { unit: e.target.value })} />
                    </div>
                  </td>
                  <td className="c-f" data-l="1 หน่วยซื้อ = กี่หน่วยฐาน">
                    <div className="md:ml-auto md:w-20">
                      <NumBox value={r.packSize} onChange={(v) => set(idx, { packSize: v })} blankZero placeholder="เช่น 700" />
                    </div>
                  </td>
                  <td className="c-f" data-l="ป้ายหน่วยซื้อ">
                    <div className="md:w-32">
                      <TextInput
                        value={r.packLabel}
                        onChange={(e) => set(idx, { packLabel: e.target.value })}
                        placeholder="เช่น ขวด (700 ml)"
                      />
                    </div>
                  </td>
                  <td className="c-f" data-l="เตือนเมื่อเหลือน้อยกว่า">
                    <div className="flex flex-wrap items-center gap-1 md:flex-nowrap">
                      <div className="min-w-16 flex-1 md:w-20 md:flex-none">
                        <NumBox value={r.lowQty} onChange={(v) => set(idx, { lowQty: v })} blankZero placeholder="ไม่เตือน" />
                      </div>
                      <UnitToggle item={r} value={r.lowUnit} onChange={(u) => set(idx, { lowUnit: u })} />
                    </div>
                    {r.lowUnit === "pack" && r.packSize !== "" && r.packSize > 0 && r.lowQty !== "" && r.lowQty > 0 && (
                      <div className="text-xs text-faint">
                        = {numText(lowToBase(r.lowQty, r.lowUnit, r.packSize) ?? 0)} {r.unit}
                      </div>
                    )}
                  </td>
                  <td className="c-f" data-l="จุดเก็บ">
                    <div className="md:w-24">
                      <SuggestInput value={r.place} onChange={(v) => set(idx, { place: v })} options={places} placeholder="เช่น ตู้เย็น" aria-label="จุดเก็บ" />
                    </div>
                  </td>
                  <td className="c-d">
                    <TextBtn tone="inherit"
                      type="button"
                      aria-label="ลบแถว"
                      onClick={() => setRows((rs) => dropRow(rs, idx, newItem))}
                      className={iconBtn}
                    >
                      ✕
                    </TextBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TextBtn tone="inherit"
          type="button"
          onClick={() => setRows((rs) => [...rs, newItem()])}
          className="mt-2 block text-sm text-muted underline"
        >
          ＋ เพิ่มแถว
        </TextBtn>

        {plan.errors.length > 0 && <p className="mt-2 text-xs text-warn">ยังบันทึกไม่ได้ — {errorsText(plan.errors)}</p>}
        {/* ★ D134 — ผลการบันทึกขึ้นป้ายลอยเหนือป๊อปอัพ (z สูงกว่า) จึงไม่โดนบังแบบที่ D71 เจอ */}
      </div>
    </Modal>
  );
}

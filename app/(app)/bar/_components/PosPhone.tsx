"use client";

/**
 * หน้าขายบาร์บนมือถือ (D247 · รอบ 2 ของโครงมือถือ)
 *
 * เดิม: หัวข้อ + โหมดบูธ + การ์ดบิล + หมวด + ช่องค้น กินที่ ~700px ก่อนถึงเมนูตัวแรก
 * ตอนนี้: บิลกับหมวดเป็นแถบบางค้างใต้แถบบน เมนูอยู่ต้นจอเสมอ · แถบล่าง = ของรอส่ง + ปุ่มที่ควรกดต่อปุ่มเดียว
 *
 * · แตะการ์ด = +1 · กดค้าง (หรือ ⋯) = จำนวน/ส่วนลด/สูตร · ปัดซ้าย-ขวา (หรือแตะหมวด) = เปลี่ยนหมวด
 * · แตะเมนูทั้งที่ยังไม่มีบิล = ถามชื่อบิล แล้วใส่เมนูนั้นให้เลย (เดิมการ์ดเทาทั้งจอ)
 * ★ ของที่ปัด/กดค้างได้ทุกอย่างมีปุ่มด้วย
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BarMenu, CartLine } from "@/lib/bar/types";
import { menuWarning } from "@/lib/bar/recipe";
import { CUSTOMER_CHIP_HINT, customerChipLabel } from "@/lib/bar/menuFilter";
import { trayBar } from "@/lib/bar/tray";
import { swallowTap, useHold } from "@/lib/shared/hold";
import { useNoFling } from "@/lib/shared/noFling";
import { SwipePages } from "@/lib/shared/swipePages";
import { useTopbar } from "@/lib/shared/useTopbar";
import { Empty, SearchInput, Select, TextBtn, fmt } from "@/lib/shared/ui";
import { IconAlert, IconChevronDown, IconPlus, IconSearch } from "@/lib/shared/icons";
import { Button } from "@/lib/shared/page";
import { BillSheet, ClosedSheet, MenuSheet, NewBillSheet } from "./PosSheets";
import { DayNoticeText, StrandedNote } from "./PosNotes";
import type { Pos } from "./usePos";

/** 200.00 → 200 (การ์ดแคบ) */
const short = (v: number) => fmt(v).replace(/\.00$/, "");
const chip = (on: boolean) =>
  `shrink-0 rounded-xl px-3 text-left ${on ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"}`;

type Wanted = { menu: Pick<BarMenu, "menuId" | "name" | "price">; line: Partial<CartLine> };

export function PosPhone({ p }: { p: Pos }) {
  const { data, booth, canWrite } = p;
  useTopbar();
  const [finding, setFinding] = useState(false);
  /** แผ่นเปิดบิล · `add` = เมนูที่แตะไว้ก่อนมีบิล */
  const [opening, setOpening] = useState<{ add?: Wanted } | null>(null);
  const [options, setOptions] = useState<string | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const strips = useRef<HTMLDivElement>(null);
  const bills = useRef<HTMLDivElement>(null);
  const cats = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const edge = () => (strips.current?.getBoundingClientRect().bottom ?? 0) + 8;

  // บิล/หมวดที่เลือกต้องอยู่ในสายตาเสมอ
  const keep = (box: HTMLDivElement | null) => {
    const on = box?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (box && on) box.scrollTo({ left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
  };
  useEffect(() => keep(bills.current), [p.saleNo]);
  // เปลี่ยนหมวด = เริ่มที่เมนูตัวแรกของหมวด (อยู่บนสุดอยู่แล้วไม่ต้องขยับ)
  const last = useRef(p.cat);
  useLayoutEffect(() => {
    if (last.current === p.cat) return;
    last.current = p.cat;
    keep(cats.current);
    const g = grid.current;
    const up = g ? g.getBoundingClientRect().top - edge() : 0;
    if (up < 0) window.scrollBy({ top: up, behavior: "instant" });
  }, [p.cat]);
  // ไม่มีบิลให้ดูแล้ว (ปิด/ทิ้ง/ปิดจากอีกเครื่อง) — แผ่นบิลต้องไม่รอเด้งขึ้นกับบิลถัดไป
  const { sheet, setSheet, trayKey, justClosed } = p;
  useEffect(() => { if (sheet && (!trayKey || justClosed)) setSheet(false); }, [sheet, setSheet, trayKey, justClosed]);

  function pick(menu: Wanted["menu"], line: Partial<CartLine> = {}) {
    if (!trayKey) { setOpening({ add: { menu, line } }); return; }
    navigator.vibrate?.(8);
    p.addToCart(menu, line);
  }
  const hold = useHold(420, (at) => {
    const id = at.target.closest<HTMLElement>("[data-menu]")?.dataset.menu;
    if (!id) return;
    swallowTap();
    setOptions(id);
  });
  const menu = options ? data.menus.find((m) => m.menuId === options) : undefined;

  const pageOf = (k: string) => {
    const list = finding ? p.menusIn("") : k === p.cat ? p.shown : p.menusIn(k);
    return (
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
        {list.map((m) => (
          <MenuCard
            key={m.menuId}
            menu={m}
            pending={p.pendingByMenu.get(m.menuId) ?? 0}
            canWrite={canWrite}
            onPick={() => (canWrite ? pick(m) : setOptions(m.menuId))}
            onLess={() => p.takeOne(m.menuId)}
            onMore={() => setOptions(m.menuId)}
          />
        ))}
        {list.length === 0 && <div className="col-span-2"><Empty>— ไม่พบเมนู —</Empty></div>}
        {canWrite && (
          <TextBtn tone="muted" onClick={() => p.setNewMenu(true)} className="flex min-h-[92px] items-center justify-center gap-1 rounded-xl border border-dashed border-line text-sm">
            <IconPlus size={16} /> เมนูใหม่
          </TextBtn>
        )}
      </div>
    );
  };
  const cust = p.customerId ? data.customers.find((c) => c.customerId === p.customerId) : undefined;

  return (
    <div className="pb-24">
      {!booth && p.dayNotice && (
        <div className="mb-2 rounded-lg bg-warn-bg px-3 text-sm text-warn">
          <TextBtn tone="inherit" aria-expanded={noticeOpen} onClick={() => setNoticeOpen((v) => !v)} className="flex w-full items-center gap-2 text-left">
            <IconAlert size={16} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {p.dayNotice.soon ? `อีก ${p.dayNotice.soon.minutesLeft} นาทีจะตัดรอบวันขาย` : `บิลค้างจากวันขายก่อน ${p.dayNotice.stale.length} ใบ`}
            </span>
            <IconChevronDown size={16} className={`shrink-0 ${noticeOpen ? "rotate-180" : ""}`} />
          </TextBtn>
          {noticeOpen && <div className="space-y-1 pb-2"><DayNoticeText p={p} /></div>}
        </div>
      )}
      <StrandedNote p={p} />

      <div ref={strips} className="sticky top-(--topbar) z-30 -mx-4 mb-2 space-y-2 border-b border-line-soft bg-page px-4 py-2">
        {booth ? (
          <div className="flex items-center gap-2">
            <TextBtn tone="inherit" onClick={() => p.setBooth(false)} className={`${chip(true)} whitespace-nowrap text-sm`}>โหมดบูธ ✕</TextBtn>
            <Select aria-label="ช่องทางขาย" value={p.boothChannel} onChange={(e) => p.setBoothChannel(e.target.value)} className="min-w-0 flex-1">
              <option>บาร์</option>
              {data.settings.channels.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </div>
        ) : (
          <div className="flex gap-2">
            {canWrite && (
              <Button tone={data.openSales.length === 0 ? "primary" : "secondary"} size="sm" aria-label="เปิดบิลใหม่" disabled={p.busy} onClick={() => setOpening({})} className="shrink-0">
                <IconPlus size={18} />{data.openSales.length === 0 && " เปิดบิล"}
              </Button>
            )}
            <div ref={bills} role="group" aria-label="บิลที่เปิดอยู่" className="tabbar relative flex min-w-0 flex-1 gap-2 overflow-x-auto overscroll-x-contain">
              {data.openSales.map((s) => {
                const on = p.saleNo === s.saleNo;
                const waiting = p.pendingOf(s.saleNo);
                return (
                  <TextBtn key={s.saleNo} tone="inherit" aria-pressed={on} onClick={() => (on ? setSheet(true) : p.setSaleNo(s.saleNo))} className={`${chip(on)} leading-tight`}>
                    <span className="block max-w-[9rem] truncate text-sm font-semibold">{s.tabName || p.custOf(s.customerId) || s.saleNo}</span>
                    <span className="tnum block text-xs opacity-80">
                      {short(p.saleTotal(s))}{waiting > 0 && !on && <b className="text-warn"> · รอส่ง {waiting}</b>}
                    </span>
                  </TextBtn>
                );
              })}
              <TextBtn tone="muted" onClick={() => p.setBooth(true)} className="shrink-0 whitespace-nowrap px-2 text-sm">ขายแบบบูธ</TextBtn>
            </div>
          </div>
        )}
        {finding ? (
          <div className="flex items-center gap-1">
            <SearchInput autoFocus value={p.q} onChange={p.setQ} placeholder="ค้นชื่อ · โน้ต · แก้ว · วิธีชง" className="min-w-0 flex-1" />
            <TextBtn onClick={() => { p.setQ(""); setFinding(false); }} className="shrink-0 px-2 text-sm">ยกเลิก</TextBtn>
          </div>
        ) : (
          <div className="flex gap-1">
            <TextBtn tone="muted" aria-label="ค้นเมนู" onClick={() => setFinding(true)} className="grid shrink-0 place-items-center"><IconSearch size={20} /></TextBtn>
            <div ref={cats} role="group" aria-label="หมวดเมนู" className="tabbar relative flex min-w-0 flex-1 gap-1.5 overflow-x-auto overscroll-x-contain">
              {/* ★ ชิปกรองเป็น "มุมมอง" ไม่ใช่สิทธิ์ — โผล่เฉพาะเมื่อบิลนี้มีลูกค้า (golden B9) */}
              {cust && (
                <TextBtn tone="inherit" aria-label={customerChipLabel(p.custOf(cust.customerId))} data-on={p.chipOn} onClick={() => p.setChipOn(!p.chipOn)} className={`${chip(p.chipOn)} max-w-[10rem] truncate text-sm`}>
                  {customerChipLabel(p.custOf(cust.customerId))}
                </TextBtn>
              )}
              {[{ categoryId: "", name: "ทั้งหมด" }, ...data.categories].map((c) => (
                <TextBtn key={c.categoryId} tone="inherit" aria-pressed={p.cat === c.categoryId} onClick={() => p.setCat(c.categoryId)} className={`${chip(p.cat === c.categoryId)} whitespace-nowrap text-sm`}>
                  {c.name}
                </TextBtn>
              ))}
            </div>
          </div>
        )}
      </div>

      {cust && p.chipOn && (
        <p className="mb-2 text-xs text-muted">
          {!p.custExtra ? "กำลังโหลดของโปรด/ประวัติการสั่ง…" : "error" in p.custExtra ? <span className="text-warn">{p.custExtra.error}</span> : CUSTOMER_CHIP_HINT}
        </p>
      )}

      <div ref={grid} {...hold} className="no-callout select-none">
        <SwipePages
          keys={finding ? [""] : ["", ...data.categories.map((c) => c.categoryId)]}
          active={finding ? "" : p.cat}
          onPick={p.setCat}
          page={pageOf}
          edge={edge}
          on={!finding}
        />
      </div>

      <TrayBar p={p} onOpen={() => setOpening({})} />

      {sheet && trayKey && !justClosed && <BillSheet p={p} onClose={() => setSheet(false)} />}
      {menu && (
        <MenuSheet
          key={menu.menuId}
          p={p}
          menu={menu}
          onClose={() => setOptions(null)}
          onAdd={(line) => { setOptions(null); pick(menu, line); }}
        />
      )}
      {opening && (
        <NewBillSheet
          p={p}
          reason={opening.add ? `เปิดบิลก่อน แล้วจะใส่ ${opening.add.menu.name} ให้เลย` : null}
          onOpened={(no) => { if (opening.add) p.addToCart(opening.add.menu, opening.add.line, no); setOpening(null); }}
          onClose={() => setOpening(null)}
        />
      )}
      <ClosedSheet p={p} />
    </div>
  );
}

/** การ์ดเมนู — แตะที่ไหนก็ได้ = +1 · มุมล่าง: − (มีของรอส่ง) และ ⋯ */
function MenuCard({ menu, pending, canWrite, onPick, onLess, onMore }: {
  menu: BarMenu;
  pending: number;
  canWrite: boolean;
  onPick: () => void;
  onLess: () => void;
  onMore: () => void;
}) {
  const warn = menuWarning(menu);
  return (
    <div data-menu={menu.menuId} className={`relative rounded-xl border ${pending > 0 ? "border-brand bg-brand-soft" : "border-line bg-card"}`}>
      {pending > 0 && (
        <span aria-label={`รอส่ง ${pending}`} className="absolute -right-1 -top-1 z-10 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-on-brand shadow">{pending}</span>
      )}
      <TextBtn tone="inherit" onClick={onPick} aria-label={`${canWrite ? "เพิ่ม" : "ดู"} ${menu.name} ${short(menu.price)} บาท`} className="flex h-full min-h-[92px] w-full flex-col rounded-xl px-3 pb-11 pt-2.5 text-left active:bg-raised">
        <span className="line-clamp-2 break-words text-[15px] font-medium leading-snug text-ink">{menu.name}</span>
        {warn && <span className="text-xs text-warn">ยังไม่ตัดสต็อก</span>}
      </TextBtn>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center">
        {pending > 0 && canWrite && (
          <TextBtn tone="brand" aria-label={`ลด ${menu.name}`} onClick={onLess} className="pointer-events-auto text-2xl font-bold">−</TextBtn>
        )}
        <span className={`tnum flex-1 text-sm text-muted ${pending > 0 && canWrite ? "text-center" : "pl-3"}`}>{short(menu.price)}</span>
        <TextBtn tone="muted" aria-label={`ตัวเลือกของ ${menu.name}`} onClick={onMore} className="pointer-events-auto text-xl font-bold">⋯</TextBtn>
      </div>
    </div>
  );
}

/** แถบเหนือแถบล่าง: บิลที่ขายอยู่ + ของรอส่ง · ปุ่มหลักปุ่มเดียว (lib/bar/tray) · แตะ/ปัดขึ้น = เปิดแผ่นบิล */
function TrayBar({ p, onOpen }: { p: Pos; onOpen: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<{ y: number; ours: boolean } | null>(null);
  useNoFling(box, () => Boolean(from.current?.ours), true);
  const { sale, booth } = p;
  const s = trayBar({ canWrite: p.canWrite, booth, hasSale: Boolean(sale), tray: p.tray, flying: p.flying, billed: p.billLines });
  const see = () => { if (p.trayKey) p.setSheet(true); else if (p.canWrite) onOpen(); };
  const act = { open: onOpen, send: () => void p.sendTray(), check: () => void p.reload(), pay: p.startPay, sending: undefined, none: undefined }[s.action];
  const who = booth ? `ขายเร็ว${p.boothCustomer ? ` · ${p.custOf(p.boothCustomer)}` : ""}` : sale ? sale.tabName || p.custOf(sale.customerId) || sale.saleNo : "ยังไม่ได้เลือกบิล";
  return (
    <div
      ref={box}
      data-traybar={s.action}
      onPointerDown={(e) => { from.current = { y: e.clientY, ours: false }; }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f || !p.trayKey) return;
        if (f.y - e.clientY > 6) f.ours = true;
        if (f.y - e.clientY > 28) { from.current = null; swallowTap(); p.setSheet(true); }
      }}
      onPointerUp={() => { from.current = null; }}
      onPointerCancel={() => { from.current = null; }}
      className={`fixed inset-x-0 bottom-(--tabbar) z-30 flex touch-none items-center gap-2 border-t bg-card px-3 py-2 shadow-lg ${p.lastAdded ? "border-brand" : "border-line"}`}
    >
      <TextBtn tone="inherit" onClick={see} aria-label={p.trayKey ? `ดูบิล ${who}` : who} className="min-w-0 flex-1 text-left">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-ink">{who}</span>
          {p.trayKey && <b className="tnum shrink-0 text-base text-ink">{fmt(p.totals.grandTotal)}</b>}
        </span>
        <span role="status" className={`block truncate text-xs ${s.action === "check" ? "text-warn" : p.lastAdded ? "font-medium text-brand" : "text-muted"}`}>{s.text}</span>
      </TextBtn>
      {s.label && s.action !== "none" && (
        <Button tone="primary" disabled={p.busy || !act} onClick={act} className="shrink-0">{s.label}</Button>
      )}
    </div>
  );
}

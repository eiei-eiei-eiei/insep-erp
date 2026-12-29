"use client";

/**
 * การ์ดรายการบนมือถือ (D244) — ตัวกลางเดียวของทั้งแอป
 *
 *   แตะการ์ด = ดูรายละเอียด · ปัดซ้าย = เผยปุ่ม · ปัดขวา = เปิดงานที่ทำบ่อย (`lead` · D248) · ⋮ = ปุ่มเดียวกันทั้งหมด (คนที่ปัดไม่ได้/ไม่รู้ว่าปัดได้ + ปุ่มเทาพร้อมเหตุผล)
 *
 *   <ListCard title="ร้าน ก" amount="−1,200.00" sub="28/12/2026 · รายจ่าย" meta="ปกติ"
 *             onOpen={() => view(id)} openLabel="ดูบิล TX-1" actions={actions} />
 *
 * · `actions` ต้องมาจากตัวตัดสินใน `lib/` (สิทธิ์ + ล็อก) ตัวเดียวกับปุ่มบนจอคอม — ดู `rowAction.ts`
 * · 🚨 ปัด = แค่เผยปุ่ม ไม่มี "ปัดสุดแล้วทำทันที" · ยกเลิก/ลบ ยังต้องผ่าน `useConfirm()` ใน onClick ของผู้เรียก
 * · งานขั้นถัดไป (ชำระ · รับเงิน) ห้ามซ่อนหลังการปัดอย่างเดียว — วางปุ่มบนหน้าการ์ดผ่าน `children`
 * · ใช้เฉพาะจอมือถือ (`usePhone()`) · จอคอมยังเป็นตาราง · ห้ามวางในกรอบ overflow-x-auto (แย่งนิ้วกัน)
 * · กติกาการปัดอยู่ `swipe.ts` (มีเทส) ไฟล์นี้แค่ทำตามผล
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./page";
import { Modal } from "./modal";
import { IconMore } from "./icons";
import { useNoFling } from "./noFling";
import { menuNotes, quickActions, type RowAction } from "./rowAction";
import { SWIPE_BTN_W, SWIPE_LEAD_W, SWIPE_MAX_BTNS, swipeIntent, swipeLead, swipeOffset, swipeOpens } from "./swipe";
import { swallowTap } from "./hold";

export type CardAction = RowAction & {
  icon?: React.ReactNode;
  onClick: () => void;
  /** กำลังบันทึกอยู่ — กันกดซ้ำ (คนละเรื่องกับ `reason` ที่ทำไม่ได้เลย) */
  disabled?: boolean;
};

const HINT_KEY = "insep:swipe-hint";
/** หลังปล่อยนิ้วจากการปัด เบราว์เซอร์ยิง click ตามมา — ช่วงนี้ต้องไม่นับเป็นการแตะดู */
const CLICK_AFTER_SWIPE_MS = 80;

type Drag = { id: number; x: number; y: number; base: number; on: boolean; now: number; lx: number; lt: number; v: number };

export function ListCard({
  title, amount, sub, meta, onOpen, openLabel, actions = [], swipe, lead, menuTitle, flat, faded, hint, children, below,
}: {
  title: React.ReactNode;
  amount?: React.ReactNode;
  /** บรรทัดรอง (วันที่ · ประเภท · รายละเอียด) */
  sub?: React.ReactNode;
  /** มุมขวาใต้ยอด (สถานะ · คงเหลือ) */
  meta?: React.ReactNode;
  onOpen?: () => void;
  /** คำอ่านของการแตะการ์ด (screen reader) เช่น "ดูบิล TX-1" */
  openLabel?: string;
  actions?: CardAction[];
  /** key ของปุ่มหลังการปัด เรียงตามนี้ (รายการที่มีปุ่มเกิน 3) · ไม่ส่ง = 3 ปุ่มแรกที่กดได้ · ⋮ มีครบทุกปุ่มเสมอ */
  swipe?: readonly string[];
  /** key ของงานที่เปิดเมื่อปัดขวา — 🚨 ต้องเป็นปุ่มที่แค่เปิดฟอร์ม/เอกสาร (ห้ามบันทึก/ลบทันที) · อยู่ใน ⋮ ด้วยเสมอ */
  lead?: string;
  /** หัวแผ่น ⋮ · ไม่ส่ง = ใช้ title */
  menuTitle?: React.ReactNode;
  /** true = แถวเรียบมีเส้นคั่น (รายการยาวใน statement) · ปกติ = การ์ดมีกรอบ */
  flat?: boolean;
  /** รายการที่ยกเลิกแล้ว */
  faded?: boolean;
  /** การ์ดใบแรกของรายการ — ขยับให้เห็นครั้งเดียวว่าปัดได้ */
  hint?: boolean;
  /** ใต้ข้อความ เต็มความกว้าง (ตัวเลขย่อย · ปุ่มขั้นถัดไป) */
  children?: React.ReactNode;
  /** นอกส่วนที่ปัดได้ (ฟอร์มที่กางออก) */
  below?: React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const acts = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const swipedAt = useRef(0);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const [menu, setMenu] = useState(false);
  const quick = quickActions(actions, SWIPE_MAX_BTNS, swipe);
  const width = quick.length * SWIPE_BTN_W;
  const first = lead ? actions.find((a) => a.key === lead && !a.reason) : undefined;
  const leadW = first ? SWIPE_LEAD_W : 0;
  const leadBox = useRef<HTMLDivElement>(null);

  const move = useCallback((x: number, animate: boolean) => {
    const f = face.current;
    const a = acts.current;
    const l = leadBox.current;
    if (!f || (!a && !l)) return;
    f.style.transition = animate ? "transform .22s cubic-bezier(.2,.8,.2,1)" : "none";
    f.style.transform = x ? `translateX(${x}px)` : "";
    if (a && x < 0) a.style.visibility = "visible";
    if (l && x > 0) l.style.visibility = "visible";
    // ปิดแล้วค่อยซ่อนปุ่ม (ซ่อนด้วย visibility ⇒ Tab/screen reader ไม่เจอปุ่มที่มองไม่เห็น)
    if (!x) setTimeout(() => {
      if (openRef.current || drag.current?.on) return;
      if (a) a.style.visibility = "hidden";
      if (l) l.style.visibility = "hidden";
    }, 230);
  }, []);
  const settle = useCallback((next: boolean, w: number) => {
    openRef.current = next;
    setOpen(next);
    move(next ? -w : 0, true);
  }, [move]);

  // ปัดแล้วกดปุ่มที่เผยออกมาต้องติดตั้งแต่ครั้งแรก
  useNoFling(face, () => Boolean(drag.current?.on), width + leadW > 0);

  // แตะที่อื่น = ปิด (เปิดค้างได้ทีละใบ)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) settle(false, 0); };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, settle]);
  // ปุ่มเปลี่ยนจำนวนระหว่างที่เปิดค้าง (บันทึกเสร็จแล้วสถานะเปลี่ยน) = ปิด ไม่ค้างผิดตำแหน่ง
  useEffect(() => { if (openRef.current) settle(false, 0); }, [width, settle]);

  // ใบ้ครั้งเดียวต่อเครื่องว่าปัดได้
  const canHint = Boolean(hint) && width > 0;
  useEffect(() => {
    if (!canHint) return;
    if (!window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try { if (localStorage.getItem(HINT_KEY)) return; } catch { return; }
    let back: ReturnType<typeof setTimeout> | undefined;
    const go = setTimeout(() => {
      if (drag.current || openRef.current || !face.current?.offsetParent) return;
      try { localStorage.setItem(HINT_KEY, "1"); } catch { /* จำไม่ได้ก็แค่ใบ้อีกครั้ง */ }
      move(-56, true);
      back = setTimeout(() => { if (!drag.current && !openRef.current) move(0, true); }, 650);
    }, 700);
    return () => { clearTimeout(go); if (back) { clearTimeout(back); move(0, false); } };
  }, [canHint, move]);

  function onDown(e: React.PointerEvent) {
    if (width + leadW === 0 || e.button !== 0) return;
    if ((e.target as Element).closest("input,select,textarea")) return;
    drag.current = {
      id: e.pointerId, x: e.clientX, y: e.clientY, base: openRef.current ? -width : 0,
      on: false, now: 0, lx: e.clientX, lt: e.timeStamp, v: 0,
    };
  }
  function onMove(e: React.PointerEvent) {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    if (!g.on) {
      const what = swipeIntent(dx, e.clientY - g.y);
      if (what === "scroll") drag.current = null;
      if (what !== "swipe") return;
      g.on = true;
      try { face.current?.setPointerCapture(e.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
    }
    g.v = (e.clientX - g.lx) / Math.max(1, e.timeStamp - g.lt);
    g.lx = e.clientX;
    g.lt = e.timeStamp;
    g.now = swipeOffset(g.base, dx, width, leadW);
    move(g.now, false);
    if (leadW && leadBox.current) leadBox.current.dataset.go = String(g.now > leadW * 0.55);
  }
  function onUp(e: React.PointerEvent) {
    const g = drag.current;
    drag.current = null;
    if (!g?.on) return;
    swipedAt.current = Date.now();
    if (first && e.type === "pointerup" && g.now > 0 && swipeLead({ x: g.now, v: g.v, lead: leadW })) {
      settle(false, 0);
      if (first.disabled) return;
      navigator.vibrate?.(8);
      swallowTap(); // แผ่นที่กำลังเปิดต้องไม่โดนแตะจากนิ้วเดียวกัน
      first.onClick();
      return;
    }
    settle(swipeOpens({ x: g.now, v: g.v, width }), width);
  }
  function onClickCapture(e: React.MouseEvent) {
    const justSwiped = Date.now() - swipedAt.current < CLICK_AFTER_SWIPE_MS;
    if (!justSwiped && !openRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (!justSwiped) settle(false, 0); // แตะการ์ดที่เปิดค้างอยู่ = ปิด ไม่ใช่ดู
  }
  const fire = (a: CardAction) => { settle(false, 0); setMenu(false); a.onClick(); };
  const notes = menuNotes(actions);

  return (
    <>
      <div
        ref={root}
        className={flat ? "border-t border-line-soft first:border-t-0" : "overflow-hidden rounded-lg border border-line"}
      >
        <div className="relative overflow-hidden bg-raised">
          {first && (
            <div
              ref={leadBox}
              aria-hidden
              style={{ visibility: "hidden", width: SWIPE_LEAD_W }}
              className="absolute inset-y-0 left-0 flex flex-col items-center justify-center gap-1 bg-brand-soft px-2 text-center text-xs font-semibold leading-tight text-brand data-[go=true]:bg-brand data-[go=true]:text-on-brand"
            >
              {first.icon}
              {first.label}
            </div>
          )}
          {width > 0 && (
            <div ref={acts} style={{ visibility: "hidden" }} className="absolute inset-y-0 right-0 flex">
              {quick.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  disabled={a.disabled}
                  onClick={() => fire(a)}
                  style={{ width: SWIPE_BTN_W }}
                  className={`flex min-h-[44px] flex-col items-center justify-center gap-1 px-1 text-center text-xs font-semibold leading-tight disabled:opacity-50 ${SWIPE_TONE[a.tone ?? "plain"]}`}
                >
                  {a.icon}
                  {a.label}
                </button>
              ))}
            </div>
          )}
          <div
            ref={face}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onClickCapture={onClickCapture}
            className={`relative bg-card ${width + leadW > 0 ? "touch-pan-y select-none" : ""} ${flat ? "py-2.5" : "p-3"}`}
          >
            {onOpen && (
              <button
                type="button"
                onClick={onOpen}
                aria-label={openLabel}
                className="absolute inset-0 w-full transition-colors hover:bg-raised active:bg-raised"
              />
            )}
            {/* ข้อความลอยเหนือปุ่มแตะดู แต่ไม่รับนิ้ว — แตะตรงไหนของการ์ดก็คือดู ยกเว้นปุ่มจริงข้างใน */}
            <div className="pointer-events-none relative [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
              <div className="flex items-start gap-2">
                <div className={`min-w-0 flex-1 ${faded ? "opacity-60" : ""}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="min-w-0 break-words text-sm font-semibold text-ink">{title}</div>
                    {amount != null && <div className="tnum shrink-0 whitespace-nowrap text-right text-sm font-bold text-ink">{amount}</div>}
                  </div>
                  {(sub || meta) && (
                    <div className="mt-0.5 flex items-start justify-between gap-x-3 text-xs text-muted">
                      <div className="min-w-0 flex-1 break-words">{sub}</div>
                      {meta && <div className="tnum max-w-[45%] shrink-0 text-right text-faint">{meta}</div>}
                    </div>
                  )}
                </div>
                {actions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMenu(true)}
                    aria-label={(() => { const n = openLabel ?? [menuTitle, title].find((t) => typeof t === "string"); return n ? `ปุ่มทั้งหมด — ${n}` : "ปุ่มทั้งหมด"; })()}
                    aria-haspopup="dialog"
                    className="-my-2 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-faint hover:bg-raised hover:text-ink"
                  >
                    <IconMore size={20} />
                  </button>
                )}
              </div>
              {children && <div className="mt-2">{children}</div>}
            </div>
          </div>
        </div>
        {below}
      </div>

      {/* วางที่ body — การ์ดอาจอยู่ในแผ่นที่ตรึงขอบล่าง (ถาดบาร์ z-30) ⇒ ⋮ จมอยู่ใต้แถบเมนูล่าง (แบบเดียวกับ D226 B3) */}
      {menu && createPortal(
        <Modal size="sm" title={menuTitle ?? title} onClose={() => setMenu(false)}>
          <div className="grid gap-2">
            {actions.map((a, i) => (
              <div key={a.key}>
                <Button
                  tone={a.tone ?? "secondary"}
                  disabled={a.disabled || Boolean(a.reason)}
                  onClick={() => fire(a)}
                  className="min-h-[44px] w-full"
                >
                  {a.icon}
                  {a.label}
                </Button>
                {notes[i] && <p className="mt-1 text-xs text-faint">{notes[i]}</p>}
              </div>
            ))}
          </div>
        </Modal>,
        document.body,
      )}
    </>
  );
}

/** สีปุ่มหลังการปัด — พื้นทึบ (ต่างจากปุ่มกรอบใน `BTN_TONE`) เพราะอยู่ชิดขอบการ์ดเป็นแผง */
const SWIPE_TONE: Record<"plain" | "primary" | "danger", string> = {
  plain: "border-l border-line bg-raised text-ink",
  primary: "bg-brand text-on-brand",
  danger: "bg-crit text-card",
};

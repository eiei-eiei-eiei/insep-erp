"use client";

/**
 * ป๊อปอัพตัวกลางของทั้งแอป (D173)
 *
 * เดิมป๊อปอัพเขียนแยกกันเอง 29 ไฟล์ — ฉากหลัง 5 ความเข้ม · เปิดแล้วเคอร์เซอร์ไม่อยู่ในช่อง ·
 * กด Tab หลุดไปหน้าหลัง · เลื่อนแล้วหน้าหลังเลื่อนตาม · มือถือจอเตี้ยถูกตัดหัวท้าย
 * ตัวนี้ทำให้ครบที่เดียว ผู้เรียกส่งแค่ หัวข้อ · เนื้อหา · ปุ่มท้าย
 *
 *   <Modal title="เพิ่มคู่ค้า" onClose={close} onSubmit={save} busy={pending}
 *          footer={<><ModalCancel onClick={close} /><SaveButton pending={pending} onClick={save} /></>}>
 *     <Field label="ชื่อ"><TextInput … /></Field>
 *   </Modal>
 *
 * สิ่งที่ได้มาเอง:
 * · **เปิดแล้วพร้อมพิมพ์** — เคอร์เซอร์ไปที่ช่อง `data-autofocus` ถ้ามี ไม่งั้นช่องกรอกแรก
 *   (จอสัมผัสไม่โฟกัสช่อง — ไม่งั้นคีย์บอร์ดเด้งบังครึ่งจอทันทีที่เปิด)
 * · **Enter = บันทึก** ในช่องบรรทัดเดียว · **Ctrl/⌘+Enter** จากที่ไหนก็ได้ (ต้องส่ง `onSubmit`)
 *   ช่องที่ Enter มีความหมายของตัวเอง (เช่น "เพิ่มแถว") ใส่ `data-enter="own"` ที่ช่องหรือกล่องที่ครอบ
 * · **Esc ปิด** เฉพาะป๊อปอัพบนสุด (ซ้อนกัน 2 ชั้น กดครั้งเดียวปิดชั้นเดียว) · ดร็อปดาวน์ที่เปิดอยู่ปิดก่อน
 * · **Tab วนอยู่ในป๊อปอัพ** · ปิดแล้วโฟกัสกลับไปปุ่มที่เปิดมัน
 * · **ล็อกหน้าหลังไม่ให้เลื่อน** · เนื้อหายาวเลื่อนในฉากของป๊อปอัพเอง (ไม่ถูกตัดเมื่อคีย์บอร์ดมือถือเด้ง)
 * · มือถือ = แผ่นเลื่อนขึ้นจากขอบล่างเต็มความกว้าง · จอ `sm` ขึ้นไป = กล่องกลางจอ
 *   D246: หัวและปุ่มท้ายอยู่กับที่ เลื่อนเฉพาะเนื้อหา · **ลากหัวแผ่นขึ้น = เต็มจอ** (แตะขีดบนหัวแผ่นก็ได้)
 *   · คีย์บอร์ดขึ้น = แผ่นขยับขึ้นมาอยู่เหนือคีย์บอร์ด ปุ่มบันทึกไม่จมหาย
 * · **ปุ่มย้อนกลับของมือถือ = ปิดป๊อปอัพบนสุด** ไม่ใช่ออกจากหน้า (D244 · `backClose.ts`)
 * · **ลากหัวแผ่นลง = ปิด** บนมือถือ (D244) — เฉพาะป๊อปอัพที่กดพื้นหลังแล้วปิดได้อยู่แล้ว (`sheetDraggable`)
 *
 * 🚨 ปิดด้วยการกดพื้นหลังใช้ `onMouseDown` + เช็คว่ากดที่พื้นหลังจริง — ห้ามเปลี่ยนเป็น `onClick`
 *    (ลากคลุมข้อความในช่องแล้วปล่อยเมาส์นอกกล่อง เบราว์เซอร์ยิง click ไปที่พื้นหลัง = ปิดเองกลางคัน · D73)
 */

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { addBackLayer } from "./backClose";
import { IconClose } from "./icons";
import { enterSubmits, trapTab, FOCUSABLE, TYPEABLE } from "./keyboard";
import { reducedMotion } from "./flip";
import { swallowTap } from "./hold";
import { useNoFling } from "./noFling";
import { sheetDraggable, sheetSettle } from "./swipe";

/** ป๊อปอัพที่เปิดอยู่ เรียงตามลำดับเปิด — ตัวท้ายสุดคือตัวบนสุดที่รับ Esc/Tab */
const stack: symbol[] = [];
let prevOverflow = "";
let prevPadRight = "";

function lockScroll() {
  if (stack.length !== 1) return; // ล็อกครั้งเดียวตอนเปิดตัวแรก
  const body = document.body;
  prevOverflow = body.style.overflow;
  prevPadRight = body.style.paddingRight;
  // ชดเชยความกว้างแถบเลื่อนที่หายไป — ไม่งั้นหน้าหลังกระตุกไปทางขวาตอนเปิด
  const gap = window.innerWidth - document.documentElement.clientWidth;
  if (gap > 0) body.style.paddingRight = `${gap}px`;
  document.body.style.overflow = "hidden";
}
function unlockScroll() {
  if (stack.length !== 0) return; // ยังมีป๊อปอัพอื่นเปิดอยู่
  document.body.style.overflow = prevOverflow;
  document.body.style.paddingRight = prevPadRight;
}

/** จอที่ป๊อปอัพเป็นแผ่นล่าง (ต่ำกว่า sm) */
const SHEET_QUERY = "(max-width: 639px)";

const SIZES = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
} as const;

export type ModalProps = {
  title: React.ReactNode;
  onClose: () => void;
  /** ส่งมา = Enter ในช่องกรอก / Ctrl+Enter จะเรียกตัวนี้ (ปกติคือฟังก์ชันเดียวกับปุ่มบันทึก) */
  onSubmit?: () => void;
  /** กำลังบันทึก — กัน Enter ซ้ำ และกันปิดกลางคัน */
  busy?: boolean;
  size?: keyof typeof SIZES;
  /** ปุ่มท้ายป๊อปอัพ (ชิดขวา) */
  footer?: React.ReactNode;
  /** false = กดพื้นหลัง/Esc ไม่ปิด (ใช้กับป๊อปอัพที่ต้องอ่านให้จบ) · ปุ่ม ✕ ก็ไม่แสดง */
  dismissable?: boolean;
  /**
   * false = กดพื้นหลังไม่ปิด (Esc กับปุ่ม ✕ ยังปิดได้) — ใช้กับฟอร์มยาวที่กดพลาดแล้วของที่กรอกหาย
   * หรือป๊อปอัพรับเงิน/ออกเอกสารที่เดิมก็ไม่ปิดด้วยการกดพื้นหลัง
   */
  backdropClose?: boolean;
  /** กล่องยืนยันที่ซ้อนบนป๊อปอัพอื่น */
  top?: boolean;
  children: React.ReactNode;
};

type LayerState = { onClose: () => void; dismissable: boolean; busy: boolean };
/** กติกาของทุกอย่างที่คลุมหน้า (ป๊อปอัพ · หน้าเต็มจอ): ลำดับชั้น · ล็อกหน้าหลัง · Esc/Tab/ปุ่มย้อนกลับ · โฟกัสเข้าและคืน */
function useLayer(panel: RefObject<HTMLDivElement | null>, live: RefObject<LayerState>) {
  useEffect(() => {
    const id = Symbol("modal");
    const prev = document.activeElement as HTMLElement | null;
    stack.push(id);
    lockScroll();
    // ปุ่มย้อนกลับ = Esc: ปิดไม่ได้ตอนกำลังบันทึก / ป๊อปอัพที่ต้องอ่านให้จบ (กดแล้วอยู่ที่เดิม ไม่หลุดออกจากหน้า)
    const dropBack = addBackLayer({
      level: 1,
      onBack: () => { if (live.current.dismissable && !live.current.busy) live.current.onClose(); },
    });

    // เปิดแล้วพร้อมพิมพ์
    const el = panel.current;
    const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    const target = () =>
      el?.querySelector<HTMLElement>("[data-autofocus]") ?? (coarse ? null : el?.querySelector<HTMLElement>(TYPEABLE)) ?? null;
    if (el) (target() ?? el).focus({ preventScroll: true });

    // เนื้อหาที่โหลดทีหลัง (เช่น ป๊อปอัพแก้บิลขึ้น "กำลังโหลด…" ก่อน) — ช่องกรอกโผล่มาเมื่อไร ค่อยวางเคอร์เซอร์ให้
    // เฉพาะตอนผู้ใช้ยังไม่ได้ย้ายโฟกัสไปไหนเอง · และถ้าปุ่มที่โฟกัสอยู่ถูกถอดออกจากจอ (โฟกัสตกไป body) ดึงกลับเข้าป๊อปอัพ
    let settled = el ? document.activeElement !== el : true;
    const watch = el
      ? new MutationObserver(() => {
          if (stack[stack.length - 1] !== id) return;
          const a = document.activeElement;
          if (a === document.body || a === null) {
            (settled ? el : target() ?? el).focus({ preventScroll: true });
            if (document.activeElement !== el) settled = true;
            return;
          }
          if (settled || a !== el) {
            settled = true;
            return;
          }
          const t = target();
          if (t) {
            t.focus({ preventScroll: true });
            settled = true;
          }
        })
      : null;
    if (el) watch?.observe(el, { childList: true, subtree: true });

    function onKey(e: KeyboardEvent) {
      if (stack[stack.length - 1] !== id) return; // ไม่ใช่ตัวบนสุด
      const box = panel.current;
      if (!box) return;
      if (e.key === "Escape") {
        // ดร็อปดาวน์ที่เปิดอยู่ปิดตัวเองก่อน — Esc ครั้งนี้ไม่ใช่ของป๊อปอัพ
        const t = e.target as HTMLElement | null;
        if (t?.getAttribute?.("aria-expanded") === "true") return;
        // กันไม่ให้ Esc ครั้งเดียวไหลไปปิดป๊อปอัพชั้นล่างด้วย (preventDefault = CloseWatcher ของแท็บเล็ตที่ต่อคีย์บอร์ด)
        e.stopPropagation();
        e.preventDefault();
        if (live.current.dismissable && !live.current.busy) live.current.onClose();
        return;
      }
      if (e.key === "Tab") {
        const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
        const to = trapTab(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey);
        if (to !== null) {
          e.preventDefault();
          items[to].focus();
        }
      }
    }
    document.addEventListener("keydown", onKey, true);

    return () => {
      watch?.disconnect();
      dropBack();
      document.removeEventListener("keydown", onKey, true);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      unlockScroll();
      // คืนโฟกัสให้ปุ่มที่เปิดป๊อปอัพ — คนใช้คีย์บอร์ดทำงานต่อจากจุดเดิมได้
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
    };
    // panel/live เป็น ref — ผูกครั้งเดียวตอนเปิด
  }, [panel, live]);
}

/**
 * หน้าเต็มจอบนมือถือ (D248) — งานที่ต้องใช้ทั้งจอ เช่น นับสต็อกทีละตัว · ไม่มีฉากหลังให้กดปิด
 * ได้กติกาเดียวกับ Modal: Esc · ปุ่มย้อนกลับ · Tab วนข้างใน · ล็อกหน้าหลัง · ป๊อปอัพที่เปิดซ้อนขึ้นอยู่ข้างบน
 */
export function FullPage({ label, onClose, busy = false, onKeyDown, children }: {
  label: string;
  onClose: () => void;
  busy?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const live = useRef<LayerState>({ onClose, dismissable: true, busy });
  live.current = { onClose, dismissable: true, busy };
  useLayer(panel, live);
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => { e.stopPropagation(); onKeyDown?.(e); }}
      className="fixed inset-0 z-50 flex h-dvh flex-col bg-page pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-ink outline-none"
    >
      {children}
    </div>,
    document.body,
  );
}

export function Modal({ title, onClose, onSubmit, busy = false, size = "md", footer, dismissable = true, backdropClose = true, top = false, children }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // เก็บค่าล่าสุดไว้ใน ref — listener ผูกครั้งเดียวตอนเปิด ไม่ผูกใหม่ทุก render
  const live = useRef({ onClose, dismissable, busy });
  live.current = { onClose, dismissable, busy };

  useLayer(panel, live);

  function onPanelKey(e: React.KeyboardEvent) {
    // ป๊อปอัพไม่ได้ย้ายออกจากต้นไม้ของหน้า — ปุ่มที่กดในนี้ต้องไม่ไหลขึ้นไปถึงคีย์ลัดของหน้าหลัง
    // (เจอจริง: Ctrl+Enter ในป๊อปอัพเพิ่มคู่ค้าของแท็บบันทึก ไปบันทึกบิลทั้งใบของหน้าหลังด้วย)
    e.stopPropagation();
    if (!onSubmit) return;
    const t = e.target as HTMLElement;
    const ok = enterSubmits({
      key: e.key,
      ctrlOrMeta: e.ctrlKey || e.metaKey,
      composing: e.nativeEvent.isComposing,
      defaultPrevented: e.defaultPrevented,
      tag: t.tagName,
      inputType: (t.getAttribute("type") ?? "").toLowerCase(),
      expanded: t.getAttribute("aria-expanded") === "true",
      // ช่องที่ผูก <datalist>: Enter อาจเป็นการเลือกคำแนะนำ — ไม่ถือเป็นบันทึก (Ctrl+Enter ยังบันทึกได้)
      ownEnter: !!t.closest('[data-enter="own"]') || t.hasAttribute("list"),
      busy,
    });
    if (!ok) return;
    e.preventDefault();
    onSubmit();
  }

  // คีย์บอร์ดมือถือทับขอบล่างของจอโดยไม่บอกหน้าเว็บ ⇒ ย่อฉากให้เหลือเท่าส่วนที่มองเห็น แผ่นจึงอยู่เหนือคีย์บอร์ด
  useEffect(() => {
    const vv = window.visualViewport;
    const box = back.current;
    if (!vv || !box) return;
    let up = false;
    const fit = () => {
      // ซูมด้วยสองนิ้วก็ทำให้ส่วนที่มองเห็นเล็กลงเหมือนกัน — ไม่ใช่คีย์บอร์ด ห้ามยุ่ง
      const kb = vv.scale > 1.01 ? 0 : document.documentElement.clientHeight - vv.height;
      const now = kb > 120 && window.matchMedia(SHEET_QUERY).matches;
      box.style.top = now ? `${vv.offsetTop}px` : "";
      box.style.bottom = now ? "auto" : "";
      box.style.height = now ? `${vv.height}px` : "";
      if (now && !up && panel.current?.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: "nearest" });
      up = now;
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);

  // ── ลากหัวแผ่น: ขึ้น = เต็มจอ · ลง = กลับมาพอดีเนื้อหา / ปิด (เฉพาะตอนเป็นแผ่นล่าง = จอ < sm) ──
  const [full, setFull] = useState(false);
  const closable = sheetDraggable({ dismissable, backdropClose, busy });
  /** กล่องยืนยัน (`top`) สั้น ๆ ไม่มีอะไรให้ดูเต็มจอ */
  const canFull = !top;
  const canDrag = closable || canFull;
  const autoH = useRef(0);
  const drag = useRef<{ id: number; y: number; h0: number; h: number; ly: number; lt: number; v: number; grip: boolean } | null>(null);
  const head = useRef<HTMLDivElement>(null);
  useNoFling(head, () => drag.current !== null, canDrag);
  /** วางแผ่นที่ `to` แล้วเลื่อนจากตำแหน่งที่มองเห็นตอนนี้ */
  function land(to: boolean) {
    const el = panel.current;
    if (!el) return;
    const from = { h: el.getBoundingClientRect().height, y: new DOMMatrix(getComputedStyle(el).transform).m42 };
    el.style.height = el.style.maxHeight = el.style.transform = "";
    if (!full) autoH.current = el.getBoundingClientRect().height;
    flushSync(() => setFull(to));
    if (reducedMotion()) return;
    el.animate(
      [
        { height: `${from.h}px`, maxHeight: "none", transform: `translateY(${from.y}px)` },
        { height: `${el.getBoundingClientRect().height}px`, maxHeight: "none", transform: "none" },
      ],
      { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }
  function dragStart(e: React.PointerEvent) {
    const t = e.target as Element;
    const grip = !!t.closest("[data-grip]");
    if (!canDrag || e.button !== 0 || (!grip && t.closest("button,a"))) return;
    if (!window.matchMedia(SHEET_QUERY).matches || !panel.current) return;
    const h = panel.current.getBoundingClientRect().height;
    if (!full) autoH.current = h;
    drag.current = { id: e.pointerId, y: e.clientY, h0: h, h, ly: e.clientY, lt: e.timeStamp, v: 0, grip };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
    // 🪤 ปล่อยนิ้วแล้วแผ่นเปลี่ยนขนาดทันที แต่เบราว์เซอร์ยังส่ง mousedown/click ตามมาที่จุดเดิม ⇒ โดนพื้นหลัง (แผ่นปิดเอง
    //    ของที่พิมพ์ไว้หาย) หรือโดนปุ่มที่เลื่อนมาใต้นิ้ว — แอนิเมชันบังไว้เกือบทุกครั้ง เห็นตอนเครื่องช้า/เปิดลดการเคลื่อนไหว
    swallowTap();
  }
  const fullH = () => panel.current?.parentElement?.clientHeight ?? window.innerHeight;
  function dragMove(e: React.PointerEvent) {
    const g = drag.current;
    const el = panel.current;
    if (!g || g.id !== e.pointerId || !el) return;
    g.v = (e.clientY - g.ly) / Math.max(1, e.timeStamp - g.lt);
    g.ly = e.clientY;
    g.lt = e.timeStamp;
    const want = g.h0 - (e.clientY - g.y);
    // เต็มจอไม่ได้ = ไม่โตเกินเนื้อหา · ปิดไม่ได้ = ลงต่ำกว่าเนื้อหาแล้วหนืด
    g.h = Math.min(canFull ? fullH() : autoH.current, want);
    const below = Math.max(0, autoH.current - g.h);
    el.style.maxHeight = "none";
    el.style.height = `${Math.max(g.h, autoH.current)}px`;
    el.style.transform = below ? `translateY(${closable ? below : below / 6}px)` : "";
  }
  function dragEnd(e: React.PointerEvent) {
    const g = drag.current;
    drag.current = null;
    if (!g || !panel.current) return;
    if (e.type !== "pointerup") return land(full);
    // แตะขีดบนหัวแผ่นเฉย ๆ = สลับเต็มจอ
    if (g.grip && Math.abs(g.ly - g.y) < 5) return land(canFull && !full);
    // แตะหัวแผ่น = เก็บคีย์บอร์ด (เบราว์เซอร์ทำให้เองถ้าไม่ได้กลืนการแตะไว้ที่ dragStart)
    if (Math.abs(g.ly - g.y) < 5) panel.current.focus({ preventScroll: true });
    const to = sheetSettle({ h: g.h, auto: autoH.current, full: fullH(), v: g.v, wasFull: full, closable });
    // เด้งกลับที่เดิมเสมอแม้สั่งปิด — ถ้าผู้เรียกปิดจริง แผ่นถูกถอดออกไปเอง · ถ้าไม่ยอมปิด ต้องไม่ค้างกลางทาง
    land(to === "full");
    if (to === "close") onClose();
  }

  function onBackdrop(e: React.MouseEvent) {
    if (e.target === e.currentTarget && dismissable && backdropClose && !busy) onClose();
  }

  // 🪤 m-0: ป๊อปอัพที่วางใน `space-y-*` ได้ระยะห่างติดมาด้วย (Tailwind 4 ใส่ margin ล่างให้ลูกทุกตัว) ⇒ ฉากหลังลอยเหนือขอบล่าง 16px
  return (
    <div
      ref={back}
      className={`fixed inset-0 m-0 overflow-y-auto overscroll-contain bg-overlay/50 max-sm:overflow-hidden ${top ? "z-[60]" : "z-50"}`}
      onMouseDown={onBackdrop}
    >
      <div className="flex min-h-full items-end justify-center max-sm:h-full sm:items-center sm:p-4" onMouseDown={onBackdrop}>
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={onPanelKey}
          className={`sheet w-full min-w-0 border border-line bg-card pb-[env(safe-area-inset-bottom)] shadow-xl outline-none max-sm:flex max-sm:flex-col sm:rounded-lg sm:pb-0 ${
            full ? "max-sm:h-full max-sm:pt-[env(safe-area-inset-top)]" : "rounded-t-2xl max-sm:max-h-[92%]"
          } ${SIZES[size]}`}
        >
          <div
            ref={head}
            onPointerDown={dragStart}
            onPointerMove={dragMove}
            onPointerUp={dragEnd}
            onPointerCancel={dragEnd}
            className={`relative flex shrink-0 items-start gap-3 max-sm:items-center border-b border-line-soft px-4 py-3 sm:px-5 ${canDrag ? "max-sm:touch-none max-sm:pt-5" : ""}`}
          >
            {canFull ? (
              // นิ้ว: จัดการที่ dragEnd (จับ pointer ไว้ตั้งแต่แตะ ปุ่มจึงไม่ได้ click) · คีย์บอร์ด/โปรแกรมอ่านหน้าจอ: click ที่ detail = 0
              <button
                type="button"
                data-grip
                aria-label={full ? "ย่อป๊อปอัพ" : "ขยายเต็มจอ"}
                onClick={(e) => { if (e.detail === 0) land(!full); }}
                className="absolute left-1/2 top-0 grid h-5 w-28 -translate-x-1/2 touch-none place-items-center sm:hidden"
              >
                <span aria-hidden className="h-1 w-10 rounded-full bg-line" />
              </button>
            ) : canDrag && <span aria-hidden className="absolute left-1/2 top-2 h-1 w-10 -translate-x-1/2 rounded-full bg-line sm:hidden" />}
            <h2 id={titleId} className="min-w-0 flex-1 text-base font-semibold text-ink">
              {title}
            </h2>
            {dismissable && (
              <button
                type="button"
                onClick={() => !busy && onClose()}
                aria-label="ปิด"
                title="ปิด (Esc)"
                className="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded pointer-coarse:-mr-2 pointer-coarse:h-11 pointer-coarse:w-11 text-muted transition hover:bg-raised hover:text-ink"
              >
                <IconClose />
              </button>
            )}
          </div>
          {children ? <div className="px-4 py-4 max-sm:flex-auto max-sm:overflow-y-auto max-sm:overscroll-contain sm:px-5">{children}</div> : null}
          {footer && (
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line-soft px-4 py-3 sm:px-5">{footer}</div>
          )}
        </div>
      </div>
    </div>
  );
}

/** ปุ่มรองท้ายป๊อปอัพ (ยกเลิก / ปิด / กลับ) — คู่กับ `SaveButton` */
export function ModalCancel({
  children = "ยกเลิก",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`rounded border border-line bg-card px-4 py-2 text-sm font-medium text-muted transition hover:bg-raised hover:text-ink disabled:opacity-50 pointer-coarse:min-h-[44px] ${className}`}
    >
      {children}
    </button>
  );
}

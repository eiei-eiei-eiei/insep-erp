"use client";

/**
 * UI primitives ที่ใช้ร่วมทั้ง 3 โดเมน (ผลิต/บัญชี/ขาย)
 *
 * เหตุผล: เดิมมี ui.tsx ก๊อปกัน 3 ชุด แล้ว drift จริง — บั๊กพิมพ์ทศนิยม (NumBox)
 * ถูกแก้ที่บัญชีที่เดียว ส่วนขาย/ผลิตยังเหลือ · ตรรกะที่ "ต้องเหมือนกันเสมอ"
 * (NumBox buffer, Combobox คีย์บอร์ด, useSaver, fmt) ย้ายมาอยู่ที่นี่ที่เดียว
 *
 * ★ สีทั้งหมดมาจาก token ใน app/globals.css เท่านั้น (D43)
 *   ห้ามเขียน bg-slate-800 / text-red-500 ตรง ๆ — ดู docs/DESIGN_SYSTEM.md
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { NO_REPLY_TEXT, thrownText } from "./dbError";
import { showToast } from "./toast";

import { missingText, type FieldCheck } from "./forms";
import { comboKey } from "./keyboard";
import { Modal, ModalCancel } from "./modal";
import { Help } from "./help";
import { BTN_BASE, BTN_SIZE, BTN_TONE } from "./page";
import { floatPlace, type FloatStyle } from "./floatPlace";
import { IconClose } from "./icons";
import { numText } from "./numText";

export { Modal, ModalCancel, type ModalProps } from "./modal";
export { Help, type HelpProps } from "./help";

export type SaveResultLike = { ok: boolean; error?: string; data?: unknown };

// ── formatters ───────────────────────────────────────────────────────────────
/** วันที่วันนี้ yyyy-MM-dd ตามเวลาเครื่องผู้ใช้ (ชดเชย timezone offset ก่อน toISOString) */
export function todayISO(): string {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function nowMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** ตัวเลข 2 ตำแหน่ง มีคอมม่า (locale en-US โดยตั้งใจ — ตัวเลขเงินไทยใช้คอมม่าแบบเดียวกัน) */
export function fmt(n: number | string | null | undefined): string {
  const v = typeof n === "string" ? parseFloat(n.replace(/,/g, "")) : n;
  return (Math.round(((v as number) || 0) * 100) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** ตัวเลขไม่มีทศนิยม (badge/สรุปสั้น) */
export function fmt0(n: number | null | undefined): string {
  return (Number(n) || 0).toLocaleString("th-TH", { minimumFractionDigits: 0 });
}

/** เลขผู้เสียภาษี 13 หลัก — คืน digits ที่ clean แล้ว หรือ null ถ้าไม่ครบ 13 */
export function cleanTaxId13(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  return d.length === 13 ? d : null;
}

// ── state helper ─────────────────────────────────────────────────────────────
/**
 * ข้อความผลลัพธ์ท้ายฟอร์ม
 * · `ok: true`  = สำเร็จ (เขียว)
 * · `ok: false` = ล้มเหลว ไม่ได้บันทึกอะไร (แดง)
 * · `warn: true` = **บันทึกแล้วแต่มีบางส่วนไม่สำเร็จ** (เหลือง) — เช่น ลงบัญชีสำเร็จ
 *   แต่ forward วัตถุดิบเข้าสต็อกผลิตไม่ได้ · 🚨 เคสนี้ห้ามโชว์เขียวเด็ดขาด
 *   ผู้ใช้อ่านผ่านแล้วเข้าใจว่าครบ (D79)
 */
export type UiMsg = { ok: boolean; text: string; warn?: boolean };

/**
 * ★ D134 — ทุกข้อความที่ผ่าน `run()` / `setMsg()` **ขึ้นเป็นป้ายลอยบนกลางจอ** (`showToast`)
 *   ไม่มีแถบในการ์ดแล้ว (ผู้ใช้สั่ง: แถบเขียว "บันทึกแล้ว" ค้างในการ์ดทั้งที่เริ่มกรอกต่อแล้ว
 *   และเลื่อนจอไปที่อื่นก็มองไม่เห็น) · `msg` ยังคืนให้เผื่อผู้เรียกใช้ตัดสินอย่างอื่น แต่ห้ามวาดลงการ์ด
 */
export function useSaver<R extends SaveResultLike = SaveResultLike>() {
  const [pending, startTransition] = useTransition();
  const [msg, setMsgState] = useState<UiMsg | null>(null);
  // onOk ตั้งข้อความเองไหม (เช่น เหลือง "บันทึกได้บางส่วน") — ถ้าตั้ง ไม่ต้องขึ้นป้ายเขียวซ้อน
  const overridden = useRef(false);
  const setMsg = useCallback((m: UiMsg | null) => {
    setMsgState(m);
    if (m) {
      overridden.current = true;
      showToast(m);
    }
  }, []);

  function run(fn: () => Promise<R>, okText: string, onOk?: (data?: unknown) => void) {
    setMsg(null);
    startTransition(async () => {
      let r: R;
      try {
        r = await fn();
      } catch (e) {
        unstable_rethrow(e); // redirect()/notFound() ของ Next เดินทางมาเป็น error — ต้องปล่อยผ่าน
        // 🚨 D250 — เดิมไม่มีที่รับ: เน็ตหลุด/แท็บเก่าตอนกดบันทึก ⇒ ทั้งหน้ากลายเป็น "เปิดหน้านี้ไม่สำเร็จ"
        //    **ของที่กรอกไว้หายหมด** · ไม่ได้คำตอบ ≠ ไม่สำเร็จ จึงบอกให้ดูก่อนกดซ้ำ
        setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
        return;
      }
      if (r.ok) {
        // 🪤 D134 — เดิมตั้งเขียวก่อนแล้ว onOk ทับด้วยเหลืองบนแถบเดียวกัน (เห็นแค่อันหลัง)
        //    พอเป็นป้ายลอย สองข้อความจะขึ้นคู่กัน "สำเร็จ" กับ "สำเร็จบางส่วน" ขัดกันเอง
        //    ⇒ เรียก onOk ก่อน แล้วขึ้นเขียวเฉพาะเมื่อ onOk ไม่ได้ตั้งข้อความเอง
        overridden.current = false;
        onOk?.(r.data);
        if (!overridden.current) setMsg({ ok: true, text: okText });
      } else {
        setMsg({ ok: false, text: r.error ?? "เกิดข้อผิดพลาด" });
      }
    });
  }
  return { pending, msg, run, setMsg };
}

// ── โหลดข้อมูลเข้าแท็บ (D89) ─────────────────────────────────────────────────
/**
 * ดึงข้อมูลเข้าแท็บพร้อม **ที่รับ error** — แทนแพตเทิร์น `action().then(setRows)` ที่ไม่มี `.catch`
 *
 * 🚨 ทำไมต้องมี: ชั้นอ่านถูกเปลี่ยนให้ `throw` เมื่อ query พัง (ดู `mustRead`) —
 *    ถ้าผู้เรียกไม่มี `.catch` จะกลายเป็น unhandled rejection แล้ว `setLoading(false)`
 *    ไม่ทำงาน = **ค้างที่ "กำลังโหลด…" ตลอดกาล ซึ่งแย่กว่าลิสต์ว่างเดิม**
 *
 * ★ เก็บข้อมูลก้อนล่าสุดไว้ **ไม่ล้างทิ้งตอน error** — คนที่กำลังดูอยู่ต้องไม่เสียของ
 * ★ `loading` เป็น true เฉพาะครั้งแรก · รอบถัดไปโชว์ของเดิมค้างระหว่างโหลด (พฤติกรรมเดิมของทุกแท็บ)
 * 🪤 Next.js ปิดบังข้อความ error ของ server action ใน production (เหลือแต่ digest)
 *    → `<LoadError>` จึงแสดงข้อความไทยของเราเอง ไม่พยายามโชว์ข้อความจากเซิร์ฟเวอร์
 */
export function useRead<T>(
  fetcher: () => Promise<T>,
  deps: unknown[],
  opts: { skip?: boolean } = {},
): { data: T | null; loading: boolean; refreshing: boolean; err: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  // D181 — กำลังโหลดรอบถัดไปโดยที่ข้อมูลเก่ายังโชว์อยู่ · ไม่บอก = ผู้ใช้เห็นตารางเก่า/"ไม่มีรายการ"
  //   ระหว่างรอ แล้วสรุปว่าบันทึกไม่เข้า ทั้งที่อีกไม่กี่วินาทีข้อมูลใหม่ก็มา
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState(false);
  const [tick, setTick] = useState(0);
  const first = useRef(true);
  const skip = opts.skip ?? false;
  // fetcher เป็น arrow ใหม่ทุก render — ผูก effect กับ deps ที่ผู้เรียกระบุเท่านั้น
  const fnRef = useRef(fetcher);
  fnRef.current = fetcher;

  useEffect(() => {
    if (skip) return;
    let alive = true; // กัน race ตอนสลับ deps เร็ว ๆ (แพตเทิร์นเดิมของทุกแท็บ)
    if (first.current) setLoading(true);
    else setRefreshing(true);
    setErr(false);
    fnRef
      .current()
      .then((r) => {
        if (!alive) return;
        setData(r);
        setLoading(false);
        setRefreshing(false);
        first.current = false;
      })
      .catch(() => {
        if (!alive) return;
        setErr(true);
        setLoading(false); // 🚨 ต้องจบสถานะโหลดเสมอ ไม่งั้นค้าง "กำลังโหลด…"
        setRefreshing(false);
        first.current = false;
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, skip, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, refreshing, err, reload };
}

/** แถบแดง "โหลดไม่สำเร็จ" + ปุ่มลองใหม่ — ไม่ขึ้นอะไรเลยเมื่อไม่มี error */
export function LoadError({ err, onRetry, what }: { err: boolean; onRetry?: () => void; what?: string }) {
  if (!err) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-crit-line bg-crit-bg px-3 py-2 text-sm text-crit">
      <span>
        โหลด{what ?? "ข้อมูล"}ไม่สำเร็จ — <b>ตัวเลขที่เห็นอาจไม่ครบ</b> อย่าเพิ่งใช้ตัดสินใจหรือยื่นเอกสาร
      </span>
      {onRetry && (
        <button onClick={onRetry} className="ml-auto rounded border border-crit-line px-3 py-1 font-medium hover:bg-crit-bg pointer-coarse:min-h-[44px]">
          ลองใหม่
        </button>
      )}
    </div>
  );
}

// ── layout ───────────────────────────────────────────────────────────────────
/*
 * ★ D134 — `<Msg>` (แถบผลลัพธ์ในการ์ด) ถูกลบแล้ว · ผลการบันทึกขึ้นเป็นป้ายลอยผ่าน `useSaver` / `showToast`
 *   🚨 อย่าเอาแถบในการ์ดกลับมา — ผู้ใช้สั่งเอาออกเอง (ค้างทั้งที่เริ่มงานถัดไปแล้ว)
 */

/**
 * `help` = คำอธิบายที่ซ่อนอยู่หลังปุ่ม ⓘ ข้างป้าย (D173) — แทนโน้ตตัวเล็กใต้ช่อง
 * 🚨 คำเตือนเงิน/ภาษี/ราชการ และข้อความตามสถานะ ห้ามใส่ที่นี่ (DESIGN_SYSTEM "คำอธิบาย ⓘ")
 */
export function Field({ label, help, children }: { label: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted">
        {label}
        {help && <Help>{help}</Help>}
      </span>
      {children}
    </label>
  );
}

export function Card({
  title, help, children, className,
}: { title?: string; help?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border border-line bg-card p-4 sm:p-5 ${className ?? ""}`}>
      {title && (
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink">
          {title}
          {help && <Help>{help}</Help>}
        </h2>
      )}
      {children}
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: string; tone?: "green" | "red" | "slate" }) {
  const c = tone === "green" ? "text-ok" : tone === "red" ? "text-crit" : "text-ink";
  return (
    <div className="rounded-lg border border-line bg-card p-4">
      <div className="text-[10px] font-medium uppercase tracking-widest text-muted">{label}</div>
      <div className={`tnum mt-1 text-xl font-bold ${c}`}>{value}</div>
    </div>
  );
}

// ── inputs ───────────────────────────────────────────────────────────────────
/**
 * 🪤 **`w-full` ตัวนี้ชนะ `className` ที่ส่งเข้ามาเสมอ — อย่าส่ง `w-*` มาให้ช่องกรอกโดยตรง**
 *
 * Tailwind ตัดสินว่าใครชนะจาก **ลำดับใน CSS ที่ generate ออกมา** ไม่ใช่ลำดับในสตริง class
 * ⇒ `<NumBox className="w-24" />` ได้ผลลัพธ์เป็น `width: 100%` เงียบ ๆ ไม่มี error ไม่มี warning
 *
 * 🐛 เจอตอน D96: แถวสูตรในป๊อปอัพ "เมนูใหม่" ตกบรรทัดละช่อง เพราะทั้ง `<Select>` และ
 *    `<NumBox className="w-24">` กลายเป็นเต็มความกว้างทั้งคู่
 *    ★ ไล่ดูแล้วมี **~30 จุดในโมดูลอื่น** ที่เขียนความกว้างไว้แล้วไม่เคยมีผลเลยเหมือนกัน
 *      (ยังไม่แก้ในรอบนี้ — ดู `docs/NEXT_STEPS.md` เพราะการแก้จะขยับหน้าจอที่ผู้ใช้เทสผ่านแล้ว)
 *
 * ✅ วิธีที่ได้ผล — ครอบด้วย div (แพตเทิร์นที่หน้าบัญชีใช้อยู่แล้ว):
 *      <div className="w-24"><NumBox … /></div>
 */
// D229 — จอสัมผัสสูง ≥ 44px (ช่องพิมพ์ + select · `pointer-coarse:` เท่านั้น — จอคอมไม่เปลี่ยนแม้พิกเซลเดียว)
const inputCls =
  "w-full rounded border border-line bg-input px-3 py-2 text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand-soft pointer-coarse:min-h-[44px]";

export function TextInput({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${className}`} />;
}
export function NumInput({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input type="number" step="any" inputMode="decimal" {...props} className={`tnum ${inputCls} text-right ${className}`} />;
}
export function Select({ className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${className}`} />;
}
export function TextArea({ className = "", rows = 3, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={rows} {...props} className={`${inputCls} ${className}`} />;
}

/**
 * ช่องกรอกตัวเลขที่พิมพ์ทศนิยมได้ลื่น (เก็บ buffer ข้อความระหว่างพิมพ์)
 * แก้บั๊ก `value={x || ""}` ที่พิมพ์ "0.03" ไม่ได้ (พอเป็น 0 React ลบจุดทศนิยมทิ้ง)
 * onChange คืน number หรือ "" (ช่องว่าง) · blankZero = แสดงว่างเมื่อค่าเป็น 0
 */
export function NumBox({
  value,
  onChange,
  blankZero = false,
  readOnly = false,
  placeholder,
  className,
  onKeyDown,
  "aria-label": ariaLabel,
}: {
  value: number | "";
  onChange?: (v: number | "") => void;
  blankZero?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  className?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  "aria-label"?: string;
}) {
  const display = (v: number | "") => (v === "" || (v === 0 && blankZero) ? "" : String(v));
  const [raw, setRaw] = useState<string>(() => display(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setRaw(display(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, blankZero]);
  function handle(typed: string) {
    const s = numText(typed); // อนุญาตเฉพาะตัวเลข/จุด/ลบ · วางเลขมีลูกน้ำหลักพันได้ (D238)
    if (s === null) return;
    setRaw(s);
    if (!onChange) return;
    if (s === "" || s === "-" || s === "." || s === "-.") { onChange(""); return; }
    const n = Number(s);
    if (!Number.isNaN(n)) onChange(n);
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      readOnly={readOnly}
      placeholder={placeholder}
      value={raw}
      onKeyDown={onKeyDown}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setRaw(display(value)); }}
      onChange={(e) => handle(e.target.value)}
      className={`tnum ${inputCls} text-right ${readOnly ? "cursor-default bg-raised text-muted" : ""} ${className ?? ""}`}
    />
  );
}

/**
 * D185 — ตำแหน่งรายการลอยแบบ fixed ตามช่อง (พ้นกรอบ `overflow-x-auto` ของตาราง)
 * ★ ตามช่องเมื่อหน้า/กรอบใดก็ตามเลื่อน (scroll แบบ capture = ทุกกล่องเลื่อน) และเมื่อจอเปลี่ยนขนาด
 * ★ ไม่ใช้ portal — รายการยังอยู่ใต้ช่องใน DOM ⇒ เช็ค "กดนอกช่อง" / โฟกัสออก / ป๊อปอัพครอบ ทำงานเหมือนเดิม
 *   (`Modal` ไม่มี transform จึง fixed อ้างกับจอจริง)
 */
function useFloat(anchor: React.RefObject<HTMLElement | null>, open: boolean): FloatStyle | null {
  const [st, setSt] = useState<FloatStyle | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = anchor.current;
      if (el) setSt(floatPlace(el.getBoundingClientRect(), window.innerHeight, window.innerWidth));
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, anchor]);
  return open ? st : null;
}
const floatCls = "fixed z-50 overflow-y-auto rounded-lg border border-line bg-card shadow-lg";

// ── D237: ปุ่ม × ล้างข้อความในช่องพิมพ์ค้น ────────────────────────────────────
/**
 * × ท้ายช่อง — กดครั้งเดียวช่องว่าง พร้อมพิมพ์ใหม่ (ผู้ใช้ขอ: เดิมต้องไล่ลบข้อความเก่าเองทั้งช่อง)
 * · `tabIndex={-1}` = กด Tab ไล่ช่องได้เท่าเดิม ไม่ต้องผ่าน × ทุกช่อง
 * · `onMouseDown` กันโฟกัสหลุดจากช่อง (ไม่งั้น onBlur ปิดรายการก่อน click ทำงาน)
 * · ในตาราง (`.tbl` · ช่องแคบ ~100px) จอคอมโชว์ × เฉพาะแถวที่เมาส์ชี้/กำลังพิมพ์ — ไม่งั้น × เต็มตารางและกินที่ตัวหนังสือ
 *   จอสัมผัสไม่มี hover ⇒ โชว์ตลอด
 * 🪤 ตัวครอบช่องต้องเป็น `relative group/clr` และ input ต้องได้ `CLEAR_PAD` ตอนมี × (ไม่งั้นข้อความลอดใต้ ×)
 */
const CLEAR_PAD =
  "pr-8 pointer-coarse:pr-11 pointer-fine:[.tbl_&]:pr-3 pointer-fine:[.tbl_&]:group-focus-within/clr:pr-7 pointer-fine:[.tbl_&]:group-hover/clr:pr-7";
function ClearBtn({ onClear, label = "ล้างข้อความ" }: { onClear: () => void; label?: string }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
      className="absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-faint transition hover:bg-raised hover:text-ink pointer-coarse:right-0 pointer-coarse:h-11 pointer-coarse:w-11 pointer-fine:[.tbl_&]:opacity-0 pointer-fine:[.tbl_&]:group-focus-within/clr:opacity-100 pointer-fine:[.tbl_&]:group-hover/clr:opacity-100"
    >
      <IconClose size={14} />
    </button>
  );
}

/**
 * ช่องค้นหา (ไม่มีรายการแนะนำ — กรองตาราง/รายการข้างล่าง) + ปุ่ม × ล้างคำค้น — D237
 * ★ ช่องค้นใหม่ใช้ตัวนี้ ไม่ใช้ `TextInput` เปล่า · `onChange` ได้ข้อความตรง ๆ
 * 🪤 `className` ลงที่ **ตัวครอบ** (ความกว้าง/ระยะ เช่น `max-w-xs`) · ของช่องเอง = `inputClassName`
 */
export function SearchInput({
  value,
  onChange,
  className = "",
  inputClassName = "",
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onChange: (v: string) => void;
  inputClassName?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const showClear = value !== "" && !rest.disabled && !rest.readOnly;
  return (
    <div className={`group/clr relative w-full ${className}`}>
      <input
        {...rest}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} ${showClear ? CLEAR_PAD : ""} ${inputClassName}`}
      />
      {showClear && <ClearBtn label="ล้างคำค้น" onClear={() => { onChange(""); inputRef.current?.focus(); }} />}
    </div>
  );
}

/**
 * dropdown พิมพ์ค้นหาได้ (combobox) — สำหรับรายการยาว เช่น ลูกค้า/คู่ค้าหลายราย
 * ★ D185 — ใช้ในแถวตารางได้แล้ว (รายการลอยพ้นกรอบเลื่อนของตาราง) · `emptyLabel` = มีทางล้างค่ากลับเป็นว่าง
 *
 * คีย์บอร์ด (กติกาอยู่ที่ `comboKey` ใน keyboard.ts · มีเทสคุม):
 *   พิมพ์ = กรอง · ↓ ↑ เลื่อนไฮไลต์ (รายการเลื่อนตาม) · Enter = เลือกแล้วอยู่ช่องเดิม ·
 *   Tab = เลือกแล้วไปช่องถัดไป (เฉพาะเมื่อพิมพ์/กดลูกศรแล้ว) · Esc = ปิดรายการ
 * ปุ่ม × (D237) = ล้างทั้งคำที่พิมพ์และค่าที่เลือกไว้ → `onChange("")` แล้วเปิดรายการรอเลือกใหม่
 *   🚨 ผู้เรียกต้องรับค่าว่างได้เสมอ (ปุ่มบันทึกปิด/บอกว่ายังขาดอะไร) — ห้ามถือว่าเลือกแล้วว่างไม่ได้
 */
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  autoFocus,
  emptyLabel,
  className,
  inputAttrs,
  ...aria
}: {
  /** แอตทริบิวต์เพิ่มของช่อง เช่น `{ "data-item-first": "" }` (หน้าบันทึกบิลหาช่องแรกของแถวใหม่ด้วยตัวนี้) */
  inputAttrs?: Record<`data-${string}`, string>;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** ให้ป๊อปอัพ (`Modal`) วางเคอร์เซอร์ที่ช่องนี้ตอนเปิด */
  autoFocus?: boolean;
  /** ใส่ = มีรายการแรกไว้ล้างค่ากลับเป็นว่าง (เช่น "— ไม่ระบุ —") */
  emptyLabel?: string;
  /** คลาสเพิ่มของช่อง (เช่นความกว้างในแถวตาราง) */
  className?: string;
  /** ช่องในแถวตารางไม่มีป้าย — ต้องบอกโปรแกรมอ่านหน้าจอว่าช่องอะไร */
  "aria-label"?: string;
}) {
  options = emptyLabel !== undefined ? [{ value: "", label: emptyLabel }, ...options] : options;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hi, setHi] = useState(0);
  // ผู้ใช้พิมพ์ค้นหรือกดลูกศรไปแล้ว — Tab จะเลือกให้เฉพาะกรณีนี้ (ไม่งั้น Tab ผ่านช่องเฉย ๆ ค่าเปลี่ยนเอง)
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const float = useFloat(inputRef, open);
  const selected = options.find((o) => o.value === value);
  // ตัวที่เลือกอยู่แต่หาไม่เจอในรายการ (ถูกลบไปแล้ว) ช่องดูว่าง — ไม่ต้องมี ×
  const showClear = (open && query !== "") || !!(selected && selected.value !== "");

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const q = query.trim().toLowerCase();
  const filtered = q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q)) : options;

  // รายการยาวกว่ากรอบ — เลื่อนให้เห็นตัวที่ไฮไลต์เสมอ (เดิมกดลูกศรลงแล้วไฮไลต์หายใต้ขอบ)
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  function openList() {
    setOpen(true);
    setQuery("");
    setTouched(false);
    // เปิดมาให้ไฮไลต์อยู่ที่ค่าที่เลือกไว้ — กดลูกศรต่อจากตรงนั้นได้เลย
    setHi(Math.max(0, options.findIndex((o) => o.value === value)));
  }
  function close() {
    setOpen(false);
    setQuery("");
    setTouched(false);
  }
  function pick(v: string) {
    onChange(v);
    close();
  }
  function clear() {
    if (value !== "") onChange("");
    inputRef.current?.focus(); // โฟกัสก่อน (openList ตั้งไฮไลต์ตามค่าเก่า) แล้วค่อยทับด้วยสถานะว่าง
    setOpen(true);
    setQuery("");
    setTouched(false);
    setHi(0);
  }

  return (
    <div
      className="group/clr relative"
      ref={ref}
      onBlur={(e) => {
        // โฟกัสออกจากช่องนี้ (เช่น กด Tab) = ปิดรายการ · เดิมค้างเปิดบังช่องถัดไป
        if (!ref.current?.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <input
        {...inputAttrs}
        ref={inputRef}
        aria-label={aria["aria-label"]}
        className={`${inputCls} ${showClear ? CLEAR_PAD : ""} ${className ?? ""}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[hi] ? `${listId}-${hi}` : undefined}
        autoComplete="off"
        data-autofocus={autoFocus ? "" : undefined}
        value={open ? query : selected && selected.value !== "" ? selected.label : ""}
        placeholder={open && selected ? selected.label : placeholder ?? "พิมพ์ค้นหา…"}
        onFocus={openList}
        onMouseDown={() => { if (!open) openList(); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setHi(0); setTouched(true); }}
        onKeyDown={(e) => {
          const act = comboKey(e.key, { open, hi, count: filtered.length, touched });
          if (!act) return;
          if (act.type === "open") {
            e.preventDefault();
            openList();
          } else if (act.type === "move") {
            e.preventDefault();
            setHi(act.hi);
            setTouched(true);
          } else if (act.type === "pick") {
            // Enter: อยู่ช่องเดิม (กันฟอร์ม/ป๊อปอัพรับ Enter ไปบันทึก) · Tab: ปล่อยให้โฟกัสเดินต่อ
            if (act.stay) e.preventDefault();
            pick(filtered[act.index].value);
          } else {
            // Esc ปิดแค่รายการ — ไม่ให้ไหลไปปิดป๊อปอัพที่ครอบอยู่
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); }
            close();
          }
        }}
      />
      {showClear && <ClearBtn onClear={clear} />}
      {open && float && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          style={float}
          className={floatCls}
        >
          {filtered.length === 0 && <div className="px-3 py-2 text-sm text-faint">ไม่พบ</div>}
          {filtered.map((o, i) => (
            <button
              key={o.value}
              id={`${listId}-${i}`}
              data-i={i}
              type="button"
              role="option"
              aria-selected={o.value === value}
              tabIndex={-1}
              // กดเมาส์ที่รายการต้องไม่ดึงโฟกัสออกจากช่องพิมพ์ (ไม่งั้น onBlur ปิดรายการก่อน click ทำงาน)
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(o.value)}
              className={`block w-full px-3 py-2 text-left text-sm pointer-coarse:min-h-[44px] ${i === hi ? "bg-raised" : ""} ${
                o.value === value ? "font-semibold text-brand" : "text-ink"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * ช่องพิมพ์อิสระ + รายการแนะนำ (D185) — แทน `<input list=…>` + `<datalist>` ของเบราว์เซอร์
 *
 * 🪤 datalist เดิม: หน้าตาวาดโดยเบราว์เซอร์ (ไม่ตามธีม/โหมดมืด) · มือถือแต่ละรุ่นโชว์ต่างกัน (D110) ·
 *    คีย์บอร์ดไม่เหมือนช่องอื่นของแอป · ในแถวตารางบางเบราว์เซอร์โดนกรอบตัด
 * ★ D185 แทนตัวเดิมที่เป็น datalist (ชื่อ/props เดิม — ที่ใช้อยู่ 5 จุดได้หน้าตาใหม่เอง)
 * ★ ต่างจาก `Combobox`: **พิมพ์คำใหม่ที่ไม่มีในรายการได้** (ชื่อสินค้า/หมวด/งานใหม่) — ค่าคือข้อความที่พิมพ์
 * ★ คีย์บอร์ด: พิมพ์ = กรองรายการ (ยังไม่ไฮไลต์) · ↓ ↑ เลือกรายการ · Enter = ใช้รายการที่ไฮไลต์ ถ้ายังไม่ไฮไลต์
 *   Enter ไหลต่อ (หน้าบันทึกบิล = เพิ่มแถว) · Esc ปิดรายการ (ไม่ปิดป๊อปอัพที่ครอบ)
 * ★ `data-enter="own"` ติดมาเอง — Enter ในป๊อปอัพไม่ส่งฟอร์ม (เหมือนช่อง list= เดิม · modal.tsx)
 * ★ ปุ่ม × (D237) ล้างข้อความทั้งช่องแล้วเปิดรายการทั้งหมด · ช่องที่ disabled/readOnly ไม่มี ×
 * ★ ตัวเลือกเป็น `{ value, label }` ได้ (เช่น รหัส + ชื่อ) — ค้นเจอทั้งสองอย่าง ค่าที่ลงช่องคือ `value`
 * ★ props อื่นของ `<input>` (เช่น `data-item-first`, placeholder) ส่งต่อให้ช่องตรง ๆ
 */
export type SuggestOption = { value: string; label: string };
const SUGGEST_MAX = 50;
export function SuggestInput({
  value,
  onChange,
  options: suggestions,
  listId: _legacyListId,
  className,
  onKeyDown,
  onFocus,
  inputRef: outerRef,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "list"> & {
  value: string;
  onChange: (v: string) => void;
  /** รายการแนะนำ (ไม่บังคับเลือก) */
  options: readonly (string | SuggestOption)[];
  /** ให้ผู้เรียกสั่งโฟกัสช่องได้ (เช่น บันทึกแล้วเจอว่ายังไม่กรอกหมวด) */
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** ⚠️ เลิกใช้ — เดิมผูก `<datalist>` ด้วย id (D185 ไม่ใช้ datalist แล้ว) · รับไว้ให้ที่เรียกเดิมไม่ต้องแก้ */
  listId?: string;
}) {
  void _legacyListId;
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = outerRef ?? ownRef;
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const float = useFloat(inputRef, open);
  const showClear = value !== "" && !rest.disabled && !rest.readOnly;

  const q = value.trim().toLowerCase();
  // ★ ตัดตัวที่ตรงเป๊ะกับที่พิมพ์ออก (ไม่มีอะไรให้เลือกเพิ่ม) · จำกัด 50 รายการ (ประวัติชื่อสินค้ามีเป็นพัน)
  //   D237 — เกินเพดานต้องบอกท้ายรายการ ไม่งั้นคนที่ไล่ดูเฉย ๆ เข้าใจว่า "ไม่มีในทะเบียน"
  const all = suggestions.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const matched = q
    ? all.filter((o) => o.value.toLowerCase() !== q && (o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)))
    : all;
  const filtered = matched.slice(0, SUGGEST_MAX);
  const more = matched.length - filtered.length;
  const show = open && float && filtered.length > 0;

  useEffect(() => {
    if (!show || hi < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, show]);

  function close() { setOpen(false); setHi(-1); }
  function pick(v: string) { onChange(v); close(); }
  function clear() { onChange(""); inputRef.current?.focus(); setOpen(true); setHi(-1); }

  return (
    <div
      className="group/clr relative"
      ref={ref}
      onBlur={(e) => { if (!ref.current?.contains(e.relatedTarget as Node | null)) close(); }}
    >
      <input
        {...rest}
        ref={inputRef}
        className={`${inputCls} ${showClear ? CLEAR_PAD : ""} ${className ?? ""}`}
        role="combobox"
        aria-expanded={!!show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && hi >= 0 ? `${listId}-${hi}` : undefined}
        autoComplete="off"
        data-enter="own"
        value={value}
        onFocus={(e) => { setOpen(true); setHi(-1); onFocus?.(e); }}
        onMouseDown={() => { if (!open) setOpen(true); }}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(-1); }}
        onKeyDown={(e) => {
          const act = comboKey(e.key, { open: !!show, hi, count: filtered.length, touched: hi >= 0 });
          if (act?.type === "open") { e.preventDefault(); setOpen(true); setHi(0); }
          else if (act?.type === "move") { e.preventDefault(); setHi(act.hi); }
          else if (act?.type === "pick") { if (act.stay) e.preventDefault(); pick(filtered[act.index].value); }
          else if (act?.type === "close") {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); }
            close();
          }
          onKeyDown?.(e);
        }}
      />
      {showClear && <ClearBtn onClear={clear} />}
      {show && (
        <div ref={listRef} id={listId} role="listbox" style={float} className={floatCls}>
          {filtered.map((o, i) => (
            <button
              key={i}
              id={`${listId}-${i}`}
              data-i={i}
              type="button"
              role="option"
              aria-selected={i === hi}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(o.value)}
              className={`block w-full px-3 py-2 text-left text-sm text-ink pointer-coarse:min-h-[44px] ${i === hi ? "bg-raised" : ""}`}
            >
              {o.label}
            </button>
          ))}
          {more > 0 && <div className="px-3 py-2 text-xs text-faint">ยังมีอีก {more} รายการ — พิมพ์เพื่อค้น</div>}
        </div>
      )}
    </div>
  );
}

// ── buttons ──────────────────────────────────────────────────────────────────
export function SaveButton({
  pending,
  pendingText = "กำลังทำงาน…",
  children = "บันทึก",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { pending?: boolean; pendingText?: string }) {
  return (
    <button
      {...rest}
      disabled={pending || rest.disabled}
      aria-busy={pending || undefined}
      // D184 — หน้าตาเดียวกับ <Button tone="primary"> (lib/shared/page) · ของเก่าที่ใช้ SaveButton ไม่ต้องไล่เปลี่ยน
      className={`${BTN_BASE} ${BTN_SIZE.md} ${BTN_TONE.primary} ${className}`}
    >
      {pending ? pendingText : children}
    </button>
  );
}

/** ปุ่มเล็กในตาราง/การ์ด (แก้/ลบ/บันทึก) — จอสัมผัส ≥ 44×44px (D229 · มาจาก `BTN_SIZE.sm`) */
export function RowBtn({
  tone = "slate",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** ★ D221 — ปุ่มหลักของกลุ่มใช้ `primary` · 🪤 `brand` = ปุ่มรอง (เทา) ไม่ใช่สีธีม — อย่าใช้ในโค้ดใหม่ */
  tone?: "slate" | "green" | "red" | "brand" | "primary";
}) {
  /**
   * D184 — ปุ่ม 3 ระดับ (DESIGN_SYSTEM) · tone เดิมยังรับได้ แต่ map เข้า 3 ระดับ:
   *   green ("บันทึก" ตอนแก้แถว = ยืนยัน) / primary → primary · red → danger · slate/brand → secondary
   * 🪤 D221 — `brand` ถูก map เป็นปุ่มรองตั้งแต่ D184 คนเขียนเลือก brand เพราะอยากให้เด่น → ออกมาเทาเงียบ ๆ
   *   (ไล่ออกหมดแล้ว · tone นี้ยังรับไว้กันไฟล์ที่อีกงานแก้อยู่ build พัง) — ปุ่มหลักใช้ `primary`
   * ★ D229 — 44px บนจอสัมผัสมาจาก `BTN_SIZE.sm` (`pointer-coarse:`) · เดิม `min-h-[44px] sm:min-h-0` = ตามความกว้างจอ
   */
  const tones: Record<"slate" | "green" | "red" | "brand" | "primary", string> = {
    slate: BTN_TONE.secondary,
    green: BTN_TONE.primary,
    primary: BTN_TONE.primary,
    red: BTN_TONE.danger,
    brand: BTN_TONE.secondary,
  };
  return (
    <button
      {...rest}
      className={`${BTN_BASE} ${BTN_SIZE.sm} ${tones[tone]} ${className}`}
    />
  );
}

/** ปุ่มไอคอนล้วนในแถวตาราง (แก้/ลบ) — ต้องมี title เสมอ · จอสัมผัส 44×44 (D229 · ไอคอนขนาดเดิม) */
export function IconBtn({
  tone = "slate",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "slate" | "red" | "brand" }) {
  const tones = {
    slate: "text-muted hover:bg-raised hover:text-ink",
    red: "text-crit hover:bg-crit-bg",
    brand: "text-brand hover:bg-brand-soft",
  };
  return (
    <button
      {...rest}
      className={`grid h-8 w-8 place-items-center rounded transition pointer-coarse:h-11 pointer-coarse:w-11 ${tones[tone]} disabled:opacity-40 ${className}`}
    />
  );
}

// ── D229: จุดกดบนจอสัมผัส 44×44 ─────────────────────────────────────────────
/**
 * พื้นที่แตะบนจอสัมผัส (WCAG 2.5.5 · Apple/Google แนะนำ 44px) — **เฉพาะ `pointer: coarse`** จอคอม/เมาส์ไม่เปลี่ยนแม้พิกเซลเดียว
 * · `<button>` จัดเนื้อหากลางแนวตั้งเองอยู่แล้ว ⇒ แค่ min-h/min-w พอ ไม่ต้องเปลี่ยน display (จอคอมจะขยับ)
 * · 🚨 ห้ามขยายด้วย `::after` (D173 — ล้นกรอบ `overflow-x-auto`)
 * · กฎกลาง 32px ใน `globals.css` เป็นแค่ตาข่ายของปุ่มที่เขียนเอง — ปุ่มใหม่ใช้ตัวกลางในไฟล์นี้/`page.tsx`
 */
export const TOUCH_44 = "pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]";

/**
 * ช่องติ๊กในเซลล์ตาราง (เลือกแถว / เลือกทั้งหมด) — D229
 * · ครอบด้วย `<label>` ไม่มีคลาสเลย ⇒ จอคอมเหมือนเดิมทุกพิกเซล (label เป็น inline เฉย ๆ)
 * · จอสัมผัส: กฎกลางใน `globals.css` ทำให้ label ที่ครอบช่องติ๊กสูง ≥ 44 + ที่นี่เติมกว้าง 44 ⇒ แตะโดนทั้งก้อน
 * · 🪤 เดิม `<td><input type="checkbox"></td>` เปล่า ๆ = แตะได้แค่กล่อง 20×20 (ประวัติราคา D181 · สำรองจ่าย)
 * · `type="radio"` สำหรับวงกลมเลือก 1 แถว (งวดส่งของในตัวแก้งวดขาย) — กฎกลางครอบ radio เหมือนช่องติ๊ก
 */
export function CellCheck({
  type = "checkbox",
  children,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  type?: "checkbox" | "radio";
  /** คำข้างช่องติ๊ก (แตะที่คำก็ติ๊ก) — ใช้ตอนหัวคอลัมน์หายไปบนมือถือ */
  children?: React.ReactNode;
}) {
  return (
    <label className="pointer-coarse:min-w-[44px] pointer-coarse:justify-center">
      <input type={type} {...props} />
      {children}
    </label>
  );
}

/**
 * ปุ่มตัวหนังสือ/ลิงก์ (แก้ไข · ลบ · เปลี่ยน · + เพิ่มรายการ · ✕ แถว · ไอคอนเล็กในแถว) — D229
 * · หน้าตาบนจอคอม = ของเดิม: ขนาด/ขีดเส้นใต้/ระยะ ส่งใน `className` (เช่น `"text-xs hover:underline"`) · สีมาจาก `tone`
 * · จอสัมผัสได้พื้นที่แตะ 44×44 จาก `TOUCH_44`
 * · `type="button"` เป็นค่าตั้งต้น (ไม่ส่งฟอร์มโดยไม่ตั้งใจ)
 */
export function TextBtn({
  tone = "brand",
  className = "",
  type = "button",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: TextBtnTone }) {
  return <button type={type} {...rest} className={`${TOUCH_44} ${TEXT_BTN_TONE[tone]} ${className}`} />;
}
export type TextBtnTone = "brand" | "muted" | "crit" | "faint" | "ink" | "inherit";
export const TEXT_BTN_TONE: Record<TextBtnTone, string> = {
  brand: "text-brand",
  muted: "text-muted hover:text-ink",
  crit: "text-crit",
  faint: "text-faint",
  ink: "text-ink",
  /** สีมาจากตัวครอบ/ลูก (แถวรายการที่ข้างในมีสีเอง) */
  inherit: "",
};

/**
 * หน้าตาปุ่มสลับ (เลือก 1 จากหลายตัว / ติ๊กหลายตัว) — D229 ยกจากของเดิมทีละแบบ ⇒ จอคอมไม่เปลี่ยน
 * ★ รวมหน้าตาให้เหลือน้อยแบบ = งานออกแบบแยก (ต้องให้ผู้ใช้เลือก) — ตอนนี้แค่รวม "ที่อยู่" + พื้นที่แตะจอสัมผัส
 * · Record ตาม key (D84) — เพิ่มแบบใหม่แล้วลืมเติมช่อง = TS ฟ้อง
 */
export type ToggleLook = "chip" | "segment" | "tab" | "tabWarn" | "solid" | "pill" | "mini" | "swatch";
export const TOGGLE_LOOK: Record<ToggleLook, { group: string; btn: string; on: string; off: string }> = {
  /** ชิปมน — ตัวเลือกช่วงเวลา (PeriodPicker) · ขอบเขตกิจการฝั่งบัญชี */
  chip: {
    group: "flex items-center gap-1",
    btn: "rounded-full border px-3 py-1",
    on: "border-brand-line bg-brand-soft text-brand",
    off: "border-line text-muted hover:bg-raised",
  },
  /** กล่องเดียวแบ่งช่อง — รวม VAT / ไม่รวม VAT */
  segment: {
    group: "inline-flex overflow-hidden rounded-md border border-line",
    btn: "px-3 py-1 text-xs transition",
    on: "bg-brand font-medium text-on-brand",
    off: "bg-raised text-muted hover:text-ink",
  },
  /** แท็บย่อยในการ์ด — ออเดอร์ ยังไม่ปิด / ปิด-ยกเลิก */
  tab: {
    group: "flex gap-1 rounded-lg border border-line p-0.5",
    btn: "rounded px-3 py-1.5 text-sm font-semibold transition",
    on: "bg-brand-soft text-brand",
    off: "text-muted hover:text-ink",
  },
  /** แท็บย่อยโทนเหลือง — คลัง ออเดอร์รอจัดส่ง / สต็อกรวม */
  tabWarn: {
    group: "flex gap-1",
    btn: "rounded px-3 py-1.5 text-sm font-bold",
    on: "bg-warn-bg text-warn",
    off: "text-faint",
  },
  /** เลือกได้หลายตัว พื้นทึบเมื่อเลือก — batch ในประวัติผลิต */
  solid: {
    group: "flex flex-wrap gap-1",
    btn: "rounded-lg border px-2.5 py-1 text-sm",
    on: "border-brand bg-brand text-on-brand",
    off: "border-line text-muted hover:bg-raised",
  },
  /** เม็ดยาไม่มีกรอบ — มุมมองในตั้งค่าเงินเดือน */
  pill: {
    group: "flex flex-wrap gap-1",
    btn: "rounded-full px-3 py-1 text-xs",
    on: "bg-brand text-on-brand",
    off: "bg-raised text-muted",
  },
  /** ปุ่มเล็กในบรรทัดตัวหนังสือเล็ก — ตัวแก้งวด กรอกเงินเป็น รวม VAT / ก่อน VAT (ขนาดตัวอักษรมาจากกล่องที่ครอบ) */
  mini: {
    group: "flex flex-wrap items-center gap-1.5",
    btn: "rounded px-2 py-0.5",
    on: "bg-brand text-on-brand",
    off: "border border-line text-muted hover:bg-raised hover:text-ink",
  },
  /** ชิปมีจุดสี — โทนสีของแอป */
  swatch: {
    group: "flex flex-wrap gap-2",
    btn: "flex items-center gap-2 rounded-full border px-3 py-2 text-sm transition",
    on: "border-ink font-semibold text-ink",
    off: "border-line text-muted hover:bg-raised",
  },
};
export const toggleCls = (look: ToggleLook, on: boolean) =>
  `${TOGGLE_LOOK[look].btn} ${on ? TOGGLE_LOOK[look].on : TOGGLE_LOOK[look].off} ${TOUCH_44}`;

/** ปุ่มสลับตัวเดียว (`aria-pressed`) — ใช้ตรงเมื่อเนื้อในพิเศษ/เลือกได้หลายตัว · เลือก 1 จากกลุ่มใช้ `SegmentedToggle` */
export function ToggleChip({
  look = "chip",
  on,
  className = "",
  type = "button",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { look?: ToggleLook; on: boolean }) {
  return <button type={type} aria-pressed={on} {...rest} className={`${toggleCls(look, on)} ${className}`} />;
}

/** ปุ่มสลับแบบกลุ่ม เลือก 1 ตัว — D229 */
export function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  look = "segment",
  label,
  className = "",
}: {
  options: readonly { value: T; label: React.ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  look?: ToggleLook;
  /** ชื่อกลุ่มสำหรับโปรแกรมอ่านหน้าจอ */
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`${TOGGLE_LOOK[look].group} ${className}`}>
      {options.map((o) => (
        <ToggleChip key={o.value} look={look} on={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </ToggleChip>
      ))}
    </div>
  );
}

/**
 * กล่องครอบตาราง — คุมการเลื่อนแนวนอนให้ตัวหน้าไม่เลื่อนตาม
 * ใช้คู่กับ <table className="tbl"> (สไตล์อยู่ใน globals.css layer components)
 *
 *   <TableWrap minWidth={620}>
 *     <table className="tbl tbl-cards">…</table>   ← จอมือถือ (< 768) เป็นการ์ด ไม่ใช้ minWidth (D244)
 *   </TableWrap>
 */
export function TableWrap({
  children,
  minWidth,
  className = "",
}: {
  children: React.ReactNode;
  /** ความกว้างขั้นต่ำของตาราง (px · จอ ≥ 768) — ต่ำกว่านี้จะเลื่อนแนวนอนแทนบีบคอลัมน์ */
  minWidth?: number;
  className?: string;
}) {
  return (
    <div className={`-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 ${className}`}>
      <div className={minWidth ? "md:min-w-(--tbl-min)" : undefined} style={minWidth ? ({ "--tbl-min": `${minWidth}px` } as React.CSSProperties) : undefined}>{children}</div>
    </div>
  );
}

/** ข้อความเมื่อยังไม่มีข้อมูล — ใช้แทนการเขียน <p> เองทุกที่ */
export function Empty({ children = "— ยังไม่มีรายการ —" }: { children?: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-faint">{children}</p>;
}

/** ป้ายสถานะทั่วไป — ok/warn/crit/neutral/brand (สีสถานะล็อกตายทุกกิจการ) */
export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: "ok" | "warn" | "crit" | "neutral" | "brand";
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    ok: "border-ok-line bg-ok-bg text-ok",
    warn: "border-warn-line bg-warn-bg text-warn",
    crit: "border-crit-line bg-crit-bg text-crit",
    neutral: "border-line bg-raised text-muted",
    brand: "border-brand-line bg-brand-soft text-brand",
  };
  return (
    <span
      className={`inline-block whitespace-nowrap rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/*
 * ★ D173 — `EscToClose` ถูกลบแล้ว · ป๊อปอัพทุกตัวใช้ `<Modal>` (lib/shared/modal.tsx) ซึ่งจัดการ Esc/Tab/โฟกัส/ล็อกหน้าหลังเอง
 *   🚨 อย่าเขียนฉากหลัง `fixed inset-0` เองอีก — มีเทสล็อก (keyboard.test.ts)
 */

/**
 * ข้อความใต้ปุ่มที่ถูก disable — บอกว่า "ยังขาดอะไร"
 *
 * 🪤 ปุ่มเทาเฉย ๆ โดยไม่บอกเหตุผล = ผู้ใช้ใหม่นึกว่าปุ่มเสีย (ตระกูล D74/D77/D80)
 *    วางไว้ **ใต้ปุ่ม** เสมอ · ครบแล้วจะไม่ render อะไรเลย (ไม่ใช่ช่องว่างค้างไว้)
 *
 *   <SaveButton disabled={!a || !b} … />
 *   <MissingHint checks={[{ label: "ลูกค้า", ok: !!a }, { label: "ชื่อ", ok: !!b }]} />
 *
 * 🚨 เงื่อนไข disabled= ของปุ่มยังเป็นตัวจริง — อันนี้เป็นคำอธิบายอย่างเดียว
 */
export function MissingHint({ checks, prefix }: { checks: FieldCheck[]; prefix?: string }) {
  const text = missingText(checks, prefix);
  if (!text) return null;
  return <p className="mt-1 text-xs text-warn">{text}</p>;
}

/**
 * ── กล่องยืนยันในแอป (D96) — แทน `window.confirm()` ────────────────────────
 *
 * 🐛 **บั๊กที่ทำให้ต้องมีตัวนี้**: ปุ่ม *ปิดบิลนี้ทิ้ง* ในหน้าขายบาร์ใช้ `confirm()`
 *    ผู้ใช้กดแล้ว **ไม่มีอะไรเกิดขึ้นเลย** — ไม่ใช่เพราะ RPC พัง แต่เพราะ
 *    เบราว์เซอร์บางตัว/บางบริบท **บล็อก native dialog ทิ้งเงียบ ๆ แล้วคืน `false`**
 *    (เบราว์เซอร์ในตัวช่วยเทสเป็นแบบนั้น · บางเบราว์เซอร์บล็อกหลังผู้ใช้ติ๊ก
 *     "ไม่ต้องแสดงกล่องนี้อีก" ซึ่งกดครั้งเดียวแล้วปุ่มลบตายถาวรทั้งเว็บ)
 *
 * 🚨 อาการมันเหมือน "ปุ่มเสีย" ทุกประการ และ **build/lint/test มองไม่เห็นเลย**
 *
 * ★ ใช้แบบ Promise เพื่อให้ call site อ่านเหมือน `confirm()` เดิม:
 *
 *     const { confirmNode, ask } = useConfirm();
 *     …
 *     if (!(await ask({ title: "ปิดบิลทิ้ง?", detail: "สต็อกจะถูกคืน" }))) return;
 *     …
 *     return (<>{confirmNode}…</>);
 *
 * 🪤 ต้อง render `{confirmNode}` ด้วย ไม่งั้น `ask()` จะค้างรอตลอดกาลแบบไม่มี error
 */
export type ConfirmOpts = {
  title: string;
  detail?: string;
  /** ข้อความบนปุ่มยืนยัน (ปริยาย "ยืนยัน") */
  confirmText?: string;
  /** true = การกระทำทำลายข้อมูล → ปุ่มเป็นระดับ danger */
  danger?: boolean;
  /**
   * ข้อความบนปุ่มปิด (ปริยาย "ยกเลิก")
   * 🪤 D134 — การกระทำที่ชื่อ "ยกเลิก…" (ยกเลิกออเดอร์/ยกเลิกบิล) ต้องส่ง `"กลับ"`
   *    ไม่งั้นได้ปุ่ม [ยกเลิกออเดอร์] [ยกเลิก] คนอ่านไม่รู้ว่าปุ่มขวาคือยกเลิกออเดอร์หรือยกเลิกคำสั่ง
   */
  cancelText?: string;
};

export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((o: ConfirmOpts) => {
    setOpts(o);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const done = useCallback((ok: boolean) => {
    setOpts(null);
    resolver.current?.(ok);
    resolver.current = null;
  }, []);

  const confirmNode = opts ? (
    <Modal
      top
      size="sm"
      title={opts.title}
      onClose={() => done(false)}
      footer={
        <>
          <ModalCancel onClick={() => done(false)}>{opts.cancelText ?? "ยกเลิก"}</ModalCancel>
          <button
            type="button"
            data-autofocus
            onClick={() => done(true)}
            className={`rounded px-4 py-2 text-sm font-semibold transition hover:opacity-90 pointer-coarse:min-h-[44px] ${
              opts.danger ? "border border-crit-line bg-crit-bg text-crit" : "bg-brand text-on-brand"
            }`}
          >
            {opts.confirmText ?? "ยืนยัน"}
          </button>
        </>
      }
    >
      {opts.detail && <p className="whitespace-pre-line text-sm text-muted">{opts.detail}</p>}
    </Modal>
  ) : null;

  return { confirmNode, ask };
}

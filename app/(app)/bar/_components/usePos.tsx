"use client";

/**
 * สมองของหน้าขายบาร์ (D247 — แยกออกจาก PosTab.tsx) · จอคอม (`PosTab`) กับมือถือ (`PosPhone`) ใช้ชุดนี้ชุดเดียว
 *
 * ★ มีสองหน้าตาได้ แต่ถาด/ยอด/การส่ง/การรับเงินต้องมีที่เดียว — ไม่งั้นแก้บั๊กเงินฝั่งหนึ่งแล้วอีกฝั่งยังผิด
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BarBoot, BarOpenSale, BarSaleLine } from "../data";
import type { BarMenu, CartLine } from "@/lib/bar/types";
import { crossDayChoice, openBillsNotice } from "@/lib/bar/billDay";
import { barTotals, lineAmount } from "@/lib/bar/totals";
import { shortages } from "@/lib/bar/recipe";
import { discountBaht, discountLabel, resolveLines, NO_DISCOUNT, type DiscountInput } from "@/lib/bar/discount";
import {
  customerMenuIds, applyCustomerChip, sortMenusForGrid, searchMenus, CUSTOMER_HISTORY_DAYS,
} from "@/lib/bar/menuFilter";
import { promptPayPayload, promptPayError } from "@/lib/bar/promptpay";
import { customerLabel } from "@/lib/bar/customerName";
import { refsOf } from "@/lib/bar/houseSlot";
import { buildReceipt } from "@/lib/bar/receipt";
import { addToTray, putBack, rememberName, returnToTray, strandedTrays, takeFromTray } from "@/lib/bar/tray";
import {
  afterOf, inFlight, restoreBatches, returnedText, settleBatches, settleWait, UNSETTLED, type SendBatch,
} from "@/lib/bar/sendBatch";
import { lineKeys, voidLineConfirm } from "@/lib/bar/rowActions";
import { businessDate } from "@/lib/bar/businessDate";
import type { TaxInvoiceRecord } from "@/lib/bar/taxInvoice";
import { fmt, useSaver, useConfirm } from "@/lib/shared/ui";
import { hideToast, showToast } from "@/lib/shared/toast";
import { thrownText } from "@/lib/shared/dbError";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import {
  openSaleAction, addLinesAction, voidLineAction, closeSaleAction, voidSaleAction,
  quickSaleAction, saveMenuAction, issueReceiptAction, saveCustomerAction, getCustomerMenusAction,
  editLineAction, setSaleCustomerAction,
} from "../actions";

/** คีย์ของถาดในโหมดบูธ — ไม่มีเลขบิลให้ผูก จึงใช้คีย์คงที่ตัวนี้ */
export const BOOTH = "__booth__";

/** ตะกร้าที่ยังไม่ได้ส่งเข้าบิล — ผูกกับ "บิล" ไม่ใช่ผูกกับหน้าจอ (ดูเหตุผลที่ B-1) */
type Trays = Record<string, CartLine[]>;
type Discounts = Record<string, DiscountInput>;
type MenuPick = Pick<BarMenu, "menuId" | "name" | "price">;

export type PosProps = {
  boot: BarBoot;
  onReload: () => Promise<void>;
  /** รอบข้อมูลของ `boot` — เพิ่มทุกครั้งที่โหลดสำเร็จ (เลขของ**คำขอ** ไม่ใช่ของคำตอบ) */
  rev: number;
  /** เลขของคำขอโหลดล่าสุดที่ออกไปแล้ว — ผลที่รู้ตอนนี้ต้องรอข้อมูลที่ขอหลังจากนี้เท่านั้น */
  asked: () => number;
};

const NAMES_KEY = "bar:tabnames";
const LOST = "เน็ตหลุดก่อนได้คำตอบ — อาจบันทึกไปแล้ว ดูรายการบนจอ/ประวัติบิลก่อนกดซ้ำ";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const store = (k: string, v: string) => {
  try { localStorage.setItem(k, v); } catch { /* เต็ม/ถูกบล็อก = ข้ามไป ห้ามพังหน้าขาย */ }
};

export function usePos({ boot, onReload, rev, asked }: PosProps) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const data = boot;
  const phone = usePhone();
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);

  // D163 — นาฬิกาของแถบเตือนบิลค้าง/ใกล้ตัดรอบ · null ตอน render แรก (server กับเบราว์เซอร์
  //   เวลาไม่ตรงกัน = hydration mismatch) แล้วเดินทุกนาที
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const dayNotice = now ? openBillsNotice(data.openSales, now, data.settings.window) : null;

  const [booth, setBoothOn] = useState(false);
  const [saleNo, setSaleNo] = useState<string | null>(null);
  const [trays, setTrays] = useState<Trays>({});
  const [discounts, setDiscounts] = useState<Discounts>({});
  /** D247 — ชุดที่กำลังส่งเข้าบิล (lib/bar/sendBatch) */
  const [batches, setBatches] = useState<SendBatch[]>([]);
  const [cat, setCat] = useState<string>("");
  const [q, setQ] = useState("");
  const [chipOn, setChipOn] = useState(false);
  const [editBill, setEditBill] = useState(false);
  /** D112 — เมนูที่เพิ่งแตะ → แถบล่างกะพริบ "+ ชื่อเมนู" ครู่หนึ่ง */
  const [lastAdded, setLastAdded] = useState<{ name: string; at: number } | null>(null);
  useEffect(() => {
    if (!lastAdded) return;
    const t = setTimeout(() => setLastAdded(null), 1800);
    return () => clearTimeout(t);
  }, [lastAdded]);
  const [sheet, setSheet] = useState(false);
  /** D244 — รายการที่เพิ่งเอาออกจากถาด → ปุ่ม "เลิกทำ" ครู่หนึ่ง (ปัดพลาดง่ายกว่ากดปุ่ม · ไม่ถามก่อนเพราะยังไม่แตะ DB) */
  const [dropped, setDropped] = useState<{ key: string; line: CartLine; at: number } | null>(null);
  useEffect(() => {
    if (!dropped) return;
    const t = setTimeout(() => setDropped(null), 8000);
    return () => clearTimeout(t);
  }, [dropped]);
  const [paying, setPaying] = useState(false);
  const [newMenu, setNewMenu] = useState(false);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [boothChannel, setBoothChannel] = useState("บาร์");
  const [boothCustomer, setBoothCustomer] = useState("");
  /** ชื่อบิลที่เครื่องนี้ใช้ล่าสุด — ปุ่มแตะเดียวในแผ่นเปิดบิล (มือถือ) */
  const [names, setNames] = useState<string[]>([]);
  /**
   * เพิ่มลูกค้าจากหน้าขายเลย (ผู้ใช้สั่ง) — `pick` = เอา id ที่เพิ่งสร้างไปเลือกให้ตรงจุดที่กดมา
   *
   * 🚨 **ฟอร์มเป็นตัวเดียวกับแท็บลูกค้า** (`CustomerModal`) ไม่ใช่ฟอร์มย่อ —
   *    ก๊อปฟอร์มมาวางแล้วตัดช่องความยินยอม PDPA ออก = เก็บเบอร์ลูกค้าโดยไม่มีความยินยอม
   * ★ เก็บเป็น object ที่มีฟังก์ชันข้างใน ไม่ใช่ฟังก์ชันตรง ๆ (setState มองฟังก์ชันเป็น updater)
   */
  const [addCust, setAddCust] = useState<{ pick: (id: string, label: string) => void } | null>(null);
  /** บิลที่เพิ่งปิด — เก็บไว้ให้พิมพ์ซ้ำ/ออกใบเสร็จได้ทันทีที่ลูกค้าขอ */
  const [justClosed, setJustClosed] = useState<{
    sale: BarOpenSale;
    rcptNo: string | null;
    /** 🚨 แช่ไว้ตอนปิดบิล — `clearTray()` ล้างส่วนลดของบิลนั้นทิ้งทันที
     *     ไม่แช่ = ใบที่พิมพ์ซ้ำยอดสูงกว่าที่ลูกค้าจ่ายจริง (ตระกูล D75) */
    discount: DiscountInput;
    method: string;
    /** D224 — วันขายที่บิลถูกปิดเข้า (วันที่บนใบเต็มรูป · เตือน ภพ.30 ยื่นแล้ว) */
    businessDate: string;
    /** D224 — ใบกำกับภาษีเต็มรูปที่เพิ่งออกให้บิลนี้ */
    taxInv?: TaxInvoiceRecord | null;
  } | null>(null);
  /** D224 — ป๊อปอัพออกใบกำกับภาษีเต็มรูปของบิลที่เพิ่งปิด */
  const [taxIssuing, setTaxIssuing] = useState(false);

  const sale = data.openSales.find((s) => s.saleNo === saleNo) ?? null;
  // D112 — สลับไปบิลอื่นแล้วฟอร์มแก้บิลต้องไม่ค้าง (ไม่งั้นแก้ผิดบิลได้)
  useEffect(() => setEditBill(false), [saleNo]);
  const canWrite = data.canWrite;

  /**
   * ถาดที่กำลังใช้อยู่ — โหมดบูธไม่มีเลขบิล จึงใช้คีย์คงที่
   * 🚨 D247 — ต้องมี**บิลที่ยังเปิดอยู่จริง** ไม่ใช่แค่จำเลขไว้: อีกเครื่องปิดบิลไปแล้ว กดเมนูต่อ = ของลงถาดที่ไม่มีบิลรับ
   */
  const key = booth ? BOOTH : (sale?.saleNo ?? null);
  /** 🚨 `resolveLines` คิดบาทจาก % สดทุกรอบ — ฐาน (ราคา × จำนวน) เปลี่ยนได้ตลอดที่ยังอยู่ในถาด */
  const rawTray = (key && trays[key]) || [];
  const tray = resolveLines(rawTray);
  const disc: DiscountInput = (key && discounts[key]) || NO_DISCOUNT;

  /**
   * 🚨 **สำรองถาดลง localStorage เท่านั้น — ไม่ใช่แหล่งความจริง**
   *    DB เป็นตัวจริงเสมอ · ที่นี่แค่กันของหายตอนรีเฟรชหน้า/มือถือฆ่าแท็บทิ้งกลางคัน
   *    (ของในถาดยังไม่ถูกบันทึกที่ไหนเลยตามดีไซน์ — หายแล้วต้องกดใหม่ทั้งรอบ)
   */
  const lsKey = `bar:tray:${data.entityId}`;
  /** ไม่ได้คำตอบจากระบบ — โหลดดูเลยหนึ่งรอบ (ถึงแล้วเห็นทันที) · ยังไม่เห็น = รอให้คำสั่งเดิมหมดเวลาก่อน แล้วค่อยสรุปว่าไม่ถึง */
  const verify = async (lost: SendBatch[]) => {
    await onReload();
    await pause(Math.max(0, ...lost.map((b) => settleWait(b, Date.now()))));
    const ids = new Set(lost.map((b) => b.id));
    const at = asked();
    setBatches((p) => p.map((x) => (ids.has(x.id) && x.state === "failed" ? { ...x, rev: at } : x)));
    await onReload();
  };
  /** อ่านของเดิมเสร็จก่อนค่อยเริ่มเขียนทับ */
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) {
        const saved = JSON.parse(raw) as { trays?: Trays; discounts?: Discounts; sending?: unknown };
        if (saved.trays) setTrays(saved.trays);
        if (saved.discounts) setDiscounts(saved.discounts);
        // แอปถูกปิดระหว่างส่ง — ไม่รู้ว่าถึงไหม ถามระบบก่อน (ตัดสินเมื่อข้อมูลรอบใหม่มาถึง)
        const lost = restoreBatches(saved.sending, asked());
        if (lost.length) {
          setBatches(lost);
          void verify(lost);
        }
      }
      setBoothOn(localStorage.getItem("bar:booth") === "1");
      const n = JSON.parse(localStorage.getItem(NAMES_KEY) ?? "[]") as unknown;
      if (Array.isArray(n)) setNames(n.filter((x): x is string => typeof x === "string"));
    } catch {
      /* โหมดส่วนตัว/ปิดคุกกี้ = อ่านไม่ได้ ก็แค่เริ่มจากถาดว่าง */
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ครั้งเดียวตอนเปิดหน้า (จอเปลี่ยนกิจการ = ประกอบใหม่ทั้งหน้า)
  }, [lsKey]);
  useEffect(() => {
    if (restored) store(lsKey, JSON.stringify({ trays, discounts, sending: batches }));
  }, [lsKey, trays, discounts, batches, restored]);

  /** โหมดบูธ — จำต่อเครื่อง ไม่ใช่ต่อ tenant (เครื่องที่บาร์กับเครื่องที่บูธเป็นคนละโหมดในวันเดียวกันได้) */
  const setBooth = (on: boolean) => {
    setBoothOn(on);
    store("bar:booth", on ? "1" : "0");
  };

  const setTray = useCallback(
    (k: string, fn: (prev: CartLine[]) => CartLine[]) =>
      setTrays((p) => ({ ...p, [k]: fn(p[k] ?? []) })),
    [],
  );

  /** ชื่อลูกค้าที่ผูกกับบิล — ค่าว่างเมื่อบิลไม่ได้ระบุลูกค้า (ปกติมาก ไม่ต้องเติมคำแทน) */
  const custOf = (id: string | null | undefined) =>
    customerLabel(data.customers.find((c) => c.customerId === id));

  /** รอบล่าสุดของ `run` ไม่ได้คำตอบจากระบบ (ต่างจาก "ถูกปฏิเสธ") */
  const noAnswer = useRef(false);
  async function run(fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, okText: string) {
    setBusy(true);
    setMsg(null);
    noAnswer.current = false;
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return null;
      }
      await onReload();
      setMsg({ ok: true, text: okText });
      return r;
    } catch (e) {
      // 🚨 D247 — ไม่ได้คำตอบ ≠ ไม่สำเร็จ (รับเงิน/ปิดบิลอาจผ่านไปแล้ว) ⇒ บอกตรง ๆ แล้วดึงของจริงมาให้ดู
      noAnswer.current = true;
      setMsg({ ok: false, text: thrownText(e, LOST) });
      await onReload();
      return null;
    } finally {
      setBusy(false);
    }
  }

  // ── เมนูที่แสดง ───────────────────────────────────────────────────────────
  const customerId = booth ? boothCustomer || null : (sale?.customerId ?? null);
  const history = useMemo(
    () =>
      data.openSales.flatMap((s) =>
        s.lines
          .filter((l) => !l.voidedAt && l.menuId)
          .map((l) => ({ menuId: l.menuId!, customerId: s.customerId, at: s.openedAt, qty: l.qty })),
      ),
    [data.openSales],
  );
  /**
   * D111 — ของโปรด + เคยสั่งจากบิลที่ปิดแล้ว 90 วัน · โหลดเฉพาะตอนเปิดชิป และเฉพาะลูกค้าคนนี้
   * (เดิมชิปได้แค่เมนูที่สร้างให้ + บิลที่ยังเปิด — ของโปรดไม่ได้ส่งเข้าไปเลย)
   */
  const [custMenus, setCustMenus] = useState<Record<string, { fav: string[]; ordered: string[] } | { error: string }>>({});
  useEffect(() => {
    if (!chipOn || !customerId || custMenus[customerId]) return;
    let alive = true;
    const put = (v: { fav: string[]; ordered: string[] } | { error: string }) => {
      if (alive) setCustMenus((p) => ({ ...p, [customerId]: v }));
    };
    getCustomerMenusAction(entityId, customerId, CUSTOMER_HISTORY_DAYS)
      .then((r) => put(r.ok && r.data ? r.data : { error: r.error ?? "อ่านประวัติลูกค้าไม่สำเร็จ" }))
      .catch((e: unknown) => put({ error: thrownText(e, "อ่านประวัติลูกค้าไม่สำเร็จ") }));
    return () => {
      alive = false;
    };
  }, [chipOn, customerId, custMenus, entityId]);
  const custExtra = customerId ? custMenus[customerId] : undefined;
  const chipIds = useMemo(
    () =>
      customerMenuIds(customerId, {
        menus: data.menus,
        history,
        favMenuIds: custExtra && "fav" in custExtra ? custExtra.fav : [],
        orderedMenuIds: custExtra && "ordered" in custExtra ? custExtra.ordered : [],
      }),
    [customerId, data.menus, history, custExtra],
  );
  /** เมนูของหมวดหนึ่ง (ว่าง = ทั้งหมด) — มือถือวาดหมวดข้างเคียงตอนปัดด้วย จึงรับหมวดเป็นพารามิเตอร์ */
  const menusIn = useCallback(
    (c: string) => {
      let list = data.menus.filter((m) => m.active !== false);
      if (c) list = list.filter((m) => m.categoryId === c);
      list = applyCustomerChip(list, chipOn, chipIds);
      list = searchMenus(list, q);
      return sortMenusForGrid(list, history, c ? "category" : "all"); // D108 แต่ละหน้ามีลำดับของตัวเอง
    },
    [data.menus, chipOn, chipIds, q, history],
  );
  const shown = useMemo(() => menusIn(cat), [menusIn, cat]);

  /**
   * 🐛 **เจอตอนเทสในเบราว์เซอร์ 2026-09-13** — ยอดเคยคิดจาก **ถาดอย่างเดียว**
   *    พอกด "ส่งเข้าบิล" ถาดถูกล้าง ⇒ ปุ่มกลายเป็น **"เก็บเงิน 0.00"** ทั้งที่ในบิล
   *    มีของอยู่ 133 บาท · **ปุ่มที่ใช้รับเงินโกหกตัวเลข** = เก็บเงินขาดทั้งบิล
   *    🚨 และร้ายกว่านั้น: `rounding` ที่ส่งเข้า `closeSaleAction` ก็คิดจากถาดว่าง
   *       ⇒ กิจการที่เปิด "ปัดเศษเงินสด" ไว้จะได้ยอดปัดผิดทุกบิลโดยไม่มีอะไรฟ้อง
   *    (ของเดิมก็เป็นแบบนี้ แต่ไม่มีใครเห็นเพราะปุ่มเดิมไม่ได้พิมพ์ยอดไว้บนตัวมัน)
   *
   * ⇒ **ยอดของบิล = รายการที่ส่งเข้าบิลแล้ว + รายการที่กำลังส่ง + รายการที่ยังอยู่ในถาด**
   *   (โหมดบูธไม่มีบิล เหลือแค่ถาด)
   */
  const linesOf = (s: BarOpenSale): CartLine[] =>
    s.lines
      .filter((l) => !l.voidedAt)
      .map((l) => ({
        menuId: l.menuId,
        menuName: l.menuName,
        qty: l.qty,
        price: l.price,
        lineDiscount: l.lineDiscount,
        lineDiscountPct: l.lineDiscountPct,
        isComp: l.isComp,
      }));
  /** ชุดที่ส่งไปแล้วแต่ยังไม่เห็นในบิลของจอ — แสดงต่อท้ายบิลพร้อมสถานะ */
  const flying = !booth && sale ? inFlight(batches, sale) : [];
  const flyingLines = resolveLines(flying.flatMap((b) => b.lines));
  const billLines: CartLine[] = !booth && sale ? linesOf(sale) : [];
  const allLines = [...billLines, ...flyingLines, ...tray];
  /** ★ ฐานของ % ท้ายบิล = ยอด**หลัง**หักส่วนลดรายรายการ (golden B10 ล็อกไว้)
   *  คิด `subTotal` ก่อนรอบหนึ่งแล้วค่อยเอาไปแปลง % → บาท แล้วคิดยอดจริงอีกรอบ */
  const discount = discountBaht(disc, barTotals(allLines, {}).subTotal);
  const totals = barTotals(allLines, { discount, roundCash: data.settings.roundCash });
  /** ยอดของบิลหนึ่งบนชิปบิล (มือถือ) — รวมของที่ยังรอส่ง/กำลังส่งของบิลนั้น สูตรเดียวกับยอดใหญ่ */
  const saleTotal = (s: BarOpenSale): number => {
    const all = [...linesOf(s), ...resolveLines([...inFlight(batches, s).flatMap((b) => b.lines), ...(trays[s.saleNo] ?? [])])];
    const d = discountBaht(discounts[s.saleNo] ?? NO_DISCOUNT, barTotals(all, {}).subTotal);
    return barTotals(all, { discount: d, roundCash: data.settings.roundCash }).grandTotal;
  };
  /** ★ ของขาดดูจาก **ถาด** เท่านั้น — รายการที่ส่งเข้าบิลแล้วตัดสต็อกไปเรียบร้อย */
  const short = shortages(tray, data.menus, data.items, refsOf(data));
  const ppTarget = { type: data.settings.promptPayType, id: data.settings.promptPayId };
  // ★ หน้าขายอยู่คนละแท็บกับที่ตั้งค่า จึงต้องบอกด้วยว่าไปตั้งที่ไหน
  const ppError = promptPayError(ppTarget, { showWhere: true });
  const trayQty = tray.reduce((s, l) => s + l.qty, 0);
  const trayKeys = lineKeys(tray);
  /** D112 — จำนวนที่รอส่งต่อเมนู → ตัวเลขบนการ์ด */
  const pendingByMenu = new Map<string, number>();
  for (const l of tray) if (l.menuId) pendingByMenu.set(l.menuId, (pendingByMenu.get(l.menuId) ?? 0) + l.qty);

  // ── ถาด ───────────────────────────────────────────────────────────────────
  /**
   * 🚨 รับ **ตัวเมนู** ไม่ใช่ `menuId` — นี่คือจุดที่บั๊ก B-2 เกิด
   *    เมนูที่เพิ่งสร้างยังไม่อยู่ใน `data.menus` ของ render รอบนี้
   * `to` = ถาดปลายทาง (บิลที่เพิ่งเปิดยังไม่เป็นบิลที่เลือกใน render รอบนี้)
   */
  function addToCart(m: MenuPick, line: Partial<CartLine> = {}, to: string | null = key) {
    if (!to) return;
    setTray(to, (prev) => addToTray(prev, { menuId: m.menuId, menuName: m.name, qty: 1, price: m.price, ...line }));
    // 🔄 D112 — เดิม setSheet(true) ทุกครั้ง → บนมือถือแผงถาดเด้งขึ้นบังเมนู ต้องกดย่อลงก่อนเลือกตัวถัดไป (ผู้ใช้แจ้ง)
    //    → ไม่เปิดแผงเอง · บอกว่าเลือกแล้วด้วยตัวเลขบนการ์ด + แถบล่างกะพริบชื่อเมนู (ผู้ใช้เลือก)
    setLastAdded({ name: m.name, at: Date.now() });
  }
  /** ปุ่ม − บนการ์ดเมนู */
  const takeOne = (menuId: string) => key && setTray(key, (p) => takeFromTray(p, menuId));
  const dropLine = (i: number) => {
    const line = rawTray[i];
    if (!key || !line) return;
    setTray(key, (p) => p.filter((_, j) => j !== i));
    setDropped({ key, line, at: i });
  };
  const undoDrop = () => {
    if (!dropped) return;
    setTray(dropped.key, (p) => putBack(p, dropped.line, dropped.at));
    setDropped(null);
  };
  const bump = (i: number, by: number) => {
    if (!key) return;
    // กด − จนเหลือ 0 = เอาออก (มีเลิกทำเหมือนกัน)
    if ((rawTray[i]?.qty ?? 0) + by <= 0) { dropLine(i); return; }
    setTray(key, (p) => p.map((x, j) => (j === i ? { ...x, qty: x.qty + by } : x)));
  };
  const setQty = (i: number, qty: number) =>
    key && setTray(key, (p) => p.map((x, j) => (j === i ? { ...x, qty: Math.max(1, qty) } : x)));
  const patchLine = (i: number, patch: Partial<CartLine>) =>
    key && setTray(key, (p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setDiscount = (v: DiscountInput) => key && setDiscounts((p) => ({ ...p, [key]: v }));
  const clearTray = (k: string) => {
    setTrays((p) => ({ ...p, [k]: [] }));
    setDiscounts((p) => ({ ...p, [k]: NO_DISCOUNT }));
  };

  // ── ส่งเข้าบิล (D247 — ไม่ให้ทั้งจอรอ · กติกาอยู่ lib/bar/sendBatch) ─────────────
  /** รู้ผลของชุดก่อนหน้าหรือยัง — ยังไม่รู้ห้ามส่งชุดใหม่ */
  const canSend = canWrite && Boolean(sale) && !flying.some((b) => b.state !== "sent");
  async function sendTray() {
    if (booth || !sale || rawTray.length === 0 || !canSend) return;
    const b: SendBatch = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      saleNo: sale.saleNo, lines: rawTray, after: afterOf(sale, batches), at: Date.now(), state: "sending", rev: UNSETTLED,
    };
    setBatches((p) => [...p, b]);
    setTrays((p) => ({ ...p, [b.saleNo]: [] }));
    // 🚨 ส่งของที่ผ่าน resolveLines แล้ว ไม่ใช่ของดิบ — ไม่งั้น % ไม่ถูกแปลงเป็นบาท
    const r = await addLinesAction(entityId, { saleNo: b.saleNo, lines: resolveLines(b.lines) }).catch(() => null);
    const at = asked();
    setBatches((p) => p.map((x) => (x.id === b.id ? { ...x, state: r?.ok ? "sent" : "failed", error: r?.error, rev: r ? at : UNSETTLED } : x)));
    if (!r) { await verify([b]); return; }
    if (r.ok) hideToast("bar-send");
    // มือถือไม่ต้องมีป้าย — แถบล่างบอกอยู่แล้ว (กำลังส่ง → ในบิล)
    if (r.ok && !phone) setMsg({ ok: true, text: "ส่งเข้าบิลแล้ว" });
    await onReload();
  }
  const settled = useRef(new Set<string>());
  useEffect(() => {
    const r = settleBatches(batches.filter((b) => !settled.current.has(b.id)), rev, data.openSales);
    if (r.done.length === 0) return;
    r.done.forEach((id) => settled.current.add(id));
    setBatches((p) => p.filter((b) => !settled.current.has(b.id)));
    for (const b of r.back) {
      setTray(b.saleNo, (t) => returnToTray(t, b.lines));
      showToast({ ok: false, text: returnedText(b), tag: "bar-send" });
    }
  }, [batches, rev, data.openSales, setTray]);

  // ── บิลที่หายไปจากจอ ───────────────────────────────────────────────────────
  /** บิลที่จอนี้กำลังปิด/ยกเลิกเอง — ไม่ใช่ "ปิดจากเครื่องอื่น" */
  const mine = useRef<string | null>(null);
  const seen = useRef<BarOpenSale | null>(null);
  useEffect(() => {
    if (sale) { seen.current = sale; return; }
    const was = seen.current;
    seen.current = null;
    if (!was || was.saleNo !== saleNo) return;
    setSaleNo(null);
    setPaying(false);
    if (mine.current !== was.saleNo) {
      setMsg({ ok: false, warn: true, text: `บิล ${was.tabName || was.saleNo} ไม่ได้เปิดอยู่แล้ว — ปิดหรือยกเลิกไปแล้ว ดูที่ประวัติบิล` });
    }
  }, [sale, saleNo, setMsg]);
  const openNos = new Set(data.openSales.map((s) => s.saleNo));
  /** ของรอส่งของบิลที่ไม่ได้เปิดอยู่แล้ว — ชุดที่ยังไม่รู้ผลของบิลที่หายไป จะถูกคืนเข้าถาดก่อนแล้วโผล่ที่นี่ */
  const stranded = restored ? strandedTrays(trays, openNos, BOOTH) : [];
  const moveStranded = (no: string) => {
    if (!key) return;
    setTrays((p) => ({ ...p, [no]: [], [key]: returnToTray(p[key] ?? [], p[no] ?? []) }));
  };
  async function dropStranded(no: string) {
    const ok = await ask({
      title: "ทิ้งของที่ยังไม่ได้ส่ง?",
      detail: "ใช้เมื่อไม่ได้ทำเมนูเหล่านี้ หรือลงในบิลอื่นไปแล้ว — ทิ้งแล้วเรียกคืนไม่ได้",
      confirmText: "ทิ้ง",
      danger: true,
    });
    if (ok) clearTray(no);
  }

  // ── เปิด / ทิ้ง / แก้บิล ─────────────────────────────────────────────────────
  /** คืนเลขบิลที่เปิด (null = ไม่สำเร็จ บอกบนจอแล้ว) */
  async function openTab(name: string, channel: string, cust: string | null): Promise<string | null> {
    const r = await run(() => openSaleAction(entityId, { tabName: name, channel, customerId: cust }), "เปิดบิลแล้ว");
    const no = (r?.data as { sale_no?: string } | undefined)?.sale_no ?? null;
    if (no) {
      setSaleNo(no);
      const next = rememberName(names, name);
      setNames(next);
      store(NAMES_KEY, JSON.stringify(next));
    }
    return no;
  }
  async function voidTab(s: BarOpenSale): Promise<boolean> {
    const live = s.lines.filter((l) => !l.voidedAt).length;
    const ok = await ask({
      title: `ปิดบิล ${s.tabName || s.saleNo} ทิ้ง?`,
      detail:
        live === 0
          ? "บิลนี้ยังไม่มีรายการเลย — ปิดทิ้งได้โดยไม่กระทบสต็อก"
          : `บิลนี้มี ${live} รายการ — สต็อกจะถูกคืนกลับทุกตัว และบิลจะถูกทำเครื่องหมายว่ายกเลิก (ไม่ลบทิ้ง)`,
      confirmText: "ปิดบิลทิ้ง",
      danger: true,
    });
    if (!ok) return false;
    mine.current = s.saleNo;
    const r = await run(() => voidSaleAction(entityId, s.saleNo), "ปิดบิลทิ้งแล้ว");
    if (r) {
      clearTray(s.saleNo);
      setSaleNo((n) => (n === s.saleNo ? null : n));
    }
    mine.current = null;
    return Boolean(r);
  }
  async function saveBill(s: BarOpenSale, custId: string | null, tabName: string): Promise<boolean> {
    const r = await run(() => setSaleCustomerAction(entityId, { saleNo: s.saleNo, customerId: custId, tabName }), "แก้บิลแล้ว");
    if (r) setEditBill(false);
    return Boolean(r);
  }
  const saveLine = async (s: BarOpenSale, l: BarSaleLine, p: { lineDiscount: number; lineDiscountPct: number | null; isComp: boolean }) =>
    Boolean(await run(() => editLineAction(entityId, { saleNo: s.saleNo, lineNo: l.lineNo, ...p }), "แก้รายการแล้ว"));
  async function voidLine(s: BarOpenSale, l: BarSaleLine) {
    const ok = await ask(voidLineConfirm({
      qty: l.qty, name: l.menuName, saleLabel: s.tabName || s.saleNo, isComp: l.isComp, amountText: fmt(l.amount), closed: false,
    }));
    if (ok) await run(() => voidLineAction(entityId, { saleNo: s.saleNo, lineNo: l.lineNo }), "ยกเลิกรายการแล้ว");
  }
  async function saveCustomer(input: Parameters<typeof saveCustomerAction>[1]) {
    const r = await run(() => saveCustomerAction(entityId, input), "เพิ่มลูกค้าแล้ว");
    if (!r) return; // ★ ล้มเหลว = ฟอร์มยังเปิดอยู่พร้อมข้อความบอกเหตุ ไม่ใช่ปิดเงียบ
    const id = (r.data as { customer_id?: string } | undefined)?.customer_id;
    if (id) addCust?.pick(id, customerLabel({ name: input.name, nickname: input.nickname ?? null }));
    setAddCust(null);
  }
  async function saveMenu(input: Parameters<typeof saveMenuAction>[1]) {
    const r = await run(() => saveMenuAction(entityId, input), "บันทึกเมนูแล้ว");
    if (!r) return;
    setNewMenu(false);
    const id = (r.data as { menu_id?: string } | undefined)?.menu_id;
    // 🚨 ใส่ลงถาดจาก **ค่าที่เพิ่งกรอก** ไม่ใช่จาก `data.menus` ที่ยังไม่อัปเดต (B-2)
    if (id && key) addToCart({ menuId: id, name: input.name, price: input.price });
  }

  // ── รับเงิน ────────────────────────────────────────────────────────────────
  /** 🚨 ของที่ยังไม่อยู่ในบิล (รอส่ง) หรือยังไม่เห็นในบิลของจอ (กำลังส่ง/รอโหลด) ต้องขวางการปิดบิล */
  const stuck = !booth && (tray.length > 0 || flying.length > 0);
  const dayChoice = !booth && sale ? crossDayChoice(sale.openedAt, new Date(), data.settings.window) : null;
  function startPay() {
    setPaying(true);
    // อีกเครื่องอาจเพิ่มรายการในบิลนี้ — ยอดที่เก็บต้องเป็นของล่าสุด
    if (!booth) void onReload();
  }
  async function confirmPay(method: string, pickedDate: string | null) {
    if (booth) {
      // 🚨 บูธไม่มีเลขบิลให้ระบบกันซ้ำ (บิลปกติปิดซ้ำไม่ได้อยู่แล้ว) — ครั้งก่อนไม่ได้คำตอบแล้วกดซ้ำ = ขายสองรอบ ตัดสต็อกสองรอบ
      //   จดรายการไว้ในเครื่องก่อนส่ง ล้างเมื่อได้คำตอบ ⇒ คุมทั้งเน็ตหลุดและแอปถูกปิดกลางคัน
      const lsPay = `bar:booth-pay:${data.entityId}`;
      const what = JSON.stringify(rawTray);
      let last: string | null = null;
      try { last = localStorage.getItem(lsPay); } catch { /* อ่านไม่ได้ = ไม่มี */ }
      if (last === what) {
        const again = await ask({
          title: "ครั้งก่อนเน็ตหลุด — รายการนี้อาจขายไปแล้ว",
          detail: "เปิดแท็บประวัติดูก่อน ถ้ามีบิลนี้แล้วให้กดยกเลิกแล้วเอารายการออกจากถาด · ถ้ายังไม่มีค่อยขายอีกครั้ง",
          confirmText: "ดูแล้ว ยังไม่มี — ขายเลย",
          danger: true,
        });
        if (!again) return;
      }
      store(lsPay, what);
      const r = await run(
        () =>
          quickSaleAction(entityId, {
            lines: tray,
            method,
            channel: boothChannel,
            customerId: boothCustomer || null,
            discount,
            discountPct: disc.mode === "pct" ? disc.value : null,
            roundCash: data.settings.roundCash,
            window: data.settings.window,
          }),
        "ขายแล้ว",
      );
      if (!noAnswer.current) store(lsPay, "");
      if (r) {
        const no = (r.data as { sale_no?: string } | undefined)?.sale_no ?? "";
        const rcpt = (r.data as { rcpt_no?: string | null } | undefined)?.rcpt_no ?? null;
        setJustClosed({
          sale: {
            saleNo: no,
            tabName: null,
            customerId: boothCustomer || null,
            channel: boothChannel,
            openedAt: new Date().toISOString(),
            lines: tray.map((l, i) => ({
              lineNo: i + 1,
              menuId: l.menuId,
              menuName: l.menuName,
              qty: l.qty,
              price: l.price,
              lineDiscount: l.lineDiscount ?? 0,
              lineDiscountPct: l.lineDiscountPct ?? null,
              isComp: Boolean(l.isComp),
              amount: lineAmount(l),
              voidedAt: null,
            })),
          },
          rcptNo: rcpt,
          discount: disc,
          method,
          businessDate: businessDate(new Date(), data.settings.window),
        });
        clearTray(BOOTH);
        setPaying(false);
      }
      return;
    }
    if (!sale || stuck) return;
    mine.current = sale.saleNo;
    const r = await run(
      () =>
        closeSaleAction(entityId, {
          saleNo: sale.saleNo,
          method,
          discount,
          discountPct: disc.mode === "pct" ? disc.value : null,
          rounding: totals.rounding,
          window: data.settings.window,
          businessDate: pickedDate,
        }),
      "ปิดบิลแล้ว",
    );
    if (r) {
      // ★ กิจการจด VAT: `fn_bar_close_sale` ออกเลขใบกำกับอย่างย่อให้ตั้งแต่ปิดบิล
      //   (ไม่ต้องรอลูกค้ากดขอ) — รับมาโชว์เลยจะได้พิมพ์ใบที่ถูกต้องทันที
      const rcpt = (r.data as { rcpt_no?: string | null } | undefined)?.rcpt_no ?? null;
      setJustClosed({ sale, rcptNo: rcpt, discount: disc, method, businessDate: pickedDate ?? businessDate(new Date(), data.settings.window) });
      clearTray(sale.saleNo);
      setSaleNo(null);
      setPaying(false);
    }
    mine.current = null;
  }

  // ── เอกสาร ────────────────────────────────────────────────────────────────
  /** รายการ + ยอดของบิล (ส่วนลดที่แช่ไว้ตอนปิด · ปัดเศษตามค่าตั้ง) — ใช้ทั้งพิมพ์ปกติและใบเต็มรูป */
  function billOf(target: BarOpenSale, discount?: DiscountInput) {
    const lines: (CartLine & { voidedAt?: string | null })[] = target.lines.map((l) => ({
      menuId: l.menuId, menuName: l.menuName, qty: l.qty, price: l.price,
      lineDiscount: l.lineDiscount, isComp: l.isComp, voidedAt: l.voidedAt,
    }));
    const live = lines.filter((l) => !l.voidedAt);
    const d = discount ?? discounts[target.saleNo] ?? NO_DISCOUNT;
    const totals = barTotals(live, {
      discount: discountBaht(d, barTotals(live, {}).subTotal),
      roundCash: data.settings.roundCash,
    });
    return { lines, totals, d };
  }

  async function printDoc(
    target: BarOpenSale,
    opts: {
      paid?: boolean; receipt?: boolean; rcptNo?: string | null; method?: string;
      discount?: DiscountInput;
      /** D224 Q6 — บิลมีใบเต็มรูปแล้ว: ใบอย่างย่อที่พิมพ์ซ้ำมีตรา "ถูกแทนด้วย…" */
      replacedBy?: string | null;
    } = {},
  ) {
    if (!data.seller) {
      setMsg({ ok: false, text: "ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้" });
      return;
    }
    const { lines, totals: t, d } = billOf(target, opts.discount);
    const cust = data.customers.find((c) => c.customerId === target.customerId) ?? null;
    const doc = buildReceipt({
      status: opts.paid ? "ปกติ" : "เปิดอยู่",
      saleNo: target.saleNo,
      rcptNo: opts.rcptNo ?? null,
      wantReceipt: opts.receipt,
      lines,
      totals: t,
      seller: data.seller,
      buyer: cust ? { name: cust.name, address: cust.address, taxId: cust.taxId, branch: cust.branch } : null,
      closedAt: opts.paid ? new Date().toISOString() : null,
      printedAt: new Date().toISOString(),
      dateFormat: df.docFmt, // D161 เฟส 3
      footer: data.settings.footer,
      qrPayload: promptPayPayload({ target: ppTarget, amount: t.grandTotal }),
      discountLabel: discountLabel(d),
      layout: data.layout,
      channel: target.channel,
      replacedBy: opts.replacedBy ?? null,
    });
    // 🔴 โหลด lib พิมพ์/QR แบบ dynamic — ไม่งั้นทุกคนที่เปิดแอปโหลดตาม (D61/D82)
    const { receiptHtml, openPrint80, qrSvg, receiptCss } = await import("@/lib/bar/print80");
    const markup = doc.hasQr && doc.qrPayload ? await qrSvg(doc.qrPayload) : null;
    // ★ CSS ต้องมาจากผังเดียวกับที่วาดเนื้อหา ไม่งั้นกระดาษ 58 มม. จะถูกจัดด้วยความกว้าง 80
    const css = receiptCss(doc.layout.paper, doc.layout.fontLarge);
    if (!openPrint80(receiptHtml(doc, markup), doc.title, css, { docNo: doc.docNo, paper: doc.layout.paper })) {
      setMsg({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาต pop-up ให้เว็บนี้ก่อน" });
    }
  }
  /** ลูกค้าขอใบเสร็จหลังปิดบิล — ออกเลขแล้วพิมพ์เลย */
  async function issueReceipt() {
    if (!justClosed) return;
    const r = await run(() => issueReceiptAction(entityId, justClosed.sale.saleNo), "ออกใบเสร็จแล้ว");
    const no = (r?.data as { rcpt_no?: string } | undefined)?.rcpt_no ?? null;
    if (!r) return;
    setJustClosed({ ...justClosed, rcptNo: no });
    await printDoc(justClosed.sale, {
      paid: true, receipt: true, rcptNo: no, discount: justClosed.discount, method: justClosed.method,
    });
  }

  /** ถาดของบิลอื่นที่ยังค้างอยู่ — เอาไปเตือนบนชิปบิล */
  const pendingOf = (no: string) => (trays[no] ?? []).length;

  // เตือนก่อนออกจากหน้า — นับถาดของทุกบิลที่ยังเปิดอยู่ (+ บูธ) · ถาดของบิลที่ปิดไปแล้วไม่นับ
  useUnsaved(
    batches.some((b) => b.state !== "sent") ||
      Object.entries(trays).some(([k, l]) => l.length > 0 && (k === BOOTH || openNos.has(k))),
    "รายการที่ยังไม่ส่งเข้าบิล",
  );

  return {
    entityId, df, data, phone, busy, setMsg, confirmNode, canWrite, reload: onReload,
    dayNotice, booth, setBooth, boothChannel, setBoothChannel, boothCustomer, setBoothCustomer,
    sale, saleNo, setSaleNo, saleTotal, custOf, customerId, pendingOf, names,
    cat, setCat, q, setQ, chipOn, setChipOn, custExtra, shown, menusIn, cardMenu, setCardMenu,
    trayKey: key, tray, rawTray, trayQty, trayKeys, pendingByMenu, lastAdded, sheet, setSheet,
    addToCart, takeOne, dropLine, dropped, undoDrop, bump, setQty, patchLine, clearTray,
    flying, billLines, canSend, sendTray, stranded, moveStranded, dropStranded,
    editBill, setEditBill, openTab, voidTab, saveBill, saveLine, voidLine,
    disc, setDiscount, discount, totals, short, ppTarget, ppError,
    paying, setPaying, startPay, stuck, dayChoice, confirmPay,
    justClosed, setJustClosed, taxIssuing, setTaxIssuing, billOf, printDoc, issueReceipt,
    addCust, setAddCust, saveCustomer, newMenu, setNewMenu, saveMenu,
  };
}

export type Pos = ReturnType<typeof usePos>;

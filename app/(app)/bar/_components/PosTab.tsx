"use client";

import { PAY_METHODS, DEFAULT_PAY_METHOD, wantsQr } from "@/lib/bar/payMethods";
import { crossDayChoice, openBillsNotice } from "@/lib/bar/billDay";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { BarBoot, BarOpenSale } from "../data";
import type { CartLine, BarMenu } from "@/lib/bar/types";
import { barTotals, lineAmount } from "@/lib/bar/totals";
import {
  menuMode, menuWarning, shortages, mergeCart,
  cleanRecipe, blankRecipeRow, type RecipeDraftRow,
} from "@/lib/bar/recipe";
import {
  discountBaht, discountLabel, resolveLines, NO_DISCOUNT, type DiscountInput,
} from "@/lib/bar/discount";
import {
  customerMenuIds,
  applyCustomerChip,
  sortMenusForGrid,
  searchMenus,
  customerChipLabel,
  CUSTOMER_CHIP_HINT,
  CUSTOMER_HISTORY_DAYS,
} from "@/lib/bar/menuFilter";
import { promptPayPayload, promptPayError } from "@/lib/bar/promptpay";
import { customerLabel } from "@/lib/bar/customerName";
import { recipeLines, refsOf } from "@/lib/bar/houseSlot";
import { buildReceipt } from "@/lib/bar/receipt";
import {
  TextBtn, Card, TextInput, NumBox, Select, Combobox, MissingHint, Badge, Empty, Modal, ModalCancel, fmt, useSaver, useConfirm, SearchInput, SuggestInput,
} from "@/lib/shared/ui";
import {
  IconPrint, IconTrash, IconClose, IconMoney, IconCheck, IconPlus, IconAlert,
} from "@/lib/shared/icons";
import {
  openSaleAction, addLinesAction, voidLineAction, closeSaleAction, voidSaleAction,
  quickSaleAction, saveMenuAction, issueReceiptAction, saveCustomerAction, getCustomerMenusAction,
  editLineAction, setSaleCustomerAction,
} from "../actions";
import { CustomerModal } from "./CustomerModal";
import { RecipeEditor } from "./RecipeEditor";
import { BilledLineRow, EditBillCustomer } from "./BilledLines";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { lineKeys, trayRowActions, voidLineConfirm, type TrayActionKey } from "@/lib/bar/rowActions";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { businessDate } from "@/lib/bar/businessDate";
import { issueBlockReason, sellerMissingFields, type TaxInvoiceRecord } from "@/lib/bar/taxInvoice";
import { showToast } from "@/lib/shared/toast";
import { TaxInvoiceDialog } from "./TaxInvoiceDialog";
import { printTaxInvoice80, printTaxInvoiceA4 } from "./taxInvoicePrint";

// D116 — เหลือ เงินสด · โอน/QR (ไม่รับบัตร · โอนกับ QR เคยทำงานเหมือนกันทุกอย่าง)
const METHODS: readonly string[] = PAY_METHODS;

/** คีย์ของถาดในโหมดบูธ — ไม่มีเลขบิลให้ผูก จึงใช้คีย์คงที่ตัวนี้ */
const BOOTH = "__booth__";

/** ตะกร้าที่ยังไม่ได้ส่งเข้าบิล — ผูกกับ "บิล" ไม่ใช่ผูกกับหน้าจอ (ดูเหตุผลที่ B-1) */
type Trays = Record<string, CartLine[]>;
type Discounts = Record<string, DiscountInput>;

/**
 * ขายหน้าบาร์ (D96 · เขียนใหม่ทั้งหน้าในภาค 2)
 *
 * ── โฟลว์ ────────────────────────────────────────────────────────────────
 *   เปิดบิล → กดเมนู (ลงถาด **ยังไม่แตะ DB**) → ส่งเข้าบิล (**ตัดสต็อกตรงนี้**)
 *   → เก็บเงิน (จอเต็ม: ส่วนลด → วิธีจ่าย → QR/พิมพ์ → ยืนยัน) → ปิดบิล
 *
 * ── 🐛 สามอย่างที่ผู้ใช้เจอตอนใช้จริงแล้วทำให้ต้องรื้อหน้านี้ใหม่ ────────────
 * **B-1 ตะกร้ากับส่วนลดเคยเป็นของกลางทั้งหน้า** (`useState` ตัวเดียว) แต่สลับบิลได้
 *   ⇒ กดเมนูค้างในโต๊ะ 3 แล้วสลับไปโต๊ะ 5 ของตามไปด้วย
 *   ⇒ **ลดให้โต๊ะ 3 ไป 50 แล้วไปปิดโต๊ะ 5 → โต๊ะ 5 ได้ลด 50 โดยไม่มีอะไรบนจอบอก**
 *   → ตอนนี้เป็น `Record<saleNo, …>` ทั้งคู่ · สลับบิลแล้วค่าอยู่กับบิลเดิมเสมอ
 *
 * **B-2 "บันทึกแล้วเพิ่มเข้าบิล" ไม่เข้าบิล** — บันทึกเมนูสำเร็จจริง แต่โค้ดเดิมไปหา
 *   เมนูใหม่จาก `data.menus` ซึ่งเป็น prop ที่ยังเป็นค่ารอบก่อน (setState ยังไม่ re-render)
 *   → หาไม่เจอ → `return` เงียบ ๆ ไม่มี error
 *   🚨 → `addToCart()` รับ **ตัวเมนู** ไม่ใช่ id · ไม่ต้องพึ่งลิสต์ที่อาจยังไม่อัปเดต
 *
 * **โฟลว์บนจอ** — เดิมเป็น `1fr / 360px` ⇒ จอแคบยุบเป็นคอลัมน์เดียว ตะกร้าไปอยู่
 *   **ใต้ตารางเมนูทั้งตาราง** = กดเมนูแล้วไม่มีอะไรขยับในสายตาเลย · จอกว้างก็ยัด
 *   ทุกอย่างลงคอลัมน์ 360px ทั้งที่ฝั่งซ้ายว่างครึ่งจอ
 *   → ตะกร้าเป็น **แถบติดขอบล่าง** บนจอแคบ (เห็นยอดตลอด) และคอลัมน์กว้างขึ้นบนจอกว้าง
 *
 * 🚨 ปุ่มเขียน "ยืนยันรับเงินแล้ว" ไม่ใช่ "ตรวจสอบการชำระเงิน"
 *    PromptPay ไม่มี callback — **ระบบไม่มีทางรู้ว่าจ่ายแล้วจริง** ห้ามทำท่าว่ารู้
 */
export function PosTab({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const data = boot;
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

  const [booth, setBooth] = useState(false);
  const [saleNo, setSaleNo] = useState<string | null>(null);
  const [trays, setTrays] = useState<Trays>({});
  const [discounts, setDiscounts] = useState<Discounts>({});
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
  /**
   * เพิ่มลูกค้าจากหน้าขายเลย (ผู้ใช้สั่ง) — `pick` = เอา id ที่เพิ่งสร้างไปเลือกให้ตรงจุดที่กดมา
   *
   * 🚨 **ฟอร์มเป็นตัวเดียวกับแท็บลูกค้า** (`CustomerModal`) ไม่ใช่ฟอร์มย่อ —
   *    ก๊อปฟอร์มมาวางแล้วตัดช่องความยินยอม PDPA ออก = เก็บเบอร์ลูกค้าโดยไม่มีความยินยอม
   * ★ เก็บเป็น object ที่มีฟังก์ชันข้างใน ไม่ใช่ฟังก์ชันตรง ๆ (setState มองฟังก์ชันเป็น updater)
   */
  const [addCust, setAddCust] = useState<{ pick: (id: string) => void } | null>(null);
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

  /** ถาดที่กำลังใช้อยู่ — โหมดบูธไม่มีเลขบิล จึงใช้คีย์คงที่ */
  const key = booth ? BOOTH : saleNo;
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
  useEffect(() => {
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) {
        const saved = JSON.parse(raw) as { trays?: Trays; discounts?: Discounts };
        if (saved.trays) setTrays(saved.trays);
        if (saved.discounts) setDiscounts(saved.discounts);
      }
      setBooth(localStorage.getItem("bar:booth") === "1");
    } catch {
      /* โหมดส่วนตัว/ปิดคุกกี้ = อ่านไม่ได้ ก็แค่เริ่มจากถาดว่าง */
    }
  }, [lsKey]);
  useEffect(() => {
    try {
      localStorage.setItem(lsKey, JSON.stringify({ trays, discounts }));
    } catch {
      /* เต็ม/ถูกบล็อก = ข้ามไป ห้ามพังหน้าขาย */
    }
  }, [lsKey, trays, discounts]);

  const setTray = useCallback(
    (k: string, fn: (prev: CartLine[]) => CartLine[]) =>
      setTrays((p) => ({ ...p, [k]: fn(p[k] ?? []) })),
    [],
  );

  /** ชื่อลูกค้าที่ผูกกับบิล — ค่าว่างเมื่อบิลไม่ได้ระบุลูกค้า (ปกติมาก ไม่ต้องเติมคำแทน) */
  const custOf = (id: string | null | undefined) =>
    customerLabel(data.customers.find((c) => c.customerId === id));

  async function run(fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return null;
      }
      await onReload();
      setMsg({ ok: true, text: okText });
      return r;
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
    void getCustomerMenusAction(entityId, customerId, CUSTOMER_HISTORY_DAYS).then((r) => {
      if (!alive) return;
      setCustMenus((p) => ({
        ...p,
        [customerId]: r.ok && r.data ? r.data : { error: r.error ?? "อ่านประวัติลูกค้าไม่สำเร็จ" },
      }));
    });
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
  const shown = useMemo(() => {
    let list = data.menus.filter((m) => m.active !== false);
    if (cat) list = list.filter((m) => m.categoryId === cat);
    list = applyCustomerChip(list, chipOn, chipIds);
    list = searchMenus(list, q);
    return sortMenusForGrid(list, history, cat ? "category" : "all"); // D108 แต่ละหน้ามีลำดับของตัวเอง
  }, [data.menus, cat, chipOn, chipIds, q, history]);

  /**
   * 🐛 **เจอตอนเทสในเบราว์เซอร์ 2026-09-13** — ยอดเคยคิดจาก **ถาดอย่างเดียว**
   *    พอกด "ส่งเข้าบิล" ถาดถูกล้าง ⇒ ปุ่มกลายเป็น **"เก็บเงิน 0.00"** ทั้งที่ในบิล
   *    มีของอยู่ 133 บาท · **ปุ่มที่ใช้รับเงินโกหกตัวเลข** = เก็บเงินขาดทั้งบิล
   *    🚨 และร้ายกว่านั้น: `rounding` ที่ส่งเข้า `closeSaleAction` ก็คิดจากถาดว่าง
   *       ⇒ กิจการที่เปิด "ปัดเศษเงินสด" ไว้จะได้ยอดปัดผิดทุกบิลโดยไม่มีอะไรฟ้อง
   *    (ของเดิมก็เป็นแบบนี้ แต่ไม่มีใครเห็นเพราะปุ่มเดิมไม่ได้พิมพ์ยอดไว้บนตัวมัน)
   *
   * ⇒ **ยอดของบิล = รายการที่ส่งเข้าบิลแล้ว + รายการที่ยังอยู่ในถาด**
   *   (โหมดบูธไม่มีบิล เหลือแค่ถาด)
   */
  const billLines: CartLine[] = sale
    ? sale.lines
        .filter((l) => !l.voidedAt)
        .map((l) => ({
          menuId: l.menuId,
          menuName: l.menuName,
          qty: l.qty,
          price: l.price,
          lineDiscount: l.lineDiscount,
          lineDiscountPct: l.lineDiscountPct,
          isComp: l.isComp,
        }))
    : [];
  const allLines = [...billLines, ...tray];
  /** ★ ฐานของ % ท้ายบิล = ยอด**หลัง**หักส่วนลดรายรายการ (golden B10 ล็อกไว้)
   *  คิด `subTotal` ก่อนรอบหนึ่งแล้วค่อยเอาไปแปลง % → บาท แล้วคิดยอดจริงอีกรอบ */
  const discount = discountBaht(disc, barTotals(allLines, {}).subTotal);
  const totals = barTotals(allLines, { discount, roundCash: data.settings.roundCash });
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
   */
  function addToCart(m: Pick<BarMenu, "menuId" | "name" | "price">) {
    if (!key) return;
    setTray(key, (prev) =>
      mergeCart([...prev, { menuId: m.menuId, menuName: m.name, qty: 1, price: m.price }]),
    );
    // 🔄 D112 — เดิม setSheet(true) ทุกครั้ง → บนมือถือแผงถาดเด้งขึ้นบังเมนู ต้องกดย่อลงก่อนเลือกตัวถัดไป (ผู้ใช้แจ้ง)
    //    → ไม่เปิดแผงเอง · บอกว่าเลือกแล้วด้วยตัวเลขบนการ์ด + แถบล่างกะพริบชื่อเมนู (ผู้ใช้เลือก)
    //    ★ คงจังหวะ "ส่งเข้าบิล" ไว้ในแผงตามเดิม (D96 — ตรวจก่อนของถูกตัดสต็อก)
    setLastAdded({ name: m.name, at: Date.now() });
  }
  const dropLine = (i: number) => {
    const line = rawTray[i];
    if (!key || !line) return;
    setTray(key, (p) => p.filter((_, j) => j !== i));
    setDropped({ key, line, at: i });
  };
  const undoDrop = () => {
    if (!dropped) return;
    setTray(dropped.key, (p) => mergeCart([...p.slice(0, dropped.at), dropped.line, ...p.slice(dropped.at)]));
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

  async function sendTray() {
    if (!saleNo || tray.length === 0) return;
    // 🚨 ส่ง `tray` (ผ่าน resolveLines แล้ว) ไม่ใช่ `rawTray` — ไม่งั้น % ไม่ถูกแปลงเป็นบาท
    const r = await run(() => addLinesAction(entityId, { saleNo, lines: tray }), "ส่งเข้าบิลแล้ว");
    if (r) setTrays((p) => ({ ...p, [saleNo]: [] }));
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

  /** ถาดของบิลอื่นที่ยังค้างอยู่ — เอาไปเตือนบนชิปบิล */
  const pendingOf = (no: string) => (trays[no] ?? []).length;

  // เตือนก่อนออกจากหน้า — นับถาดของทุกบิลที่ยังเปิดอยู่ (+ บูธ) · ถาดของบิลที่ปิดไปแล้วไม่นับ
  useUnsaved(
    Object.entries(trays).some(
      ([k, l]) => l.length > 0 && (k === BOOTH || data.openSales.some((s) => s.saleNo === k)),
    ),
    "รายการที่ยังไม่ส่งเข้าบิล",
  );

  if (!data.entityId) return null;

  return (
    <>
      {confirmNode}
      {/* pb เผื่อแถบตะกร้าที่ลอยอยู่ขอบล่าง — ไม่งั้นเนื้อหาท้ายหน้าถูกบัง */}
      <div className="grid grid-cols-1 gap-4 pb-44 lg:grid-cols-[minmax(0,1fr)_380px] lg:pb-0 2xl:grid-cols-[minmax(0,1fr)_420px]">
        {/* ───────── ซ้าย: บิล + เมนู ───────── */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* โหมดบูธ — จำต่อเครื่อง ไม่ใช่ต่อ tenant
                (เครื่องที่บาร์กับเครื่องที่บูธเป็นคนละโหมดในวันเดียวกันได้) */}
            <label className="flex items-center gap-2 rounded-lg bg-raised px-3 py-1.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={booth}
                onChange={(e) => {
                  setBooth(e.target.checked);
                  try {
                    localStorage.setItem("bar:booth", e.target.checked ? "1" : "0");
                  } catch {
                    /* ปิด storage = ไม่จำข้ามครั้ง ก็ยังใช้งานได้ */
                  }
                }}
              />
              โหมดบูธ (ขายเร็ว ไม่เปิดบิลค้าง)
            </label>
            {booth && (
              <>
                <div className="w-40">
                  <Select value={boothChannel} onChange={(e) => setBoothChannel(e.target.value)}>
                    <option>บาร์</option>
                    {data.settings.channels.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  <div className="w-44">
                    <Combobox
                      value={boothCustomer}
                      onChange={setBoothCustomer}
                      options={[
                        { value: "", label: "— ไม่ระบุลูกค้า —" },
                        ...data.customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
                      ]}
                    />
                  </div>
                  {/* ★ เพิ่มลูกค้าได้จากตรงนี้เลย ไม่ต้องสลับไปแท็บลูกค้ากลางงาน */}
                  <TextBtn tone="inherit"
                    type="button"
                    disabled={!canWrite || busy}
                    title="เพิ่มลูกค้าใหม่"
                    onClick={() => setAddCust({ pick: (id) => setBoothCustomer(id) })}
                    className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-card text-ink disabled:opacity-50"
                  >
                    <IconPlus size={15} />
                  </TextBtn>
                </div>
              </>
            )}
          </div>

          {!booth && dayNotice && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
              {dayNotice.stale.length > 0 && (
                <p>
                  บิลค้างจากวันขายก่อน {dayNotice.stale.length} ใบ:{" "}
                  {dayNotice.stale.map((s) => `${s.label} (${df.date(s.openDate)})`).join(" · ")} — ตอนรับเงินจะถามว่าลงยอดวันไหน
                </p>
              )}
              {dayNotice.soon && (
                <p>
                  อีก {dayNotice.soon.minutesLeft} นาที (เวลา {dayNotice.soon.at}) จะตัดรอบเป็นวันขายถัดไป — บิลที่เปิดอยู่{" "}
                  {dayNotice.soon.count} ใบ ถ้ารับเงินหลังจากนั้นยอดจะไปลงวันถัดไป
                </p>
              )}
            </div>
          )}

          {!booth && (
            <Card title="บิลที่เปิดอยู่">
              <div className="flex flex-wrap gap-2">
                {data.openSales.map((s) => {
                  const live = s.lines.filter((l) => !l.voidedAt).length;
                  const waiting = pendingOf(s.saleNo);
                  return (
                    <div
                      key={s.saleNo}
                      className={`flex items-center gap-1 rounded-lg px-1 ${
                        saleNo === s.saleNo ? "bg-brand text-on-brand" : "bg-raised text-muted"
                      }`}
                    >
                      <TextBtn tone="inherit"
                        type="button"
                        onClick={() => setSaleNo(s.saleNo)}
                        className="px-2 py-2 text-left text-sm hover:text-ink"
                      >
                        <span className="block">
                          {s.tabName || s.saleNo}
                          <span className="ml-2 opacity-70">{live} รายการ</span>
                          {/* ★ ของค้างในถาดของ *บิลอื่น* ต้องมองเห็นจากตรงนี้
                              ไม่งั้นจะลืมทิ้งไว้แล้วปิดร้านไปเลย */}
                          {waiting > 0 && <span className="ml-1 text-warn">· รอส่ง {waiting}</span>}
                        </span>
                        {/* 🔴 เดิมป้ายบิลบอกแต่ชื่อโต๊ะ **ไม่มีที่ไหนบอกว่าบิลนี้ผูกลูกค้าคนไหน**
                            ต้องกดเข้าบิลแล้วมองหาชิป "เฉพาะของ …" ถึงจะรู้ว่าเลือกผิดคน
                            ⇒ ใบเสร็จออกผิดชื่อโดยไม่มีอะไรบนจอฟ้องเลยสักจุด */}
                        {custOf(s.customerId) && (
                          <span className="block text-xs opacity-80">{custOf(s.customerId)}</span>
                        )}
                      </TextBtn>
                      {canWrite && (
                        <TextBtn tone="inherit"
                          type="button"
                          title="ปิดบิลนี้ทิ้ง"
                          disabled={busy}
                          onClick={async () => {
                            const ok = await ask({
                              title: `ปิดบิล ${s.tabName || s.saleNo} ทิ้ง?`,
                              detail:
                                live === 0
                                  ? "บิลนี้ยังไม่มีรายการเลย — ปิดทิ้งได้โดยไม่กระทบสต็อก"
                                  : `บิลนี้มี ${live} รายการ — สต็อกจะถูกคืนกลับทุกตัว และบิลจะถูกทำเครื่องหมายว่ายกเลิก (ไม่ลบทิ้ง)`,
                              confirmText: "ปิดบิลทิ้ง",
                              danger: true,
                            });
                            if (!ok) return;
                            const r = await run(() => voidSaleAction(entityId, s.saleNo), "ปิดบิลทิ้งแล้ว");
                            if (r) {
                              clearTray(s.saleNo);
                              if (saleNo === s.saleNo) setSaleNo(null);
                            }
                          }}
                          className="grid h-7 w-7 place-items-center rounded hover:bg-crit-bg hover:text-crit disabled:opacity-40"
                        >
                          <IconClose size={14} />
                        </TextBtn>
                      )}
                    </div>
                  );
                })}
                <NewTabButton
                  disabled={!canWrite || busy}
                  channels={data.settings.channels}
                  customers={data.customers}
                  onAddCustomer={(pick) => setAddCust({ pick })}
                  onOpen={(name, channel, cust) =>
                    run(() => openSaleAction(entityId, { tabName: name, channel, customerId: cust }), "เปิดบิลแล้ว").then(
                      (r) => {
                        const no = (r?.data as { sale_no?: string } | undefined)?.sale_no;
                        if (no) setSaleNo(no);
                      },
                    )
                  }
                />
              </div>
              {data.openSales.length === 0 && <Empty>— ยังไม่มีบิลที่เปิดอยู่ —</Empty>}
            </Card>
          )}

          <Card title="เมนู">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <TextBtn tone="inherit"
                type="button"
                onClick={() => setCat("")}
                className={`rounded-lg px-2.5 py-1 text-sm ${cat === "" ? "bg-brand text-on-brand" : "bg-raised text-muted"}`}
              >
                ทั้งหมด
              </TextBtn>
              {data.categories.map((c) => (
                <TextBtn tone="inherit"
                  key={c.categoryId}
                  type="button"
                  onClick={() => setCat(c.categoryId)}
                  className={`rounded-lg px-2.5 py-1 text-sm ${cat === c.categoryId ? "bg-brand text-on-brand" : "bg-raised text-muted"}`}
                >
                  {c.name}
                </TextBtn>
              ))}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchInput
                value={q}
                onChange={setQ}
                placeholder="ค้นชื่อ · โน้ต · แก้ว · วิธีชง"
                className="max-w-xs"
              />
              {/* ★ ชิปกรองโผล่เฉพาะเมื่อบิลนี้มีลูกค้า — และเป็น "มุมมอง" ไม่ใช่สิทธิ์
                  ปิดชิปแล้วต้องเห็นเมนูครบเหมือนเดิม (golden B9 ล็อกไว้) */}
              {customerId && (
                <label className="flex items-center gap-1.5 text-sm text-muted">
                  <input type="checkbox" checked={chipOn} onChange={(e) => setChipOn(e.target.checked)} />
                  {customerChipLabel(customerLabel(data.customers.find((c) => c.customerId === customerId)))}
                </label>
              )}
              {/* D111 — บอกว่าชิปนับจากอะไร และเป็นแค่การกรอง (ผู้ใช้เคยเข้าใจว่าติ๊กแล้วเมนูใหม่จะเป็นของคนนั้น) */}
              {customerId && chipOn && (
                <div className="basis-full text-xs text-muted">
                  {!custExtra ? "กำลังโหลดของโปรด/ประวัติการสั่ง…" : "error" in custExtra ? (
                    <span className="text-warn">{custExtra.error}</span>
                  ) : (
                    CUSTOMER_CHIP_HINT
                  )}
                </div>
              )}
              {canWrite && (
                <Button tone="secondary"
                  type="button"
                  onClick={() => setNewMenu(true)}
                  className="ml-auto">
                  <IconPlus size={15} /> เมนูใหม่
                </Button>
              )}
            </div>

            {/* 🚨 ปุ่มที่กดไม่ได้ต้องบอกว่าขาดอะไร (D83) — เดิมการ์ดเมนูเทาหมดเฉย ๆ
                ผู้ใช้ใหม่จะนึกว่าเมนูเสีย ไม่ใช่ว่า "ยังไม่ได้เปิดบิล" */}
            {!key && (
              <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
                เลือกบิลที่เปิดอยู่ หรือกด <b>＋ เปิดบิลใหม่</b> ก่อน ถึงจะกดสั่งเมนูได้
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-4">
              {shown.map((m) => {
                const warn = menuWarning(m);
                const pending = pendingByMenu.get(m.menuId) ?? 0;
                return (
                  <div
                    key={m.menuId}
                    className={`relative rounded-lg border p-2 ${pending > 0 ? "border-brand bg-brand-soft" : "border-line"}`}
                  >
                    {pending > 0 && (
                      <span
                        aria-label={`รอส่ง ${pending}`}
                        className="absolute -right-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-on-brand shadow"
                      >
                        {pending}
                      </span>
                    )}
                    <TextBtn tone="inherit"
                      type="button"
                      disabled={!key || !canWrite}
                      onClick={() => addToCart(m)}
                      className="w-full text-left disabled:opacity-50"
                    >
                      <div className="font-medium text-ink">{m.name}</div>
                      <div className="text-sm text-muted">{fmt(m.price)}</div>
                    </TextBtn>
                    <div className="mt-1 flex items-center gap-1">
                      {warn && <Badge tone="warn">ยังไม่ตัดสต็อก</Badge>}
                      <TextBtn tone="inherit"
                        type="button"
                        onClick={() => setCardMenu(cardMenu === m.menuId ? null : m.menuId)}
                        className="ml-auto text-xs text-muted underline"
                      >
                        สูตร
                      </TextBtn>
                    </div>
                    {cardMenu === m.menuId && <RecipeCard boot={data} menuId={m.menuId} />}
                  </div>
                );
              })}
            </div>
            {shown.length === 0 && <Empty>— ไม่พบเมนู —</Empty>}
          </Card>
        </div>

        {/* ───────── ขวา (จอกว้าง) / แถบล่าง (จอแคบ): ถาด + ยอด ───────── */}
        <div className="fixed inset-x-0 bottom-14 z-30 md:bottom-0 lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-4 lg:z-auto lg:self-start">
          {/* แถบยุบ — จอแคบเท่านั้น · เห็นยอดตลอดโดยไม่ต้องเลื่อนหา */}
          {!sheet && (
            <TextBtn tone="inherit"
              type="button"
              onClick={() => setSheet(true)}
              // 🐛 รอบแรกใช้ bg-brand-soft (สีโปร่ง) → การ์ดเมนูข้างหลังทะลุแถบ · พื้นต้องทึบเสมอ กะพริบด้วยกรอบแทน
              className={`flex w-full items-center gap-3 border-t bg-card px-4 py-3 text-left shadow-lg lg:hidden ${
                lastAdded ? "border-brand ring-2 ring-inset ring-brand" : "border-line"
              }`}
            >
              {/* ระหว่างกะพริบ ชื่อเมนูที่เพิ่งแตะแทนที่ชื่อบิล (ไม่งั้นข้อความ 3 ก้อนบีบกันจนตัดบรรทัดทุกก้อน) */}
              <span className={`min-w-0 flex-1 truncate text-sm ${lastAdded ? "font-medium text-brand" : "text-muted"}`}>
                {lastAdded
                  ? `+ ${lastAdded.name}`
                  : booth
                    ? "ขายเร็ว"
                    : sale
                      ? sale.tabName || sale.saleNo
                      : "ยังไม่ได้เลือกบิล"}
              </span>
              <span className="shrink-0 text-sm text-ink">
                {trayQty > 0
                  ? `${booth ? "" : "รอส่ง "}${trayQty} รายการ`
                  : "ยังไม่ได้เลือกอะไร"}
              </span>
              <span className="shrink-0 text-lg font-bold text-ink">{fmt(totals.grandTotal)}</span>
            </TextBtn>
          )}

          <div
            className={`${sheet ? "" : "hidden"} max-h-[78vh] overflow-y-auto border-t border-line bg-card shadow-lg lg:block lg:max-h-none lg:overflow-visible lg:border-0 lg:bg-transparent lg:shadow-none`}
          >
            <div className="p-3 lg:p-0">
              <TextBtn tone="inherit"
                type="button"
                onClick={() => setSheet(false)}
                className="mb-2 flex w-full items-center gap-2 text-sm text-muted lg:hidden"
              >
                <IconClose size={15} /> ย่อลง
              </TextBtn>

              <Card title={booth ? "ขายเร็ว (บูธ)" : sale ? `บิล ${sale.tabName || sale.saleNo}` : "ยังไม่ได้เลือกบิล"}>

                {!key && !justClosed && <Empty>— เปิดบิลใหม่หรือเลือกบิลที่เปิดอยู่ก่อน —</Empty>}

                {/* D112 — แก้ลูกค้า/ชื่อบิล ของบิลที่ยังเปิด (เดิมเปลี่ยนไม่ได้เลย) */}
                {sale && !booth && canWrite && !editBill && (
                  <TextBtn tone="inherit"
                    type="button"
                    onClick={() => setEditBill(true)}
                    className="mb-2 text-xs text-muted underline"
                  >
                    แก้ชื่อบิล / ลูกค้า
                    {sale.customerId ? ` (ตอนนี้: ${customerLabel(data.customers.find((c) => c.customerId === sale.customerId))})` : " (ยังไม่ระบุลูกค้า)"}
                  </TextBtn>
                )}
                {sale && !booth && editBill && (
                  <EditBillCustomer
                    key={sale.saleNo}
                    saleNo={sale.saleNo}
                    tabName={sale.tabName}
                    customerId={sale.customerId}
                    customers={data.customers}
                    busy={busy}
                    onCancel={() => setEditBill(false)}
                    onSave={async (customerId, tabName) => {
                      const r = await run(
                        () => setSaleCustomerAction(entityId, { saleNo: sale.saleNo, customerId, tabName }),
                        "แก้บิลแล้ว",
                      );
                      if (r) setEditBill(false);
                      return Boolean(r);
                    }}
                  />
                )}

                {justClosed && taxIssuing && (
                  <TaxInvoiceDialog
                    entityId={entityId}
                    sale={{
                      saleNo: justClosed.sale.saleNo,
                      label: justClosed.sale.tabName || justClosed.sale.saleNo,
                      businessDate: justClosed.businessDate,
                      grandTotal: billOf(justClosed.sale, justClosed.discount).totals.grandTotal,
                    }}
                    customer={data.customers.find((c) => c.customerId === justClosed.sale.customerId) ?? null}
                    onClose={() => setTaxIssuing(false)}
                    onIssued={() => onReload()}
                    onPrintA4={(rec) => {
                      const err = printTaxInvoiceA4(rec, { seller: data.seller, ...billOf(justClosed.sale, justClosed.discount), dateFormat: df.docFmt });
                      if (err) showToast({ ok: false, text: err });
                    }}
                    onPrint80={async (rec) => {
                      const err = await printTaxInvoice80(rec, {
                        seller: data.seller, ...billOf(justClosed.sale, justClosed.discount), dateFormat: df.docFmt,
                        layout: data.layout, footer: data.settings.footer, channel: justClosed.sale.channel,
                      });
                      if (err) showToast({ ok: false, text: err });
                    }}
                    onIssuedRecord={(rec) => setJustClosed((j) => (j ? { ...j, taxInv: rec } : j))}
                  />
                )}

                {justClosed && (
                  <ClosedPanel
                    info={justClosed}
                    booth={booth}
                    isVat={Boolean(data.seller?.isVat)}
                    busy={busy}
                    canWrite={canWrite}
                    taxWhy={issueBlockReason({
                      isVat: Boolean(data.seller?.isVat),
                      sellerMissing: sellerMissingFields(data.seller),
                      fmtDate: df.date,
                      status: "ปกติ",
                      // ★ บิลเพิ่งปิด — วันขายยังไม่ลงบัญชีแทบทุกกรณี · ถ้าลงแล้วจริง RPC บอกเหตุผลเอง
                      dayPosted: false,
                      hasLive: Boolean(justClosed.taxInv),
                      canWrite,
                      businessDate: justClosed.businessDate,
                      grandTotal: billOf(justClosed.sale, justClosed.discount).totals.grandTotal,
                    })}
                    onTaxIssue={() => setTaxIssuing(true)}
                    onTaxA4={() => {
                      if (!justClosed.taxInv) return;
                      const err = printTaxInvoiceA4(justClosed.taxInv, { seller: data.seller, ...billOf(justClosed.sale, justClosed.discount), dateFormat: df.docFmt });
                      if (err) showToast({ ok: false, text: err });
                    }}
                    onTax80={async () => {
                      if (!justClosed.taxInv) return;
                      const err = await printTaxInvoice80(justClosed.taxInv, {
                        seller: data.seller, ...billOf(justClosed.sale, justClosed.discount), dateFormat: df.docFmt,
                        layout: data.layout, footer: data.settings.footer, channel: justClosed.sale.channel,
                      });
                      if (err) showToast({ ok: false, text: err });
                    }}
                    onPrint={() =>
                      printDoc(justClosed.sale, {
                        paid: true,
                        // ★ ออกเลขไปแล้ว = ใบนั้นคือใบเสร็จ/ใบกำกับอย่างย่อ ไม่ใช่ใบแจ้งรายการ
                        receipt: Boolean(justClosed.rcptNo),
                        rcptNo: justClosed.rcptNo,
                        discount: justClosed.discount,
                        method: justClosed.method,
                        replacedBy: justClosed.taxInv?.taxNo ?? null,
                      })
                    }
                    onIssue={async () => {
                      const r = await run(() => issueReceiptAction(entityId, justClosed.sale.saleNo), "ออกใบเสร็จแล้ว");
                      const no = (r?.data as { rcpt_no?: string } | undefined)?.rcpt_no ?? null;
                      if (r) {
                        setJustClosed({ ...justClosed, rcptNo: no });
                        await printDoc(justClosed.sale, {
                          paid: true,
                          receipt: true,
                          rcptNo: no,
                          discount: justClosed.discount,
                          method: justClosed.method,
                        });
                      }
                    }}
                    onClose={() => {
                      setJustClosed(null);
                      setTaxIssuing(false);
                    }}
                  />
                )}

                {/* ── ในบิลแล้ว — ตัดสต็อกไปแล้ว แก้ได้แค่ยกเลิกรายการ ── */}
                {sale && sale.lines.filter((l) => !l.voidedAt).length > 0 && (
                  <div className="mb-3">
                    <div className="mb-1 text-sm font-medium text-muted">ในบิลแล้ว</div>
                    {sale.lines
                      .filter((l) => !l.voidedAt)
                      .map((l) => (
                        // D112 — แก้ส่วนลด/แถมได้หลังส่งเข้าบิล · key ผูกยอด → บันทึกแล้วโหลดใหม่ ช่องรีเซ็ตเป็นค่าจริงเอง
                        <BilledLineRow
                          key={`${l.lineNo}:${l.amount}:${l.isComp}:${l.lineDiscountPct ?? ""}`}
                          line={l}
                          canWrite={canWrite}
                          busy={busy}
                          onSave={async (p) =>
                            Boolean(
                              await run(
                                () => editLineAction(entityId, { saleNo: sale.saleNo, lineNo: l.lineNo, ...p }),
                                "แก้รายการแล้ว",
                              ),
                            )
                          }
                          onVoid={async () => {
                            const ok = await ask(voidLineConfirm({
                              qty: l.qty, name: l.menuName, saleLabel: sale.tabName || sale.saleNo, isComp: l.isComp, amountText: fmt(l.amount), closed: false,
                            }));
                            if (ok) await run(() => voidLineAction(entityId, { saleNo: sale.saleNo, lineNo: l.lineNo }), "ยกเลิกรายการแล้ว");
                          }}
                        />
                      ))}
                  </div>
                )}

                {dropped && dropped.key === key && (
                  <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-raised px-3 py-1 text-sm text-muted">
                    <span className="min-w-0 break-words">เอา {dropped.line.menuName} ออกแล้ว</span>
                    <TextBtn tone="brand" type="button" onClick={undoDrop} className="shrink-0 text-sm font-semibold">เลิกทำ</TextBtn>
                  </div>
                )}

                {/* ── รอส่งเข้าบิล — ยังไม่แตะ DB แก้อะไรก็ได้ฟรี ── */}
                {key && tray.length > 0 && (
                  <div className="mb-3 rounded-lg bg-raised p-2">
                    {/* 🐛 D96 — โหมดบูธ **ไม่มีบิลให้ส่งเข้า** (ขายจบในจังหวะเดียว)
                        เขียนว่า "รอส่งเข้าบิล" = ประโยคขัดกับสิ่งที่หน้าจอทำ (ตระกูล D91/0059) */}
                    <div className="mb-1 text-sm font-medium text-muted">
                      {booth ? "รายการที่จะขาย" : "รอส่งเข้าบิล"} · {trayQty} รายการ
                    </div>
                    {tray.map((l, i) => (
                      <TrayRow
                        key={trayKeys[i]}
                        line={l}
                        canWrite={canWrite}
                        hint={i === 0}
                        pct={rawTray[i]?.lineDiscountPct ?? null}
                        onBump={(by) => bump(i, by)}
                        onQty={(v) => setQty(i, v)}
                        onPatch={(p) => patchLine(i, p)}
                        onDrop={() => dropLine(i)}
                      />
                    ))}

                    {!booth && (
                      <TextBtn tone="inherit"
                        type="button"
                        disabled={busy || !canWrite || !saleNo}
                        onClick={sendTray}
                        className="mt-2 w-full rounded-lg bg-brand px-3 py-2 text-sm font-medium text-on-brand disabled:opacity-50"
                      >
                        ส่งเข้าบิล — ตัดสต็อก {trayQty} รายการ
                      </TextBtn>
                    )}

                    {/* 🚨 ของไม่พอ = เตือน ไม่บล็อก — บาร์จริงเปิดขวดใหม่แล้วคีย์ทีหลังตลอด */}
                    {short.short.length > 0 && (
                      <div className="mt-2 flex gap-1.5 rounded bg-warn-bg px-2 py-1 text-xs text-warn">
                        <IconAlert size={14} className="mt-0.5 shrink-0" />
                        <span>
                          ของอาจไม่พอ:{" "}
                          {short.short.map((s) => `${s.name} ต้อง ${s.need} มี ${s.have} ${s.unit}`).join(" · ")}
                        </span>
                      </div>
                    )}
                    {short.unknownItems.length > 0 && (
                      <div className="mt-1 text-xs text-muted">
                        สูตรอ้างวัตถุดิบที่ไม่มีในทะเบียน {short.unknownItems.length} ตัว — ไม่นับเป็นของขาด
                      </div>
                    )}
                  </div>
                )}

                {key && (
                  <>
                    <div className="space-y-2 border-t border-line pt-2 text-sm">
                      <Row label="รวม" value={fmt(totals.subTotal)} />
                      {totals.discount > 0 && <Row label="ส่วนลดท้ายบิล" value={`-${fmt(totals.discount)}`} />}
                      {totals.rounding !== 0 && <Row label="ปัดเศษ" value={fmt(totals.rounding)} />}
                      <Row label="ยอดสุทธิ" value={fmt(totals.grandTotal)} bold />
                    </div>

                    {/* 🚨 ปุ่มหลักมีได้อันเดียวต่อกลุ่ม (DESIGN_SYSTEM) — เรื่องจ่ายเงินย้ายไปจอของมันเอง
                        เดิมมี เช็คบิล / แสดง QR / ปิดบิล กองเป็นสี่เหลี่ยมเทาเหมือนกันหมด 3 อัน */}
                    <TextBtn tone="inherit"
                      type="button"
                      disabled={busy || !canWrite || (booth ? tray.length === 0 : !sale)}
                      onClick={() => setPaying(true)}
                      className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-on-brand disabled:opacity-50"
                    >
                      <IconMoney size={17} /> เก็บเงิน {fmt(totals.grandTotal)}
                    </TextBtn>
                    <MissingHint
                      checks={
                        booth
                          ? [{ ok: tray.length > 0, label: "รายการที่จะขาย" }]
                          : [
                              { ok: Boolean(sale), label: "บิล" },
                              {
                                ok: Boolean(sale && sale.lines.some((l) => !l.voidedAt)),
                                label: "รายการที่ส่งเข้าบิลแล้ว",
                              },
                            ]
                      }
                    />
                  </>
                )}
              </Card>
            </div>
          </div>
        </div>
      </div>

      {paying && key && (
        <PayScreen
          boot={data}
          booth={booth}
          sale={sale}
          tray={tray}
          totals={totals}
          disc={disc}
          discountBahtValue={discount}
          onDiscount={setDiscount}
          ppError={ppError}
          ppPayload={promptPayPayload({ target: ppTarget, amount: totals.grandTotal })}
          busy={busy}
          onPrintBill={(method) => sale && printDoc(sale, { method })}
          onClose={() => setPaying(false)}
          dayChoice={!booth && sale ? crossDayChoice(sale.openedAt, new Date(), data.settings.window) : null}
          onConfirm={async (method, pickedDate) => {
            if (booth) {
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
            if (!sale) return;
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
          }}
        />
      )}

      {addCust && (
        <CustomerModal
          boot={data}
          customerId={null}
          busy={busy}
          onClose={() => setAddCust(null)}
          onSave={async (input) => {
            const r = await run(() => saveCustomerAction(entityId, input), "เพิ่มลูกค้าแล้ว");
            if (!r) return; // ★ ล้มเหลว = ฟอร์มยังเปิดอยู่พร้อมข้อความบอกเหตุ ไม่ใช่ปิดเงียบ
            const id = (r.data as { customer_id?: string } | undefined)?.customer_id;
            if (id) addCust.pick(id);
            setAddCust(null);
          }}
        />
      )}

      {newMenu && (
        <NewMenuModal
          boot={data}
          customerId={customerId}
          busy={busy}
          onClose={() => setNewMenu(false)}
          onSave={async (input) => {
            const r = await run(() => saveMenuAction(entityId, input), "บันทึกเมนูแล้ว");
            if (r) {
              setNewMenu(false);
              const id = (r.data as { menu_id?: string } | undefined)?.menu_id;
              // 🚨 ใส่ลงถาดจาก **ค่าที่เพิ่งกรอก** ไม่ใช่จาก `data.menus` ที่ยังไม่อัปเดต (B-2)
              if (id && key) addToCart({ menuId: id, name: input.name, price: input.price });
            }
          }}
        />
      )}
    </>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center">
      <span className={`flex-1 ${bold ? "font-medium text-ink" : "text-muted"}`}>{label}</span>
      <span className={bold ? "font-bold text-ink" : "text-ink"}>{value}</span>
    </div>
  );
}

/**
 * แถวในถาด
 *
 * 🐛 เดิมเป็น `[ช่องตัวเลข] ชื่อเมนู [ช่องตัวเลข] ☐แถม [ยอด]` — **ช่องตัวเลขเปล่า 2 ช่อง
 *    ติดกันโดยไม่มีป้ายบอกว่าอันไหนคืออะไร** (มีแค่ `title=` ที่บนทัชสกรีนไม่มีทางเห็น)
 *    ผู้ใช้บอกตรง ๆ ว่า "งงไปหมด"
 *
 * ⇒ แถวหลักเหลือ **− จำนวน + · ชื่อ · ยอด · ⋯**
 *   ส่วนลด/แถม ย้ายไปหลัง ⋯ (ใช้ไม่กี่ครั้งต่อคืน ไม่ควรกินที่ทุกบรรทัดตลอดเวลา)
 * 🚨 แต่ **ต้องเหลือร่องรอยบนแถวที่ยุบแล้ว** — ลดไว้แล้วมองไม่เห็นจะปิดบิลผิดยอด
 *    (ค่าที่มีผลจริงต้องมองเห็นเสมอ — ตระกูล D80)
 */
function TrayRow({
  line, pct, canWrite, hint, onBump, onQty, onPatch, onDrop,
}: {
  /** บรรทัดที่ผ่าน `resolveLines()` แล้ว — `lineDiscount` เป็นบาทเสมอ */
  line: CartLine;
  canWrite: boolean;
  /** แถวแรก — ใบ้ให้เห็นว่าปัดได้ (ครั้งเดียวต่อเครื่อง) */
  hint: boolean;
  /** % ที่ผู้ใช้กรอกไว้ (ถ้ามี) — มาจากของดิบในถาด ไม่ใช่จากบรรทัดที่คิดแล้ว */
  pct: number | null;
  onBump: (by: number) => void;
  onQty: (v: number) => void;
  onPatch: (patch: Partial<CartLine>) => void;
  onDrop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const disc = line.lineDiscount ?? 0;
  const mode: "baht" | "pct" = pct != null ? "pct" : "baht";
  const phone = usePhone();
  const stepper = (
    <div className="flex shrink-0 items-center rounded-lg bg-card">
      <TextBtn tone="inherit"
        type="button"
        onClick={() => onBump(-1)}
        aria-label="ลดจำนวน"
        className="grid h-8 w-8 place-items-center rounded-l-lg text-muted hover:bg-raised hover:text-ink"
      >
        −
      </TextBtn>
      <span className="w-7 text-center tabular-nums text-ink">{line.qty}</span>
      <TextBtn tone="inherit"
        type="button"
        onClick={() => onBump(1)}
        aria-label="เพิ่มจำนวน"
        className="grid h-8 w-8 place-items-center rounded-r-lg text-muted hover:bg-raised hover:text-ink"
      >
        ＋
      </TextBtn>
    </div>
  );
  /* ร่องรอยของสิ่งที่ซ่อนอยู่หลัง ⋯ / หลังการปัด */
  const marks = (
    <>
      {line.isComp && <span className="ml-1 text-xs font-normal text-muted">· แถม</span>}
      {!line.isComp && disc > 0 && (
        <span className="ml-1 text-xs font-normal text-warn">
          · ลด {pct != null ? `${pct}% (${fmt(disc)})` : fmt(disc)}
        </span>
      )}
    </>
  );
  // D244 — มือถือ: ปัด = ส่วนลด · แถม · เอาออก (ลิสต์เดียวกับ ⋮ · lib/bar/rowActions)
  const does: Record<TrayActionKey, { icon: React.ReactNode; onClick: () => void }> = {
    discount: { icon: <IconMoney size={16} />, onClick: () => setOpen(true) },
    comp: { icon: <IconCheck size={16} />, onClick: () => onPatch({ isComp: !line.isComp }) },
    drop: { icon: <IconTrash size={16} />, onClick: onDrop },
  };

  const panel = open && (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded bg-card px-2 py-1.5 text-xs">
      <span className="text-muted">จำนวน</span>
      <div className="w-16">
        <NumBox value={line.qty} onChange={(v) => v !== "" && onQty(v)} />
      </div>
      <span className="text-muted">ส่วนลด</span>
      <div className="w-24">
        {/* 🚨 ช่องเดียวสองความหมาย — ค่าที่กรอกต้องสลับตามหน่วยที่เลือก
            ไม่งั้นเปลี่ยนจาก "50 บาท" เป็นโหมด % แล้วกลายเป็น "ลด 50%" เงียบ ๆ */}
        <NumBox
          value={mode === "pct" ? (pct ?? 0) : disc}
          onChange={(v) => {
            const n = v === "" ? 0 : Math.max(0, v);
            if (mode === "pct") onPatch({ lineDiscountPct: n || null });
            else onPatch({ lineDiscount: n, lineDiscountPct: null });
          }}
          blankZero
        />
      </div>
      <div className="flex overflow-hidden rounded border border-line">
        {(["baht", "pct"] as const).map((m) => (
          <TextBtn tone="inherit"
            key={m}
            type="button"
            onClick={() =>
              m === "pct"
                ? onPatch({ lineDiscountPct: pct ?? 0, lineDiscount: 0 })
                : onPatch({ lineDiscountPct: null, lineDiscount: disc })
            }
            className={`px-2 py-1 ${mode === m ? "bg-brand text-on-brand" : "text-muted"}`}
          >
            {m === "baht" ? "บาท" : "%"}
          </TextBtn>
        ))}
      </div>
      <label className="flex items-center gap-1 text-muted">
        <input
          type="checkbox"
          checked={Boolean(line.isComp)}
          onChange={(e) => onPatch({ isComp: e.target.checked })}
        />
        แถม (ยอด 0 แต่ต้นทุนยังนับ)
      </label>
      <Button
        type="button"
        onClick={onDrop}
        tone="danger" className="ml-auto"
      >
        <IconTrash size={13} /> เอาออก
      </Button>
    </div>
  );

  if (phone) {
    return (
      <div className="mb-1.5 last:mb-0">
        <ListCard
          hint={hint}
          title={
            <div className="flex items-center gap-2">
              {stepper}
              <div className="min-w-0 break-words">
                {line.menuName}
                <div className="tnum">{fmt(lineAmount(line))}{marks}</div>
              </div>
            </div>
          }
          menuTitle={line.menuName}
          onOpen={canWrite ? () => setOpen((v) => !v) : undefined}
          openLabel={`ปรับส่วนลด / ของแถม ${line.menuName}`}
          actions={trayRowActions(line, canWrite).map((a) => ({ ...a, ...does[a.key] }))}
          below={panel}
        />
      </div>
    );
  }

  return (
    <div className="border-b border-line/50 py-1 last:border-0">
      <div className="flex items-center gap-2 text-sm">
        {stepper}
        <span className="flex-1 text-ink">
          {line.menuName}
          {marks}
        </span>
        <span className="w-16 text-right text-ink">{fmt(lineAmount(line))}</span>
        <TextBtn tone="inherit"
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="ปรับส่วนลด / ของแถม"
          className="grid h-8 w-7 place-items-center rounded text-muted hover:bg-raised hover:text-ink"
        >
          ⋯
        </TextBtn>
      </div>

      {panel}
    </div>
  );
}

/**
 * จอเก็บเงิน — เรียงตามลำดับที่เกิดจริงหน้าเคาน์เตอร์
 * ส่วนลด → วิธีรับเงิน → QR/พิมพ์ → ยืนยัน
 *
 * ★ แยกออกมาเป็นจอของตัวเองเพราะ 95% ของเวลาผู้ใช้กำลัง *สั่งของ* ไม่ใช่ *เก็บเงิน*
 *   ปุ่มพวกนี้เคยกองอยู่ใต้ตะกร้าตลอดเวลาจนหาปุ่มที่ใช้บ่อยไม่เจอ
 */
function PayScreen({
  boot, booth, sale, tray, totals, disc, discountBahtValue, onDiscount, ppError, ppPayload,
  busy, onPrintBill, onClose, onConfirm, dayChoice,
}: {
  boot: BarBoot;
  booth: boolean;
  sale: BarOpenSale | null;
  tray: CartLine[];
  totals: ReturnType<typeof barTotals>;
  /** ส่วนลดท้ายบิลที่ผู้ใช้กรอก (บาท หรือ %) */
  disc: DiscountInput;
  /** ค่าเดียวกันที่แปลงเป็นบาทแล้ว — ไว้โชว์กำกับตอนกรอกเป็น % */
  discountBahtValue: number;
  onDiscount: (v: DiscountInput) => void;
  ppError: string | null;
  ppPayload: string | null;
  busy: boolean;
  onPrintBill: (method: string) => void;
  onClose: () => void;
  /** `businessDate` = วันขายที่ผู้ใช้เลือก (เฉพาะบิลข้ามวัน) · null = ให้ server คิดเป็นวันนี้ */
  onConfirm: (method: string, businessDate: string | null) => void;
  /** D163 — บิลเปิดตั้งแต่วันขายก่อน ต้องเลือกว่าลงยอดวันไหน · null = ไม่ต้องถาม */
  dayChoice: { openDate: string; nowDate: string } | null;
}) {
  const df = useDateFmt();
  const [method, setMethod] = useState<string>(DEFAULT_PAY_METHOD);
  // 🚨 ไม่เลือกให้ก่อน — ต้องตัดสินใจเองทุกครั้ง (เหตุผลอยู่ที่ crossDayChoice)
  const [pickDay, setPickDay] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const wantQr = wantsQr(method);

  useEffect(() => {
    if (!wantQr || !ppPayload) {
      setSvg(null);
      return;
    }
    let alive = true;
    void import("@/lib/bar/print80").then(async (m) => {
      const s = await m.qrSvg(ppPayload);
      if (alive) setSvg(s);
    });
    return () => {
      alive = false;
    };
  }, [wantQr, ppPayload]);

  /**
   * 🚨 ของที่ยังค้างในถาดต้องขวางการปิดบิล — ไม่ใช่ปิดไปเงียบ ๆ
   *    ผู้ใช้ยกประเด็นนี้เอง: *ปุ่มที่ต้องกดเป็นกิจวัตรคือปุ่มที่วันหนึ่งจะลืมกด* (D91)
   *    ลืมกด "ส่งเข้าบิล" แล้วปิดบิล = ของที่ชงไปแล้วหายทั้งจากบิลและจากสต็อก
   */
  const stuck = !booth && tray.length > 0;

  return (
    // 🚨 จอรับเงิน — ไม่ส่ง onSubmit (Enter ห้ามปิดบิล) · กดพื้นหลังไม่ปิด (เหมือนเดิม) · Esc/✕ ปิดได้ (ยังไม่มีเงินถูกรับ)
    <Modal
      title={<>เก็บเงิน {booth ? "(บูธ)" : sale ? sale.tabName || sale.saleNo : ""}</>}
      onClose={onClose}
      busy={busy}
      size="md"
      backdropClose={false}
      footer={
        <>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
          <TextBtn tone="inherit"
            type="button"
            disabled={busy || stuck || Boolean(dayChoice && !pickDay)}
            onClick={() => onConfirm(method, dayChoice ? pickDay : null)}
            className="flex items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-on-brand disabled:opacity-50"
          >
            <IconCheck size={17} /> ยืนยันรับเงินแล้ว → {booth ? "ขายเลย" : "ปิดบิล"}
          </TextBtn>
        </>
      }
    >
      <div>
        {stuck && (
          <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
            ยังมี <b>{tray.length} รายการ</b> ที่ยังไม่ได้ส่งเข้าบิล — ปิดบิลตอนนี้รายการพวกนั้นจะหายไป
            <div className="mt-1 text-xs">
              ปิดจอนี้แล้วกด <b>ส่งเข้าบิล</b> ก่อน หรือเอารายการที่ค้างออกจากถาด
            </div>
          </div>
        )}

        <div className="mb-3 rounded-lg bg-raised p-3 text-center">
          <div className="text-xs text-muted">ยอดที่ต้องเก็บ</div>
          <div className="text-3xl font-bold text-ink">{fmt(totals.grandTotal)}</div>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="flex-1 text-muted">ส่วนลดท้ายบิล</span>
          <div className="w-24">
            <NumBox
              value={disc.value || ""}
              onChange={(v) => onDiscount({ mode: disc.mode, value: v === "" ? 0 : Math.max(0, v) })}
              blankZero
            />
          </div>
          <div className="flex overflow-hidden rounded border border-line">
            {(["baht", "pct"] as const).map((m) => (
              <TextBtn tone="inherit"
                key={m}
                type="button"
                onClick={() => onDiscount({ mode: m, value: disc.value })}
                className={`px-2.5 py-1.5 ${disc.mode === m ? "bg-brand text-on-brand" : "text-muted"}`}
              >
                {m === "baht" ? "บาท" : "%"}
              </TextBtn>
            ))}
          </div>
          {/* ★ กรอกเป็น % ต้องเห็นว่าคิดเป็นเงินเท่าไร — ไม่งั้นตัดสินใจให้ส่วนลดไม่ได้
              🚨 ฐานคือยอด**หลัง**หักส่วนลดรายรายการแล้ว (golden B10) */}
          {disc.mode === "pct" && disc.value > 0 && (
            <span className="w-full text-right text-xs text-muted">
              = {fmt(discountBahtValue)} บาท (คิดจากยอดหลังหักส่วนลดรายรายการ)
            </span>
          )}
        </div>

        <div className="mb-3">
          <div className="mb-1 text-sm text-muted">รับเงินด้วย</div>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map((m) => (
              <TextBtn tone="inherit"
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className={`rounded-lg px-3 py-2.5 text-sm ${
                  method === m ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"
                }`}
              >
                {m}
              </TextBtn>
            ))}
          </div>
        </div>

        {wantQr && (
          <div className="mb-3 text-center">
            {ppError ? (
              <p className="text-xs text-warn">{ppError}</p>
            ) : (
              <>
                <div className="mx-auto w-56 bg-white p-3" dangerouslySetInnerHTML={{ __html: svg ?? "" }} />
                <p className="mt-1 text-xs text-muted">พร้อมเพย์ · ยอดถูกกำหนดไว้ในคิวอาร์แล้ว</p>
              </>
            )}
          </div>
        )}

        {!booth && sale && (
          <Button tone="secondary"
            type="button"
            disabled={busy}
            onClick={() => onPrintBill(method)}
            className="mb-2 w-full">
            <IconPrint size={16} /> พิมพ์ใบแจ้งรายการ{ppError ? "" : " + QR"}
          </Button>
        )}

        {dayChoice && (
          <div className="mb-3 rounded-lg bg-warn-bg p-3 text-sm">
            <p className="mb-2 text-warn">
              บิลนี้เปิดตั้งแต่วันขาย <b>{df.date(dayChoice.openDate)}</b> แต่ตอนนี้เป็นวันขาย{" "}
              <b>{df.date(dayChoice.nowDate)}</b> แล้ว — ยอดของบิลนี้เป็นของวันไหน?
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { d: dayChoice.openDate, hint: "วันที่เปิดบิล" },
                { d: dayChoice.nowDate, hint: "วันนี้" },
              ].map((o) => (
                <TextBtn tone="inherit"
                  key={o.d}
                  type="button"
                  onClick={() => setPickDay(o.d)}
                  className={`rounded-lg px-3 py-2 text-sm ${
                    pickDay === o.d ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"
                  }`}
                >
                  {df.date(o.d)}
                  <span className="block text-xs opacity-80">{o.hint}</span>
                </TextBtn>
              ))}
            </div>
          </div>
        )}

        {dayChoice && <MissingHint checks={[{ ok: Boolean(pickDay), label: "ลงยอดเข้าวันไหน" }]} />}

        {/* 🚨 ระบบไม่ได้ตรวจการชำระเงินให้ — PromptPay ไม่มี callback */}
        {/* เทสเบราว์เซอร์ 2026-12-01 — เลือกเงินสดแล้วยังบอกให้ดู "สลิป" (เงินสดไม่มีสลิป) */}
        <p className="mt-2 text-xs text-faint">
          {wantQr
            ? "ระบบไม่ได้ตรวจสอบว่าเงินเข้าจริง — กดยืนยันเมื่อเห็นสลิปของลูกค้าแล้วเท่านั้น"
            : "รับเงินสดครบแล้วค่อยกดยืนยัน — ระบบไม่ได้นับเงินในลิ้นชักให้"}
        </p>
        {!boot.seller && (
          <p className="mt-1 text-xs text-warn">ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้</p>
        )}
      </div>
    </Modal>
  );
}

/** บิลที่เพิ่งปิด — ลูกค้ามักขอใบเสร็จหลังจ่ายไปแล้วสองสามวินาที */
function ClosedPanel({
  info, booth, isVat, busy, canWrite, onPrint, onIssue, onClose, taxWhy, onTaxIssue, onTaxA4, onTax80,
}: {
  info: { sale: BarOpenSale; rcptNo: string | null; taxInv?: TaxInvoiceRecord | null };
  /** D224 — ทำไมออกใบเต็มรูปไม่ได้ (null = ได้) · บอกบนจอ ไม่ซ่อนปุ่ม (Q10 · D86) */
  taxWhy: string | null;
  onTaxIssue: () => void;
  onTaxA4: () => void;
  onTax80: () => void;
  /** โหมดบูธไม่เคยมี "บิล" ให้ผู้ใช้เห็น — คำว่า "ปิดบิล" จึงไม่ตรงกับสิ่งที่เขาเพิ่งทำ */
  booth: boolean;
  /** กิจการจด VAT — ใบเสร็จคือ **ใบกำกับภาษีอย่างย่อ** และออกเลขให้แล้วตั้งแต่ปิดบิล */
  isVat: boolean;
  busy: boolean;
  canWrite: boolean;
  onPrint: () => void;
  onIssue: () => void;
  onClose: () => void;
}) {
  return (
    <div className="mb-3 rounded-lg bg-raised p-3">
      <div className="mb-2 text-sm text-ink">
        {booth ? "ขายแล้ว · เลขที่ " : "ปิดบิล "}
        <b>{booth ? info.sale.saleNo : info.sale.tabName || info.sale.saleNo}</b>
        {booth ? "" : " แล้ว"}
        {info.rcptNo && (
          <>
            {" "}
            · {isVat ? "ใบกำกับภาษีอย่างย่อเลขที่" : "ใบเสร็จเลขที่"} <b>{info.rcptNo}</b>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary"
          type="button"
          disabled={busy}
          onClick={onPrint}>
          <IconPrint size={15} /> พิมพ์ซ้ำ
        </Button>
        {/* ★ กิจการจด VAT ได้เลขมาแล้วตั้งแต่ปิดบิล — ปุ่มนี้จึงไม่มีอะไรให้ "ขอ" อีก
            🚨 ปล่อยปุ่มไว้ให้กดแล้วไม่มีอะไรเกิด = ผู้ใช้จะกดซ้ำแล้วสงสัยว่าพัง */}
        {!(isVat && info.rcptNo) && (
          <Button tone="secondary"
            type="button"
            disabled={busy || !canWrite}
            onClick={onIssue}>
            <IconPrint size={15} /> ลูกค้าขอใบเสร็จรับเงิน
          </Button>
        )}
        {/* D224 — ลูกค้าขอใบกำกับภาษีเต็มรูป (มีชื่อ/เลขภาษีบริษัท) · ออกแล้วปุ่มกลายเป็นพิมพ์ */}
        {info.taxInv ? (
          <>
            <Button tone="secondary" type="button" disabled={busy} onClick={onTaxA4}>
              <IconPrint size={15} /> ใบกำกับภาษี (A4)
            </Button>
            <Button tone="secondary" type="button" disabled={busy} onClick={onTax80}>
              <IconPrint size={15} /> ใบกำกับภาษี (80 มม.)
            </Button>
          </>
        ) : (
          <Button tone="secondary" type="button" disabled={busy || Boolean(taxWhy)} onClick={onTaxIssue}>
            ออกใบกำกับภาษีเต็มรูป
          </Button>
        )}
        <TextBtn tone="inherit" type="button" onClick={onClose} className="ml-auto text-sm text-muted underline">
          ปิด
        </TextBtn>
      </div>
      {info.taxInv && (
        <p className="mt-2 text-xs text-muted">
          ใบกำกับภาษีเต็มรูปเลขที่ <b>{info.taxInv.taxNo}</b> · {info.taxInv.buyer.name} — ใบอย่างย่อที่พิมพ์ซ้ำจะมีตรา &quot;ถูกแทนด้วย…&quot;
        </p>
      )}
      {!info.taxInv && taxWhy && <p className="mt-2 text-xs text-muted">ออกใบกำกับภาษีเต็มรูปไม่ได้: {taxWhy}</p>}
    </div>
  );
}

/** การ์ดสูตร — "เผื่อลูกค้ามาสั่งซ้ำจะได้เปิดดูได้ ให้จำเองคงไม่หมด" */
function RecipeCard({ boot, menuId }: { boot: BarBoot; menuId: string }) {
  const m = boot.menus.find((x) => x.menuId === menuId);
  if (!m) return null;
  const mode = menuMode(m);
  return (
    <div className="mt-2 rounded bg-raised p-2 text-xs">
      {mode === "recipe" ? (
        <ul className="mb-1">
          {/* D127 — บรรทัดช่องเหล้าประจำบ้านแสดงทั้งชื่อช่องและขวดที่ชี้อยู่ */}
          {recipeLines(m.recipe, boot.items, refsOf(boot)).map((line, i) => (
            <li key={i} className="text-ink">
              {line}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mb-1 text-muted">{mode === "fixed" ? "ต้นทุนตายตัว" : "ยังไม่ตั้งสูตร"}</div>
      )}
      {m.glass && <div className="text-muted">แก้ว: {m.glass}</div>}
      {m.method && <div className="whitespace-pre-wrap text-muted">วิธีชง: {m.method}</div>}
      {m.note && <div className="text-muted">โน้ต: {m.note}</div>}
    </div>
  );
}

function NewTabButton({
  disabled, onOpen, channels, customers, onAddCustomer,
}: {
  disabled: boolean;
  onOpen: (name: string, channel: string, customerId: string | null) => void;
  channels: string[];
  customers: { customerId: string; name: string; nickname: string | null }[];
  /** เปิดฟอร์มเพิ่มลูกค้า แล้ว **เลือกคนที่เพิ่งเพิ่มให้เอง** (ไม่ต้องมาไล่หาในลิสต์อีกรอบ) */
  onAddCustomer: (pick: (id: string) => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("บาร์");
  const [cust, setCust] = useState("");
  if (!open) {
    return (
      <Button tone="secondary"
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}>
        <IconPlus size={15} /> เปิดบิลใหม่
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="w-32">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="โต๊ะ 3 / พี่โอ๊ต" />
      </div>
      <div className="w-28">
        <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option>บาร์</option>
          {channels.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </div>
      {/* 🚨 ลูกค้าเป็นตัวเลือกเสมอ ห้ามบล็อกการขาย — ที่บูธเจอกันครั้งเดียว ไม่มีใครยอมให้เบอร์ */}
      <div className="w-36">
        <Combobox
          value={cust}
          onChange={setCust}
          options={[
            { value: "", label: "— ไม่ระบุลูกค้า —" },
            ...customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
          ]}
        />
      </div>
      <TextBtn tone="inherit"
        type="button"
        disabled={disabled}
        title="เพิ่มลูกค้าใหม่"
        onClick={() => onAddCustomer((id) => setCust(id))}
        className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-card text-ink disabled:opacity-50"
      >
        <IconPlus size={15} />
      </TextBtn>
      <Button
        type="button"
        onClick={() => {
          onOpen(name, channel, cust || null);
          setOpen(false);
          setName("");
          setCust("");
        }}
        tone="primary"
      >
        เปิด
      </Button>
    </div>
  );
}

/**
 * ＋ เมนูใหม่ ตอนยืนบาร์
 * 🎯 **ช่องสูตรกางรออยู่แล้ว ไม่ซ่อนหลังปุ่มอีกชั้น** — คนชงรู้สูตรดีที่สุด ณ วินาทีนั้น
 *    ซ่อนเมื่อไหร่ ทุกเมนูจะกลายเป็นโหมด "ยังไม่ตั้งต้นทุน" ทั้งที่ตั้งใจจะใส่สูตร
 */
function NewMenuModal({
  boot, customerId, busy, onClose, onSave,
}: {
  boot: BarBoot;
  customerId: string | null;
  busy: boolean;
  onClose: () => void;
  onSave: (input: Parameters<typeof saveMenuAction>[1]) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number | "">("");
  const [glass, setGlass] = useState("");
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<RecipeDraftRow[]>([blankRecipeRow(), blankRecipeRow(), blankRecipeRow()]);
  const recipe = cleanRecipe(rows);

  const save = () => {
    if (busy || !name.trim()) return;
    onSave({
      name,
      price: price === "" ? 0 : price,
      glass,
      method,
      note,
      createdFor: customerId,
      recipe,
    });
  };

  return (
    <Modal
      title="เมนูใหม่"
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      size="md"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            type="button"
            disabled={busy || !name.trim()}
            onClick={save}
            tone="primary"
          >
            บันทึกแล้วใส่ลงถาด
          </Button>
        </>
      }
    >
      <div>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อเมนู" />
          <NumBox value={price} onChange={setPrice} blankZero placeholder="ราคา" />
        </div>

        {/* D110 — ช่องสูตรชุดเดียวกับแท็บ เมนู & สูตร: พิมพ์ค้นวัตถุดิบ + ต้นทุน + ราคาแนะนำ */}
        <RecipeEditor
          items={boot.items}
          slots={boot.houseSlots}
          garnishes={boot.garnishes}
          rows={rows}
          setRows={setRows}
          canSeeCost={boot.canSeeCost}
          isVat={boot.seller?.isVat ?? false}
          price={price}
          onUsePrice={setPrice}
        />

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <SuggestInput value={glass} onChange={setGlass} options={[...new Set(boot.menus.map((m) => m.glass ?? "").filter(Boolean))]} placeholder="แก้วที่ใช้ เช่น coupe" />
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="โน้ต เช่น ของพี่โอ๊ต ลดเวอร์มุท" />
        </div>
        <TextInput
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          placeholder="วิธีชง เช่น shake 12 วิ · double strain"
          className="mt-2 w-full"
        />
      </div>
    </Modal>
  );
}

/**
 * lib/bar/tray — ถาดรอส่งของหน้าขายบาร์: ใส่ของ · ปุ่มหลักของแถบล่าง · ถาดของบิลที่ปิดไปแล้ว (D247)
 */
import { stockPlan } from "./recipe";
import type { BarItem, BarMenu, CartLine, RecipeRefs } from "./types";

const plain = (l: CartLine) => !l.isComp && !(l.lineDiscount ?? 0) && !(l.lineDiscountPct ?? 0);

/**
 * ใส่ 1 รายการลงถาด — เมนูเดิมที่**ไม่มีส่วนลดทั้งคู่** (หรือแถมทั้งคู่) เท่านั้นที่รวมบรรทัด
 * 🚨 บรรทัดที่มีส่วนลดห้ามรวม: ส่วนลดเป็นบาท = ของทั้งบรรทัด (รวม 2 แก้วที่ลดแก้วละ 20 แล้วเหลือลด 20) ·
 *    ส่วนลดเป็น % = แก้วที่แตะเพิ่มทีหลังโดนลดไปด้วยโดยไม่มีใครสั่ง
 */
export function addToTray(tray: readonly CartLine[], line: CartLine): CartLine[] {
  const i = tray.findIndex(
    (o) =>
      o.menuId === line.menuId && o.price === line.price &&
      ((plain(o) && plain(line)) || (Boolean(o.isComp) && Boolean(line.isComp))),
  );
  if (i < 0) return [...tray, { ...line }];
  return tray.map((o, j) => (j === i ? { ...o, qty: o.qty + line.qty } : o));
}

/** ปุ่ม − บนการ์ดเมนู: ลดจากบรรทัดล่าสุดของเมนูนั้น เหลือ 0 = เอาออก */
export function takeFromTray(tray: readonly CartLine[], menuId: string): CartLine[] {
  const i = tray.map((l) => l.menuId).lastIndexOf(menuId);
  if (i < 0) return [...tray];
  return tray.flatMap((l, j) => (j !== i ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : []));
}

/** เลิกทำ "เอาออก" — กลับที่เดิม (รวมกับบรรทัดที่เพิ่งแตะเพิ่มถ้ารวมได้) */
export function putBack(tray: readonly CartLine[], line: CartLine, at: number): CartLine[] {
  const joined = addToTray(tray, line);
  return joined.length === tray.length ? joined : [...tray.slice(0, at), { ...line }, ...tray.slice(at)];
}

/** รายการที่ส่งไม่ถึง คืนไว้หน้าของที่ใส่เพิ่มระหว่างนั้น */
export const returnToTray = (tray: readonly CartLine[], lines: readonly CartLine[]): CartLine[] =>
  tray.reduce<CartLine[]>((a, l) => addToTray(a, l), lines.map((l) => ({ ...l })));

export const lineQty = (lines: readonly { qty: number }[]): number => lines.reduce((a, l) => a + l.qty, 0);

/** "Negroni ×2, Gin Tonic" */
export const lineNames = (lines: readonly { menuName: string; qty: number }[]): string =>
  lines.map((l) => l.menuName + (l.qty > 1 ? ` ×${l.qty}` : "")).join(", ");

// ── แถบล่าง ──────────────────────────────────────────────────────────────────

export type BarAction = "open" | "send" | "sending" | "check" | "pay" | "none";
export type TrayBarState = {
  canWrite: boolean;
  booth: boolean;
  /** เลือกบิลที่เปิดอยู่ไว้ไหม */
  hasSale: boolean;
  tray: readonly CartLine[];
  /** ชุดที่ส่งไปแล้วแต่ยังไม่เห็นในข้อมูลของจอ (`inFlight`) */
  flying: readonly { state: "sending" | "sent" | "failed"; lines: readonly CartLine[] }[];
  /** รายการในบิลที่ยังไม่ถูกยกเลิก */
  billed: readonly { qty: number }[];
};

/**
 * ปุ่มหลักของแถบล่าง = สิ่งที่ควรกดต่อ **ปุ่มเดียว**
 * 🚨 มีของรอส่ง/กำลังส่ง/ยังไม่รู้ผล = ห้ามขึ้น "เก็บเงิน" (เก็บเงินขาด หรือของที่ชงแล้วไม่อยู่ในบิล · ตระกูล D91)
 * ★ ระบบตอบว่าเข้าบิลแล้ว (`sent`) = นับเป็นของในบิล แม้จอยังโหลดข้อมูลใหม่ไม่เสร็จ
 */
export function trayBar(s: TrayBarState): { action: BarAction; label: string; text: string } {
  const n = lineQty(s.tray);
  const waiting = n > 0 ? `${s.booth ? "" : "รอส่ง: "}${lineNames(s.tray)}` : null;
  if (s.booth) return { action: n > 0 && s.canWrite ? "pay" : "none", label: "เก็บเงิน", text: waiting ?? "แตะเมนูที่จะขาย" };
  if (!s.hasSale) return { action: s.canWrite ? "open" : "none", label: "เปิดบิล", text: s.canWrite ? "แตะเมนูได้เลย จะถามว่าเปิดบิลให้ใคร" : "แตะบิลด้านบนเพื่อดูรายการ" };
  const lost = s.flying.find((b) => b.state === "failed");
  if (lost) return { action: "check", label: "เช็กอีกครั้ง", text: `ยังไม่รู้ว่าถึงบิลไหม: ${lineNames(lost.lines)}` };
  const going = s.flying.filter((b) => b.state === "sending").flatMap((b) => b.lines);
  if (going.length > 0) return { action: "sending", label: "กำลังส่ง…", text: waiting ?? `กำลังส่ง: ${lineNames(going)}` };
  if (waiting) return { action: s.canWrite ? "send" : "none", label: `ส่งเข้าบิล ${n}`, text: waiting };
  const b = lineQty(s.billed) + lineQty(s.flying.flatMap((x) => x.lines));
  return b > 0
    ? { action: s.canWrite ? "pay" : "none", label: "เก็บเงิน", text: `ในบิล ${b} รายการ` }
    : { action: "none", label: "", text: "ยังไม่มีรายการ" };
}

// ── ถาดของบิลที่ไม่ได้เปิดอยู่แล้ว ─────────────────────────────────────────────

/**
 * บิลถูกปิด/ยกเลิกจากอีกเครื่อง ขณะที่เครื่องนี้ยังมีของรอส่งอยู่ — ถาดนั้นไม่มีชิปบิลให้กดเข้าไปแล้ว
 * ⇒ ต้องบอก (ของที่ชงไปแล้วแต่ไม่มีในบิลไหนเลย) ไม่ใช่ปล่อยหายเงียบ
 */
export function strandedTrays(trays: Readonly<Record<string, readonly CartLine[]>>, openSaleNos: ReadonlySet<string>, boothKey: string) {
  return Object.entries(trays)
    .filter(([k, l]) => k !== boothKey && l.length > 0 && !openSaleNos.has(k))
    .map(([saleNo, lines]) => ({ saleNo, lines }));
}

// ── แผ่นตัวเลือกของเมนู ───────────────────────────────────────────────────────

/**
 * ของในร้านพอทำเมนูนี้อีกกี่ที่ (ตามยอดสต็อกในระบบ)
 * · null = บอกไม่ได้: ยังไม่มีสูตร / สูตรอ้างของที่ไม่มีในทะเบียน (ไม่รู้ ≠ 0)
 */
export function servingsLeft(menu: BarMenu, items: readonly BarItem[], refs: RecipeRefs): number | null {
  const need = stockPlan([{ menuId: menu.menuId, menuName: menu.name, qty: 1, price: 0 }], [menu], refs).filter((p) => p.qty > 0);
  if (need.length === 0) return null;
  let left = Infinity;
  for (const p of need) {
    const it = items.find((i) => i.itemId === p.itemId);
    if (!it) return null;
    left = Math.min(left, Math.floor(it.qty / p.qty + 1e-9));
  }
  return Math.max(0, left);
}

// ── เปิดบิล ───────────────────────────────────────────────────────────────────

/** ชื่อบิลที่เครื่องนี้ใช้บ่อย (ล่าสุดก่อน) — แตะแล้วเปิดเลย · ไม่เสนอชื่อที่เปิดอยู่ */
export function quickNames(recent: readonly string[], openNames: readonly (string | null)[], max = 8): string[] {
  const open = new Set(openNames.map((n) => (n ?? "").trim()));
  return recent.filter((n) => !open.has(n)).slice(0, max);
}
export function rememberName(recent: readonly string[], name: string, keep = 16): string[] {
  const n = name.trim();
  return n ? [n, ...recent.filter((x) => x !== n)].slice(0, keep) : [...recent];
}

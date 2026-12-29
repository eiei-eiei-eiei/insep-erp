/**
 * D246 — แถบล่างของมือถือที่ผู้ใช้จัดเอง (ตรรกะล้วน ไม่มี React/DOM)
 *
 * กติกา (ผู้ใช้เลือก 2026-12-29):
 *   · ทุกแอปมีแถบล่างของตัวเอง — ปุ่ม = "หน้า" ของแอปนั้น (เดิมเป็นปุ่มสลับโมดูล)
 *   · แต่ละคนเลือกเองว่าหน้าไหนอยู่บนแถบ และแถบขนาด 1×4 / 1×5 / 2×4 / 2×5
 *   · ช่องสุดท้ายเป็น "เพิ่มเติม" เสมอ — หน้าที่ไม่ได้อยู่บนแถบต้องหาเจอที่นั่น (ไม่มีหน้าที่หายไปเพราะการจัดแถบ)
 *
 * ★ เก็บแค่ "ขนาด + ลำดับหน้า" — ตัวที่เกินช่องไปอยู่ในเพิ่มเติมเอง ⇒ เปลี่ยนขนาดไปมาแล้วลำดับเดิมไม่หาย
 * 🚨 สิทธิ์ตัดสินที่ `tabsFor()` ที่เดียว — ค่าที่บันทึกไว้เป็นแค่ลำดับ หน้าที่ไม่มีสิทธิ์/ถูกถอดออกแล้วหลุดเอง
 *    และหน้าที่เพิ่มมาใหม่ต่อท้ายให้ (ไม่ใช่หายไปเฉย ๆ เพราะผู้ใช้เคยจัดแถบไว้ก่อน)
 */
import type { PageIconKey } from "./pageIcons";
import { can, type Cap, type Role } from "./roles";
import { SETTINGS_TABS, tabsFor } from "./tabs";
import { MODULES, MODULE_LABEL, type ModuleKey } from "./workspaces";

/** แอปที่มีแถบล่าง = 5 โมดูล + ตั้งค่า */
export type NavKey = ModuleKey | "settings";
export const NAV_KEYS: readonly NavKey[] = [...MODULES, "settings"];
export const NAV_LABEL: Record<NavKey, string> = { ...MODULE_LABEL, settings: "ตั้งค่า" };

export type NavPage = {
  /** = slug ของแท็บ · หัวข้อย่อยที่แยกเป็นหน้า = `<slug>-<view>` */
  id: string;
  label: string;
  short: string;
  icon: PageIconKey;
  href: string;
  /** แท็บ + หัวข้อย่อยของหน้านี้ — ตั้งค่าเป็น route จริง จึงไม่มี */
  tab?: string;
  view?: string;
};

/**
 * หัวข้อย่อยที่ใช้บ่อยจนควรมีปุ่มของตัวเอง — อยู่ในแท็บเดิม เปิดด้วย `?view=`
 * `base` = หัวข้อย่อยแรกของแท็บนั้น (ปุ่มของแท็บเองต้องระบุด้วย ไม่งั้นกดแล้วค้างหัวข้อที่เปิดไว้ล่าสุด)
 */
const VIEW_PAGES: Partial<Record<NavKey, Record<string, {
  base: string;
  views: { view: string; label: string; short: string; icon: PageIconKey; cap: Cap }[];
}>>> = {
  bar: {
    stock: {
      base: "items",
      views: [
        { view: "receive", label: "รับของเข้า", short: "รับของ", icon: "inbox", cap: "bar.write" },
        { view: "count", label: "นับสต็อก", short: "นับ", icon: "check", cap: "bar.write" },
        { view: "prep", label: "ของทำเอง", short: "ทำเอง", icon: "pot", cap: "bar.write" },
      ],
    },
  },
};

/** ลำดับเริ่มต้น = หน้าที่ใช้บ่อยก่อน · หน้าแรกของแต่ละแอปต้องตรงกับหน้าที่เปิดมาเจอ (เทสคุมว่าครบทุกหน้า) */
export const DEFAULT_ORDER: Record<NavKey, readonly string[]> = {
  bar: ["pos", "history", "stock", "stock-receive", "stock-count", "stock-prep", "menu", "customer", "lab", "dashboard", "settings"],
  accounting: ["entry", "bills", "accounts", "dashboard", "apar", "installments", "price-history", "tax-docs", "settings"],
  sales: ["create", "orders", "warehouse", "pos", "sync", "manage"],
  production: ["board", "monitor", "stock", "material", "ferment", "distill", "redistill", "dilute", "draw", "pack", "history", "excise", "master"],
  payroll: ["period", "employees", "filing", "report", "config"],
  settings: ["company", "users", "app", "numbering", "notify", "import", "history", "data"],
};

/** หน้าที่ผู้ใช้คนนี้เข้าได้ในแอปนี้ เรียงตามลำดับเริ่มต้น */
export function navPages(key: NavKey, role: Role, processes?: string[]): NavPage[] {
  const pages: NavPage[] = [];
  if (key === "settings") {
    for (const t of SETTINGS_TABS) pages.push({ id: t.slug, label: t.label, short: t.short, icon: t.icon, href: t.href });
  } else {
    for (const t of tabsFor(key, role, processes)) {
      const sub = VIEW_PAGES[key]?.[t.slug];
      const views = (sub?.views ?? []).filter((v) => can(role, v.cap));
      const at = `/${key}?tab=${t.slug}`;
      // ไม่มีหัวข้อย่อยให้เลือก (ดูอย่างเดียว) = ไม่ต้องระบุ view
      const base = views.length > 0 ? sub!.base : undefined;
      pages.push({
        id: t.slug, label: t.label.replace(/^＋\s*/, ""), short: t.short, icon: t.icon,
        tab: t.slug, view: base, href: base ? `${at}&view=${base}` : at,
      });
      for (const v of views) {
        pages.push({ id: `${t.slug}-${v.view}`, label: v.label, short: v.short, icon: v.icon, tab: t.slug, view: v.view, href: `${at}&view=${v.view}` });
      }
    }
  }
  return orderPages(pages, DEFAULT_ORDER[key]);
}

/** เรียงตาม `order` · รหัสที่ไม่รู้จัก/ซ้ำถูกข้าม · หน้าที่ไม่มีใน `order` ต่อท้ายตามลำดับเดิม */
export function orderPages<T extends { id: string }>(pages: readonly T[], order: readonly string[]): T[] {
  const left = new Map(pages.map((p) => [p.id, p]));
  const out: T[] = [];
  for (const id of order) {
    const p = left.get(id);
    if (!p) continue;
    out.push(p);
    left.delete(id);
  }
  return [...out, ...left.values()];
}

// ── ขนาดแถบ ──────────────────────────────────────────────────────────────────
export const BAR_SIZES = ["1x4", "1x5", "2x4", "2x5"] as const;
export type BarSize = (typeof BAR_SIZES)[number];
const GRID: Record<BarSize, { rows: 1 | 2; cols: 4 | 5; label: string }> = {
  "1x4": { rows: 1, cols: 4, label: "1×4" },
  "1x5": { rows: 1, cols: 5, label: "1×5" },
  "2x4": { rows: 2, cols: 4, label: "2×4" },
  "2x5": { rows: 2, cols: 5, label: "2×5" },
};
export const barSizeLabel = (s: BarSize) => GRID[s].label;
/** จำนวนหน้าที่วางบนแถบได้ — หักช่อง "เพิ่มเติม" แล้ว */
export const barRoom = (s: BarSize) => GRID[s].rows * GRID[s].cols - 1;
/** ใหญ่เกินจำนวนหน้าที่มี (ขนาดเล็กกว่านี้ก็วางครบแล้ว) = แถบสูงขึ้นเปล่า ๆ ⇒ ไม่ให้เลือก */
export function sizeTooBig(s: BarSize, pageCount: number): boolean {
  const i = BAR_SIZES.indexOf(s);
  return i > 0 && barRoom(BAR_SIZES[i - 1]) >= pageCount;
}

/** ค่าที่ผู้ใช้จัดไว้ (เก็บใน `profiles.ui_prefs`) */
export type BarPref = { size: BarSize; order: string[] };

/** อ่านค่าที่บันทึกไว้ — รูปแปลก = null (ใช้ค่าเริ่มต้น) ห้ามทำให้แถบหาย */
export function parseBarPref(raw: unknown): BarPref | null {
  if (!raw || typeof raw !== "object") return null;
  const { size, order } = raw as { size?: unknown; order?: unknown };
  if (!(BAR_SIZES as readonly unknown[]).includes(size) || !Array.isArray(order)) return null;
  return { size: size as BarSize, order: order.filter((x): x is string => typeof x === "string") };
}

export type BarLayout = {
  size: BarSize;
  rows: 1 | 2;
  /** คอลัมน์ที่วาดจริง — 2 แถวแบ่งครึ่งให้เต็มทั้งคู่ · "เพิ่มเติม" อยู่ช่องสุดท้ายของแถวล่าง */
  cols: number;
  onBar: NavPage[];
  inMore: NavPage[];
};

export function barLayout(pages: readonly NavPage[], pref: BarPref | null): BarLayout {
  let size: BarSize = pref?.size ?? "1x4";
  // สิทธิ์ถูกลด/โมดูลมีหน้าน้อยลง — ขนาดเดิมใหญ่เกินไปแล้ว
  while (sizeTooBig(size, pages.length)) size = BAR_SIZES[BAR_SIZES.indexOf(size) - 1];
  const all = pref ? orderPages(pages, pref.order) : [...pages];
  const onBar = all.slice(0, barRoom(size));
  const { rows, cols } = GRID[size];
  return {
    size, rows, onBar,
    inMore: all.slice(barRoom(size)),
    cols: rows === 1 ? Math.min(cols, onBar.length + 1) : Math.min(cols, Math.ceil((onBar.length + 1) / 2)),
  };
}

/** สลับที่สองหน้า (ลากไปวางทับ / แตะทีละอัน) · รหัสไม่รู้จัก = ลำดับเดิม */
export function swapIds(order: readonly string[], a: string, b: string): string[] {
  const x = order.indexOf(a);
  const y = order.indexOf(b);
  const out = [...order];
  if (x < 0 || y < 0 || x === y) return out;
  [out[x], out[y]] = [out[y], out[x]];
  return out;
}

/** หน้าที่เปิดอยู่ตอนนี้ จาก URL · ไม่รู้ = null (ไม่เน้นปุ่มไหนเลย ดีกว่าเน้นผิด) */
export function currentPage(pages: readonly NavPage[], pathname: string, tab: string | null, view: string | null): NavPage | null {
  const route = pages.find((p) => !p.tab && (pathname === p.href || pathname.startsWith(p.href + "/")));
  if (route) return route;
  if (!tab) return null;
  const same = pages.filter((p) => p.tab === tab);
  return same.find((p) => (p.view ?? null) === view) ?? same.find((p) => p.id === tab) ?? null;
}

/**
 * ปุ่มที่ติดสว่างบนแถบล่าง (D248) — หัวข้อย่อยที่ไม่ได้อยู่บนแถบ แต่แท็บแม่อยู่ ⇒ สว่างที่แท็บแม่
 * (กด "สต็อก" แล้วสลับไป "นับ" ในหน้าเดียวกัน ปุ่มสต็อกต้องไม่ดับ) · แท็บแม่ก็ไม่อยู่ = คืนตัวเอง ⇒ "เพิ่มเติม" สว่าง
 */
export function litId(onBar: readonly NavPage[], here: NavPage | null): string | null {
  if (!here) return null;
  return onBar.some((p) => p.id === here.id) || !here.tab || !onBar.some((p) => p.id === here.tab) ? here.id : here.tab;
}

// ── หน้ารวมแอป ───────────────────────────────────────────────────────────────
/** ยกแอป `id` ไปวางตรงที่ `over` อยู่ — ตัวอื่นขยับหลีก (ต่างจากแถบล่างที่ "สลับกัน") */
export function moveTo(order: readonly string[], id: string, over: string): string[] {
  const from = order.indexOf(id);
  const to = order.indexOf(over);
  const out = [...order];
  if (from < 0 || to < 0 || from === to) return out;
  out.splice(from, 1);
  out.splice(to, 0, id);
  return out;
}

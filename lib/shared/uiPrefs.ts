/**
 * D246 — ค่าหน้าจอของผู้ใช้แต่ละคน (`profiles.ui_prefs` · migration 0144)
 *
 * · `nav.<แอป>` = แถบล่างที่จัดเอง (ขนาด + ลำดับหน้า) · `home` = ลำดับแอปในหน้ารวม
 * ★ บันทึกทีละ key (`fn_set_ui_pref`) — ไม่ส่งทั้งก้อน: อ่านของเดิมไม่ได้แล้วกดบันทึก ต้องไม่ลบค่าของแอปอื่นทิ้ง
 * ★ เป็นแค่ความชอบ ไม่ใช่สิทธิ์/ข้อมูลงาน ⇒ ค่าแปลก = ใช้ค่าเริ่มต้น ห้ามทำให้หน้าเปิดไม่ได้
 */
import { NAV_KEYS, parseBarPref, type BarPref, type NavKey } from "./navBar";

export type PrefKey = `nav.${NavKey}` | "home";
export type UiPrefs = { nav: Partial<Record<NavKey, BarPref>>; home: string[] };

export const NO_PREFS: UiPrefs = { nav: {}, home: [] };

export function isPrefKey(k: unknown): k is PrefKey {
  return k === "home" || (typeof k === "string" && NAV_KEYS.some((n) => k === `nav.${n}`));
}

export function parseUiPrefs(raw: unknown): UiPrefs {
  if (!raw || typeof raw !== "object") return NO_PREFS;
  const o = raw as Record<string, unknown>;
  const nav: UiPrefs["nav"] = {};
  for (const k of NAV_KEYS) {
    const p = parseBarPref(o[`nav.${k}`]);
    if (p) nav[k] = p;
  }
  return { nav, home: Array.isArray(o.home) ? o.home.filter((x): x is string => typeof x === "string") : [] };
}

/** ค่าใหม่ 1 key ทับของเดิม · `null` = กลับไปใช้ค่าเริ่มต้น */
export function withPref(prefs: UiPrefs, key: PrefKey, value: unknown): UiPrefs {
  if (key === "home") return { ...prefs, home: parseUiPrefs({ home: value }).home };
  const k = key.slice(4) as NavKey;
  const nav = { ...prefs.nav };
  const p = parseBarPref(value);
  if (p) nav[k] = p;
  else delete nav[k];
  return { ...prefs, nav };
}

/**
 * บันทึกทีละครั้ง เอาค่าล่าสุดชนะ — ลากสลับ 5 ทีติดกันต้องไม่ยิง 5 คำขอแข่งกัน (ตัวที่ถึงช้าสุดอาจเป็นค่าเก่า)
 * · ระหว่างที่คำขอหนึ่งวิ่งอยู่ ค่าใหม่รอคิวไว้ค่าเดียว · ล้มเหลว = `onFail` แล้วทิ้งคิว (จอย้อนกลับไปค่าที่บันทึกได้ล่าสุด)
 */
export function latestWins<T>(send: (v: T) => Promise<void>, onSaved: (v: T) => void, onFail: (e: unknown) => void) {
  let running = false;
  let next: { v: T } | null = null;
  async function loop() {
    running = true;
    while (next) {
      const { v } = next;
      next = null;
      try {
        await send(v);
        onSaved(v);
      } catch (e) {
        next = null;
        onFail(e);
      }
    }
    running = false;
  }
  return (v: T) => {
    next = { v };
    if (!running) void loop();
  };
}

/** ค่าปัจจุบันของ key (รูปเดียวกับที่ `withPref` รับ) — ไว้ย้อนกลับเฉพาะ key ที่บันทึกไม่ได้ */
export function prefOf(prefs: UiPrefs, key: PrefKey): unknown {
  return key === "home" ? prefs.home : prefs.nav[key.slice(4) as NavKey] ?? null;
}

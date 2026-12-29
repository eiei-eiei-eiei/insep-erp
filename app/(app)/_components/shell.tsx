"use client";

/**
 * D246 — ของที่ทั้งแอปใช้ร่วมกันบนมือถือ: แอปที่เข้าได้ · แถบล่างที่ผู้ใช้จัดไว้ · ตัวเลขในหน้ารวมแอป
 *
 * อยู่ใน layout เพราะแถบล่าง / หน้ารวมแอป / การ์ดในตั้งค่า ต้องเห็นค่าเดียวกันทันทีที่แก้ (ไม่ต้องรอโหลดหน้าใหม่)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { saveUiPrefAction } from "../actions";
import { barLayout, navPages, type BarLayout, type NavKey, type NavPage } from "@/lib/shared/navBar";
import { latestWins, prefOf, withPref, type PrefKey, type UiPrefs } from "@/lib/shared/uiPrefs";
import type { AppNumbers } from "@/lib/shared/appNumbers";
import type { EntityOption } from "@/lib/shared/entityWorkspace";
import type { ModuleEntities } from "@/lib/shared/moduleEntity";
import type { ColorMode } from "@/lib/shared/branding";
import type { Role } from "@/lib/shared/roles";
import type { ModuleKey } from "@/lib/shared/workspaces";
import { showToast } from "@/lib/shared/toast";
import { thrownText } from "@/lib/shared/dbError";

export type ShellApp = { key: NavKey; href: string; label: string };
/** กิจการของแต่ละแอป (D187/D240) — layout ไม่ render ใหม่ตอนเปลี่ยนหน้า ⇒ ส่งครบทุกแอปแล้วเลือกตาม URL ฝั่งจอ */
export type EntityNav = {
  entities: (EntityOption & { logo_url: string | null })[];
  shared: string | null;
  defaults: ModuleEntities;
  overrides: ModuleEntities;
  scoped: readonly ModuleKey[];
  /** แสดงตัวสลับไหม (layout ตัดสินด้วย showEntitySwitcher) */
  show: boolean;
};

type Shell = {
  /** แอปที่ผู้ใช้คนนี้เข้าได้ + ตั้งค่า (ถ้ามีสิทธิ์) */
  apps: ShellApp[];
  role: Role;
  processes?: string[];
  displayName: string;
  defaultMode: ColorMode;
  entityNav: EntityNav;
  prefs: UiPrefs;
  /** 🚨 อ่านค่าที่เคยจัดไว้ไม่ได้ — ที่เห็นคือค่าเริ่มต้น ไม่ใช่ "ยังไม่เคยจัด" (D89) */
  prefsFailed: boolean;
  /** บันทึก 1 ค่า — จอเปลี่ยนทันที · บันทึกไม่ได้ = ย้อนกลับ + บอก · `null` = คืนค่าเริ่มต้น */
  savePref: (key: PrefKey, value: unknown) => void;
  numbers: { data: AppNumbers | null; failed: boolean; load: () => void };
};

const Ctx = createContext<Shell | null>(null);

export function useShell(): Shell {
  const s = useContext(Ctx);
  if (!s) throw new Error("useShell ต้องอยู่ใน ShellProvider (app/(app)/layout.tsx)");
  return s;
}

export function ShellProvider({
  children, initialPrefs, ...rest
}: Omit<Shell, "prefs" | "savePref" | "numbers"> & { initialPrefs: UiPrefs; children: React.ReactNode }) {
  const [prefs, setPrefs] = useState(initialPrefs);
  /** ค่าที่ฐานข้อมูลมีจริงล่าสุด — ใช้ย้อนกลับเมื่อบันทึกไม่ได้ */
  const confirmed = useRef(initialPrefs);
  const queues = useRef(new Map<PrefKey, (v: unknown) => void>());

  // layout ชุดใหม่จาก server (เช่น แก้จากอีกเครื่องแล้วรีเฟรช) — เทียบเนื้อหา ไม่ใช่ตัวแปร (object ใหม่ทุกครั้ง)
  const stamp = JSON.stringify(initialPrefs);
  const [seen, setSeen] = useState(stamp);
  if (seen !== stamp) {
    setSeen(stamp);
    setPrefs(initialPrefs);
  }
  useEffect(() => {
    confirmed.current = JSON.parse(stamp) as UiPrefs;
  }, [stamp]);

  const savePref = useCallback((key: PrefKey, value: unknown) => {
    setPrefs((p) => withPref(p, key, value));
    let send = queues.current.get(key);
    if (!send) {
      send = latestWins<unknown>(
        async (v) => {
          const r = await saveUiPrefAction(key, v);
          if (!r.ok) throw new Error(r.error);
        },
        (v) => { confirmed.current = withPref(confirmed.current, key, v); },
        (e) => {
          setPrefs((p) => withPref(p, key, prefOf(confirmed.current, key)));
          showToast({ ok: false, text: thrownText(e, "บันทึกไม่ได้ — ตรวจอินเทอร์เน็ตแล้วลองใหม่ (กลับไปเป็นแบบเดิมแล้ว)") });
        },
      );
      queues.current.set(key, send);
    }
    send(value);
  }, []);

  // ── ตัวเลขในหน้ารวมแอป ──
  // ★ อยู่ใน layout ไม่ใช่ตัวแปรระดับไฟล์ — ออกจากระบบแล้วต้องหายไปด้วย (คนถัดไปห้ามเห็นยอดของคนก่อน)
  // ★ ผูกกับชุดกิจการ: สลับกิจการแล้วตัวเลขเดิมใช้ไม่ได้
  const scope = JSON.stringify([rest.entityNav.shared, rest.entityNav.defaults, rest.entityNav.overrides]);
  const [nums, setNums] = useState<{ scope: string; data: AppNumbers | null; failed: boolean }>({ scope, data: null, failed: false });
  const loading = useRef(false);
  const load = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    // ★ ใช้ GET แทน server action — action ของ Next เข้าคิวทีละตัว ตัวเลขที่ช้าจะขวางปุ่มบันทึกของหน้าหลัง
    fetch("/api/app-numbers", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok || r.redirected) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as AppNumbers;
      })
      .then((data) => setNums({ scope, data, failed: false }))
      .catch(() => setNums({ scope, data: null, failed: true }))
      .finally(() => { loading.current = false; });
  }, [scope]);
  const numbers = useMemo(
    () => (nums.scope === scope ? { data: nums.data, failed: nums.failed, load } : { data: null, failed: false, load }),
    [nums, scope, load],
  );

  return <Ctx.Provider value={{ ...rest, prefs, savePref, numbers }}>{children}</Ctx.Provider>;
}

/** หน้าทั้งหมดของแอป (ลำดับเริ่มต้น) + การจัดวางบนแถบของผู้ใช้คนนี้ */
export function useBar(key: NavKey): { pages: NavPage[]; layout: BarLayout } {
  const { role, processes, prefs } = useShell();
  const pref = prefs.nav[key] ?? null;
  return useMemo(() => {
    const pages = navPages(key, role, processes);
    return { pages, layout: barLayout(pages, pref) };
  }, [key, role, processes, pref]);
}

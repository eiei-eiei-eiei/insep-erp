"use client";

/**
 * D251 — อ่านเลขแดงของแถบล่าง
 * · อ่านใหม่เมื่อ: เปลี่ยนแอป · สลับกิจการ · มีการบันทึกในแอปนั้น (`emitDataChanged`) · เปลี่ยนหน้า/กลับมาที่แท็บ (ห่างจากครั้งก่อน ≥ 20 วิ)
 * · อ่านไม่ได้ = ไม่ขึ้นเลข (ไม่ใช่เลขเก่าของกิจการก่อน และไม่ใช่ 0)
 */
import { useEffect, useRef, useState } from "react";
import { useDataVersion } from "@/lib/shared/dataChanged";
import type { NavBadges } from "@/lib/shared/navBadges";
import type { NavKey } from "@/lib/shared/navBar";
import { usePhone } from "@/lib/shared/usePhone";
import { useShell } from "./shell";

/** แอปที่มีตัวอ่าน (บาร์/ตั้งค่า ไม่มี — ไม่ต้องยิง) */
const HAS: Record<NavKey, boolean> = { accounting: true, sales: true, production: true, payroll: true, bar: false, settings: false };
const REST_MS = 20_000;
const NONE: NavBadges = {};

export function useNavBadges(app: NavKey, pageId: string | null): NavBadges {
  const phone = usePhone();
  const { entityNav: e } = useShell();
  const scope = JSON.stringify([app, e.shared, e.defaults, e.overrides]);
  const version = useDataVersion(app);
  const [got, setGot] = useState<{ scope: string; data: NavBadges }>({ scope, data: NONE });
  const last = useRef({ key: "", at: 0 });

  useEffect(() => {
    if (!phone || !HAS[app]) return;
    const key = `${scope}#${version}`;
    const run = () => {
      const now = Date.now();
      if (last.current.key === key && now - last.current.at < REST_MS) return;
      last.current = { key, at: now };
      fetch(`/api/nav-badges?app=${app}`, { cache: "no-store" })
        .then(async (r) => {
          if (!r.ok || r.redirected) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as NavBadges;
        })
        .catch(() => NONE)
        // คำตอบของรอบเก่ามาทีหลัง (สลับกิจการ/บันทึกซ้อน) = ทิ้ง
        .then((data) => { if (last.current.key === key) setGot({ scope, data }); });
    };
    run();
    const back = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [phone, app, scope, version, pageId]);

  return got.scope === scope ? got.data : NONE;
}

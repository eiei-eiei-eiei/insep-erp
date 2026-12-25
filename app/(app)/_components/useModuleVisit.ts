"use client";

import { useEffect, useState, useTransition, type RefObject } from "react";
import { useRouter } from "next/navigation";
import {
  MODULE_ENTITY_COOKIE, VISIT_KEY, parseOverrides, planModuleVisit, resolveModuleEntity, serializeOverrides, visitMark,
  withoutModules, type EntityMessage, type ModuleEntities,
} from "@/lib/shared/moduleEntity";
import type { EntityOption } from "@/lib/shared/entityWorkspace";
import type { ModuleKey } from "@/lib/shared/workspaces";

function readOverrides(): ModuleEntities {
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${MODULE_ENTITY_COOKIE}=`));
  if (!hit) return {};
  try {
    return parseOverrides(decodeURIComponent(hit.slice(MODULE_ENTITY_COOKIE.length + 1)));
  } catch {
    return {}; // cookie เสีย = ถือว่าไม่ได้เลือกเอง
  }
}

function writeOverrides(o: ModuleEntities) {
  const v = serializeOverrides(o);
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${MODULE_ENTITY_COOKIE}=${encodeURIComponent(v)}; path=/; samesite=lax${secure}${v ? "" : "; max-age=0"}`;
}

/** ค่าสำรองเมื่อเบราว์เซอร์ปิด sessionStorage — จำได้แค่ระหว่างที่หน้ายังไม่โหลดใหม่ */
let memoryVisit: string | null = null;
function swapVisit(mark: string): string | null {
  const before = memoryVisit;
  memoryVisit = mark;
  try {
    const prev = window.sessionStorage.getItem(VISIT_KEY);
    window.sessionStorage.setItem(VISIT_KEY, mark);
    return prev;
  } catch {
    return before;
  }
}

/**
 * D240 (แบบ ก) — เข้าแอปใหม่ = กลับไปกิจการเริ่มต้น · รีเฟรชไม่เด้ง (กติกาอยู่ `planModuleVisit`)
 *
 * ทำงานที่ "แท็บนี้เปลี่ยนแอป" จุดเดียว จึงครอบทุกทาง: เมนู · การ์ดหน้าแรก · ปุ่มย้อนกลับ · พิมพ์ URL · แท็บใหม่
 * · ปกติล้างตอน **ออก** จากแอป ⇒ กลับเข้ามาครั้งหน้า server วาดกิจการเริ่มต้นตั้งแต่แรก ไม่มีจอกระพริบ
 * · 🪤 ต้อง router.refresh() หลังล้าง: Next จำหน้าเก่าไว้ในเบราว์เซอร์ — กดย้อนกลับจะได้จอของกิจการที่เพิ่งล้างไป
 * · 🪤 layout ไม่ render ใหม่ตอนเปลี่ยนหน้า ⇒ อีกแท็บเคยสลับ (`staleLayout`) ต้อง refresh ให้แถบบนรู้ค่าใหม่
 * · 🪤 เปลี่ยนหน้าเร็ว ๆ = Next ทิ้ง refresh ที่ค้างอยู่ (เจอบนจอ: หน้าเป็น EID01 แต่แถบบนค้าง EID02)
 *   ⇒ บอกแถบบนตรง ๆ ผ่าน `onCleared` ไม่รอ server + `staleLayout` ค้างจนกว่าชุดใหม่จาก layout มาถึงจริง (EntitySwitcher ปลด)
 * คืน `resetting` = กำลังพาแอปนี้กลับกิจการเริ่มต้น (จอยังเป็นของกิจการเดิม ต้องคลุมกันกด)
 */
export function useModuleVisit(
  module: ModuleKey | null,
  ctx: { entities: readonly EntityOption[]; defaults: ModuleEntities; shared: string | null },
  staleLayout: RefObject<boolean>,
  post: (m: EntityMessage) => void,
  onCleared: (rest: ModuleEntities) => void,
): { resetting: boolean } {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [resettingFor, setResettingFor] = useState<ModuleKey | null>(null);

  useEffect(() => {
    const prev = swapVisit(visitMark(module));
    const overrides = readOverrides();
    const clear = planModuleVisit(prev, module, overrides);
    if (clear.length === 0 && !staleLayout.current) return;
    staleLayout.current = true;
    if (clear.length > 0) {
      const rest = withoutModules(overrides, clear);
      writeOverrides(rest);
      onCleared(rest);
      for (const m of clear) {
        const to = resolveModuleEntity(ctx.entities, { module: m, overrides: rest, defaults: ctx.defaults, shared: ctx.shared });
        if (to) post({ entityId: to, module: m });
      }
    }
    setResettingFor(module && clear.includes(module) ? module : null);
    start(() => router.refresh());
    // ทำเฉพาะตอนเปลี่ยนแอป — ค่าอื่นเปลี่ยนได้จากการสลับในแอปเดิม ซึ่งห้ามล้าง
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);

  return { resetting: pending && resettingFor !== null && resettingFor === module };
}

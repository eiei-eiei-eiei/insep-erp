"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { chartColor } from "@/lib/shared/chart";
import { showToast } from "@/lib/shared/toast";
import { Button } from "@/lib/shared/page";
import { WORKSPACES, type ModuleKey } from "@/lib/shared/workspaces";
import {
  ENTITY_CHANNEL, entityColorIndex, staleEntityNotice, switchingEntityText, type EntityOption,
} from "@/lib/shared/entityWorkspace";
import {
  messageAffects, offDefaultNotice, resolveModuleEntity, toModuleKey, usableDefault, type EntityMessage, type ModuleEntities,
} from "@/lib/shared/moduleEntity";
import { switchEntityAction } from "../actions";
import { useModuleVisit } from "./useModuleVisit";

/**
 * ตัวสลับ "กิจการที่เลือกอยู่" บนแถบบน (D187 · ทาง Y)
 *
 * ★ สีประจำกิจการ (จุดในกล่อง) — ความเสี่ยงหลักของทาง Y คือ "ลืมว่าอยู่โรงไหน" ⇒ ต้องเห็นตลอดเวลา
 *   D203: จุดอยู่ "ในกล่อง" หน้าชื่อกิจการ (เดิมลอยข้างกล่อง ผู้ใช้ไม่รู้ว่าสื่ออะไร) · สีเดียวกับป้าย
 *   "กิจการ: …" ในหัวทุกโมดูล (ScreenEntityBadge) ⇒ เห็นคู่กันแล้วรู้ว่าสีนี้ = กิจการนี้
 * ★ ยังมีโมดูลที่ไม่ทำตาม ⇒ บอกบนจอว่ามีผลกับอะไรบ้าง (ไม่ซ่อนไว้ใน title — D83)
 * ★ D195 — สลับสำเร็จแล้วประกาศใน BroadcastChannel · แท็บอื่นที่ยังเป็นกิจการเดิมขึ้นแถบเหลือง "รีเฟรช"
 *   (ตัวนี้อยู่บนแถบบนของทุกหน้า จึงเป็นที่เดียวที่ต้องฟัง)
 * ★ D203 — ระหว่างสลับขึ้นกล่อง "กำลังโหลด" คลุมทั้งหน้า (ทุกหน้า) · กันกดบนจอของกิจการเก่าระหว่างรอ
 * 🚨 D203 — ห้ามเรียก `router.refresh()` ต่อท้าย: `switchEntityAction` เรียก `revalidatePath` อยู่แล้ว
 *    ⇒ Next ส่งหน้าใหม่กลับมาในคำตอบของ action เอง · refresh ซ้ำ = server วาดทั้งหน้าอีกรอบพร้อมกัน (ช้าลงเปล่า ๆ)
 * ★ D240 — แต่ละแอปจำกิจการของตัวเองได้: กิจการที่โชว์ขึ้นกับแอปที่เปิดอยู่ (`module` จาก URL)
 *   · นอกกิจการเริ่มต้นของแอป = แถบใต้แถบบนบอกตลอด + ปุ่มกลับ (วาดลง `noteSlot` ที่ Nav เตรียมไว้)
 *   · แท็บอื่นเตือนเฉพาะเมื่อแอปเดียวกันถูกสลับ (บาร์สลับ ไม่กวนแท็บบัญชี)
 * แสดงเมื่อ showEntitySwitcher() เป็นจริงเท่านั้น (ตัดสินใน layout)
 */
export function EntitySwitcher({
  entities,
  scoped,
  module,
  shared,
  defaults,
  overrides,
  fromServer,
  onOverrides,
  noteSlot,
}: {
  entities: EntityOption[];
  scoped: readonly ModuleKey[];
  /** แอปที่เปิดอยู่ (null = หน้าแรก/ตั้งค่า) */
  module: ModuleKey | null;
  /** กิจการกลาง — ใช้กับแอปที่ไม่ได้ตั้งค่าเริ่มต้น */
  shared: string | null;
  defaults: ModuleEntities;
  overrides: ModuleEntities;
  /** ชุดที่ layout ส่งมา — object ใหม่ = layout เพิ่ง render ใหม่จริง */
  fromServer: ModuleEntities;
  onOverrides: (o: ModuleEntities) => void;
  noteSlot: HTMLElement | null;
}) {
  const current = resolveModuleEntity(entities, { module, overrides, defaults, shared });
  const [pending, start] = useTransition();
  /** กิจการที่กำลังสลับไป — ให้กล่องโชว์ค่าที่เลือก (ไม่เด้งกลับค่าเดิมระหว่างรอ) */
  const [target, setTarget] = useState<string | null>(null);
  /** อีกแท็บสลับแอปนี้ไปแล้ว (จำว่าเป็นของแอปไหน — เปลี่ยนแอปแล้วแถบต้องหาย) */
  const [switched, setSwitched] = useState<{ at: ModuleKey | null; to: string } | null>(null);
  const switchedTo = switched && switched.at === module ? switched.to : null;
  // ★ ส่งผ่าน instance เดียวกับที่ฟัง — ผู้ส่งไม่ได้รับข้อความตัวเอง
  //   (instance อื่นในแท็บเดียวกันได้รับ ⇒ แถบจะกะพริบในแท็บที่กดสลับเองระหว่างรอ refresh)
  const channel = useRef<BroadcastChannel | null>(null);
  const staleLayout = useRef(false);
  const here = useRef({ module, hasDefault: false, hasOverride: false });
  here.current = {
    module,
    hasDefault: usableDefault(entities, defaults, module) !== null,
    hasOverride: !!(module && overrides[module]),
  };
  const post = useCallback((m: EntityMessage) => channel.current?.postMessage(m), []);
  const shown = pending && target ? target : current;
  const color = chartColor(entityColorIndex(entities, shown));
  const allScoped = WORKSPACES.every((w) => scoped.includes(w.key));
  const scopedLabel = WORKSPACES.filter((w) => scoped.includes(w.key)).map((w) => w.label).join(" · ");
  const notice = staleEntityNotice(entities, current, switchedTo);
  const off = pending ? null : offDefaultNotice(entities, { module, defaults, current });

  // D195 — ฟังแท็บอื่น · ไม่มี BroadcastChannel (เบราว์เซอร์เก่ามาก) = ไม่มีแถบ แต่ด่านบันทึกยังกันอยู่
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(ENTITY_CHANNEL);
    channel.current = ch;
    ch.onmessage = (ev: MessageEvent<Partial<EntityMessage>>) => {
      const to = ev.data?.entityId;
      if (typeof to !== "string") return;
      staleLayout.current = true;
      if (messageAffects(toModuleKey(ev.data.module), here.current)) setSwitched({ at: here.current.module, to });
    };
    return () => {
      channel.current = null;
      ch.close();
    };
  }, []);

  // layout ชุดใหม่มาถึงแล้ว = เลิกถือว่าแถบบนเก่า
  useEffect(() => { staleLayout.current = false; }, [fromServer]);
  // ★ ต้องอยู่หลัง effect ที่เปิด channel (effect ทำงานตามลำดับ) — ไม่งั้นข้อความตอนเปิดแท็บใหม่หาย
  const { resetting } = useModuleVisit(module, { entities, defaults, shared }, staleLayout, post, onOverrides);
  // ระหว่างพาแอปกลับกิจการเริ่มต้น จอยังเป็นของกิจการเดิม ⇒ คลุมเหมือนตอนสลับ
  const goingTo = pending ? target : resetting ? usableDefault(entities, defaults, module) ?? shared : null;
  const loading = goingTo ? switchingEntityText(entities, goingTo) : null;

  function onChange(next: string) {
    if (!next || next === current) return;
    setTarget(next);
    start(async () => {
      const r = await switchEntityAction(next);
      if (!r.ok) {
        showToast({ ok: false, text: r.error });
        return;
      }
      post({ entityId: next, module: r.scope });
      setSwitched(null);
    });
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="relative flex min-w-0 items-center">
        <span
          aria-hidden
          className="pointer-events-none absolute left-2.5 h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: color }}
        />
        <select
          aria-label="กิจการที่เลือกอยู่"
          value={shown ?? ""}
          disabled={pending}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 min-w-0 max-w-[12rem] group-data-app/top:max-md:max-w-[7.5rem] pointer-coarse:h-11 truncate rounded-lg border border-line bg-input pl-7 pr-2 text-sm text-ink disabled:opacity-60"
        >
          {current === null && <option value="">— เลือกกิจการ —</option>}
          {entities.map((e) => (
            <option key={e.entity_id} value={e.entity_id}>
              {e.entity_id} · {e.name}
            </option>
          ))}
        </select>
      </span>
      {!allScoped && scopedLabel && (
        <span className="hidden text-xs text-faint lg:inline">มีผลกับ: {scopedLabel}</span>
      )}
      {off && noteSlot && createPortal(
        <div className="border-b border-line bg-warn-bg text-warn">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-sm">
            <span className="min-w-0 flex-1 basis-56">{off.text}</span>
            <Button size="sm" onClick={() => onChange(off.back)}>{off.button}</Button>
          </div>
        </div>,
        noteSlot,
      )}
      {loading && (
        // D203 — คลุมทั้งหน้า: ข้อมูลใต้กล่องยังเป็นของกิจการเดิมจนกว่าหน้าใหม่จะมาถึง
        <span role="status" aria-live="polite" className="fixed inset-0 z-50 grid place-items-center bg-overlay/30 p-4">
          <span className="flex max-w-sm items-start gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-lg">
            {/* วงหมุนสีประจำกิจการปลายทาง — สีเดียวกับจุดในกล่องเลือก/ป้ายหัวโมดูล */}
            <span
              aria-hidden
              className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-line motion-safe:animate-spin"
              style={{ borderTopColor: color }}
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-medium text-ink">
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="min-w-0">{loading.title}</span>
              </span>
              <span className="mt-0.5 block text-xs text-muted">{loading.detail}</span>
            </span>
          </span>
        </span>
      )}
      {notice && (
        <span
          role="alert"
          className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center gap-2 bg-warn-bg px-4 py-2 text-sm text-warn shadow"
        >
          <span className="min-w-0 flex-1">{notice}</span>
          {/* โหลดใหม่ทั้งหน้า (ไม่ใช่ router.refresh) — ให้ทุกแท็บย่อยที่ mount ค้างอ่านใหม่ใต้ป้ายที่ถูก */}
          <Button size="sm" tone="primary" onClick={() => window.location.reload()}>
            รีเฟรชหน้านี้
          </Button>
        </span>
      )}
    </span>
  );
}

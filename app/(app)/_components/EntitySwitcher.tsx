"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { chartColor } from "@/lib/shared/chart";
import { showToast } from "@/lib/shared/toast";
import { Button } from "@/lib/shared/page";
import { WORKSPACES, type ModuleKey } from "@/lib/shared/workspaces";
import { ENTITY_CHANNEL, entityColorIndex, staleEntityNotice, type EntityOption } from "@/lib/shared/entityWorkspace";
import { switchEntityAction } from "../actions";

/**
 * ตัวสลับ "กิจการที่เลือกอยู่" บนแถบบน (D187 · ทาง Y)
 *
 * ★ สีประจำกิจการ (จุดหน้าชื่อ) — ความเสี่ยงหลักของทาง Y คือ "ลืมว่าอยู่โรงไหน" ⇒ ต้องเห็นตลอดเวลา
 * ★ ยังมีโมดูลที่ไม่ทำตาม ⇒ บอกบนจอว่ามีผลกับอะไรบ้าง (ไม่ซ่อนไว้ใน title — D83)
 * ★ D195 — สลับสำเร็จแล้วประกาศใน BroadcastChannel · แท็บอื่นที่ยังเป็นกิจการเดิมขึ้นแถบเหลือง "รีเฟรช"
 *   (ตัวนี้อยู่บนแถบบนของทุกหน้า จึงเป็นที่เดียวที่ต้องฟัง)
 * แสดงเมื่อ showEntitySwitcher() เป็นจริงเท่านั้น (ตัดสินใน layout)
 */
export function EntitySwitcher({
  entities,
  current,
  scoped,
}: {
  entities: EntityOption[];
  current: string | null;
  scoped: readonly ModuleKey[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [switchedTo, setSwitchedTo] = useState<string | null>(null);
  // ★ ส่งผ่าน instance เดียวกับที่ฟัง — ผู้ส่งไม่ได้รับข้อความตัวเอง
  //   (instance อื่นในแท็บเดียวกันได้รับ ⇒ แถบจะกะพริบในแท็บที่กดสลับเองระหว่างรอ refresh)
  const channel = useRef<BroadcastChannel | null>(null);
  const color = chartColor(entityColorIndex(entities, current));
  const allScoped = WORKSPACES.every((w) => scoped.includes(w.key));
  const scopedLabel = WORKSPACES.filter((w) => scoped.includes(w.key)).map((w) => w.label).join(" · ");
  const notice = staleEntityNotice(entities, current, switchedTo);

  // D195 — ฟังแท็บอื่น · ไม่มี BroadcastChannel (เบราว์เซอร์เก่ามาก) = ไม่มีแถบ แต่ด่านบันทึกยังกันอยู่
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(ENTITY_CHANNEL);
    channel.current = ch;
    ch.onmessage = (ev: MessageEvent<{ entityId?: string }>) => {
      if (typeof ev.data?.entityId === "string") setSwitchedTo(ev.data.entityId);
    };
    return () => {
      channel.current = null;
      ch.close();
    };
  }, []);

  function onChange(next: string) {
    if (!next || next === current) return;
    start(async () => {
      const r = await switchEntityAction(next);
      if (!r.ok) {
        showToast({ ok: false, text: r.error });
        return;
      }
      channel.current?.postMessage({ entityId: next });
      setSwitchedTo(null);
      router.refresh();
    });
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <select
        aria-label="กิจการที่เลือกอยู่"
        value={current ?? ""}
        disabled={pending}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 max-w-[11rem] truncate rounded-lg border border-line bg-input px-2 text-sm text-ink disabled:opacity-60"
      >
        {current === null && <option value="">— เลือกกิจการ —</option>}
        {entities.map((e) => (
          <option key={e.entity_id} value={e.entity_id}>
            {e.entity_id} · {e.name}
          </option>
        ))}
      </select>
      {!allScoped && scopedLabel && (
        <span className="hidden text-xs text-faint lg:inline">มีผลกับ: {scopedLabel}</span>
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

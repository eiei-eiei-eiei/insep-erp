"use client";

/**
 * D246 — แอปทั้งหมดแบบวิดเจ็ต: หน้าแรก (`/`) และป๊อปอัพ "แอปทั้งหมด" จากปุ่มมุมขวาบน ใช้ตัวเดียวกัน
 *
 * · แตะ = เข้าแอปนั้นที่หน้าแรกบนแถบของผู้ใช้ · กดค้างแล้วลาก = ย้ายที่ (ตัวอื่นขยับหลีก) จำต่อผู้ใช้
 * · ตัวเลขโหลดทีหลัง — วิดเจ็ตกดเข้าแอปได้ทันทีไม่ต้องรอ
 * ★ จุดสี + ชื่อกิจการ = กดแล้วจะเข้ากิจการไหน (D240) · มีกิจการเดียวไม่ต้องบอก
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link, { useLinkStatus } from "next/link";
import type { Route } from "next";
import { chartColor } from "@/lib/shared/chart";
import { entityColorIndex, entityLabel } from "@/lib/shared/entityWorkspace";
import { resolveModuleEntity, toModuleKey, type ModuleEntities } from "@/lib/shared/moduleEntity";
import { WORKSPACE_ICON } from "@/lib/shared/icons";
import { barLayout, moveTo, navPages, orderPages, type NavKey } from "@/lib/shared/navBar";
import type { AppNumber } from "@/lib/shared/appNumbers";
import { flip } from "@/lib/shared/flip";
import { swallowTap, useHold } from "@/lib/shared/hold";
import { useNoFling } from "@/lib/shared/noFling";
import { TextBtn } from "@/lib/shared/ui";
import { useShell } from "./shell";

/** สีประจำแอป (ชุดเดียวกับกราฟ — อ่านออกทั้งโหมดสว่าง/มืด) */
const APP_COLOR: Record<NavKey, string> = {
  accounting: chartColor(0),
  sales: chartColor(1),
  bar: chartColor(2),
  production: chartColor(3),
  payroll: chartColor(6),
  settings: "var(--color-muted)",
};

/** `gx/gy` = จุดที่นิ้วจับบนวิดเจ็ต · `was` = ลำดับก่อนยก (ไม่ขยับจริง = ไม่ต้องบันทึก) */
type Lift = { id: string; el: HTMLElement; pid: number; gx: number; gy: number; order: string[]; was: string };

export function AppGrid({ here = null, overrides = {}, onHere }: {
  /** แอปที่เปิดอยู่ — แตะแล้วแค่ปิดป๊อปอัพ (`onHere`) ไม่โหลดหน้าใหม่ */
  here?: NavKey | null;
  /** กิจการที่เลือกเองของแอปที่เปิดอยู่ */
  overrides?: ModuleEntities;
  onHere?: () => void;
}) {
  const { apps, role, processes, prefs, savePref, numbers, entityNav } = useShell();
  const { load } = numbers;
  useEffect(() => { load(); }, [load]);

  const items = useMemo(() => apps.map((a) => ({ ...a, id: a.key as string })), [apps]);
  /** ลำดับระหว่างลาก — ปล่อยนิ้วแล้วค่อยบันทึก */
  const [moving, setMoving] = useState<string[] | null>(null);
  const list = orderPages(items, moving ?? prefs.home);

  const box = useRef<HTMLDivElement>(null);
  const lift = useRef<Lift | null>(null);
  useNoFling(box, () => lift.current !== null, true);
  const tiles = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [])];

  const hold = useHold(380, (p) => {
    const el = p.target.closest<HTMLElement>("[data-flip]");
    const b = box.current;
    if (!el || !b || items.length < 2) return;
    const at = b.getBoundingClientRect();
    const order = list.map((a) => a.id);
    lift.current = {
      id: el.dataset.flip!, el, pid: p.pointerId, order, was: order.join(),
      gx: p.x - at.left - el.offsetLeft, gy: p.y - at.top - el.offsetTop,
    };
    swallowTap();
    el.dataset.fly = "";
    try { b.setPointerCapture(p.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
  });

  /** วางวิดเจ็ตใต้นิ้ว — คิดจากช่องที่มันอยู่ตอนนี้ (ช่องเปลี่ยนไปเรื่อย ๆ ระหว่างลาก) */
  function follow(g: Lift, x: number, y: number) {
    g.el.style.transform = `translate(${x - g.gx - g.el.offsetLeft}px, ${y - g.gy - g.el.offsetTop}px)`;
  }
  function move(e: React.PointerEvent) {
    hold.onPointerMove(e);
    const g = lift.current;
    const b = box.current;
    if (!g || g.pid !== e.pointerId || !b) return;
    const at = b.getBoundingClientRect();
    const x = e.clientX - at.left;
    const y = e.clientY - at.top;
    const over = tiles().find((t) => t !== g.el && x >= t.offsetLeft && x < t.offsetLeft + t.offsetWidth && y >= t.offsetTop && y < t.offsetTop + t.offsetHeight);
    if (over) {
      g.order = moveTo(g.order, g.id, over.dataset.flip!);
      flip(b, () => flushSync(() => setMoving(g.order)), g.el);
    }
    follow(g, x, y);
  }
  function drop(e: React.PointerEvent) {
    hold.onPointerUp();
    const g = lift.current;
    lift.current = null;
    if (!g) return;
    flip(box.current, () => {
      g.el.style.transform = "";
      delete g.el.dataset.fly;
      flushSync(() => {
        setMoving(null);
        if (e.type === "pointerup" && g.order.join() !== g.was) savePref("home", g.order);
      });
    });
  }

  return (
    <div>
      <div
        ref={box}
        {...hold}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
        className="no-callout relative grid select-none grid-cols-[repeat(2,minmax(0,1fr))] gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))]"
      >
        {list.map((a) => {
          const m = toModuleKey(a.key);
          const entityId = m && entityNav.show
            ? resolveModuleEntity(entityNav.entities, { module: m, overrides: m === here ? overrides : {}, defaults: entityNav.defaults, shared: entityNav.shared })
            : null;
          const first = barLayout(navPages(a.key, role, processes), prefs.nav[a.key] ?? null).onBar[0];
          const Icon = WORKSPACE_ICON[a.key];
          return (
            <Link
              key={a.id}
              href={(first?.href ?? a.href) as Route}
              data-flip={a.id}
              draggable={false}
              aria-current={a.key === here ? "page" : undefined}
              onClick={(e) => { if (a.key === here && onHere) { e.preventDefault(); onHere(); } }}
              className={`flex min-w-0 touch-manipulation flex-col rounded-2xl border bg-card p-3 text-left shadow-sm transition-shadow hover:shadow-md ${a.key === here ? "border-brand" : "border-line"}`}
            >
              <Pending>
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                    style={{ color: APP_COLOR[a.key], backgroundColor: `color-mix(in srgb, ${APP_COLOR[a.key]} 14%, transparent)` }}
                  >
                    <Icon size={20} />
                  </span>
                  <span className="min-w-0 truncate font-semibold text-ink">{a.label}</span>
                </span>
                <Figure n={numbers.data?.[a.key]} loading={!numbers.data && !numbers.failed} failed={numbers.failed} />
                {entityId && (
                  <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: chartColor(entityColorIndex(entityNav.entities, entityId)) }} />
                    <span className="truncate">{entityLabel(entityNav.entities, entityId)}</span>
                  </span>
                )}
              </Pending>
            </Link>
          );
        })}
      </div>
      {numbers.failed && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-warn">
          อ่านตัวเลขของแต่ละแอปไม่ได้ — เข้าแอปได้ตามปกติ <TextBtn onClick={load}>ลองใหม่</TextBtn>
        </p>
      )}
      {items.length > 1 && <p className="mt-3 text-xs text-muted">กดค้างแล้วลาก เพื่อย้ายตำแหน่งแอป</p>}
    </div>
  );
}

/** กดแล้วหน้าถัดไปยังไม่มา — ให้รู้ว่ากดติดแล้ว */
function Pending({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <span aria-busy={pending || undefined} className={`flex min-w-0 flex-col ${pending ? "animate-pulse" : ""}`}>{children}</span>;
}

function Figure({ n, loading, failed }: { n: AppNumber | undefined; loading: boolean; failed: boolean }) {
  if (loading) {
    return (
      <span aria-hidden className="mt-2 flex animate-pulse flex-col gap-1.5 py-1">
        <span className="h-5 w-20 rounded bg-line" />
        <span className="h-3 w-24 rounded bg-raised" />
      </span>
    );
  }
  if (failed || !n) return null;
  if ("failed" in n) return <span className="mt-2 text-xs text-warn">อ่านตัวเลขไม่ได้</span>;
  return (
    <>
      <span className="mt-2 truncate text-xl font-bold tabular-nums text-ink">{n.big}</span>
      <span className="text-xs text-muted">{n.note}</span>
    </>
  );
}

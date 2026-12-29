"use client";

/**
 * D246 — แถบล่างของแอปที่เปิดอยู่ (มือถือ < md) · ปุ่ม = หน้าของแอปนี้ ผู้ใช้จัดเองได้
 *
 * · แตะ = ไปหน้านั้นทันที (แท็บ mount ค้างอยู่แล้ว — เปลี่ยนแค่ URL ไม่ยิงหาเซิร์ฟเวอร์) กลับมาอยู่ตำแหน่งเดิม
 * · แตะหน้าที่เปิดอยู่ = เลื่อนขึ้นบนสุด · กดค้างที่ไหนก็ได้บนแถบ = จัดแถบ
 * · ช่องสุดท้าย "เพิ่มเติม" = หน้าที่ไม่ได้อยู่บนแถบ (เป็นไอคอน ไม่ใช่รายการตัวหนังสือ)
 * ★ เปลี่ยนแอปทำที่ปุ่มมุมขวาบน (หน้ารวมแอป) — แถบล่างไม่ใช่ที่สลับแอปแล้ว
 */
import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { usePathname, useSearchParams } from "next/navigation";
import { currentPage, litId, NAV_LABEL, type NavKey, type NavPage } from "@/lib/shared/navBar";
import { PageIcon } from "@/lib/shared/pageIcons";
import { reducedMotion } from "@/lib/shared/flip";
import { swallowTap, useHold } from "@/lib/shared/hold";
import { leaveTo } from "@/lib/shared/scrollMemory";
import { Modal } from "@/lib/shared/modal";
import { Button } from "@/lib/shared/page";
import { Empty } from "@/lib/shared/ui";
import { NavEditor } from "./NavEditor";
import { useBar } from "./shell";

/** หน้าที่เปิดอยู่ตอนนี้ของแอป */
export function useCurrentPage(navKey: NavKey): NavPage | null {
  const { pages } = useBar(navKey);
  const pathname = usePathname();
  const sp = useSearchParams();
  return currentPage(pages, pathname, sp.get("tab"), sp.get("view"));
}

export function BottomBar({ navKey, onApps }: { navKey: NavKey; onApps: () => void }) {
  const { layout } = useBar(navKey);
  const here = useCurrentPage(navKey);
  const lit = litId(layout.onBar, here);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const hold = useHold(450, () => {
    swallowTap();
    setEditing(true);
  });

  /** ไปหน้าในแอปเดียวกัน — เขียน URL อย่างเดียว `useTabUrl` สลับแท็บตาม */
  function go(p: NavPage) {
    if (p.id === here?.id) {
      window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
      return;
    }
    leaveTo(here ? `${navKey}/${here.id}` : null, `${navKey}/${p.id}`);
    window.history.replaceState(null, "", p.href);
  }

  const item = (p: NavPage) => {
    const on = p.id === lit;
    const cls = `${CELL} ${layout.cols > 4 ? "text-[12px]" : "text-[13px]"} ${on ? "font-semibold text-brand" : "text-muted"}`;
    const face = <><PageIcon name={p.icon} size={layout.rows > 1 ? 20 : 22} /><span className="whitespace-nowrap">{p.short}</span></>;
    // ตั้งค่าเป็นคนละ route — ใช้ลิงก์จริง ให้ตัวเตือน "ยังไม่บันทึก" ดักได้
    return p.tab ? (
      <button key={p.id} type="button" aria-label={p.label} aria-current={on ? "page" : undefined} onClick={() => go(p)} className={cls}>{face}</button>
    ) : (
      <Link key={p.id} href={p.href as Route} aria-label={p.label} aria-current={on ? "page" : undefined} draggable={false} className={cls}>{face}</Link>
    );
  };
  const inMore = layout.inMore.some((p) => p.id === lit);

  return (
    <>
      <nav
        aria-label={`หน้าของ${NAV_LABEL[navKey]}`}
        data-bottombar={layout.rows}
        {...hold}
        className="no-callout fixed inset-x-0 bottom-0 z-40 grid h-(--tabbar) touch-manipulation border-t border-line bg-nav pb-[env(safe-area-inset-bottom,0px)] md:hidden"
        style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` }}
      >
        {layout.onBar.map(item)}
        <button
          type="button"
          onClick={() => setMore(true)}
          aria-haspopup="dialog"
          style={{ gridColumn: "-2 / -1" }}
          className={`${CELL} ${layout.cols > 4 ? "text-[12px]" : "text-[13px]"} ${inMore ? "font-semibold text-brand" : "text-muted"}`}
        >
          <PageIcon name="more" size={layout.rows > 1 ? 20 : 22} />
          <span className="whitespace-nowrap">เพิ่มเติม</span>
        </button>
      </nav>

      {more && (
        <Modal
          title={`เพิ่มเติม · ${NAV_LABEL[navKey]}`}
          onClose={() => setMore(false)}
          footer={<>
            <Button onClick={() => { setMore(false); onApps(); }}>แอปทั้งหมด</Button>
            <Button onClick={() => { setMore(false); setEditing(true); }}>จัดแถบล่าง</Button>
          </>}
        >
          {layout.inMore.length === 0 ? (
            <Empty>ทุกหน้าของ{NAV_LABEL[navKey]}อยู่บนแถบแล้ว</Empty>
          ) : (
            <div className="grid grid-cols-[repeat(4,minmax(0,1fr))] gap-x-1 gap-y-4">
              {layout.inMore.map((p) => {
                const on = p.id === here?.id;
                const face = (
                  <>
                    <span className={`grid h-14 w-14 place-items-center rounded-2xl ${on ? "bg-brand text-on-brand" : "bg-brand-soft text-brand"}`}>
                      <PageIcon name={p.icon} size={26} />
                    </span>
                    <span className="text-[13px] leading-snug text-ink">{p.label}</span>
                  </>
                );
                const cls = "flex min-w-0 flex-col items-center gap-1.5 text-center active:opacity-70";
                return p.tab ? (
                  <button key={p.id} type="button" aria-current={on ? "page" : undefined} onClick={() => { setMore(false); go(p); }} className={cls}>{face}</button>
                ) : (
                  <Link key={p.id} href={p.href as Route} aria-current={on ? "page" : undefined} onClick={() => setMore(false)} className={cls}>{face}</Link>
                );
              })}
            </div>
          )}
        </Modal>
      )}
      {editing && <NavEditor navKey={navKey} onClose={() => setEditing(false)} />}
    </>
  );
}

const CELL = "flex min-w-0 select-none flex-col items-center justify-center gap-0.5 leading-tight transition active:bg-raised";

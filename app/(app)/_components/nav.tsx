"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Route } from "next";
import { signOut } from "../actions";
import { ROLE_LABEL, type ModuleKey, type Role, type Workspace } from "@/lib/shared/workspaces";
import type { EntityOption } from "@/lib/shared/entityWorkspace";
import { moduleOfPath, resolveModuleEntity, type ModuleEntities } from "@/lib/shared/moduleEntity";
import { entityLogoOf } from "@/lib/shared/logo";
import { EntitySwitcher } from "./EntitySwitcher";
import { navSubItems } from "@/lib/shared/tabs";
import { WORKSPACE_ICON, IconLogout, IconChevronDown, type IconKey } from "@/lib/shared/icons";
import type { Branding } from "@/lib/shared/branding";
import { ModeToggle } from "./ModeToggle";
import { can } from "@/lib/shared/roles";

export function Nav({
  workspaces,
  displayName,
  role,
  branding,
  processes,
  entityNav,
}: {
  workspaces: Workspace[];
  displayName: string;
  role: Role;
  branding: Branding;
  /** D78 — ประเภทสุราที่มีสินค้าจริง (ใช้ซ่อนแท็บผลิตของเส้นทางที่โรงนี้ไม่ได้ทำ) */
  processes?: string[];
  /** D187/D240 — กิจการของแต่ละแอป (layout ไม่ render ใหม่ตอนเปลี่ยนหน้า ⇒ ส่งครบทุกแอปแล้วเลือกตาม URL ที่นี่)
   *  · `show` = แสดงตัวสลับไหม (layout ตัดสินด้วย showEntitySwitcher) */
  entityNav: {
    entities: (EntityOption & { logo_url: string | null })[];
    shared: string | null;
    defaults: ModuleEntities;
    overrides: ModuleEntities;
    scoped: readonly ModuleKey[];
    show: boolean;
  };
}) {
  const pathname = usePathname();
  const appModule = moduleOfPath(pathname);
  // D240 — "ที่เลือกเองในแต่ละแอป": ตั้งต้นจาก server · ออกจากแอปแล้วล้างในเบราว์เซอร์ทันที (useModuleVisit)
  const [fromServer, setFromServer] = useState(entityNav.overrides);
  const [overrides, setOverrides] = useState(entityNav.overrides);
  if (fromServer !== entityNav.overrides) {
    setFromServer(entityNav.overrides);
    setOverrides(entityNav.overrides);
  }
  // D205 — โลโก้ของกิจการที่แอปนี้ใช้อยู่ (D240: เปลี่ยนตามแอป)
  const logoUrl = entityLogoOf(entityNav.entities, resolveModuleEntity(entityNav.entities, { ...entityNav, overrides, module: appModule }));
  const [noteSlot, setNoteSlot] = useState<HTMLElement | null>(null);
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  // รายการเมนู = workspace + ตั้งค่า (ถ้า main) — ใช้ทั้ง top (desktop) และ bottom-tab (มือถือ)
  // ★ "สำรอง" ไม่ใช่เมนูแยกแล้ว — กลายเป็นแท็บหนึ่งในหน้าตั้งค่า (D63)
  const items: { key: IconKey; href: string; label: string }[] = [
    ...workspaces.map((w) => ({ key: w.key, href: w.href, label: w.label })),
    ...(can(role, "admin") ? [{ key: "settings" as const, href: "/settings", label: "ตั้งค่า" }] : []),
  ];

  const initials = displayName.trim().slice(0, 2);

  return (
    <>
      <header className="border-b border-line bg-nav">
        <div className="mx-auto flex max-w-6xl items-center gap-x-5 px-4 py-2.5">
          {/* 🪤 ชื่อแบรนด์ยาว (เช่น "บริษัท … จำกัด") ห้ามดันปุ่มฝั่งขวาตกจอ — ชื่อยอมย่อเป็น "…" (truncate)
              ปุ่มฝั่งขวาเป็น shrink-0 (D165) · ชื่อเต็มอยู่ใน title
              🪤 D206 — ชื่อต้องย่อ **ก่อน** เมนูตกบรรทัด (เดิมเมนูเป็น flex-1 ได้แค่ที่เหลือจากชื่อเต็ม ⇒ จอ ~1280
                 + ชื่อบริษัทยาว เมนู 6 ตัวตกเป็นแนวตั้ง)
                 · ชื่อ = flex-1 (ฐาน 0) + max-w-max: ได้เฉพาะที่ว่างหลังเมนูเต็มความกว้าง โตได้ไม่เกินความยาวชื่อจริง
                   (เมนูจึงอยู่ติดชื่อ ไม่ถูกดันไปขวา) · เหลือน้อยกว่า min-w-[6rem] ⇒ ชื่อหยุดที่ 6rem แล้วเมนูถึงเริ่มตกบรรทัด
                 · 🪤 ห้ามใช้ shrink-[มาก] แทน — เมนูยังโดนหดตามสัดส่วนเศษพิกเซล = ตกบรรทัด 1 ตัวอยู่ดี (เจอตอนเทส) */}
          <Link href="/" title={branding.name} className="flex min-w-[6rem] max-w-max flex-1 items-center gap-2 text-ink pointer-coarse:min-h-[44px]">
            {logoUrl ? (
              // D205 — สูงคงที่ กว้างตามสัดส่วน (โลโก้แนวนอนเดิมถูกบีบเหลือ 22×11) · เพดานกว้างกันดันชื่อ
              <Image src={logoUrl} alt="" width={96} height={24} className="h-6 w-auto max-w-[6rem] shrink-0 rounded object-contain" unoptimized />
            ) : (
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-brand text-[10px] font-bold text-on-brand">
                {branding.name.trim().slice(0, 1) || "I"}
              </span>
            )}
            <span className="truncate text-[15px] font-bold tracking-tight">{branding.name}</span>
          </Link>

          {/* ลิงก์ workspace — เดสก์ท็อปเท่านั้น (มือถือใช้ bottom-tab ด้านล่าง)
              🪤 **ห้ามใส่ `overflow-x-auto` (หรือ overflow ค่าอื่นที่ไม่ใช่ visible) กลับเข้ามาที่นี่**
                 ตาม CSS Overflow 3: ตั้งแกนหนึ่งเป็น auto แล้วอีกแกนที่เป็น visible จะกลายเป็น auto
                 ตามไปด้วย → กล่องนี้เป็น scroll container → ดร็อปดาวน์ของ NavItem ที่วางด้วย
                 `absolute top-full` **ถูกตัดหายทั้งอัน** เพราะโผล่ต่ำกว่าความสูงของแถบเมนู
                 (อาการที่ผู้ใช้เห็น: กดลูกศรแล้วไม่มีอะไรขึ้นเลย — build/lint/test ผ่านหมด จับไม่ได้)
                 เมนูเยอะจนล้นบรรทัดให้ **ตกบรรทัด** (flex-wrap) ไม่ใช่เลื่อนแนวนอน
              D206 — กว้างตามเนื้อหา (flex-initial) ไม่ใช่ flex-1 · ตกบรรทัดเฉพาะเมื่อชื่อย่อจนสุดแล้วยังไม่พอ */}
          <nav className="hidden flex-initial flex-wrap gap-1 md:flex">
            {items.map((w) => (
              <NavItem
                key={w.key}
                item={w}
                role={role}
                active={isActive(w.href)}
                currentPath={pathname}
                processes={processes}
              />
            ))}
          </nav>

          {/* D226 (B1) — จอ < md กลุ่มขวาต้อง**หดได้** (min-w-0 + shrink): เดิม shrink-0 ทุกจอ ⇒ ชื่อ 6rem + ตัวสลับกิจการ 12rem
              + ปุ่ม = ต้องการ ~412px ⇒ จอ 320-411 (มือถือเกือบทุกรุ่น) แถบบนล้น ทั้งหน้าเลื่อนแนวนอนได้ + แถบเมนูล่างยืดตาม
              · ที่หดคือกล่องเลือกกิจการ (truncate) ปุ่มโหมด/ออกยังเต็มขนาด · md+ คง shrink-0 ตาม D165/D206 (มีที่พอ)
              · 🪤 ห้ามแก้ด้วย overflow-x hidden ทั้งหน้า (D165) */}
          <div className="ml-auto flex min-w-0 shrink items-center gap-2 text-sm md:shrink-0">
            {entityNav.show && (
              <EntitySwitcher
                entities={entityNav.entities}
                scoped={entityNav.scoped}
                module={appModule}
                shared={entityNav.shared}
                defaults={entityNav.defaults}
                overrides={overrides}
                fromServer={entityNav.overrides}
                onOverrides={setOverrides}
                noteSlot={noteSlot}
              />
            )}
            {/* D206 — ชื่อผู้ใช้ยาว (เช่น "เจ้าของบริษัท … จำกัด") เดิมไม่มีเพดาน กินที่จนเมนูตกบรรทัด
                · แถบบนกว้างสุด max-w-6xl (1152px) ทุกจอ: เมนู 6 ตัว ~570 + ตัวสลับกิจการ 192 + ชื่อผู้ใช้ 192 + ปุ่ม = ไม่พอ
                ⇒ จอที่มีเมนูบน (md+) เหลือแค่อักษรย่อ (ชื่อเต็ม + บทบาทอยู่ใน title) · จอ sm ที่ไม่มีเมนูบนยังโชว์ชื่อ */}
            <span className="hidden items-center gap-2 sm:flex" title={`${displayName} · ${ROLE_LABEL[role]}`}>
              <span
                aria-label={`${displayName} · ${ROLE_LABEL[role]}`}
                className="grid h-6 w-6 shrink-0 place-items-center rounded bg-brand-soft text-[10px] font-bold text-brand"
              >
                {initials}
              </span>
              <span className="max-w-[10rem] truncate text-muted md:hidden">
                {displayName}
                <span className="ml-1 text-xs text-faint">{ROLE_LABEL[role]}</span>
              </span>
            </span>
            <ModeToggle tenantDefault={branding.defaultMode} />
            <form action={signOut}>
              <button
                type="submit"
                title="ออกจากระบบ"
                aria-label="ออกจากระบบ"
                className="grid h-9 w-9 place-items-center rounded-lg pointer-coarse:h-11 pointer-coarse:w-11 border border-line text-muted transition hover:bg-raised hover:text-ink"
              >
                <IconLogout size={17} />
              </button>
            </form>
          </div>
        </div>
      </header>
      {/* D240 — แถบ "อยู่นอกกิจการเริ่มต้นของแอป" (EntitySwitcher วาดลงที่นี่) */}
      <div ref={setNoteSlot} />

      {/* Bottom-tab — มือถือเท่านั้น
          ★ ไม่มีดร็อปดาวน์ที่นี่โดยตั้งใจ: เมนูเด้งขึ้นจากขอบล่างจะบังเนื้อหาที่กำลังกรอก
            และทุกหน้ามีแถบแท็บเลื่อนแนวนอนของตัวเองอยู่แล้ว */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-nav md:hidden">
        {items.map((w) => {
          const Icon = WORKSPACE_ICON[w.key];
          const on = isActive(w.href);
          return (
            <Link
              key={w.key}
              href={w.href as Route}
              aria-current={on ? "page" : undefined}
              className={`flex flex-1 flex-col items-center gap-1 py-2 text-[10px] font-medium transition ${
                on ? "text-brand" : "text-faint"
              }`}
            >
              <Icon size={19} />
              {w.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

/**
 * เมนู 1 ตัวบนแถบบน = ลิงก์ไปหน้าหลัก + ปุ่มลูกศรเปิดรายการแท็บย่อย
 *
 * ทำไมต้องมีดร็อปดาวน์: แต่ก่อนจะเข้าแท็บลึก ๆ (เช่น รายงานสรรพสามิต) ต้องกดเข้า workspace
 * ก่อนแล้วค่อยไล่หาแท็บ — 2 จังหวะทุกครั้ง · ตอนนี้กระโดดตรงได้จากทุกหน้า
 *
 * ★ เปิดด้วย "คลิก" ไม่ใช่ hover ล้วน — โน้ตบุ๊กจอสัมผัส/แท็บเล็ตไม่มี hover จริง กดแล้วจะไม่ติด
 */
function NavItem({
  item,
  role,
  active,
  currentPath,
  processes,
}: {
  item: { key: IconKey; href: string; label: string };
  role: Role;
  active: boolean;
  currentPath: string;
  processes?: string[];
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const Icon = WORKSPACE_ICON[item.key];
  const subs = navSubItems(item.key, role, processes);

  // ปิดเมื่อคลิกนอกกล่อง หรือกด Esc (ไม่งั้นเมนูค้างคาจอเวลาเปลี่ยนใจ)
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // เปลี่ยนหน้าแล้วต้องปิดเอง (Link ไม่ unmount ตัวนี้)
  useEffect(() => { setOpen(false); }, [currentPath]);

  const tone = active ? "bg-brand-soft text-brand" : "text-muted hover:bg-raised hover:text-ink";

  return (
    <div ref={boxRef} className="relative shrink-0">
      <div className={`flex items-center rounded-lg ${tone}`}>
        <Link
          href={item.href as Route}
          aria-current={active ? "page" : undefined}
          className="flex items-center gap-1.5 whitespace-nowrap py-1.5 pl-3 pr-1 text-sm font-medium"
        >
          <Icon size={16} />
          {item.label}
        </Link>
        {subs.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`แท็บย่อยของ${item.label}`}
            className="py-1.5 pl-0.5 pr-2"
          >
            <IconChevronDown size={14} className={open ? "rotate-180 transition" : "transition"} />
          </button>
        )}
      </div>

      {open && subs.length > 0 && (
        <div
          role="menu"
          className="absolute left-0 top-full z-50 mt-1 min-w-[13rem] rounded-lg border border-line bg-card py-1 shadow-lg"
        >
          {subs.map((s) => (
            <Link
              key={s.href}
              href={s.href as Route}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="block px-3 py-2 text-sm text-muted transition hover:bg-raised hover:text-ink"
            >
              {s.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

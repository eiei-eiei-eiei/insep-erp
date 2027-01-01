"use client";

/**
 * เมนู & สูตร บนมือถือ (D249 · รอบ 4)
 *
 * · แตะ = ดูสูตรเต็ม (ทุกบทบาท) · ปัดขวา = ฟอร์มแก้ · ปัดซ้าย = ปิดใช้/ลบ · ⋮ = ครบทุกอย่าง
 * · 🚨 แถบ "N เมนูยังไม่ตั้งต้นทุน" ต้องมีเสมอเมื่อมีของค้าง และกดแล้วเห็นเฉพาะตัวที่ค้าง (กติกาเดียวกับจอคอม)
 * ข้อมูล/ปุ่ม/การบันทึกอยู่ `MenuTab` — ไฟล์นี้แค่วาง
 */
import { useRef, useState } from "react";
import type { BarBoot } from "../data";
import type { BarMenu } from "@/lib/bar/types";
import { recipeLines, recipeText, refsOf } from "@/lib/bar/houseSlot";
import { menuMode, menuWarning } from "@/lib/bar/recipe";
import { searchMenus } from "@/lib/bar/menuFilter";
import { chipMenus, groupMenus, menuChips, unsetBannerText, type MenuChip } from "@/lib/bar/menuList";
import { MENU_LEAD, MENU_SWIPE } from "@/lib/bar/rowActions";
import { IconAlert, IconEdit, IconPlus } from "@/lib/shared/icons";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Badge, Empty, Modal, ModalCancel, TextBtn, fmt } from "@/lib/shared/ui";
import { BIG, FilterStrip, Group, InfoLine, Stats } from "@/lib/shared/phoneBits";

export function MenuPhone({ boot, unset, ownerOf, costOf, actionsOf, onNew, onEdit, onCats, onOrder }: {
  boot: BarBoot;
  /** จำนวนเมนูที่เปิดขายแต่ยังไม่ตั้งต้นทุน */
  unset: number;
  ownerOf: (m: BarMenu) => string;
  costOf: (m: BarMenu) => number;
  actionsOf: (m: BarMenu) => CardAction[];
  onNew: () => void;
  onEdit: (menuId: string) => void;
  onCats: () => void;
  onOrder: () => void;
}) {
  const [chip, setChip] = useState<MenuChip>("all");
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [viewId, setViewId] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const { menus, categories, canWrite, canSeeCost } = boot;

  const chips = menuChips(menus, categories);
  // ตั้งทุนครบแล้ว/เปิดใช้ครบแล้ว ชิปนั้นหายไป — จอต้องไม่ค้างว่างเปล่า
  const on = chips.some((c) => c.value === chip) ? chip : "all";
  const shown = finding ? searchMenus(menus, q, ownerOf) : chipMenus(menus, on);
  const groups = groupMenus(shown, categories);
  const heads = finding || !on.startsWith("c:");
  const view = viewId === null ? undefined : menus.find((m) => m.menuId === viewId);

  return (
    <div>
      <FilterStrip what="เมนู" placeholder="ค้นชื่อ · โน้ต · แก้ว · ลูกค้า" chips={chips} on={on} onPick={setChip}
        finding={finding} onFinding={setFinding} q={q} onQuery={setQ} list={list} />

      {canWrite && (
        <div className="flex gap-1 py-1">
          <TextBtn onClick={onNew} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> เมนูใหม่</TextBtn>
          <TextBtn tone="muted" onClick={onCats} className="ml-auto px-2 text-sm">จัดหมวด</TextBtn>
          <TextBtn tone="muted" onClick={onOrder} className="px-2 text-sm">เรียงหน้าขาย</TextBtn>
        </div>
      )}
      {unset > 0 && (
        <TextBtn
          tone="inherit"
          onClick={() => { setQ(""); setFinding(false); setChip("unset"); }}
          className="mb-2 flex w-full items-center gap-2 rounded-xl bg-warn-bg px-3 py-2 text-left text-sm text-warn"
        >
          <IconAlert size={18} />
          <span className="min-w-0 flex-1">{unsetBannerText(unset)}</span>
          {on !== "unset" && <span className="shrink-0 font-semibold">ดู</span>}
        </TextBtn>
      )}

      <div ref={list}>
        {groups.map((g, gi) => (
          <Group key={g.id} label={heads ? `${g.name} · ${g.menus.length} เมนู` : undefined}>
            {g.menus.map((m, i) => {
              const none = menuMode(m) === "unset";
              const cost = costOf(m);
              const recipe = recipeText(m.recipe, boot.items, refsOf(boot));
              return (
                <ListCard
                  key={m.menuId}
                  flat
                  hint={gi === 0 && i === 0}
                  title={<>{m.name} {m.active === false ? <Badge tone="neutral">ปิดใช้</Badge> : none && <Badge tone="warn">ยังไม่ตั้งทุน</Badge>}</>}
                  menuTitle={m.name}
                  amount={fmt(m.price)}
                  sub={<span className="line-clamp-2">{[ownerOf(m) && `สร้างให้ ${ownerOf(m)}`, recipe || (none ? "" : "ต้นทุนตายตัว")].filter(Boolean).join(" · ")}</span>}
                  meta={canSeeCost && !none && m.price > 0 ? `กำไร ${fmt(m.price - cost)}` : undefined}
                  faded={m.active === false}
                  onOpen={() => setViewId(m.menuId)}
                  openLabel={`ดูเมนู ${m.name}`}
                  actions={actionsOf(m)}
                  swipe={MENU_SWIPE}
                  lead={canWrite ? MENU_LEAD : undefined}
                />
              );
            })}
          </Group>
        ))}
      </div>
      {shown.length === 0 && <Empty>{menus.length === 0 ? "— ยังไม่มีเมนู —" : "— ไม่พบเมนู —"}</Empty>}

      {view && (
        <MenuView
          boot={boot}
          menu={view}
          cost={costOf(view)}
          owner={ownerOf(view)}
          toggle={actionsOf(view).find((a) => a.key === "toggle")}
          onEdit={canWrite ? () => { setViewId(null); onEdit(view.menuId); } : undefined}
          onClose={() => setViewId(null)}
        />
      )}
    </div>
  );
}

/** แผ่นดูเมนู — สูตร · วิธีชง · แก้ว อ่านได้ทุกบทบาท (คนชงเปิดดูตอนทำ) */
function MenuView({ boot, menu: m, cost, owner, toggle, onEdit, onClose }: {
  boot: BarBoot;
  menu: BarMenu;
  cost: number;
  owner: string;
  toggle?: CardAction;
  onEdit?: () => void;
  onClose: () => void;
}) {
  const mode = menuMode(m);
  const warn = menuWarning(m);
  const profit = m.price - cost;
  const lines = recipeLines(m.recipe, boot.items, refsOf(boot));
  return (
    <Modal
      title={m.name}
      onClose={onClose}
      footer={onEdit ? (
        <>
          {toggle && <Button className="min-h-[48px]" disabled={toggle.disabled} onClick={() => { onClose(); toggle.onClick(); }}>{toggle.label}</Button>}
          <Button tone="primary" className={BIG} onClick={onEdit}><IconEdit size={18} /> แก้เมนู</Button>
        </>
      ) : <ModalCancel onClick={onClose}>ปิด</ModalCancel>}
    >
      {boot.canSeeCost && mode !== "unset" ? (
        <Stats items={[
          { label: "ราคาขาย", value: fmt(m.price) },
          { label: "ต้นทุน", value: fmt(cost) },
          { label: "กำไร", value: m.price > 0 ? fmt(profit) : "—", tone: m.price > 0 ? (profit >= 0 ? "ok" : "crit") : undefined },
        ]} />
      ) : (
        <p className="text-sm text-muted">ราคาขาย <b className="tnum text-lg text-ink">{fmt(m.price)}</b> บาท</p>
      )}
      {m.active === false && <p className="mt-2 text-sm text-muted">ปิดใช้อยู่ · ไม่ขึ้นหน้าขาย</p>}
      {warn && <p className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">{warn}</p>}

      {lines.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-1 text-sm font-semibold text-ink">สูตร</h4>
          <ul className="rounded-xl bg-raised px-3 py-1">
            {lines.map((l, i) => <li key={i} className="border-t border-line-soft py-2 text-sm text-ink first:border-t-0">{l}</li>)}
          </ul>
        </div>
      )}
      {mode === "fixed" && <p className="mt-3 text-sm text-muted">ใช้ต้นทุนตายตัว ไม่มีสูตร — ขายแล้วไม่ตัดสต็อก</p>}
      <div className="mt-3">
        <InfoLine label="วิธีชง">{m.method}</InfoLine>
        <InfoLine label="แก้ว">{m.glass}</InfoLine>
        <InfoLine label="โน้ต">{m.note}</InfoLine>
        <InfoLine label="สร้างให้">{owner}</InfoLine>
        <InfoLine label="หมวด">{boot.categories.find((c) => c.categoryId === m.categoryId)?.name ?? m.categoryId}</InfoLine>
      </div>
    </Modal>
  );
}

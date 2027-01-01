"use client";

/**
 * ลูกค้าบาร์ บนมือถือ (D249 · รอบ 4)
 *
 * · แตะ = การ์ดลูกค้าเป็นแผ่น (มากี่ครั้ง · ยอดสะสม · เคยสั่งอะไรพร้อมสูตร) · ปัดขวา = ฟอร์มแก้ · ⋮ = ปุ่มครบ
 * · 🚨 โหลดการ์ดไม่ได้ ≠ ไม่เคยสั่ง — ต้องบอกและให้ลองใหม่ ไม่ใช่ค้างที่โครงร่าง
 * ข้อมูล/การบันทึกอยู่ `CustomerTab` — ไฟล์นี้แค่วาง
 */
import type { BarBoot, BarCustomerRow } from "../data";
import { customerNameParts } from "@/lib/bar/customerName";
import { orderedMenus, pinnedFirst } from "@/lib/bar/customerCard";
import { recipeText, refsOf } from "@/lib/bar/houseSlot";
import { CUSTOMER_LEAD, barCustomerRowActions } from "@/lib/bar/rowActions";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconEdit, IconPlus } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { Button, SkeletonText } from "@/lib/shared/page";
import { Badge, Empty, LoadError, Modal, ModalCancel, SearchInput, TextBtn, fmt } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";
import type { CardData } from "./CustomerTab";
import { BIG, Group, InfoLine, Stats } from "@/lib/shared/phoneBits";

export function CustomerPhone({ boot, shown, q, onQuery, onNew, onOpen, onEdit, onExport }: {
  boot: BarBoot;
  shown: BarCustomerRow[];
  q: string;
  onQuery: (q: string) => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onExport: () => void;
}) {
  useTopbar();
  return (
    <div>
      <div className="sticky top-(--topbar) z-30 -mx-4 mb-1 border-b border-line-soft bg-page px-4 py-2">
        <SearchInput value={q} onChange={onQuery} placeholder="ค้นชื่อ · ชื่อเล่น · เบอร์ · โน้ต" aria-label="ค้นลูกค้า" />
      </div>
      <div className="flex items-center gap-1 py-1">
        {boot.canWrite && <TextBtn onClick={onNew} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> เพิ่มลูกค้า</TextBtn>}
        <span className="ml-auto text-sm text-muted">{shown.length} คน</span>
      </div>

      {shown.length > 0 && (
        <Group>
          {shown.map((c, i) => {
            const { head, paren } = customerNameParts(c);
            return (
              <ListCard
                key={c.customerId}
                flat
                hint={i === 0}
                title={<>{head}{paren && <span className="font-normal text-muted"> ({paren})</span>} {c.taxId && <Badge tone="neutral">มีเลขภาษี</Badge>}</>}
                menuTitle={head}
                sub={c.note && <span className="text-warn">⚠ {c.note}</span>}
                meta={c.phone || undefined}
                onOpen={() => onOpen(c.customerId)}
                openLabel={`ดูลูกค้า ${head}`}
                actions={barCustomerRowActions(boot.canWrite).map((a) => ({ ...a, icon: <IconEdit size={16} />, onClick: () => onEdit(c.customerId) }))}
                lead={boot.canWrite ? CUSTOMER_LEAD : undefined}
              />
            );
          })}
        </Group>
      )}
      {shown.length === 0 && <Empty>{boot.customers.length === 0 ? "— ยังไม่มีลูกค้า —" : "— ไม่พบลูกค้า —"}</Empty>}

      {boot.canConfig && (
        <div className="mt-4 border-t border-line pt-3">
          <Button className="min-h-[48px] w-full" onClick={onExport}>ดาวน์โหลด Excel (รายชื่อที่ยินยอม)</Button>
          <p className="mt-2 text-xs text-muted">
            ไฟล์มีเฉพาะคนที่ติ๊กยินยอมให้โรงกลั่นติดต่อ · ระบบไม่ส่งข้อมูลลูกค้าข้ามกิจการให้เอง
          </p>
        </div>
      )}
    </div>
  );
}

export function CustomerSheet({ boot, customer, card, err, busy, moreBusy, onRetry, onMore, onFav, onEdit, onClose }: {
  boot: BarBoot;
  customer: BarCustomerRow;
  /** null = ยังโหลดไม่เสร็จ (หรือโหลดไม่ได้ — ดู `err`) */
  card: CardData | null;
  err: string;
  busy: boolean;
  moreBusy: boolean;
  onRetry: () => void;
  onMore: () => void;
  onFav: (menuId: string, on: boolean) => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const df = useDateFmt();
  const { head, paren } = customerNameParts(customer);
  const favs = new Set(card?.favMenuIds ?? []);
  const ordered = card ? pinnedFirst(orderedMenus(card.lines, card.sales), favs) : [];
  return (
    <Modal
      title={<>{head}{paren && <span className="font-normal text-muted"> ({paren})</span>}</>}
      onClose={onClose}
      footer={boot.canWrite
        ? <Button className={BIG} onClick={onEdit}><IconEdit size={18} /> แก้ข้อมูลลูกค้า</Button>
        : <ModalCancel onClick={onClose}>ปิด</ModalCancel>}
    >
      {customer.note && <p className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">⚠ {customer.note}</p>}
      {err && <><LoadError err onRetry={onRetry} what="ประวัติของลูกค้า" /><p className="mb-3 text-sm text-muted">{err}</p></>}
      {!card && !err && <SkeletonText lines={5} what="ข้อมูลลูกค้า" />}
      {card && (
        <>
          <Stats items={[
            { label: "มา", value: `${card.visits} ครั้ง` },
            { label: "ยอดสะสม", value: fmt(card.spend) },
            { label: "ล่าสุด", value: card.sales[0]?.business_date ? df.date(card.sales[0].business_date) : "—" },
          ]} />
          {customer.phone && (
            <div className="mt-3">
              <InfoLine label="โทร">
                <a href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand underline">{customer.phone}</a>
              </InfoLine>
            </div>
          )}
          <h4 className="mt-3 text-sm font-semibold text-ink">
            เคยสั่ง{card.hasMore && <span className="font-normal text-muted"> (จาก {card.sales.length} บิลล่าสุด)</span>}
          </h4>
          {ordered.length === 0 && <Empty>— ยังไม่เคยสั่งอะไร —</Empty>}
          <ul>
            {ordered.map((o) => {
              const menu = o.menuId ? boot.menus.find((m) => m.menuId === o.menuId) : undefined;
              const on = o.menuId !== null && favs.has(o.menuId);
              return (
                <li key={o.key} className="flex items-start gap-1 border-t border-line-soft py-2 first:border-t-0">
                  <div className="min-w-0 flex-1 pt-1">
                    <p className="break-words font-medium text-ink">{o.name}</p>
                    <p className="text-sm text-muted">{o.qty} แก้ว{o.last && ` · ล่าสุด ${df.date(o.last)}`}</p>
                    {menu && (
                      <p className="mt-0.5 break-words text-sm text-muted">
                        {[
                          menu.recipe.length > 0 ? recipeText(menu.recipe, boot.items, refsOf(boot)) : "ยังไม่มีสูตร",
                          menu.glass && `แก้ว ${menu.glass}`,
                          menu.method,
                        ].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                  {o.menuId && boot.canWrite && (
                    <TextBtn tone="inherit" aria-pressed={on} aria-label={`${on ? "เลิกปักหมุด" : "ปักหมุด"} ${o.name}`} disabled={busy}
                      onClick={() => onFav(o.menuId as string, !on)} className={`shrink-0 px-2 text-2xl leading-none ${on ? "text-warn" : "text-muted"}`}>
                      {on ? "★" : "☆"}
                    </TextBtn>
                  )}
                </li>
              );
            })}
          </ul>
          <LoadMore shown={card.sales.length} total={card.visits} hasMore={card.hasMore} step={LIST_STEP.barCustomerSales} onMore={onMore} pending={moreBusy} unit="บิล" />
        </>
      )}
    </Modal>
  );
}

"use client";

import { useState } from "react";
import type { BarBoot, BarCustomerRow } from "../data";
import { TextBtn, Card, Badge, Empty, fmt, useSaver, useConfirm, SearchInput } from "@/lib/shared/ui";
import {
  saveCustomerAction, deleteCustomerAction, toggleFavAction,
  customerCardAction, exportConsentedAction,
} from "../actions";
import { CustomerModal } from "./CustomerModal";
import { customerNameParts } from "@/lib/bar/customerName";
import { recipeText, refsOf } from "@/lib/bar/houseSlot";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { downloadXlsx } from "@/lib/shared/tableExport";
import { consentFileName, consentTable } from "@/lib/bar/consentExport";
import { SkeletonText, Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { IconEdit } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { barCustomerRowActions } from "@/lib/bar/rowActions";

type CardData = {
  favMenuIds: string[];
  sales: { sale_no: string; business_date: string | null; grand_total: number }[];
  lines: { sale_no: string; menu_id: string | null; menu_name: string; qty: number; voided_at: string | null }[];
  /** D202 — นับจากทุกบิล (ไม่ใช่แค่บิลที่โหลดมา) */
  visits: number;
  spend: number;
  hasMore: boolean;
};

/**
 * ทะเบียนลูกค้าบาร์ (D96)
 *
 * 🚨 **แยกจาก `contacts` โดยตั้งใจ** — `contacts` เป็นคู่ค้า B2B ที่ใช้ร่วมกันทั้ง tenant
 *    (PK ไม่มี entity_id · ไม่มีโค้ดฝั่งอ่านกรอง entity เลยสักจุด — ตรวจแล้ว 2026-09-10)
 *    เอามาใช้ = พนักงานบาร์เห็นทะเบียนลูกค้าค้าส่งทั้งหมดพร้อมเลขภาษี/เครดิตเทอม
 *
 * ⚠️ **PDPA**: เก็บเบอร์โทร = ข้อมูลส่วนบุคคล → ต้องลบได้จริง และความยินยอมต้องถอนได้
 */
export function CustomerTab({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const data = boot;
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<string | null | "new">(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [card, setCard] = useState<CardData | null>(null);

  const canWrite = data.canWrite;
  const phone = usePhone();

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return false;
      }
      await onReload();
      setMsg({ ok: true, text: okText });
      return true;
    } finally {
      setBusy(false);
    }
  }

  // D202 — การ์ดลูกค้าโหลดบิลทีละ 50 + ปุ่มโหลดเพิ่ม · โหลดซ้ำหลังปักหมุด = คงจำนวนเดิม (เดิมเรียก openCard ซ้ำ = การ์ดปิดเอง)
  const [cardLimit, setCardLimit] = useState<number>(LIST_STEP.barCustomerSales);
  const [cardBusy, setCardBusy] = useState(false);
  async function loadCard(id: string, lim: number) {
    setCardBusy(true);
    try {
      const r = await customerCardAction(entityId, id, lim);
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "โหลดการ์ดลูกค้าไม่สำเร็จ" });
        return;
      }
      setCardLimit(lim);
      setCard(r.data as CardData);
    } finally {
      setCardBusy(false);
    }
  }
  async function openCard(id: string) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    setCard(null);
    await loadCard(id, LIST_STEP.barCustomerSales);
  }

  const shown = data.customers.filter((c) => {
    const t = q.trim().toLowerCase();
    if (!t) return true;
    return [c.name, c.nickname, c.phone, c.note].some((f) => (f ?? "").toLowerCase().includes(t));
  });

  async function exportConsented() {
    const r = await exportConsentedAction(entityId);
    if (!r.ok) {
      setMsg({ ok: false, text: r.error ?? "ส่งออกไม่สำเร็จ" });
      return;
    }
    const rows = r.data as Record<string, unknown>[];
    if (!rows.length) {
      setMsg({ ok: false, text: "ยังไม่มีลูกค้าที่ยินยอมให้โรงกลั่นติดต่อ" });
      return;
    }
    // D219 เฟส 4 — Excel ผ่านตัวช่วยกลาง (เดิม CSV ทำมือ: เบอร์โทรหายเลข 0 เมื่อเปิดใน Excel ·
    //   revokeObjectURL ทันทีหลัง click ทำให้บางเบราว์เซอร์ยกเลิกการดาวน์โหลด)
    try {
      await downloadXlsx(consentTable(rows), consentFileName(bangkokDateISO()), { sheetName: "ลูกค้าที่ยินยอม" });
      setMsg({ ok: true, text: `ดาวน์โหลด Excel แล้ว ${rows.length} รายชื่อ` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "สร้างไฟล์ Excel ไม่สำเร็จ" });
    }
  }

  if (!data.entityId) return null;

  return (
    <div className="space-y-4">
      {confirmNode}

      <Card title="ลูกค้าบาร์">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="ค้นชื่อ · ชื่อเล่น · เบอร์ · โน้ต" className="max-w-xs" />
          {canWrite && (
            <Button tone="primary" type="button" onClick={() => setEdit("new")}>
              ＋ เพิ่มลูกค้า
            </Button>
          )}
          {data.canConfig && (
            <Button tone="secondary" type="button" onClick={exportConsented} className="ml-auto">
              ดาวน์โหลด Excel (รายชื่อที่ยินยอม)
            </Button>
          )}
        </div>

        {/* ★ อธิบายตรง ๆ ว่าการส่งออกคืออะไร — เป็นการส่งมอบที่มองเห็นได้ ไม่ใช่ท่อลับ */}
        {data.canConfig && (
          <p className="mb-3 text-xs text-faint">
            ไฟล์ที่ส่งออกมี <b>เฉพาะคนที่ติ๊กยินยอม</b> ให้โรงกลั่นติดต่อ ·
            คนที่ไม่ได้ติ๊กจะไม่อยู่ในไฟล์ และระบบไม่ส่งข้อมูลลูกค้าข้ามกิจการให้เอง
          </p>
        )}

        {shown.length === 0 && <Empty>— ยังไม่มีลูกค้า —</Empty>}

        <div className="space-y-2">
          {phone && shown.map((c, i) => (
            <ListCard
              key={c.customerId}
              hint={i === 0}
              title={<>{customerNameParts(c).head}{customerNameParts(c).paren && <span className="font-normal text-muted"> ({customerNameParts(c).paren})</span>}</>}
              sub={c.note && <span className="text-warn">⚠ {c.note}</span>}
              meta={c.taxId ? <Badge tone="neutral">มีเลขภาษี</Badge> : undefined}
              onOpen={() => void openCard(c.customerId)}
              openLabel={`${openId === c.customerId ? "ปิด" : "เปิด"}การ์ดลูกค้า ${customerNameParts(c).head}`}
              actions={barCustomerRowActions(canWrite).map((a) => ({ ...a, icon: <IconEdit size={16} />, onClick: () => setEdit(c.customerId) }))}
              below={openId === c.customerId && (
                <div className="border-t border-line-soft px-3 pb-3">
                  <CustomerCard boot={data} customer={c} card={card} busy={busy} onRun={run} onReload={() => loadCard(c.customerId, cardLimit)}
                    onMore={() => loadCard(c.customerId, cardLimit + LIST_STEP.barCustomerSales)} moreBusy={cardBusy} />
                </div>
              )}
            />
          ))}
          {!phone && shown.map((c) => (
            <div key={c.customerId} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                {/* ★ ลำดับเดียวกับทุกหน้าจอ: ชื่อเล่นเป็นตัวเด่น ชื่อจริงอยู่ในวงเล็บ
                    (เดิมที่นี่กลับด้านกับดร็อปดาวน์ในแท็บขาย — ลูกค้าคนเดียวมีชื่อ 2 แบบ) */}
                <TextBtn tone="inherit" type="button" onClick={() => openCard(c.customerId)} className="text-left">
                  <span className="font-medium text-ink">{customerNameParts(c).head}</span>
                  {customerNameParts(c).paren && (
                    <span className="ml-1 text-sm text-muted">({customerNameParts(c).paren})</span>
                  )}
                </TextBtn>
                {c.note && <span className="text-xs text-warn">⚠ {c.note}</span>}
                {c.taxId && <Badge tone="neutral">มีเลขภาษี</Badge>}
                <span className="ml-auto flex gap-2 text-xs">
                  <TextBtn tone="inherit" type="button" onClick={() => openCard(c.customerId)} className="text-muted underline">
                    {openId === c.customerId ? "ปิดการ์ด" : "เปิดการ์ด"}
                  </TextBtn>
                  {barCustomerRowActions(canWrite).map((a) => (
                    <TextBtn key={a.key} tone="inherit" type="button" onClick={() => setEdit(c.customerId)} className="text-muted underline">
                      {a.label}
                    </TextBtn>
                  ))}
                </span>
              </div>

              {openId === c.customerId && (
                <CustomerCard boot={data} customer={c} card={card} busy={busy} onRun={run} onReload={() => loadCard(c.customerId, cardLimit)}
                  onMore={() => loadCard(c.customerId, cardLimit + LIST_STEP.barCustomerSales)} moreBusy={cardBusy} />
              )}
            </div>
          ))}
        </div>
      </Card>

      {edit && (
        <CustomerModal
          boot={data}
          customerId={edit === "new" ? null : edit}
          busy={busy}
          onClose={() => setEdit(null)}
          onSave={async (input) => {
            if (await run(() => saveCustomerAction(entityId, input), "บันทึกลูกค้าแล้ว")) setEdit(null);
          }}
          onDelete={async (id) => {
            const ok = await ask({
              title: "ลบลูกค้ารายนี้?",
              detail: "ข้อมูลส่วนตัวจะถูกลบจริง · บิลเก่ายังอยู่แต่จะไม่ผูกกับใคร",
              confirmText: "ลบลูกค้า",
              danger: true,
            });
            if (!ok) return;
            if (await run(() => deleteCustomerAction(entityId, id), "ลบลูกค้าแล้ว")) setEdit(null);
          }}
        />
      )}
    </div>
  );
}

/** การ์ดลูกค้า — 🎯 โจทย์ตั้งต้น: "เผื่อลูกค้ามาสั่งซ้ำจะได้เปิดดูสูตรได้ ให้จำเองคงไม่หมด" */
function CustomerCard({
  boot, customer, card, busy, onRun, onReload, onMore, moreBusy,
}: {
  boot: BarBoot;
  customer: BarCustomerRow;
  card: CardData | null;
  busy: boolean;
  onRun: (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) => Promise<boolean>;
  onReload: () => void;
  onMore: () => void;
  moreBusy: boolean;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  if (!card) return <div className="mt-3"><SkeletonText lines={4} what="ข้อมูลลูกค้า" /></div>;

  const live = card.lines.filter((l) => !l.voided_at);
  const byMenu = new Map<string, { name: string; qty: number; last: string | null }>();
  for (const l of live) {
    const key = l.menu_id ?? `name:${l.menu_name}`;
    const sale = card.sales.find((s) => s.sale_no === l.sale_no);
    const cur = byMenu.get(key) ?? { name: l.menu_name, qty: 0, last: null };
    cur.qty += Number(l.qty);
    cur.name = l.menu_name;
    if (!cur.last || (sale?.business_date ?? "") > cur.last) cur.last = sale?.business_date ?? cur.last;
    byMenu.set(key, cur);
  }
  const ordered = [...byMenu.entries()].sort((a, b) => b[1].qty - a[1].qty);
  const favs = new Set(card.favMenuIds);
  // D202 — ยอดสะสมจากทุกบิล (server) ไม่ใช่รวมเฉพาะบิลที่โหลดมา
  const spend = card.spend;

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-raised p-3">
      <div className="flex flex-wrap gap-4 text-sm">
        <span className="text-muted">
          มา <b className="text-ink">{card.visits}</b> ครั้ง
        </span>
        <span className="text-muted">
          ยอดสะสม <b className="text-ink">{fmt(spend)}</b>
        </span>
        {card.sales[0]?.business_date && (
          <span className="text-muted">
            ล่าสุด <b className="text-ink">{df.date(card.sales[0].business_date)}</b>
          </span>
        )}
        {customer.phone && <span className="text-muted">โทร {customer.phone}</span>}
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-ink">
          เคยสั่ง{card.hasMore && <span className="font-normal text-faint"> (จาก {card.sales.length} บิลล่าสุด)</span>}
        </div>
        {ordered.length === 0 && <Empty>— ยังไม่เคยสั่งอะไร —</Empty>}
        {ordered.map(([key, v]) => {
          const menuId = key.startsWith("name:") ? null : key;
          const menu = menuId ? boot.menus.find((m) => m.menuId === menuId) : null;
          return (
            <div key={key} className="flex flex-wrap items-center gap-2 py-1 text-sm">
              <span className="text-ink">{v.name}</span>
              <span className="text-xs text-muted">
                {v.qty} แก้ว{v.last ? ` · ล่าสุด ${df.date(v.last)}` : ""}
              </span>
              {menuId && (
                <TextBtn tone="inherit"
                  type="button"
                  disabled={busy || !boot.canWrite}
                  onClick={async () => {
                    await onRun(
                      () => toggleFavAction(entityId, { customerId: customer.customerId, menuId, on: !favs.has(menuId) }),
                      favs.has(menuId) ? "ถอนหมุดแล้ว" : "ปักหมุดแล้ว",
                    );
                    onReload();
                  }}
                  className="text-xs text-muted underline disabled:opacity-50"
                >
                  {favs.has(menuId) ? "★ เลิกปักหมุด" : "☆ ปักหมุด"}
                </TextBtn>
              )}
              {/* 🎯 สูตรของแก้วที่เคยสั่ง — เปิดดูได้ทันที ไม่ต้องจำ */}
              {menu && (
                <span className="text-xs text-faint">
                  {menu.recipe.length > 0
                    ? recipeText(menu.recipe, boot.items, refsOf(boot))
                    : "ยังไม่มีสูตร"}
                  {menu.glass ? ` · แก้ว ${menu.glass}` : ""}
                  {menu.method ? ` · ${menu.method}` : ""}
                </span>
              )}
            </div>
          );
        })}
        <LoadMore shown={card.sales.length} total={card.visits} hasMore={card.hasMore} step={LIST_STEP.barCustomerSales} onMore={onMore} pending={moreBusy} unit="บิล" />
      </div>
    </div>
  );
}

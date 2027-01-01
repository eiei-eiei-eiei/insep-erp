"use client";

/**
 * แดชบอร์ดบาร์ บนมือถือ (D249 · รอบ 4)
 *
 * · บนสุด = ของที่ต้องทำ (วันค้างลงบัญชี) → ช่วงเวลา → ยอดขายตัวใหญ่ → รายวัน
 * · แตะวัน = ยอดแยกวิธีรับเงิน + ลงบัญชี/ถอน · ปัดซ้าย = ปุ่มเดียวกัน
 * · 🚨 ไม่มีปัดขวา: ปุ่มของวันเขียนบัญชีจริงทั้งคู่ ไม่ใช่แค่เปิดฟอร์ม
 * ตัวเลข/ปุ่ม/ประโยคตัดสินใน `DashboardTab` + lib — ไฟล์นี้แค่วาง
 */
import { useState } from "react";
import type { BarBoot } from "../data";
import { TOP_SORT_LABEL, type DayState, type TopSort } from "@/lib/bar/dashDays";
import type { byChannel, Summary, topMenus } from "@/lib/bar/dashboard";
import { accountForMethod } from "@/lib/bar/payMethods";
import { unpostedText, unpostedTotal } from "@/lib/bar/posting";
import { weekdayShort } from "@/lib/shared/dateFormat";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconLedger, IconRefresh } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonTable } from "@/lib/shared/page";
import { PeriodPicker, type usePeriod } from "@/lib/shared/periodPicker";
import { Badge, Empty, LoadError, Modal, ModalCancel, SegmentedToggle, TextBtn, fmt } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";
import type { DayView } from "./DashboardTab";
import { BIG, Group, InfoLine, Row, Stats } from "@/lib/shared/phoneBits";

const STATE: Record<DayState, { tone: "ok" | "warn" | "brand"; label: string }> = {
  posted: { tone: "ok", label: "ลงบัญชีแล้ว" },
  unposted: { tone: "warn", label: "ยังไม่ลงบัญชี" },
  selling: { tone: "brand", label: "วันขายปัจจุบัน" },
};
const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
/** ลูกค้าที่หายไป — ร้านที่เปิดนานมีเป็นร้อยคน แสดงชุดแรกก่อน */
const LAPSED_FIRST = 5;

function Delta({ v }: { v: number | null }) {
  if (v === null) return null;
  return (
    <span className={`tnum text-sm ${v > 0 ? "text-ok" : v < 0 ? "text-crit" : "text-muted"}`}>
      {v > 0 ? "▲" : v < 0 ? "▼" : "•"} {Math.abs(v)}%
    </span>
  );
}

export function DashPhone({
  boot, busy, saving, period, ready, loadErr, onRetry, canPost, onPostAll, openBills, sum, delta, notes, days, channels, tops, topSort, onTopSort, lapsed,
}: {
  boot: BarBoot;
  busy: boolean;
  /** กำลังลง/ถอน (เขียนจริง) — แค่โหลดยอดใหม่ไม่ต้องกันปิดแผ่น */
  saving: boolean;
  period: ReturnType<typeof usePeriod>;
  /** ตัวเลขที่ถืออยู่เป็นของช่วงที่เลือกแล้วหรือยัง */
  ready: boolean;
  loadErr: string;
  onRetry: () => void;
  canPost: boolean;
  onPostAll: () => void;
  openBills: number;
  sum: Summary;
  delta: { revenue: number | null; profit: number | null; bills: number | null };
  notes: { compare: string; lab: string; cn: string | null; filedErr: string | null };
  days: DayView[];
  channels: ReturnType<typeof byChannel>;
  tops: ReturnType<typeof topMenus>;
  topSort: TopSort;
  onTopSort: (k: TopSort) => void;
  lapsed: { id: string; name: string; last: string | null }[];
}) {
  useTopbar();
  const df = useDateFmt();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [allLapsed, setAllLapsed] = useState(false);
  const day = days.find((d) => d.date === openDay);
  const noAccount = !canPost && <p className="mt-1 text-sm">ยังลงบัญชีไม่ได้ — ตั้ง <b>บัญชีที่รายได้บาร์เข้า</b> ที่หน้า <b>ตั้งค่าบาร์</b> ก่อน</p>;

  return (
    <div>
      {boot.unposted.length > 0 && (
        <div className="mb-2 rounded-xl bg-warn-bg p-3 text-sm text-warn">
          <p><b>{unpostedText(boot.unposted, df.day)}</b> · รวม {fmt(unpostedTotal(boot.unposted))} บาท</p>
          <Button tone="primary" className="mt-2 min-h-[48px] w-full" disabled={busy || !canPost} onClick={onPostAll}>ลงบัญชีทั้งหมด</Button>
          {noAccount}
        </div>
      )}

      <div className="sticky top-(--topbar) z-30 -mx-4 mb-2 border-b border-line-soft bg-page px-4 py-2">
        <PeriodPicker strip value={period.value} onChange={period.setValue} today={period.today} withDay clampToToday dateLabel="วันขาย" />
      </div>
      {openBills > 0 && <p className="mb-2 px-1 text-sm text-warn">มีบิลที่ยังเปิดอยู่ <b>{openBills} ใบ</b> — ยังไม่นับเป็นยอดขาย</p>}

      {!ready && (period.error
        ? <Empty>— แก้ช่วงเวลาก่อน —</Empty>
        : loadErr
          ? <><LoadError err onRetry={onRetry} what="ยอด" /><p className="text-sm text-muted">{loadErr}</p></>
          : <SkeletonTable rows={5} cols={3} what="ยอด" />)}

      {ready && (
        <>
          <section className="mb-3 rounded-xl border border-line bg-card p-4">
            <p className="text-sm text-muted">ยอดขาย</p>
            <p className="tnum flex flex-wrap items-baseline gap-x-3 text-3xl font-bold text-ink">{fmt(sum.revenue)} <Delta v={delta.revenue} /></p>
            <div className="mt-3">
              <Stats items={[
                { label: "กำไรขั้นต้น", value: fmt(sum.profit), tone: sum.profit >= 0 ? "ok" : "crit", note: <Delta v={delta.profit} /> },
                { label: "อัตรากำไร", value: pct(sum.marginPct) },
                { label: "จำนวนบิล", value: String(sum.bills), note: <Delta v={delta.bills} /> },
              ]} />
            </div>
            <p className="mt-3 text-sm text-muted">ต้นทุน {fmt(sum.cost)} · เฉลี่ยต่อบิล {sum.avgPerBill === null ? "—" : fmt(sum.avgPerBill)}</p>
            <p className="text-sm text-muted">{notes.compare}</p>
            {notes.lab && <p className="mt-1 text-sm text-muted">{notes.lab}</p>}
            {notes.cn && <p className="mt-1 text-sm text-warn">{notes.cn}</p>}
          </section>

          {notes.filedErr && (
            <p className="mb-2 px-1 text-sm text-warn">อ่านสถานะการยื่น ภพ.30 ไม่สำเร็จ ({notes.filedErr}) — ถ้าเดือนนั้นยื่นแล้ว ระบบจะไม่ให้ถอน</p>
          )}
          {days.length === 0 ? <Empty>— ยังไม่มีบิลที่ปิดแล้วในช่วงนี้ —</Empty> : (
            <Group label="รายวัน · แตะดูแยกวิธีรับเงิน">
              {days.map((d, i) => (
                <ListCard
                  key={d.date}
                  flat
                  hint={i === 0}
                  title={`${weekdayShort(d.date)} ${df.day(d.date)}`}
                  menuTitle={`วันขาย ${df.date(d.date)}`}
                  amount={fmt(d.revenue)}
                  sub={<>{d.bills} บิล · กำไร <span className={d.profit < 0 ? "text-crit" : undefined}>{fmt(d.profit)}</span></>}
                  meta={<Badge tone={STATE[d.state].tone}>{STATE[d.state].label}</Badge>}
                  onOpen={() => setOpenDay(d.date)}
                  openLabel={`ดูวันขาย ${df.date(d.date)}`}
                  actions={[{ ...d.action, disabled: busy, icon: d.action.key === "post" ? <IconLedger size={18} /> : <IconRefresh size={18} /> }]}
                />
              ))}
            </Group>
          )}

          <Group label="ตามช่องทาง / งาน">
            {channels.length === 0 && <Empty>— ยังไม่มียอดในช่วงนี้ —</Empty>}
            {channels.map((c) => (
              <Row key={c.channel} title={c.channel} amount={fmt(c.revenue)}
                sub={<>{c.bills} บิล · ต้นทุน {fmt(c.cost)} · กำไร <span className={c.profit < 0 ? "text-crit" : undefined}>{fmt(c.profit)}</span> ({pct(c.marginPct)})</>} />
            ))}
          </Group>

          <Group label="เมนูขายดี (10 อันดับ)">
            <div className="py-2">
              <SegmentedToggle label="เรียงตาม" options={(Object.keys(TOP_SORT_LABEL) as TopSort[]).map((k) => ({ value: k, label: TOP_SORT_LABEL[k] }))} value={topSort} onChange={onTopSort} />
            </div>
            {tops.length === 0 && <Empty>— ยังไม่มียอด —</Empty>}
            {tops.map((t, i) => (
              <Row key={t.menuId ?? t.menuName} title={<><span className="tnum text-muted">{i + 1}.</span> {t.menuName}</>} amount={fmt(t.revenue)} sub={`ขายได้ ${t.qty} · กำไร ${fmt(t.profit)}`} />
            ))}
          </Group>

          {lapsed.length > 0 && (
            <Group label={`ลูกค้าที่ไม่ได้มาเกิน 90 วัน · ${lapsed.length} คน`}>
              {(allLapsed ? lapsed : lapsed.slice(0, LAPSED_FIRST)).map((c) => (
                <Row key={c.id} title={c.name} sub={c.last ? `มาล่าสุด ${df.date(c.last)}` : undefined} />
              ))}
              {!allLapsed && lapsed.length > LAPSED_FIRST && (
                <TextBtn onClick={() => setAllLapsed(true)} className="w-full border-t border-line-soft text-sm">ดูทั้งหมด {lapsed.length} คน</TextBtn>
              )}
            </Group>
          )}
        </>
      )}

      {day && <DaySheet boot={boot} day={day} busy={busy} saving={saving} canPost={canPost} onClose={() => setOpenDay(null)} />}
    </div>
  );
}

function DaySheet({ boot, day: d, busy, saving, canPost, onClose }: { boot: BarBoot; day: DayView; busy: boolean; saving: boolean; canPost: boolean; onClose: () => void }) {
  const df = useDateFmt();
  const { action } = d;
  const { revenueAccount, cashAccount } = boot.settings;
  return (
    <Modal
      title={`${weekdayShort(d.date)} ${df.date(d.date)}`}
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
          <Button tone={action.key === "post" ? "primary" : "danger"} className={BIG} disabled={busy || Boolean(action.reason)} onClick={action.onClick}>
            {action.key === "post" ? "ลงบัญชีวันนี้" : "ถอนการลงบัญชี"}
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <p className="tnum min-w-0 flex-1 text-3xl font-bold text-ink">{fmt(d.revenue)}</p>
        <Badge tone={STATE[d.state].tone}>{STATE[d.state].label}</Badge>
      </div>
      <div className="mt-3">
        <Stats items={[
          { label: "บิล", value: String(d.bills) },
          { label: "กำไร", value: fmt(d.profit), tone: d.profit >= 0 ? "ok" : "crit" },
          { label: "อัตรากำไร", value: pct(d.marginPct) },
        ]} />
      </div>
      <h4 className="mt-4 text-sm font-semibold text-ink">แยกวิธีรับเงิน</h4>
      {d.methods.map((m) => (
        <Row key={m.method} title={m.method} amount={fmt(m.revenue)}
          sub={`${m.bills} บิล${canPost ? ` · เข้าบัญชี ${accountForMethod(m.method, revenueAccount, cashAccount)}` : ""}`} />
      ))}
      {d.taxText && <p className="mt-2 text-sm text-brand">{d.taxText}</p>}
      {d.cnText && <p className="mt-2 text-sm text-warn">{d.cnText}</p>}
      {d.txIds.length > 0 && <div className="mt-2"><InfoLine label="บิลบัญชี">{d.txIds.join(" · ")}</InfoLine></div>}
      <p className="mt-3 rounded-lg bg-raised px-3 py-2 text-sm text-muted">
        {d.state === "posted"
          ? "ลงบัญชีแล้ว — แก้/ยกเลิก/ปิดบิลเข้าวันนี้ไม่ได้จนกว่าจะถอน"
          : "ลงบัญชี = 1 บิลรายรับต่อ 1 วิธีรับเงิน · ลงแล้วแก้/ยกเลิก/ปิดบิลเข้าวันนี้ไม่ได้จนกว่าจะถอน"}
      </p>
      {action.reason && <p className="mt-2 text-sm text-warn">{action.reason}</p>}
    </Modal>
  );
}

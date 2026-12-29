"use client";

import { useEffect, useState } from "react";
import { useReloadWhenShown } from "./useReloadWhenShown";
import type { BarBoot } from "../data";
import {
  summarize, byChannel, topMenus, inRange, lapsedCustomers,
  type SaleRow, type SaleItemRow, type Summary,
} from "@/lib/bar/dashboard";
import {
  dailyRows, comparisonRange, changePct, sortTopMenus, postConfirmText,
  TOP_SORT_LABEL, type TopSort, type DayRow,
} from "@/lib/bar/dashDays";
import { businessDate } from "@/lib/bar/businessDate";
import { TextBtn, Card, Badge, Empty, LoadError, fmt, useSaver, useConfirm } from "@/lib/shared/ui";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { dashboardAction, postDayAction, unpostDayAction, vatFiledMonthsAction } from "../actions";
import { unpostBlockReason, unpostConfirmDetail, postDayConfirmDetail, postAllFiledWarn } from "@/lib/bar/creditNote";
import { taxFullCountByDay, taxFullDayText } from "@/lib/bar/taxInvoice";
import { cnByDay, cnDayText, cnPeriodText, cnNosByRefDay, cnUnpostLockText, type CnDashRow, type CnRefRow } from "@/lib/bar/creditNote";
import { labSummary, labDashboardText, labCategories, type LabUse } from "@/lib/bar/lab";
import { unpostedText, unpostedTotal } from "@/lib/bar/posting";
import { CASH_METHOD, accountForMethod } from "@/lib/bar/payMethods";
import { customerLabel } from "@/lib/bar/customerName";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { weekdayShort } from "@/lib/shared/dateFormat";
import { Button, SkeletonTable } from "@/lib/shared/page";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { barDayActions, type BarDayActionKey } from "@/lib/bar/rowActions";
import type { RowAction } from "@/lib/shared/rowAction";
import { usePhone } from "@/lib/shared/usePhone";
import { DashPhone } from "./DashPhone";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

/** วันขายหนึ่งแถว + ทุกอย่างที่ต้องบอกของวันนั้น (จอคอม + มือถือใช้ชุดเดียวกัน) */
export type DayView = DayRow & {
  action: RowAction<BarDayActionKey> & { onClick: () => void };
  txIds: string[];
  taxText: string | null;
  cnText: string | null;
};

type PostRow = { post_date: string; status: string; tx_ids: string[]; totals: Record<string, unknown>; posted_at: string };
type CustRow = { customer_id: string; name: string; last_seen: string | null; visits: number; spend_total: number };

const toSale = (s: Record<string, unknown>): SaleRow => ({
  saleNo: s.sale_no as string,
  status: s.status as SaleRow["status"],
  businessDate: (s.business_date as string) ?? null,
  channel: (s.channel as string) ?? "บาร์",
  method: (s.method as string) ?? null,
  grandTotal: Number(s.grand_total),
  costTotal: Number(s.cost_total),
});

/**
 * แดชบอร์ดบาร์ + ลงบัญชีรายวัน (D96 · รื้อหน้าตาใน D115)
 *
 * 🚨 **อ่านค่าที่แช่ไว้ในบิลเท่านั้น ห้ามคำนวณต้นทุนใหม่** (กติกา D75)
 * 🚨 แท็บนี้อยู่หลัง `bar.config` — พนักงานบาร์ไม่เห็นต้นทุน/กำไร
 *
 * D115 — ผู้ใช้งงกับการ์ดลงบัญชีเดิม (เลือกวันในช่องแยก แต่ยอดแยกวิธีรับเงินเป็นของทั้งช่วง)
 *   → **ตารางรายวัน**: 1 แถวต่อ 1 วันขาย ปุ่มลง/ถอนอยู่ติดกับตัวเลขของวันนั้นเอง
 *   → แถบวันค้างย้ายขึ้นบนสุด · ช่วงสำเร็จรูป + โหลดเองเมื่อเปลี่ยนช่วง · เทียบช่วงก่อน
 */
export function DashboardTab({
  boot, onReload, active = true,
}: {
  boot: BarBoot;
  onReload: () => Promise<void>;
  /** แท็บนี้กำลังแสดงอยู่ไหม — ใช้ตัดสินจังหวะโหลดใหม่ (D163) */
  active?: boolean;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);
  // ★ "วันนี้" = วันขายปัจจุบันตามรอบที่ตั้งไว้ ไม่ใช่วันปฏิทิน (ตีหนึ่งยังเป็นคืนเดิม)
  const today = businessDate(new Date(), boot.settings.window);
  // ค่าเริ่มต้น "เดือนนี้" (ผู้ใช้ขอ 2026-11-25 · เดิม 30 วัน) — วันที่ 1 ของเดือนตามวันขาย ถึงวันนี้
  // ★ D201 — ตัวเลือกช่วงเวลาตัวกลาง + ปุ่ม "วันนี้" ของบาร์ (ข้อ 3ข) · ตัดปลายที่วันนี้ ⇒ ▲▼ เทียบความยาวเท่ากัน (D115)
  const period = usePeriod(today, { clampToToday: true });
  const range = period.range;
  // ▲▼ เทียบช่วงก่อนได้เฉพาะช่วงที่มีทั้งต้นและปลาย ("ทั้งหมด" ไม่มีช่วงก่อน)
  const hasPrev = Boolean(range.from && range.to);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [prevSales, setPrevSales] = useState<SaleRow[]>([]);
  const [items, setItems] = useState<SaleItemRow[]>([]);
  const [posts, setPosts] = useState<PostRow[]>([]);
  // D224 — จำนวนใบกำกับภาษีเต็มรูปต่อวันขาย
  const [taxFull, setTaxFull] = useState<Map<string, number>>(new Map());
  const [cnRows, setCnRows] = useState<CnDashRow[]>([]);
  const [cnRefMap, setCnRefMap] = useState<Map<string, string[]>>(new Map());
  const [customers, setCustomers] = useState<CustRow[]>([]);
  const [openBills, setOpenBills] = useState(0);
  /**
   * D228 ส่วน ค — งวด ภพ.30 ที่ยื่นแล้ว (ปุ่ม "ถอน" เทาพร้อมเหตุผล · ด่านจริงอยู่ใน fn_bar_unpost_day)
   * null = บัญชีผู้ใช้นี้อ่าน tax_filings ไม่ได้ (ไม่มี acct.read) หรืออ่านพลาด — 🚨 ไม่ใช่ "ยังไม่ยื่น" (D89)
   */
  const [filedMonths, setFiledMonths] = useState<string[] | null>(null);
  const [filedErr, setFiledErr] = useState<string | null>(null);
  const [labText, setLabText] = useState("");
  // อ่านยอดไม่ได้ = บอก + ลองใหม่ (เดิมค้างที่โครงร่าง ดูเหมือนยังโหลดอยู่ · D89)
  const [loadErr, setLoadErr] = useState("");
  const [saving, setSaving] = useState(false);
  const phone = usePhone();
  /**
   * ช่วงของข้อมูลที่โหลดมาแล้ว
   * 🪤 ของเดิมคิดตัวเลขจากช่องวันที่สดแต่ข้อมูลเป็นของช่วงเดิมจนกว่าจะกด "ดูยอด"
   *    ⇒ ขยายช่วงแล้วยอดขาดเงียบ ๆ · ผูกข้อมูลกับช่วงของมัน แล้วโชว์ตัวเลขเฉพาะตอนตรงกัน (D81)
   */
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [topSort, setTopSort] = useState<TopSort>("qty");
  // ★ ใส่ kind ด้วย — ช่วงวันที่เดียวกันแต่คนละปุ่ม (เดือนนี้ vs เลือกเอง) เทียบ ▲▼ คนละช่วง
  const kind = period.value.kind;
  const rangeKey = `${kind}|${range.from ?? ""}|${range.to ?? ""}`;
  const ready = loadedKey === rangeKey;

  async function load(r = range) {
    setBusy(true);
    setMsg(null);
    setLoadErr("");
    try {
      const [res, fm] = await Promise.all([
        dashboardAction(entityId, { from: r.from, to: r.to, prev: r.from && r.to ? comparisonRange(kind, r.from, r.to) : undefined }),
        vatFiledMonthsAction(entityId),
      ]);
      if (fm.ok) {
        setFiledMonths((fm.data as { filedMonths: string[] | null }).filedMonths);
        setFiledErr(null);
      } else {
        setFiledMonths(null);
        setFiledErr(fm.error ?? "อ่านไม่สำเร็จ");
      }
      if (!res.ok) {
        setLoadErr(res.error ?? "โหลดข้อมูลไม่สำเร็จ");
        setMsg({ ok: false, text: res.error ?? "โหลดข้อมูลไม่สำเร็จ" });
        return;
      }
      const d = res.data as {
        sales: Record<string, unknown>[];
        prevSales: Record<string, unknown>[];
        lines: Record<string, unknown>[];
        posts: PostRow[];
        taxFull?: { issue_date: string; status: string }[];
        creditNotes?: CnDashRow[];
        cnByRef?: CnRefRow[];
        customers: CustRow[];
        openBills: number;
        labUses: Record<string, unknown>[];
        labCats: Record<string, unknown>[];
      };
      setSales(d.sales.map(toSale));
      setPrevSales((d.prevSales ?? []).map(toSale));
      setItems(
        d.lines.map((l) => ({
          saleNo: l.sale_no as string,
          menuId: (l.menu_id as string) ?? null,
          menuName: l.menu_name as string,
          qty: Number(l.qty),
          amount: Number(l.amount),
          cost: Number(l.cost),
          voidedAt: (l.voided_at as string) ?? null,
        })),
      );
      setPosts(d.posts);
      setTaxFull(taxFullCountByDay(d.taxFull ?? []));
      setCnRows(d.creditNotes ?? []);
      setCnRefMap(cnNosByRefDay(d.cnByRef ?? []));
      setCustomers(d.customers);
      setOpenBills(d.openBills ?? 0);
      setLabText(
        labDashboardText(
          labSummary(
            (d.labUses ?? []).map((u) => ({
              useId: u.use_id as string, usedAt: "", businessDate: u.business_date as string,
              categoryId: u.category_id as string, recipeId: null, roundNo: null, glasses: null,
              eventName: null, note: null, costTotal: Number(u.cost_total), createdBy: null, lines: [],
            }) as LabUse),
            labCategories(
              (d.labCats ?? []).map((c) => ({
                categoryId: c.category_id as string, name: c.name as string, sort: Number(c.sort), isSystem: Boolean(c.is_system),
              })),
            ),
            [],
            r.from ?? "0000-01-01",
            r.to ?? "9999-12-31",
          ),
          fmt,
        ),
      );
      setLoadedKey(`${kind}|${r.from ?? ""}|${r.to ?? ""}`);
    } catch (e) {
      setLoadErr(thrownText(e));
      setMsg({ ok: false, text: thrownText(e) });
    } finally {
      setBusy(false);
    }
  }

  // D163 — ขาย/รับเงินจากแท็บอื่นแล้วกลับมา ต้องเห็นยอดใหม่โดยไม่ต้องรีเฟรชทั้งหน้า
  useReloadWhenShown(active, boot, () => {
    if (!period.error) void load(range);
  });

  // โหลดเองทุกครั้งที่ช่วงเปลี่ยน (เลิกใช้ปุ่ม "ดูยอด")
  useEffect(() => {
    if (!period.error) void load(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    setBusy(true);
    setSaving(true);
    setMsg(null);
    try {
      const r = await fn().finally(() => setSaving(false));
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ทำรายการไม่สำเร็จ" });
        return;
      }
      await Promise.all([load(), onReload()]);
      setMsg({ ok: true, text: okText });
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
    } finally {
      setBusy(false);
    }
  }

  /**
   * ลงบัญชีย้อนหลังทุกวันที่ค้าง
   * 🚨 **ยิงทีละวัน ไม่รวบเป็นคำสั่งเดียว** — วันหนึ่งล้มต้องไม่ทำให้วันอื่นล้มตาม
   */
  async function postAll() {
    // D231 — วันในเดือนที่ยื่น ภพ.30 แล้ว (หรืออ่านสถานะไม่ได้) = ถามครั้งเดียวพร้อมลิสต์วัน (เตือน ไม่บล็อก)
    const warn = postAllFiledWarn(boot.unposted.map((d) => d.date), filedMonths, df.month, df.date);
    if (warn) {
      const ok = await ask({ title: `ลงบัญชีย้อนหลัง ${boot.unposted.length} วัน?`, detail: `⚠️ ${warn}`, confirmText: "ลงบัญชี" });
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    const failed: string[] = [];
    let done = 0;
    try {
      for (const d of boot.unposted) {
        const r = await postDayAction(entityId, d.date);
        if (r.ok) done += 1;
        else failed.push(`${df.date(d.date)} (${r.error ?? "ไม่สำเร็จ"})`);
      }
      await Promise.all([load(), onReload()]);
      // 🚨 สำเร็จบางส่วน ≠ สำเร็จ (บทเรียน D79/D86)
      if (failed.length === 0) setMsg({ ok: true, text: `ลงบัญชีแล้ว ${done} วัน` });
      else setMsg({ ok: false, text: `ลงบัญชีสำเร็จ ${done} วัน · ไม่สำเร็จ: ${failed.join(" · ")}` });
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
    } finally {
      setBusy(false);
    }
  }

  async function postDay(day: DayRow) {
    // D231 — เดือนที่ยื่น ภพ.30 แล้ว = ถามเสมอ (แม้ไม่มีบิลเปิด) · เตือน ไม่บล็อก
    const open = postConfirmText(day.state, openBills);
    const warn = postDayConfirmDetail(open, day.date, filedMonths, df.month);
    if (warn) {
      const title = open ? `ลงบัญชีวันขาย ${df.date(day.date)} ตอนนี้เลย?` : `ลงบัญชีวันขาย ${df.date(day.date)}?`;
      const ok = await ask({ title, detail: warn, confirmText: "ลงบัญชี" });
      if (!ok) return;
    }
    void run(() => postDayAction(entityId, day.date), `ลงบัญชีวันที่ ${df.date(day.date)} แล้ว`);
  }

  async function unpostDay(date: string) {
    const ok = await ask({
      title: `ถอนการลงบัญชีของวัน ${df.date(date)}?`,
      // D228 Q3 — เดือนก่อน/อ่านสถานะการยื่นไม่ได้ = เตือนในกล่อง (ไม่บล็อก)
      detail: unpostConfirmDetail(date, today, filedMonths),
      confirmText: "ถอนการลงบัญชี",
      danger: true,
    });
    if (ok) void run(() => unpostDayAction(entityId, date), `ถอนการลงบัญชีวันที่ ${df.date(date)} แล้ว`);
  }

  const ranged = inRange(sales, range.from ?? "0000-01-01", range.to ?? "9999-12-31");
  const s = summarize(ranged);
  const p = summarize(prevSales);
  const delta = (cur: number, prev: number) => (hasPrev ? changePct(cur, prev) : null);
  const channels = byChannel(ranged);
  const tops = sortTopMenus(topMenus(ranged, items, Number.POSITIVE_INFINITY), topSort);
  const postMap = new Map(posts.map((x) => [x.post_date, x]));
  const lapsed = lapsedCustomers(
    customers.map((c) => ({ ...c, lastSeen: c.last_seen })),
    today,
    90,
  );
  const canPost = Boolean(boot.settings.revenueAccount);
  const cnDays = cnByDay(cnRows);
  const days: DayView[] = dailyRows(ranged, posts.map((x) => x.post_date), today).map((d) => {
    // D228 ส่วน ค — เดือนที่ยื่น ภพ.30 แล้ว ถอนไม่ได้ (เหตุผลบนจอ · D83)
    // + ใบกำกับของวันนั้นมีใบลดหนี้ปกติ = ถอนไม่ได้ (ฝาแฝด fn_bar_unpost_day 0134)
    const refCns = cnRefMap.get(d.date);
    const [action] = barDayActions(d, { canPost, unpostBlock: refCns ? cnUnpostLockText(d.date, refCns, df.date) : unpostBlockReason(d.date, filedMonths, df.month) });
    return {
      ...d,
      action: { ...action, onClick: () => void (action.key === "post" ? postDay(d) : unpostDay(d.date)) },
      txIds: postMap.get(d.date)?.tx_ids ?? [],
      taxText: taxFullDayText(taxFull.get(d.date) ?? 0, d.state === "posted"),
      cnText: cnDayText(cnDays.get(d.date), fmt),
    };
  });
  const compareText = range.from && range.to
    ? `▲▼ เทียบกับ ${prevNote(comparisonRange(kind, range.from, range.to), p, df.date)}`
    : "ไม่มี ▲▼ เพราะไม่มีช่วงก่อนหน้าให้เทียบ";
  const cnText = cnPeriodText(cnRows, fmt);
  const custName = (c: CustRow) => customerLabel(boot.customers.find((x) => x.customerId === c.customer_id)) || c.name;

  if (!boot.entityId) return null;

  return (
    <div className={phone ? undefined : "space-y-4"}>
      {confirmNode}
      {phone && (
        <DashPhone
          boot={boot}
          busy={busy}
          saving={saving}
          period={period}
          ready={ready}
          loadErr={loadErr}
          onRetry={() => void load(range)}
          canPost={canPost}
          onPostAll={() => void postAll()}
          openBills={openBills}
          sum={s}
          delta={{ revenue: delta(s.revenue, p.revenue), profit: delta(s.profit, p.profit), bills: delta(s.bills, p.bills) }}
          notes={{ compare: compareText, lab: labText, cn: cnText, filedErr }}
          days={days}
          channels={channels}
          tops={tops}
          topSort={topSort}
          onTopSort={setTopSort}
          lapsed={lapsed.map((c) => ({ id: c.customer_id, name: custName(c), last: c.last_seen }))}
        />
      )}
      {!phone && <>

      {/* ── แถบวันค้าง (ย้ายขึ้นบนสุดใน D115 — เดิมอยู่ล่างสุดของหน้า) ── */}
      {boot.unposted.length > 0 && (
        <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex-1">
              <b>{unpostedText(boot.unposted, df.day)}</b> · รวม {fmt(unpostedTotal(boot.unposted))} บาท
            </span>
            <Button
              type="button"
              disabled={busy || !canPost}
              onClick={() => void postAll()}
              tone="primary"
            >
              ลงบัญชีทั้งหมด
            </Button>
          </div>
          {!canPost && (
            <div className="mt-1 text-xs">
              ยังกดไม่ได้ — ตั้ง <b>บัญชีที่รายได้บาร์เข้า</b> ที่แท็บ <b>ตั้งค่าบาร์</b> ก่อน
            </div>
          )}
        </div>
      )}

      <Card title="ช่วงเวลา">
        <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} withDay clampToToday dateLabel="วันขาย" />
        {busy && <span className="mt-1 block text-xs text-faint">กำลังโหลด…</span>}
        {/* 🚨 บิลที่ยังเปิดอยู่ไม่นับเป็นยอดขาย — ต้องบอก ไม่ใช่เงียบ */}
        {openBills > 0 && (
          <p className="mt-2 text-xs text-warn">
            มีบิลที่ยังเปิดอยู่ <b>{openBills} ใบ</b> — ยังไม่นับเป็นยอดขาย เพราะยังไม่ได้รับเงินและยอดยังเปลี่ยนได้
          </p>
        )}
      </Card>

      {ready ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile label="ยอดขาย" value={fmt(s.revenue)} delta={delta(s.revenue, p.revenue)} />
            <KpiTile
              label="กำไรขั้นต้น"
              value={fmt(s.profit)}
              tone={s.profit >= 0 ? "ok" : "crit"}
              delta={delta(s.profit, p.profit)}
            />
            {/* 🪤 ยังไม่มียอดขาย → null ไม่ใช่ 0% (บทเรียน D94) */}
            <KpiTile label="อัตรากำไร" value={s.marginPct === null ? "—" : `${s.marginPct}%`} delta={null} />
            <KpiTile label="จำนวนบิล" value={String(s.bills)} delta={delta(s.bills, p.bills)} />
          </div>
          <p className="-mt-2 text-xs text-faint">
            ต้นทุน {fmt(s.cost)} · เฉลี่ยต่อบิล {s.avgPerBill === null ? "—" : fmt(s.avgPerBill)}
            {" · "}{compareText}
          </p>
          {/* D129 — ทุนห้องทดลอง แยกบรรทัด (ไม่ได้หักจากกำไรขั้นต้นข้างบน · ประโยคตัดสินใน lib) */}
          {labText && <p className="-mt-2 text-xs text-muted">{labText}</p>}
          {/* D228 — ใบลดหนี้แยกบรรทัด ไม่ซ่อนในยอดขาย (ประโยคตัดสินใน lib) */}
          {cnText && <p className="-mt-2 text-xs text-warn">{cnText}</p>}

          <Card title="ยอดรายวัน และการลงบัญชี">
            <p className="mb-2 text-sm text-muted">
              กด <b>ลงบัญชี</b> ที่แถวของวันนั้น = รวมบิลของวันเป็น <b>1 บิลรายรับต่อ 1 วิธีรับเงิน</b> (ตามที่เห็นในคอลัมน์
              แยกวิธีรับเงิน) ของกิจการ{" "}
              <b>{boot.settings.entityId}</b> · ลงแล้ว ยกเลิก/แก้/ปิดบิลเข้าวันนั้นไม่ได้จนกว่าจะกด <b>ถอน</b>
            </p>
            {/* D116 — บอกล่วงหน้าว่าแต่ละวิธีลงบัญชีไหน (กติกาเดียวกับ fn_bar_post_day ผ่าน accountForMethod) */}
            {canPost && (
              <p className="mb-2 text-xs text-faint">
                {CASH_METHOD} → <b>{accountForMethod(CASH_METHOD, boot.settings.revenueAccount, boot.settings.cashAccount)}</b> ·
                วิธีอื่น → <b>{boot.settings.revenueAccount}</b>
              </p>
            )}
            {!canPost && (
              <p className="mb-2 text-xs text-warn">
                ยังไม่ได้ตั้ง <b>บัญชีที่รายได้บาร์เข้า</b> — ไปตั้งที่แท็บ <b>ตั้งค่าบาร์</b> ก่อน
              </p>
            )}
            {/* D228 — อ่านสถานะการยื่นพลาด ต้องฟ้อง (D89) · ด่านถอนใน DB ยังทำงานอยู่ */}
            {filedErr && (
              <p className="mb-2 text-xs text-warn">
                อ่านสถานะการยื่น ภพ.30 ไม่สำเร็จ ({filedErr}) — ปุ่มถอนยังกดได้ แต่ถ้าเดือนนั้นยื่นแล้ว ระบบจะไม่ให้ถอน
              </p>
            )}
            {days.length === 0 ? (
              <Empty>— ยังไม่มีบิลที่ปิดแล้วในช่วงนี้ —</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead>
                    <tr>
                      <th>วันขาย</th>
                      <th className="text-right">บิล</th>
                      <th className="text-right">ยอดขาย</th>
                      <th>แยกวิธีรับเงิน</th>
                      <th className="text-right">กำไร</th>
                      <th>ลงบัญชี</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => {
                      const x = d.action;
                      return (
                        <tr key={d.date}>
                          <td className="c-t whitespace-nowrap text-ink">
                            {weekdayShort(d.date)} {df.day(d.date)}
                            <div className="text-xs text-faint">{df.date(d.date)}</div>
                          </td>
                          <td className="c-k md:text-right" data-l="บิล">{d.bills}</td>
                          <td className="c-a text-right font-medium text-ink">{fmt(d.revenue)}</td>
                          <td className="c-s text-xs text-muted">
                            {d.methods.map((m) => (
                              <div key={m.method} className="whitespace-nowrap">
                                {m.method} {fmt(m.revenue)} <span className="text-faint">({m.bills})</span>
                              </div>
                            ))}
                            {d.taxText && <div className="whitespace-nowrap text-brand">{d.taxText}</div>}
                            {d.cnText && <div className="whitespace-nowrap text-warn">{d.cnText}</div>}
                          </td>
                          <td className={`c-k md:text-right ${d.profit >= 0 ? "" : "text-crit"}`} data-l="กำไร">
                            {fmt(d.profit)}
                            <div className="text-xs text-faint">{d.marginPct === null ? "—" : `${d.marginPct}%`}</div>
                          </td>
                          <td className="c-x whitespace-nowrap">
                            {d.state === "posted" ? (
                              <div>
                                <div className="flex items-center gap-2">
                                  <Badge tone="ok">ลงแล้ว</Badge>
                                  <TextBtn tone="inherit"
                                    type="button"
                                    disabled={busy || Boolean(x.reason)}
                                    onClick={x.onClick}
                                    title={d.txIds.length > 0 ? `บิลบัญชี: ${d.txIds.join(" · ")}` : undefined}
                                    className="text-xs text-crit hover:underline disabled:opacity-50 disabled:no-underline"
                                  >
                                    {x.label}
                                  </TextBtn>
                                </div>
                                {x.reason && (
                                  <div className="mt-1 whitespace-normal text-xs text-muted md:max-w-[18rem]">{x.reason}</div>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                {d.state === "selling" && <Badge tone="brand">วันขายปัจจุบัน</Badge>}
                                <TextBtn tone="inherit"
                                  type="button"
                                  disabled={busy || Boolean(x.reason)}
                                  title={x.reason ?? undefined}
                                  onClick={x.onClick}
                                  className={`rounded-md px-3 py-1 text-xs disabled:opacity-50 ${
                                    d.state === "selling"
                                      ? "border border-line bg-card text-ink"
                                      : "bg-brand text-on-brand"
                                  }`}
                                >
                                  {x.label}
                                </TextBtn>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="แยกตามช่องทาง/งาน" help={<>🎯 ตารางนี้คือตัวที่ตอบว่า &quot;บูธงานนั้นคุ้มไหม&quot;</>}>
            {channels.length === 0 ? (
              <Empty>— ยังไม่มียอดในช่วงนี้ —</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead>
                    <tr>
                      <th>ช่องทาง</th>
                      <th className="text-right">บิล</th>
                      <th className="text-right">ยอดขาย</th>
                      <th className="text-right">ต้นทุน</th>
                      <th className="text-right">กำไร</th>
                      <th className="text-right">อัตรา</th>
                    </tr>
                  </thead>
                  <tbody>
                    {channels.map((c) => (
                      <tr key={c.channel}>
                        <td className="c-t text-ink">{c.channel}</td>
                        <td className="c-s md:text-right"><span className="md:hidden">บิล </span>{c.bills}</td>
                        <td className="c-a text-right">{fmt(c.revenue)}</td>
                        <td className="c-k md:text-right" data-l="ต้นทุน">{fmt(c.cost)}</td>
                        <td className={`c-k md:text-right ${c.profit >= 0 ? "" : "text-crit"}`} data-l="กำไร">{fmt(c.profit)}</td>
                        <td className="c-k md:text-right" data-l="อัตรา">{c.marginPct === null ? "—" : `${c.marginPct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="เมนูขายดี (10 อันดับ)">
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="text-faint">เรียงตาม</span>
              <div className="inline-flex overflow-hidden rounded-md border border-line">
                {(Object.keys(TOP_SORT_LABEL) as TopSort[]).map((k) => (
                  <TextBtn tone="inherit"
                    key={k}
                    type="button"
                    onClick={() => setTopSort(k)}
                    aria-pressed={topSort === k}
                    className={`px-3 py-1 text-xs ${topSort === k ? "bg-brand font-medium text-on-brand" : "bg-raised text-muted hover:text-ink"}`}
                  >
                    {TOP_SORT_LABEL[k]}
                  </TextBtn>
                ))}
              </div>
            </div>
            {tops.length === 0 ? (
              <Empty>— ยังไม่มียอด —</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead>
                    <tr>
                      <th>เมนู</th>
                      <th className="text-right">ขายได้</th>
                      <th className="text-right">ยอดขาย</th>
                      <th className="text-right">กำไร</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tops.map((t) => (
                      <tr key={t.menuId ?? t.menuName}>
                        <td className="c-t text-ink">{t.menuName}</td>
                        <td className="c-k md:text-right" data-l="ขายได้">{t.qty}</td>
                        <td className="c-a text-right">{fmt(t.revenue)}</td>
                        <td className="c-k md:text-right" data-l="กำไร">{fmt(t.profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {lapsed.length > 0 && (
            <Card title={`ลูกค้าที่ไม่ได้มานาน (เกิน 90 วัน) — ${lapsed.length} คน`}>
              <div className="flex flex-wrap gap-2">
                {lapsed.map((c) => (
                  <Badge key={c.customer_id} tone="neutral">
                    {/* ★ RPC คืนมาแค่ชื่อจริง — ชื่อเล่นมาจากทะเบียนที่โหลดไว้แล้วใน boot */}
                    {custName(c)} ·{" "}
                    {c.last_seen && df.date(c.last_seen)}
                  </Badge>
                ))}
              </div>
            </Card>
          )}
        </>
      ) : (
        period.error ? <Empty>— แก้ช่วงเวลาก่อน —</Empty> : loadErr ? <LoadError err onRetry={() => void load(range)} what="ยอด" /> : <SkeletonTable rows={5} cols={6} what="ยอด" />
      )}
      </>}
    </div>
  );
}

/** ช่วงที่ใช้เทียบ — บอกให้ชัดว่าเทียบกับอะไร ไม่งั้น ▲▼ อ่านไม่ออก */
function prevNote(r: { from: string; to: string }, prev: Summary, date: (iso: string) => string): string {
  const span = r.from === r.to ? date(r.from) : `${date(r.from)} – ${date(r.to)}`;
  return prev.bills === 0 ? `${span} (ช่วงนั้นไม่มียอด)` : span;
}

function KpiTile({ label, value, delta, tone }: {
  label: string;
  value: string;
  /** % เทียบช่วงก่อน · null = ไม่มีอะไรให้เทียบ (ไม่แสดง) */
  delta: number | null;
  tone?: "ok" | "crit";
}) {
  const c = tone === "ok" ? "text-ok" : tone === "crit" ? "text-crit" : "text-ink";
  return (
    <div className="rounded-lg border border-line bg-card p-4">
      <div className="text-[10px] font-medium uppercase tracking-widest text-muted">{label}</div>
      <div className={`tnum mt-1 text-xl font-bold ${c}`}>{value}</div>
      {delta !== null && (
        <div className={`mt-0.5 text-xs ${delta > 0 ? "text-ok" : delta < 0 ? "text-crit" : "text-faint"}`}>
          {delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} {Math.abs(delta)}% จากช่วงก่อน
        </div>
      )}
    </div>
  );
}

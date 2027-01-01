"use client";

/**
 * ประวัติราคาบนมือถือ (D251) — จัดกลุ่มตามสินค้า หัวกลุ่มบอกว่าแพงขึ้น/ถูกลงจากครั้งก่อนเท่าไร
 * ★ วางอย่างเดียว: ตัวกรอง การอ่าน การเลือก และการส่งออกอยู่ใน `HistoryTab` ชุดเดียวกับจอคอม
 */
import { useState } from "react";
import { billTotalLabel, PRICE_CHECK_TYPE, type BillTotals } from "@/lib/accounting/billTotals";
import { priceGroups, priceMove, type SingleItemSummary } from "@/lib/accounting/priceHistory";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconSearch } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { LoadMore, useLoadMore } from "@/lib/shared/loadMoreButton";
import { Button, SkeletonCard } from "@/lib/shared/page";
import type { usePeriod } from "@/lib/shared/periodPicker";
import { pickPeriod } from "@/lib/shared/periodRange";
import { BIG, chipCls, Group, InfoLine, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { Modal, SearchInput, TextBtn } from "@/lib/shared/ui";
import { BillSheet } from "./BillDetail";
import type { HistRow } from "./HistoryTab";
import { CheckRow, PeriodBar, StickyBar, SumLine } from "./phoneParts";
import type { Entity } from "./types";
import { LoadError, fmt } from "./ui";

/** วาดทีละเท่านี้สินค้า · ต่อสินค้าโชว์ล่าสุดก่อน ที่เหลือกดดูเพิ่ม */
const GROUP_STEP = 40;
const ROWS_FIRST = 4;
const TONE = { warn: "text-warn", ok: "text-ok", neutral: "text-muted" } as const;
type Opt = { value: string; label: string };
type Pick = { value: string; set: (v: string) => void; options: Opt[] };

export function PricePhone(p: {
  active: boolean; entities: Entity[]; period: ReturnType<typeof usePeriod>;
  text: string; setText: (v: string) => void;
  contact: Pick; job: Pick; category: Pick;
  includeCheck: boolean; setIncludeCheck: (v: boolean) => void;
  rows: HistRow[]; loading: boolean; refreshing: boolean; err: boolean; reload: () => void; capNote: string; more: React.ReactNode;
  totals: BillTotals; totalsNote: string; single: SingleItemSummary | null; anyBillDisc: boolean;
  picked: Set<string>; togglePick: (id: string) => void; clearPick: () => void; pickedCount: number; pickedNet: number; allPicked: boolean; toggleAll: () => void;
  exportWhat: string; exporting: boolean; doExcel: () => void; doCopy: () => void;
}) {
  const d = useDateFmt();
  const [finding, setFinding] = useState(p.text !== "");
  const [sheet, setSheet] = useState<"filter" | "contact" | "job" | "category" | "sum" | null>(null);
  const [view, setView] = useState<HistRow | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [full, setFull] = useState<Set<string>>(() => new Set());
  const groups = priceGroups(p.rows);
  const page = useLoadMore(GROUP_STEP, `${p.text}|${p.period.range.from}|${p.period.range.to}|${p.contact.value}|${p.job.value}|${p.category.value}`);
  const filters = [p.contact.value && `คู่ค้า: ${p.contact.value}`, p.job.value && `งาน: ${p.job.value}`, p.category.value && `หมวด: ${p.category.value}`, !p.includeCheck && "ไม่รวมใบเช็คราคา"].filter(Boolean) as string[];
  const clear = () => { p.contact.set(""); p.job.set(""); p.category.set(""); p.setIncludeCheck(true); };
  const open = p.active ? sheet : null;
  const picks = { contact: { title: "คู่ค้า", all: "ทุกคู่ค้า", ...p.contact }, job: { title: "งาน", all: "ทุกงาน", ...p.job }, category: { title: "หมวด", all: "ทุกหมวด", ...p.category } };
  const chosen = open === "contact" || open === "job" || open === "category" ? picks[open] : null;
  const one = p.single;
  const sum = p.totals.byType;
  const noMove = groups.length > 0 && groups.every((g) => g.diff === null);
  return (
    <div>
      <StickyBar>
        {finding ? (
          <div className="flex items-center gap-1">
            <SearchInput autoFocus value={p.text} onChange={p.setText} placeholder="ชื่อสินค้า/วัตถุดิบ" aria-label="ค้นหาสินค้า" className="min-w-0 flex-1" />
            <TextBtn onClick={() => { p.setText(""); setFinding(false); }} className="shrink-0 px-2 text-sm">ยกเลิก</TextBtn>
          </div>
        ) : (
          <PeriodBar period={p.period} dateLabel="วันที่รายการ">
            <TextBtn tone="muted" aria-label="ค้นหาสินค้า" onClick={() => setFinding(true)} className="grid shrink-0 place-items-center"><IconSearch size={20} /></TextBtn>
          </PeriodBar>
        )}
        <div role="group" aria-label="กรองประวัติราคา" className="tabbar mt-1.5 flex gap-1.5 overflow-x-auto overscroll-x-contain">
          <TextBtn tone="inherit" onClick={() => setSheet("filter")} className={chipCls(false)}>ตัวกรอง{filters.length > 0 && <b className="tnum ml-1 text-brand">{filters.length}</b>}</TextBtn>
          <TextBtn tone="inherit" onClick={() => setSheet("sum")} disabled={p.rows.length === 0} className={`${chipCls(false)} disabled:opacity-50`}>ยอดรวม</TextBtn>
          <TextBtn tone="inherit" aria-pressed={picking} onClick={() => { if (picking) p.clearPick(); setPicking(!picking); }} disabled={p.rows.length === 0 && !picking} className={`${chipCls(picking)} disabled:opacity-50`}>เลือก/ส่งออก</TextBtn>
        </div>
      </StickyBar>
      {filters.length > 0 && (
        <p className="flex items-center gap-2 px-1 text-sm text-muted">
          <span className="min-w-0 flex-1">{filters.join(" · ")}</span>
          <TextBtn tone="brand" onClick={clear} className="shrink-0 text-sm">ล้าง</TextBtn>
        </p>
      )}
      <LoadError err={p.err} onRetry={p.reload} what="ประวัติราคา" />
      {p.period.error ? <p className="py-6 text-center text-sm text-warn">{p.period.error}</p> : p.loading ? <SkeletonCard rows={5} cols={2} /> : groups.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-muted">{p.err ? "โหลดไม่สำเร็จ" : "ไม่มีรายการในช่วงนี้"}</p>
          {!p.err && p.period.value.kind !== "all" && <Button className="mt-2 min-h-[44px]" onClick={() => p.period.setValue(pickPeriod("all", p.period.today))}>ดูทุกช่วงเวลา</Button>}
        </div>
      ) : (
        <>
          {p.capNote && <p className="px-1 text-sm text-warn">{p.capNote}</p>}
          {picking && (
            <div className="mb-2 rounded-xl border border-line bg-card p-3">
              <p className="text-sm text-muted">{p.pickedCount > 0 ? <>เลือก <b className="text-ink">{p.pickedCount}</b> รายการ · รวมสุทธิ (ก่อน VAT) <b className="tnum text-ink">{fmt(p.pickedNet)}</b></> : "ติ๊กรายการที่ต้องการ — ไม่ติ๊ก = ส่งออกทั้งหมดที่เห็น"}</p>
              <label className="flex min-h-[44px] items-center gap-3 text-sm text-ink"><input type="checkbox" checked={p.allPicked} onChange={p.toggleAll} /> เลือกทั้งหมดที่เห็น</label>
              <div className="flex gap-2">
                <Button tone="primary" className="min-h-[44px] flex-1" pending={p.exporting} pendingText="กำลังสร้างไฟล์…" onClick={p.doExcel}>Excel ({p.exportWhat})</Button>
                <Button className="min-h-[44px] flex-1" onClick={p.doCopy}>คัดลอกตาราง</Button>
              </div>
            </div>
          )}
          {!picking && noMove && p.period.value.kind === "month" && (
            <p className="flex items-center gap-2 px-1 text-sm text-muted">
              <span className="min-w-0 flex-1">ในเดือนนี้ซื้อแต่ละอย่างครั้งเดียว — ดูทั้งปีเพื่อเทียบว่าแพงขึ้นหรือถูกลง</span>
              <TextBtn tone="brand" onClick={() => p.period.setValue(pickPeriod("year", p.period.today, p.period.value))} className="shrink-0 text-sm">ดูทั้งปี</TextBtn>
            </p>
          )}
          {p.refreshing && <p className="px-1 text-sm text-brand">กำลังโหลดข้อมูลล่าสุด…</p>}
          <div className={p.refreshing ? "opacity-60" : ""}>{groups.slice(0, page.limit).map((g) => {
            const m = priceMove(g.diff, fmt);
            const rows = full.has(g.key) || picking ? g.rows : g.rows.slice(0, ROWS_FIRST);
            return (
              <Group key={g.key} label={<span className="flex justify-between gap-3"><span className="min-w-0 break-words text-ink">{g.itemName || "(ไม่มีชื่อ)"}{g.sell && <span className="font-normal text-muted"> · ขาย</span>}</span>{m && <span className={`tnum shrink-0 ${TONE[m.tone]}`}>{m.text}</span>}</span>}>
                {rows.map((r) => {
                  const price = <>{r.netUnit === null ? "—" : fmt(r.netUnit)}{r.billDiscounted && <span className="text-warn"> †</span>}</>;
                  const sub = [d.date(r.date), `จำนวน ${r.quantity.toLocaleString("en-US")}`, r.type === "รายจ่าย" || r.type === "รายรับ" ? "" : r.type].filter(Boolean).join(" · ");
                  if (picking) return <CheckRow key={r.itemId} on={p.picked.has(r.itemId)} onChange={() => p.togglePick(r.itemId)} title={r.contactName || "—"} amount={price} sub={sub} />;
                  return <ListCard key={r.itemId} flat title={r.contactName || "—"} amount={price} sub={sub} faded={r.type === PRICE_CHECK_TYPE} onOpen={() => setView(r)} openLabel={`ดูราคา ${r.itemName} ${d.date(r.date)}`} actions={[]} />;
                })}
                {rows.length < g.rows.length && <TextBtn tone="brand" onClick={() => setFull((s) => new Set(s).add(g.key))} className="min-h-[44px] w-full border-t border-line-soft text-sm">ดูอีก {g.rows.length - rows.length} ครั้งก่อนหน้า</TextBtn>}
              </Group>
            );
          })}</div>
          <LoadMore shown={Math.min(page.limit, groups.length)} total={groups.length} hasMore={groups.length > page.limit} step={GROUP_STEP} onMore={page.more} unit="สินค้า" />
          {p.more}
          <p className="mt-2 px-1 text-sm text-faint">
            ราคาต่อหน่วยสุทธิ = ยอดก่อน VAT หลังหักส่วนลดทุกชั้น ÷ จำนวน · ใบเช็คราคา = ราคาที่กรอก
            {p.anyBillDisc && <> · <span className="text-warn">†</span> บิลมีส่วนลดท้ายบิล เกลี่ยลงแต่ละรายการแล้ว</>}
          </p>
        </>
      )}

      {open === "filter" && (
        <Modal title="ตัวกรอง" onClose={() => setSheet(null)} footer={<><Button className={BIG} onClick={() => { clear(); setSheet(null); }}>ล้างทั้งหมด</Button><Button tone="primary" className={BIG} onClick={() => setSheet(null)}>ดูผล</Button></>}>
          {(["contact", "job", "category"] as const).map((k) => <PickRow key={k} label={picks[k].title} value={picks[k].value} empty="ทั้งหมด" onClick={() => setSheet(k)} />)}
          <label className="flex min-h-[52px] items-center justify-between gap-3 border-t border-line-soft text-sm text-muted">รวมใบเช็คราคา<input type="checkbox" checked={p.includeCheck} onChange={(e) => p.setIncludeCheck(e.target.checked)} /></label>
        </Modal>
      )}
      {chosen && <PickSheet title={chosen.title} placeholder={`พิมพ์ค้น${chosen.title}…`} value={chosen.value} options={chosen.options.filter((o) => o.value)} onPick={chosen.set} onClear={() => chosen.set("")} clearLabel={chosen.all} onClose={() => setSheet("filter")} />}
      {open === "sum" && (
        <Modal title="ยอดรวมของที่เห็น" onClose={() => setSheet(null)}>
          {sum.map((t) => <SumLine key={t.type} k={`${billTotalLabel(t.type)} ${t.count} รายการ`} v={fmt(t.total)} />)}
          {p.totals.incomeMinusExpense !== null && sum.some((t) => t.type === "รายรับ") && sum.some((t) => t.type === "รายจ่าย") && <SumLine k="รายรับ − รายจ่าย" v={fmt(p.totals.incomeMinusExpense)} bold />}
          {sum.length === 0 && <p className="text-sm text-muted">ไม่มีรายการที่นับยอดได้</p>}
          {one && <><SumLine k={`${one.itemName} · จำนวนรวม`} v={fmt(one.quantity)} />{one.avgPrice !== null && <SumLine k="ราคาเฉลี่ย/หน่วย" v={fmt(one.avgPrice)} />}</>}
          <p className="mt-2 text-sm text-muted">ยอดเป็นยอดก่อน VAT หลังหักส่วนลดรายบรรทัด{p.totalsNote ? ` · ${p.totalsNote}` : ""}</p>
        </Modal>
      )}
      {p.active && view && (
        <Modal title={view.itemName || "(ไม่มีชื่อ)"} onClose={() => setView(null)} footer={<Button className={BIG} onClick={() => { setBill(view.txId); setView(null); }}>ดูทั้งบิล</Button>}>
          <div className="pb-3 text-center">
            <div className="text-sm text-muted">ราคา/หน่วยสุทธิ</div>
            <div className="tnum text-3xl font-bold text-ink">{view.netUnit === null ? "—" : fmt(view.netUnit)}</div>
          </div>
          <InfoLine label="คู่ค้า">{view.contactName}</InfoLine>
          <InfoLine label="วันที่">{d.date(view.date)} · {view.type}</InfoLine>
          <InfoLine label="จำนวน">{fmt(view.quantity)}</InfoLine>
          <InfoLine label="ราคา/หน่วย">{fmt(view.exVat)} (ก่อน VAT)</InfoLine>
          <InfoLine label="รวม">{fmt(view.totalPrice)} (ก่อน VAT)</InfoLine>
          <InfoLine label="หมวด">{view.category}</InfoLine>
          <InfoLine label="งาน">{view.job}</InfoLine>
          <InfoLine label="เลขบิล">{view.txId}</InfoLine>
          {view.billDiscounted && <p className="mt-2 text-sm text-warn">บิลนี้มีส่วนลดท้ายบิล — ราคาสุทธิเกลี่ยส่วนลดนั้นตามสัดส่วนยอดเงินแล้ว (ช่อง &quot;รวม&quot; ยังไม่หัก)</p>}
        </Modal>
      )}
      {p.active && bill && <BillSheet txId={bill} entities={p.entities} onClose={() => setBill(null)} />}
    </div>
  );
}

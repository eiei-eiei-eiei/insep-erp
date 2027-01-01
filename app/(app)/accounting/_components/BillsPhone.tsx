"use client";

/**
 * ค้นบิลบนมือถือ (D251) — เดือน + ชิปค้างใต้แถบบน · ยอดรวมทั้งช่วง · บิลจัดกลุ่มตามวันพร้อมยอดวัน
 * ★ วางอย่างเดียว: ตัวกรอง การอ่าน สิทธิ์ และปุ่มทั้งหมดอยู่ใน `BillsTab` ชุดเดียวกับจอคอม
 */
import { useState } from "react";
import { ADVANCE_REFUND_TYPE, ADVANCE_TYPE } from "@/lib/accounting/advance";
import { billDays, dayLabel } from "@/lib/accounting/billDays";
import { billCardText } from "@/lib/accounting/billInfo";
import { billTotalLabel, type BillTotals } from "@/lib/accounting/billTotals";
import { addDaysISO } from "@/lib/accounting/entryForm";
import { AMOUNT_DIR_CLASS, BILL_LEAD, billAmount } from "@/lib/accounting/rowActions";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconChevronRight, IconSearch } from "@/lib/shared/icons";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { Button, SkeletonCard } from "@/lib/shared/page";
import type { usePeriod } from "@/lib/shared/periodPicker";
import { pickPeriod } from "@/lib/shared/periodRange";
import { BIG, chipCls, Group, PickRow, PickSheet, Stats } from "@/lib/shared/phoneBits";
import { Modal, SearchInput, TextBtn } from "@/lib/shared/ui";
import type { BillRow } from "./BillsTab";
import { Chips, Lab, PeriodBar, StickyBar, SumLine } from "./phoneParts";
import { LoadError, fmt } from "./ui";

/** ชิปบนจอ = 4 ตัวที่ใช้บ่อย · ประเภทที่เหลืออยู่ในแผ่นตัวกรอง */
const CHIPS = [{ value: "", label: "ทั้งหมด" }, { value: "รายจ่าย", label: "จ่าย" }, { value: "รายรับ", label: "รับ" }, { value: "unpaid", label: "ยังค้าง" }] as const;
const MORE_TYPES = ["โอนระหว่างบัญชี", "เช็คราคา", ADVANCE_TYPE, ADVANCE_REFUND_TYPE];

export function BillsPhone(p: {
  period: ReturnType<typeof usePeriod>;
  text: string; setText: (v: string) => void;
  type: string; setType: (v: string) => void;
  unpaid: boolean; setUnpaid: (v: boolean) => void;
  contact: string; setContact: (v: string) => void; contactOptions: { value: string; label: string }[];
  includeVoid: boolean; setIncludeVoid: (v: boolean) => void;
  rows: BillRow[]; total: number; totals: BillTotals; totalsNote: string; capNote: string | null; loading: boolean; err: boolean; reload: () => void;
  actionsOf: (r: BillRow) => CardAction[];
  statusOf: (r: BillRow) => string;
  onOpen: (r: BillRow) => void;
  more: React.ReactNode;
}) {
  const d = useDateFmt();
  const [finding, setFinding] = useState(p.text !== "");
  const [sheet, setSheet] = useState<"filter" | "contact" | "totals" | null>(null);
  const today = p.period.today;
  const on = p.unpaid ? "unpaid" : p.type;
  const pick = (v: string) => { p.setUnpaid(v === "unpaid"); p.setType(v === "unpaid" ? "" : v); };
  const extra = (p.contact ? 1 : 0) + (p.includeVoid ? 1 : 0);
  const filtered = extra > 0 || on !== "" || p.text.trim() !== "";
  const clear = () => { pick(""); p.setContact(""); p.setIncludeVoid(false); p.setText(""); setFinding(false); };

  const of = (t: string) => p.totals.byType.find((x) => x.type === t);
  const inc = of("รายรับ"), exp = of("รายจ่าย");
  const rest = p.totals.byType.filter((t) => t !== inc && t !== exp);
  const owed = p.totals.byType.filter((t) => t.pendingCount > 0);
  const diff = p.totals.incomeMinusExpense;

  return (
    <div>
      <StickyBar>
        {finding ? (
          <div className="flex items-center gap-1">
            <SearchInput autoFocus value={p.text} onChange={p.setText} placeholder="รายละเอียด · คู่ค้า · เลขที่" aria-label="ค้นหาบิล" className="min-w-0 flex-1" />
            <TextBtn onClick={() => { p.setText(""); setFinding(false); }} className="shrink-0 px-2 text-sm">ยกเลิก</TextBtn>
          </div>
        ) : (
          <PeriodBar period={p.period} dateLabel="วันที่รายการ">
            <TextBtn tone="muted" aria-label="ค้นหาบิล" onClick={() => setFinding(true)} className="grid shrink-0 place-items-center"><IconSearch size={20} /></TextBtn>
          </PeriodBar>
        )}
        <div role="group" aria-label="กรองบิล" className="tabbar mt-1.5 flex gap-1.5 overflow-x-auto overscroll-x-contain">
          {MORE_TYPES.includes(on) && <TextBtn tone="inherit" aria-pressed onClick={() => pick("")} className={chipCls(true)}>{on} ✕</TextBtn>}
          {CHIPS.map((c) => <TextBtn key={c.value} tone="inherit" aria-pressed={on === c.value} onClick={() => pick(c.value)} className={chipCls(on === c.value)}>{c.label}</TextBtn>)}
          <TextBtn tone="inherit" onClick={() => setSheet("filter")} className={chipCls(false)}>ตัวกรอง{extra > 0 && <b className="tnum ml-1 text-brand">{extra}</b>}</TextBtn>
        </div>
      </StickyBar>
      {(p.contact || p.includeVoid) && (
        <p className="flex items-center gap-2 px-1 text-sm text-muted">
          <span className="min-w-0 flex-1">{[p.contact && `คู่ค้า: ${p.contact}`, p.includeVoid && "รวมบิลที่ยกเลิก"].filter(Boolean).join(" · ")}</span>
          <TextBtn tone="brand" onClick={() => { p.setContact(""); p.setIncludeVoid(false); }} className="shrink-0 text-sm">ล้าง</TextBtn>
        </p>
      )}

      <LoadError err={p.err} onRetry={p.reload} what="บิล" />
      {p.period.error ? <p className="py-6 text-center text-sm text-warn">{p.period.error}</p> : p.loading ? <SkeletonCard rows={5} cols={2} /> : p.rows.length === 0 ? (
        // อ่านไม่ได้ = แถบแดงข้างบนบอกแล้ว · ตรงนี้พูดได้แค่ตอน "ไม่มีจริง ๆ"
        <div className="py-8 text-center">
          <p className="text-muted">{p.err ? "โหลดไม่สำเร็จ" : filtered ? "ไม่พบบิลตามที่กรองไว้ในช่วงนี้" : "ยังไม่มีบิลในช่วงนี้"}</p>
          {!p.err && (
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {p.period.value.kind !== "all" && <Button className="min-h-[44px]" onClick={() => p.period.setValue(pickPeriod("all", today))}>ค้นทุกช่วงเวลา</Button>}
              {filtered && <Button className="min-h-[44px]" onClick={clear}>ล้างตัวกรอง</Button>}
            </div>
          )}
        </div>
      ) : (
        <>
          {(inc || exp || diff !== null) && (
            <Stats items={[
              { label: `รับ${inc ? ` ${inc.count} ใบ` : ""}`, value: fmt(inc?.total ?? 0) },
              { label: `จ่าย${exp ? ` ${exp.count} ใบ` : ""}`, value: fmt(exp?.total ?? 0) },
              ...(diff !== null ? [{ label: "รับ − จ่าย", value: fmt(diff), tone: diff < 0 ? ("crit" as const) : ("ok" as const) }] : []),
            ]} />
          )}
          {p.capNote && <p className="px-1 pt-1.5 text-sm text-warn">{p.capNote}</p>}
          {(rest.length > 0 || owed.length > 0 || p.totalsNote) && (
            <TextBtn tone="muted" onClick={() => setSheet("totals")} className="flex w-full items-center gap-2 px-1 text-left text-sm">
              <span className="tnum min-w-0 flex-1 truncate">{owed.length > 0 ? owed.map((t) => `${t.type === "รายรับ" ? "ค้างรับ" : "ค้างจ่าย"} ${fmt(t.pendingTotal)}`).join(" · ") : "ยอดประเภทอื่นในช่วงนี้"}</span>
              <IconChevronRight size={16} className="shrink-0 text-faint" />
            </TextBtn>
          )}
          {billDays(p.rows, p.total > p.rows.length).map((g, gi) => (
            <Group key={`${g.date}-${gi}`} label={<span className="flex justify-between gap-3"><span>{dayLabel(g.date, today, addDaysISO(today, -1), d.date)}</span>{g.net !== null && <span className="tnum font-medium">{g.net < 0 ? "−" : "+"}{fmt(Math.abs(g.net))}</span>}</span>}>
              {g.rows.map((r, i) => {
                const card = billCardText(r);
                const amt = billAmount(r, fmt);
                return (
                  <ListCard
                    key={r.tx_id}
                    flat
                    hint={gi === 0 && i === 0}
                    title={card.title}
                    amount={<span className={AMOUNT_DIR_CLASS[amt.dir ?? "none"]}>{amt.text}</span>}
                    sub={<>
                      <div>{[amt.dir === null && r.type, r.category !== r.type && r.category, r.description].filter(Boolean).join(" · ")}</div>
                      <div className="text-faint">{[r.tx_id, card.accountLine].filter(Boolean).join(" · ")}</div>
                    </>}
                    meta={p.statusOf(r)}
                    faded={r.status === "ยกเลิก"}
                    onOpen={() => p.onOpen(r)}
                    openLabel={`ดูบิล ${r.tx_id}`}
                    menuTitle={`${card.title} · ${r.tx_id}`}
                    actions={p.actionsOf(r)}
                    swipe={["edit", "meta", "void"]}
                    lead={BILL_LEAD}
                  />
                );
              })}
            </Group>
          ))}
          {p.more}
        </>
      )}

      {sheet === "totals" && (
        <Modal title="สรุปยอดของช่วงนี้" onClose={() => setSheet(null)}>
          {p.totals.byType.map((t) => <SumLine key={t.type} k={`${billTotalLabel(t.type)} ${t.count} ${t === inc || t === exp ? "ใบ" : "รายการ"}`} v={fmt(t.total)} />)}
          {diff !== null && <SumLine k="รับ − จ่าย" v={fmt(diff)} bold />}
          {owed.map((t) => <SumLine key={t.type} k={`${t.type}ที่ยังค้างอยู่ ${t.pendingCount} ใบ`} v={fmt(t.pendingTotal)} />)}
          {p.totals.byType.length === 0 && <p className="text-sm text-muted">ไม่มีรายการที่นับยอดได้</p>}
          {p.totalsNote && <p className="mt-2 text-sm text-muted">{p.totalsNote}</p>}
        </Modal>
      )}
      {sheet === "filter" && (
        <Modal title="ตัวกรอง" onClose={() => setSheet(null)} footer={<><Button className={BIG} onClick={() => { clear(); setSheet(null); }}>ล้างทั้งหมด</Button><Button tone="primary" className={BIG} onClick={() => setSheet(null)}>ดูผล</Button></>}>
          <Lab>ประเภท</Lab>
          <Chips label="ประเภท" value={on} onChange={pick} options={[...CHIPS, ...MORE_TYPES.map((t) => ({ value: t, label: t }))]} />
          <div className="mt-4">
            <PickRow label="คู่ค้า" value={p.contact} empty="ทั้งหมด" onClick={() => setSheet("contact")} />
            <label className="flex min-h-[52px] items-center justify-between gap-3 border-t border-line-soft text-sm text-muted">รวมบิลที่ยกเลิก<input type="checkbox" checked={p.includeVoid} onChange={(e) => p.setIncludeVoid(e.target.checked)} /></label>
          </div>
        </Modal>
      )}
      {sheet === "contact" && <PickSheet title="คู่ค้า" placeholder="พิมพ์ค้นชื่อคู่ค้า…" value={p.contact} options={p.contactOptions.filter((o) => o.value)} onPick={p.setContact} onClear={() => p.setContact("")} clearLabel="ทุกคู่ค้า" onClose={() => setSheet("filter")} />}
    </div>
  );
}

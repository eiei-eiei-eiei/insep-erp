"use client";

/**
 * ลูกหนี้-เจ้าหนี้บนมือถือ (D251) — ต้องจ่าย / รอรับ / รอเบิกคืน · ครบกำหนดก่อนอยู่บน · ปุ่มชำระบนการ์ด เปิดเป็นแผ่น
 * ★ วางอย่างเดียว: การอ่าน · การชำระ · สิทธิ์ อยู่ใน `ApArTab` / `useAdvances` ชุดเดียวกับจอคอม
 */
import { useState } from "react";
import { dueLabel, sortByDue } from "@/lib/accounting/due";
import { advanceRowActions, clearedRowActions } from "@/lib/accounting/rowActions";
import type { AdvanceGroup } from "@/lib/accounting/advance";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { BIG, Group, PickRow, PickSheet, Row } from "@/lib/shared/phoneBits";
import { Modal, SegmentedToggle, TextBtn } from "@/lib/shared/ui";
import { useAdvanceClear, type Advances } from "./AdvanceCard";
import type { ApAr, ApArRow } from "./ApArTab";
import { CheckRow, DateChips, StickyBar } from "./phoneParts";
import { Badge, LoadError, fmt, todayISO } from "./ui";

type Side = "ap" | "ar" | "adv";

export function ApArPhone(p: {
  active: boolean; entityId: string;
  data: ApAr | null; loading: boolean; err: boolean; reload: () => void;
  actionsOf: (r: ApArRow) => CardAction[]; onView: (r: ApArRow) => void; onViewId: (txId: string) => void;
  settle: { row: ApArRow | null; acc: string; setAcc: (v: string) => void; date: string; setDate: (v: string) => void; accounts: string[]; pending: boolean; why: string | null; note: string; save: () => void; close: () => void };
  adv: Advances;
  startSide?: Side;
}) {
  const [side, setSide] = useState<Side>(p.startSide ?? "ap");
  const { data, adv } = p;
  const n = (v: number | undefined) => (v === undefined ? "" : ` ${v}`);
  const advN = adv.data?.pending.length;
  const at = adv.hidden && side === "adv" ? "ap" : side;
  return (
    <div>
      <StickyBar>
        <SegmentedToggle<Side> label="ดูยอดค้าง" value={at} onChange={setSide} className="flex w-full [&>button]:flex-1"
          options={[{ value: "ap", label: `ต้องจ่าย${n(data?.payable.length)}` }, { value: "ar", label: `รอรับ${n(data?.receivable.length)}` }, ...(adv.hidden ? [] : [{ value: "adv" as const, label: `รอเบิกคืน${n(advN)}` }])]} />
      </StickyBar>
      {at === "adv" ? <AdvanceList a={adv} active={p.active} onView={p.onViewId} /> : (
        <>
          <LoadError err={p.err} onRetry={p.reload} what="ยอดลูกหนี้-เจ้าหนี้" />
          {!data ? (p.err ? <p className="py-6 text-center text-muted">โหลดไม่สำเร็จ</p> : <SkeletonCard rows={4} cols={2} />) : (
            <DueList p={p} rows={at === "ap" ? data.payable : data.receivable} total={at === "ap" ? data.totalAP : data.totalAR} empty={at === "ap" ? "ไม่มีบิลที่ต้องจ่าย" : "ไม่มีบิลที่รอรับเงิน"} />
          )}
          {data && at === "ar" && <SalesDue data={data} entityId={p.entityId} />}
        </>
      )}
      {p.active && p.settle.row && <SettleSheet s={p.settle} row={p.settle.row} income={!!data?.receivable.includes(p.settle.row)} />}
    </div>
  );
}

function DueList({ p, rows, total, empty }: { p: Parameters<typeof ApArPhone>[0]; rows: ApArRow[]; total: number; empty: string }) {
  const d = useDateFmt();
  if (rows.length === 0) return <p className="py-8 text-center text-muted">{empty}</p>;
  return (
    <Group label={<span className="flex justify-between gap-3"><span>เรียงตามวันครบกำหนด</span><span className="tnum text-ink">รวม {fmt(total)}</span></span>}>
      {sortByDue(rows).map((r, i) => {
        const acts = p.actionsOf(r);
        const settle = acts.find((a) => a.key === "settle");
        const due = dueLabel(r.dueDate, todayISO(), d.date);
        return (
          <ListCard
            key={r.transactionId}
            flat
            hint={i === 0}
            title={r.contactName || r.description || "—"}
            amount={fmt(r.amount)}
            sub={<>
              <Badge tone={due.tone} className="my-0.5">{due.text}</Badge>
              <div>{[r.contactName ? r.description : "", r.installment ? `งวด ${r.installment}` : ""].filter(Boolean).join(" · ")}</div>
              <div className="text-faint">บิล {d.date(r.date)} · {r.transactionId}</div>
            </>}
            onOpen={() => p.onView(r)}
            openLabel={`ดูบิล ${r.transactionId}`}
            menuTitle={`${r.contactName || r.description} · ${fmt(r.amount)}`}
            actions={acts}
          >
            {settle && <Button onClick={settle.onClick} disabled={settle.disabled} className="min-h-[44px] w-full">{settle.label}</Button>}
          </ListCard>
        );
      })}
    </Group>
  );
}

/** ยอดค้างจากออเดอร์ขาย (อ่านอย่างเดียว · D190 เฉพาะกิจการบนแถบบน) */
function SalesDue({ data, entityId }: { data: ApAr; entityId: string }) {
  const rows = data.salesOutstanding;
  return (
    <Group label={`ยอดค้างจากออเดอร์ขาย${data.salesEntity ? ` ${data.salesEntity}` : ""} (${rows.length}) — ดูอย่างเดียว`}>
      {data.salesHidden ? <p className="py-3 text-sm text-muted">ออเดอร์ขายแสดงตามกิจการที่เลือกบนแถบบน (ตอนนี้ {data.salesEntity || "—"}) — จะดูของกิจการ {entityId} ให้สลับแถบบนเป็นกิจการนั้น</p>
        : rows.length === 0 ? <p className="py-3 text-sm text-muted">ไม่มียอดค้างจากออเดอร์ขาย</p> : (
          <>
            {rows.map((r) => <Row key={r.quNo} title={r.customerName} amount={fmt(r.outstanding)} sub={`${r.orderNo || r.quNo} · ${r.status}`} />)}
            <p className="border-t border-line-soft py-2.5 text-sm text-muted">เก็บเงินได้ที่แอปขาย</p>
          </>
        )}
    </Group>
  );
}

function SettleSheet({ s, row, income }: { s: Parameters<typeof ApArPhone>[0]["settle"]; row: ApArRow; income: boolean }) {
  const [pick, setPick] = useState(false);
  return (
    <Modal title={row.contactName || row.description || row.transactionId} busy={s.pending} onClose={s.close}
      footer={<Button tone="primary" className={BIG} pending={s.pending} disabled={!!s.why} onClick={s.save}>ยืนยันชำระ {fmt(row.amount)}</Button>}>
      <div className="pb-3 text-center">
        <div className="text-sm text-muted">{[row.description, row.installment && `งวด ${row.installment}`].filter(Boolean).join(" · ") || row.transactionId}</div>
        <div className="tnum text-3xl font-bold text-ink">{fmt(row.amount)}</div>
      </div>
      <PickRow label={income ? "รับเงินเข้าบัญชี" : "จ่ายจากบัญชี"} value={s.acc} miss onClick={() => setPick(true)} />
      <div className="border-t border-line-soft pt-3"><DateChips label="วันที่ชำระ" value={s.date} today={todayISO()} onChange={s.setDate} /></div>
      {s.why && <p className="mt-3 text-sm text-muted">{s.why}</p>}
      <p className="mt-3 text-sm text-muted">{s.note}</p>
      {pick && <PickSheet title="บัญชีที่ใช้ชำระ" value={s.acc} options={s.accounts.map((a) => ({ value: a, label: a }))} onPick={s.setAcc} onClose={() => setPick(false)} />}
    </Modal>
  );
}

// ── สำรองจ่าย ────────────────────────────────────────────────────────────────

function AdvanceList({ a, active, onView }: { a: Advances; active: boolean; onView: (txId: string) => void }) {
  const d = useDateFmt();
  const [clearKey, setClearKey] = useState<string | null>(null);
  const [allCleared, setAllCleared] = useState(false);
  if (!a.data) return a.err ? <><LoadError err onRetry={a.reload} what="สำรองจ่าย" /><p className="py-6 text-center text-muted">โหลดไม่สำเร็จ</p></> : <SkeletonCard rows={4} cols={2} what="สำรองจ่าย" />;
  const clearing = a.groups.find((g) => g.key === clearKey);
  const done = allCleared ? a.data.cleared : a.data.cleared.slice(0, 10);
  return (
    <>
      <LoadError err={a.err} onRetry={a.reload} what="สำรองจ่าย" />
      {a.groups.length === 0 && <p className="py-8 text-center text-muted">ไม่มีบิลสำรองจ่ายรอเบิกคืน<br /><span className="text-sm">บันทึกได้ที่หน้าบันทึก เลือก <b>สำรองจ่าย</b></span></p>}
      {a.groups.map((g) => (
        <Group key={g.key} label={<span className="block"><span className="block">จ่ายโดย {a.entLabel(g.payer)} → ซื้อให้ {a.entLabel(g.target)}</span><span className="tnum flex justify-between gap-3 text-ink"><span>{g.rows.length} ใบ</span><span>รวม {fmt(g.total)}{g.vatTotal > 0 ? ` (VAT ${fmt(g.vatTotal)})` : ""}</span></span></span>}>
          {g.rows.map((r) => (
            <ListCard
              key={r.txId}
              flat
              title={r.contactName || r.description || r.txId}
              amount={fmt(r.netAmount)}
              sub={<><div>{r.contactName ? r.description : ""}</div><div className="text-faint">{[d.date(r.date), `จ่ายจาก ${r.accountName}`, r.taxInvoiceNo ? `ใบกำกับ ${r.taxInvoiceNo}` : "ไม่มีใบกำกับ"].join(" · ")}</div></>}
              onOpen={() => onView(r.txId)}
              openLabel={`ดูบิล ${r.txId}`}
              menuTitle={`${r.contactName || r.txId} · ${fmt(r.netAmount)}`}
              actions={advanceRowActions(a.canWrite).map((x) => ({ ...x, disabled: a.pending, onClick: () => void a.toPersonal(r) }))}
            />
          ))}
          {a.canWrite && <div className="border-t border-line-soft py-2.5"><Button tone="primary" className="min-h-[44px] w-full" disabled={a.pending} onClick={() => setClearKey(g.key)}>ได้เงินคืนแล้ว — เคลีย</Button></div>}
        </Group>
      ))}
      {done.length > 0 && (
        <Group label={`เคลียแล้ว (${a.data.cleared.length})`}>
          {done.map((b) => (
            <ListCard
              key={b.clearId}
              flat
              title={a.entLabel(b.target)}
              amount={fmt(b.total)}
              sub={<><div>{b.payAccount} → {b.refundAccount}</div><div className="text-faint">{d.date(b.date)} · {b.advanceIds.length} ใบ · {b.clearId}</div></>}
              menuTitle={`${b.clearId} · ${fmt(b.total)}`}
              actions={clearedRowActions(a).map((x) => ({ ...x, disabled: a.pending, onClick: () => void a.unclear(b) }))}
            />
          ))}
          {a.data.cleared.length > 10 && <TextBtn tone="brand" onClick={() => setAllCleared((v) => !v)} className="w-full border-t border-line-soft text-center text-sm">{allCleared ? "แสดงแค่ 10 รายการล่าสุด" : `แสดงทั้งหมด ${a.data.cleared.length} รายการ`}</TextBtn>}
        </Group>
      )}
      {active && clearing && <ClearSheet a={a} g={clearing} onClose={() => setClearKey(null)} />}
    </>
  );
}

function ClearSheet({ a, g, onClose }: { a: Advances; g: AdvanceGroup; onClose: () => void }) {
  const d = useDateFmt();
  const c = useAdvanceClear(a, g, true);
  const [pick, setPick] = useState<"pay" | "refund" | null>(null);
  const opts = (pick === "pay" ? c.payOptions : c.refundOptions).map((x) => ({ value: x.account_name, label: x.account_name }));
  return (
    <Modal title="เคลียสำรองจ่าย" busy={a.pending} onClose={onClose}
      footer={<Button tone="primary" className={BIG} pending={a.pending} disabled={c.problem !== null} onClick={() => void c.save(onClose)}>เคลีย {c.chosen.length} ใบ · {fmt(c.chosenSum)}</Button>}>
      <p className="mb-1 text-sm text-muted">เลือกใบที่ {a.entLabel(g.target)} จ่ายคืนแล้ว</p>
      {g.rows.map((r) => (
        <CheckRow key={r.txId} on={c.sel.includes(r.txId)} onChange={(v) => c.toggle(r.txId, v)} title={r.contactName || r.description || r.txId} amount={fmt(r.netAmount)}
          sub={[d.date(r.date), r.contactName ? r.description : ""].filter(Boolean).join(" · ")} />
      ))}
      {/* 🪤 ชื่อกิจการยาวห้ามอยู่ในป้ายของแถว — บีบชื่อบัญชีจนเหลือทีละตัวอักษร */}
      <PickRow label="จ่ายคืนจากบัญชี" note={`บัญชีของ ${a.entLabel(g.target)}`} value={c.payAccount} miss onClick={() => setPick("pay")} />
      <PickRow label="รับเงินคืนเข้าบัญชี" note={`บัญชีของ ${a.entLabel(g.payer)}`} value={c.effRefund} miss onClick={() => setPick("refund")} />
      <div className="border-t border-line-soft pt-3"><DateChips label="วันที่เคลีย (วันที่บริษัทโอน)" value={c.date} today={todayISO()} onChange={c.setDate} /></div>
      {c.problem && <p className="mt-3 text-sm text-warn">ยังกดไม่ได้: {c.problem}</p>}
      {c.warn && <p className="mt-2 text-sm text-warn">{c.warn}</p>}
      <p className="mt-2 text-sm text-muted">บิลรายจ่ายของ {a.entLabel(g.target)} จะลงวันที่เคลีย (วันที่ใบกำกับคงตามใบจริง) — ภาษีซื้อเข้า ภพ.30 เดือนที่เคลีย</p>
      {pick && <PickSheet title={pick === "pay" ? "จ่ายคืนจากบัญชี" : "รับเงินคืนเข้าบัญชี"} value={pick === "pay" ? c.payAccount : c.effRefund} options={opts} onPick={pick === "pay" ? c.setPayAccount : c.setRefundAccount} onClose={() => setPick(null)} />}
    </Modal>
  );
}

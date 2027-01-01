"use client";

/**
 * บัญชี & เงินสดบนมือถือ (D251) — การ์ดต่อบัญชี (คงเหลือ · เข้า/ออกในช่วง) → statement เป็นแผ่น → แตะบรรทัดดูบิล
 * ★ วางอย่างเดียว: ยอด · statement · การโอน · สิทธิ์ อยู่ใน `AccountsTab` ชุดเดียวกับจอคอม
 */
import { useState } from "react";
import { addDaysISO } from "@/lib/accounting/entryForm";
import { dayLabel } from "@/lib/accounting/billDays";
import { transferMissing } from "@/lib/accounting/bankAccounts";
import { AMOUNT_DIR_CLASS, accountRowActions } from "@/lib/accounting/rowActions";
import type { StatementMonth } from "@/lib/accounting/ledger";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconMoney } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonCard, SkeletonText } from "@/lib/shared/page";
import type { usePeriod } from "@/lib/shared/periodPicker";
import { isCurrent } from "@/lib/shared/periodRange";
import { BIG, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { Modal } from "@/lib/shared/ui";
import type { Balances, Statement } from "./AccountsTab";
import { DateChips, PeriodBar, StickyBar } from "./phoneParts";
import { Badge, Field, LoadError, NumBox, TextInput, fmt, todayISO } from "./ui";

export type TransferForm = {
  from: string; setFrom: (v: string) => void; to: string; setTo: (v: string) => void;
  amount: number; setAmount: (v: number) => void; date: string; setDate: (v: string) => void; note: string; setNote: (v: string) => void;
  accounts: string[]; blocked: string | null; pending: boolean; save: (done: () => void) => void;
};

export function AccountsPhone(p: {
  active: boolean;
  period: ReturnType<typeof usePeriod>;
  /** เปลี่ยนช่วงแล้วกำลังอ่านใหม่ — เลขเดิมจางไว้ ไม่ให้เข้าใจว่าเป็นของช่วงใหม่ */
  balTitle: string; bal: Balances | null; busy: boolean; err: boolean; reload: () => void;
  canWrite: boolean; entityId: string;
  openAcc: string | null; onOpen: (acc: string) => void; onCloseAcc: () => void;
  stmt: Statement | null; stmtErr: boolean; stmtReload: () => void;
  /** แถวที่ i เป็นแถวสุดท้ายของเดือน → ยอดสรุปเดือนนั้น (ดูหลายเดือน) */
  monthEnd: (i: number) => StatementMonth | undefined;
  onView: (txId: string) => void;
  transfer: TransferForm;
}) {
  const [sending, setSending] = useState(false);
  const { bal, period } = p;
  const now = period.value.kind === "all" ? "ทั้งหมด" : isCurrent(period.value, period.today) ? (period.value.kind === "month" ? "เดือนนี้" : "ปีนี้") : "ในช่วงนี้";
  return (
    <div>
      <StickyBar><PeriodBar period={period} dateLabel="วันที่เงินเข้า/ออกจริง" /></StickyBar>
      <LoadError err={p.err} onRetry={p.reload} what="ยอดคงเหลือ" />
      {period.error ? <p className="py-6 text-center text-sm text-warn">{period.error}</p> : !bal ? (p.err ? <p className="py-6 text-center text-muted">โหลดไม่สำเร็จ</p> : <SkeletonCard rows={4} cols={1} />) : (
        <div aria-busy={p.busy} className={`space-y-2 ${p.busy ? "opacity-50" : ""}`}>
          <div className="rounded-xl bg-raised p-3">
            <div className="text-sm text-muted">{p.balTitle}</div>
            <div className="tnum text-2xl font-bold text-ink">{fmt(bal.grandTotal)}</div>
          </div>
          {bal.balances.map((b, i) => (
            <ListCard
              key={b.accountType}
              hint={i === 0}
              title={<span className="text-sm font-medium text-muted">{b.accountType}{b.shared ? <Badge tone="neutral" className="ml-1">ใช้ร่วม</Badge> : null}</span>}
              onOpen={() => p.onOpen(b.accountType)}
              openLabel={`ดู statement ${b.accountType}`}
              menuTitle={b.accountType}
              actions={accountRowActions({ canWrite: p.canWrite, entityId: p.entityId, usable: p.transfer.accounts.includes(b.accountType) })
                .map((a) => ({ ...a, icon: <IconMoney size={18} />, onClick: () => { p.transfer.setFrom(b.accountType); if (p.transfer.to === b.accountType) p.transfer.setTo(""); setSending(true); } }))}
            >
              <div className="tnum text-2xl font-bold text-ink">{fmt(b.balance)}</div>
              <div className="tnum mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted">
                <span>{now} เข้า <span className="text-ok">{fmt(b.rangeIn)}</span></span><span>ออก <span className="text-crit">{fmt(b.rangeOut)}</span></span>
              </div>
            </ListCard>
          ))}
          {bal.balances.length === 0 && <p className="py-6 text-center text-muted">ยังไม่มีบัญชีเงินของกิจการนี้ — เพิ่มที่ ตั้งค่า</p>}
          {p.canWrite && bal.balances.length > 0 && <Button tone="primary" className="min-h-[48px] w-full text-base" onClick={() => setSending(true)}>โอนระหว่างบัญชี</Button>}
        </div>
      )}

      {/* ออกจากแท็บแล้วกลับมา statement ที่เปิดค้างต้องยังอยู่ (D243) — แค่ไม่วาดแผ่นตอนอยู่แท็บอื่น */}
      {p.active && p.openAcc && <StatementSheet p={p} acc={p.openAcc} />}
      {p.active && sending && <TransferSheet t={p.transfer} onClose={() => setSending(false)} />}
    </div>
  );
}

type SheetProps = Parameters<typeof AccountsPhone>[0];

/** ล่าสุดอยู่บน · ดูหลายเดือน = คั่นด้วยยอดสรุปของแต่ละเดือน */
function StatementSheet({ p, acc }: { p: SheetProps; acc: string }) {
  const d = useDateFmt();
  const { stmt, period } = p;
  const groups: { month?: StatementMonth; rows: Statement["rows"] }[] = [];
  for (let i = (stmt?.rows.length ?? 0) - 1; i >= 0; i--) {
    const m = p.monthEnd(i);
    if (m || groups.length === 0) groups.push({ month: m, rows: [] });
    groups[groups.length - 1].rows.push(stmt!.rows[i]);
  }
  return (
    <Modal title={acc} onClose={p.onCloseAcc}>
      <PeriodBar period={period} dateLabel="วันที่เงินเข้า/ออกจริง" />
      {period.error ? <p className="py-6 text-center text-sm text-warn">{period.error}</p> : (
        <>
          <LoadError err={p.stmtErr} onRetry={p.stmtReload} what="statement" />
          {!stmt ? (p.stmtErr ? <p className="py-6 text-center text-muted">โหลดไม่สำเร็จ</p> : <SkeletonText lines={6} what="statement" />) : (
            <>
              <div className="py-3 text-center">
                <div className="text-sm text-muted">คงเหลือ</div>
                <div className="tnum text-3xl font-bold text-ink">{fmt(stmt.closingBalance)}</div>
                <div className="tnum mt-1 text-sm text-muted">ยกมา {fmt(stmt.openingBalance)} · {stmt.rows.length} รายการ{!period.range.from && " (ยกมา = ยอดตั้งต้นของบัญชี)"}</div>
              </div>
              {stmt.rows.length === 0 && <p className="py-3 text-center text-muted">ไม่มีรายการในช่วงนี้</p>}
              {groups.map((g) => (
                <Group key={g.rows[0].txId} label={g.month && (
                  <span className="tnum block">
                    <span className="flex justify-between gap-3 text-ink"><span>{d.month(g.month.month)} · {g.month.count} รายการ</span><span>คงเหลือ {fmt(g.month.closingBalance)}</span></span>
                    <span className="flex gap-3 font-medium"><span className="text-ok">เข้า {fmt(g.month.totalIn)}</span><span className="text-crit">ออก {fmt(g.month.totalOut)}</span></span>
                  </span>
                )}>
                  {g.rows.map((r) => (
                    <ListCard
                      key={r.txId}
                      flat
                      title={r.description || r.contactName || r.type}
                      amount={r.credit
                        ? <span className={AMOUNT_DIR_CLASS.in}>+{fmt(r.credit)}</span>
                        : r.debit ? <span className={AMOUNT_DIR_CLASS.out}>−{fmt(r.debit)}</span> : fmt(0)}
                      sub={[dayLabel(r.date, period.today, addDaysISO(period.today, -1), d.date), r.category || r.type].join(" · ")}
                      meta={fmt(r.runningBalance)}
                      onOpen={() => p.onView(r.txId)}
                      openLabel={`ดูบิล ${r.txId}`}
                    />
                  ))}
                </Group>
              ))}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

/** ค่าที่กรอกไว้อยู่ใน AccountsTab — ลากแผ่นลงแล้วเปิดใหม่ยังอยู่ครบ */
function TransferSheet({ t, onClose }: { t: TransferForm; onClose: () => void }) {
  const [pick, setPick] = useState<"from" | "to" | null>(null);
  // ปุ่มเทาต้องบอกว่ายังขาดอะไร (D83)
  const why = t.blocked ?? (t.from && t.from === t.to ? "บัญชีต้นทางกับปลายทางเป็นบัญชีเดียวกัน" : transferMissing(t));
  return (
    <Modal title="โอนระหว่างบัญชี" busy={t.pending} onClose={onClose}
      footer={<Button tone="primary" className={BIG} pending={t.pending} disabled={!!why} onClick={() => t.save(onClose)}>{t.amount > 0 ? `โอน ${fmt(t.amount)}` : "โอนเงิน"}</Button>}>
      <PickRow label="จากบัญชี" value={t.from} onClick={() => setPick("from")} />
      <PickRow label="ไปบัญชี" value={t.to} onClick={() => setPick("to")} />
      <div className="space-y-3 border-t border-line-soft pt-3">
        <Field label="จำนวนเงิน"><NumBox value={t.amount} blankZero placeholder="0.00" onChange={(v) => t.setAmount(v === "" ? 0 : v)} className="min-h-[52px] text-right text-2xl font-semibold" /></Field>
        <DateChips label="วันที่" value={t.date} today={todayISO()} onChange={t.setDate} />
        <Field label="หมายเหตุ"><TextInput value={t.note} onChange={(e) => t.setNote(e.target.value)} /></Field>
        {why && <p className={`text-sm ${t.blocked ? "text-warn" : "text-muted"}`}>{why}</p>}
      </div>
      {pick && (
        <PickSheet title={pick === "from" ? "จากบัญชี" : "ไปบัญชี"} value={pick === "from" ? t.from : t.to}
          options={t.accounts.filter((a) => a !== (pick === "from" ? t.to : t.from)).map((a) => ({ value: a, label: a }))}
          onPick={pick === "from" ? t.setFrom : t.setTo} onClose={() => setPick(null)} />
      )}
    </Modal>
  );
}

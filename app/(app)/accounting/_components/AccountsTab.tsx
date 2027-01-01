"use client";

import { Fragment, useEffect, useState } from "react";
import { getBalancesAction, getStatementAction, saveTransferAction } from "../actions";
import type { Bootstrap } from "./types";
import { accountsFor, transferBlockedText } from "@/lib/accounting/bankAccounts";
import { Badge, Card, Field, NumBox, Select, TextInput, fmt, todayISO, useSaver, useRead, LoadError } from "./ui";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { rangeText } from "@/lib/shared/periodRange";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonCard, SkeletonTable } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { can, toRole } from "@/lib/shared/roles";
import { AccountsPhone } from "./AccountsPhone";
import { BillDetailModal, BillSheet } from "./BillDetail";

export type Balances = Awaited<ReturnType<typeof getBalancesAction>>;
export type Statement = Awaited<ReturnType<typeof getStatementAction>>;

export function AccountsTab({ boot, entityId, active }: { boot: Bootstrap; entityId: string; active: boolean }) {
  const d = useDateFmt();
  const f = { fmt: d.fmt, date: d.date, month: d.month };
  const [openAcc, setOpenAcc] = useState<string | null>(null);
  // D243 — บิลที่กดดูจากแถวใน statement
  const [viewTx, setViewTx] = useState<string | null>(null);
  // D201 — ตัวเลือกช่วงเวลาตัวกลางของแท็บนี้ (ค่าเริ่มต้นเดือนนี้) · คุมทั้งยอดคงเหลือ (ณ วันสุดท้ายของช่วง) และ statement
  const period = usePeriod(bangkokDateISO());
  const range = period.range;
  const rangeErr = period.error;
  // ยอดคงเหลือ ณ วันสุดท้ายของช่วง · ไม่จำกัดปลาย (ทั้งหมด/เลือกเองเว้นช่องท้าย) = นับทุกรายการ
  const upTo = range.to ?? "";
  const { pending, run, setMsg } = useSaver();

  // โอนระหว่างบัญชี
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState(0);
  const [tdate, setTdate] = useState(todayISO());
  const [note, setNote] = useState("");

  // บัญชีที่เลือกได้ในหน้าโอน = เฉพาะที่ผูกกับกิจการนี้ (ว่าง = ใช้ร่วมทุกกิจการ)
  const accountOptions = accountsFor(boot.accounts, entityId);
  const transferBlocked = transferBlockedText(entityId);
  // D244 — ไม่มีสิทธิ์บันทึก = ไม่มีการ์ดโอนเงิน/ปุ่มโอน (เดิมโชว์แล้วกดไปเจอ error จาก DB)
  const canWrite = can(toRole(boot.role), "acct.write");
  const phone = usePhone();

  // 🚨 D89 — ยอดคงเหลือทุกบัญชีมาจากที่นี่ · อ่านไม่ได้ต้องฟ้อง ไม่ใช่โชว์ยอดที่ขาดยอดยกมา
  const { data: bal, err, reload, refreshing } = useRead<Balances>(
    () => getBalancesAction(range, entityId),
    [range.from, range.to, entityId],
    { skip: !active },
  );
  // D243 — ปิด statement เฉพาะตอนเปลี่ยนกิจการ (รายชื่อบัญชีเปลี่ยน) · ห้ามใส่ active ใน deps:
  //   เดิมใส่ไว้ ⇒ ไปแท็บอื่นแล้วกลับมา statement ที่เปิดค้างไว้ถูกปิดทุกครั้ง
  useEffect(() => { setOpenAcc(null); }, [entityId]);
  // ออกจากแท็บ (รวมปุ่มย้อนกลับของเบราว์เซอร์) = ปิดป๊อปอัพ ไม่งั้นป๊อปอัพซ่อนไปกับแท็บแต่หน้ายังล็อกเลื่อนอยู่
  useEffect(() => { if (!active) setViewTx(null); }, [active]);

  const { data: stmtData, err: stmtErr, reload: stmtReload } = useRead<Statement>(
    () => getStatementAction(openAcc ?? "", range),
    [openAcc, range.from, range.to],
    { skip: !active || !openAcc || !!rangeErr },
  );
  // 🪤 useRead เก็บก้อนเดิมไว้ระหว่างโหลด ⇒ ต้องเช็คว่าเป็นของบัญชี+ช่วงที่กำลังดู ไม่งั้นโชว์ statement บัญชีอื่น (D81)
  const stmt = stmtData && stmtData.accountType === openAcc && stmtData.range.from === range.from && stmtData.range.to === range.to ? stmtData : null;
  const monthOf = new Map((stmt?.months ?? []).map((m) => [m.month, m]));
  // หลายเดือน = แทรกแถวสรุปท้ายเดือน (ช่วงภายในเดือนเดียวไม่ต้อง)
  const multi = !(range.from && range.to && range.from.slice(0, 7) === range.to.slice(0, 7));
  /** แถวที่ i เป็นแถวสุดท้ายของเดือน → ยอดสรุปเดือนนั้น (ใช้ทั้งตารางและการ์ด) */
  const monthEnd = (i: number) => {
    const mo = stmt?.rows[i]?.date.slice(0, 7);
    return multi && mo && stmt?.rows[i + 1]?.date.slice(0, 7) !== mo ? monthOf.get(mo) : undefined;
  };

  function doTransfer(done?: () => void) {
    if (transferBlocked) { setMsg({ ok: false, text: transferBlocked }); return; }
    if (!from || !to || amount <= 0) { setMsg({ ok: false, text: "กรอกบัญชีต้นทาง/ปลายทาง + จำนวนเงิน" }); return; }
    run(() => saveTransferAction({ from, to, amount, date: tdate, note, entityId }), "โอนเรียบร้อย", () => { setAmount(0); setNote(""); reload(); stmtReload(); done?.(); });
  }

  const balTitle = rangeErr ? "ยอดคงเหลือทุกบัญชี" : upTo ? `ยอดคงเหลือทุกบัญชี ณ ${d.date(upTo)}` : "ยอดคงเหลือทุกบัญชี (นับทุกรายการ)";

  return (
    <>
    {phone && (
      <AccountsPhone
        active={active} period={period} balTitle={balTitle} bal={bal} busy={refreshing} err={err} reload={reload} canWrite={canWrite} entityId={entityId}
        openAcc={openAcc} onOpen={setOpenAcc} onCloseAcc={() => setOpenAcc(null)} stmt={stmt} stmtErr={stmtErr} stmtReload={stmtReload} monthEnd={monthEnd} onView={setViewTx}
        transfer={{ from, setFrom, to, setTo, amount, setAmount, date: tdate, setDate: setTdate, note, setNote, accounts: accountOptions.map((a) => a.account_name), blocked: transferBlocked, pending, save: doTransfer }}
      />
    )}
    {!phone && (<>
    {/* ก่อนรู้ว่าเป็นมือถือ (server วาดจอคอมมา) มือถือเห็นโครงร่าง ไม่ใช่ตารางแวบหนึ่ง */}
    <div className="md:hidden"><SkeletonCard rows={4} cols={1} /></div>
    <div className="max-md:hidden"><div className="space-y-4">
      <Card title="ช่วงเวลา">
        <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} dateLabel="วันที่เงินเข้า/ออกจริง" />
        <p className="mt-1 text-xs text-faint">ใช้กับยอดคงเหลือ (ณ วันสุดท้ายของช่วง) และ statement ด้านล่าง</p>
      </Card>

      <Card title={balTitle} help="ป้าย “ใช้ร่วม” = ใช้ได้หลายกิจการ">
        <LoadError err={err} onRetry={reload} what="ยอดคงเหลือ" />
        {!bal ? (err ? <p className="text-faint">— โหลดไม่สำเร็จ —</p> : <SkeletonTable rows={3} cols={6} what="ยอดคงเหลือ" />) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr className="text-left text-faint"><th>บัญชี</th><th className="num">ยอดยกมา</th><th className="num">เข้า</th><th className="num">ออก</th><th className="num">คงเหลือ</th><th></th></tr></thead>
              <tbody>
                {bal.balances.map((b) => (
                  <tr key={b.accountType}>
                    <td>{b.accountType}{b.shared ? <Badge tone="neutral" className="ml-1">ใช้ร่วม</Badge> : null}</td>
                    <td className="num">{fmt(b.openingBalance)}</td>
                    <td className="text-ok num">{fmt(b.totalIn)}</td>
                    <td className="text-crit num">{fmt(b.totalOut)}</td>
                    <td className="font-semibold num">{fmt(b.balance)}</td>
                    <td><Button size="sm" onClick={() => setOpenAcc(b.accountType)}>statement</Button></td>
                  </tr>
                ))}
                <tr className="border-t-2 border-line font-semibold"><td>รวมทุกบัญชี</td><td colSpan={3}></td><td className="num">{fmt(bal.grandTotal)}</td><td></td></tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="scroll-mt-16 empty:hidden">
      {/* มือถือ = แผ่นใน AccountsPhone */}
      {!phone && openAcc && (
        <Card title={`Statement: ${openAcc} — ${rangeText(range, f)}`}>
          {rangeErr ? <p className="text-sm text-warn">{rangeErr}</p> : (
            <>
              <LoadError err={stmtErr} onRetry={stmtReload} what="statement" />
              {!stmt ? (stmtErr ? <p className="text-faint">— โหลดไม่สำเร็จ —</p> : <SkeletonTable rows={5} cols={6} what="statement" />) : (
                <>
                <p className="mb-2 text-sm text-muted">
                  ยอดยกมา: <b>{fmt(stmt.openingBalance)}</b> · ยอดยกไป: <b>{fmt(stmt.closingBalance)}</b> · {stmt.rows.length} รายการ
                  {!range.from && <span className="text-xs text-faint"> (ยอดยกมา = ยอดตั้งต้นของบัญชี)</span>}
                </p>
                <div className="overflow-x-auto">
                  <table className="tbl">
                    <thead><tr className="text-left text-faint"><th>วันที่</th><th>ประเภท</th><th>รายละเอียด</th><th className="num">เดบิต</th><th className="num">เครดิต</th><th className="num">คงเหลือ</th><th></th></tr></thead>
                    <tbody>
                      {stmt.rows.length === 0 ? <tr><td colSpan={7} className="p-3 text-center text-faint">ไม่มีรายการในช่วงนี้</td></tr> :
                        stmt.rows.map((r, i) => {
                          const m = monthEnd(i);
                          return (
                            <Fragment key={r.txId}>
                              <tr>
                                <td className="whitespace-nowrap">{d.date(r.date)}</td>
                                <td>{r.type}</td><td>{r.description || r.contactName}</td>
                                <td className="text-crit num">{r.debit ? fmt(r.debit) : ""}</td>
                                <td className="text-ok num">{r.credit ? fmt(r.credit) : ""}</td>
                                <td className="num">{fmt(r.runningBalance)}</td>
                                <td className="act"><Button size="sm" onClick={() => setViewTx(r.txId)} aria-label={`ดูบิล ${r.txId}`}>ดูบิล</Button></td>
                              </tr>
                              {m && (
                                <tr className="border-b-2 border-line bg-raised font-semibold">
                                  <td colSpan={3}>สรุปเดือน {d.month(m.month)} · {m.count} รายการ</td>
                                  <td className="text-crit num">{fmt(m.totalOut)}</td>
                                  <td className="text-ok num">{fmt(m.totalIn)}</td>
                                  <td className="num">{fmt(m.closingBalance)}</td>
                                  <td></td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </>
          )}
        </Card>
      )}
      </div>

      {canWrite && <div className="scroll-mt-16"><Card title="โอนเงินระหว่างบัญชี">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="จากบัญชี"><Select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">— เลือก —</option>{accountOptions.map((a) => <option key={a.account_name} value={a.account_name}>{a.account_name}</option>)}</Select></Field>
          <Field label="ไปบัญชี"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">— เลือก —</option>{accountOptions.map((a) => <option key={a.account_name} value={a.account_name}>{a.account_name}</option>)}</Select></Field>
          <Field label="จำนวนเงิน"><NumBox value={amount} blankZero onChange={(v) => setAmount(v === "" ? 0 : v)} /></Field>
          <Field label="วันที่"><TextInput type="date" value={tdate} onChange={(e) => setTdate(e.target.value)} /></Field>
          <div className="col-span-2 md:col-span-4"><Field label="หมายเหตุ"><TextInput value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
        </div>
        {/* Y3 (D182) — เลือก "ทุกกิจการ" อยู่ = ปุ่มเทา + เหตุผลบนจอ (D83) แทนการปล่อยให้ FK ล้ม */}
        {transferBlocked && <p className="mt-3 text-sm text-warn">{transferBlocked}</p>}
        <div className="mt-3"><Button tone="primary" pending={pending} disabled={!!transferBlocked} onClick={() => doTransfer()}>โอนเงิน</Button></div>
      </Card></div>}
    </div></div>
    </>)}
    {viewTx && (phone
      ? <BillSheet key={viewTx} txId={viewTx} entities={boot.entities} onClose={() => setViewTx(null)} />
      : <BillDetailModal key={viewTx} txId={viewTx} entities={boot.entities} onClose={() => setViewTx(null)} />)}
    </>
  );
}

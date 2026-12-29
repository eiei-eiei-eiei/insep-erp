"use client";

import { useConfirm } from "@/lib/shared/ui";
import { Fragment, useEffect, useState } from "react";
import { getApArAction, settleApArAction, voidTransactionAction } from "../actions";
import type { Bootstrap } from "./types";
import { AdvanceCard } from "./AdvanceCard";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { Card, Field, Select, TextInput, fmt, todayISO, useSaver, useRead, LoadError } from "./ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ActionRow, Button, SkeletonCard } from "@/lib/shared/page";
import { AMOUNT_DIR_CLASS, apArRowActions, voidConfirm, type ApArActionKey } from "@/lib/accounting/rowActions";
import { can, toRole } from "@/lib/shared/roles";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { IconClose, IconMoney } from "@/lib/shared/icons";
import { BillDetailModal } from "./BillDetail";

type ApAr = Awaited<ReturnType<typeof getApArAction>>;
type Row = ApAr["payable"][number];
const ACTION_ICON: Record<ApArActionKey, React.ReactNode> = { settle: <IconMoney size={18} />, void: <IconClose size={18} /> };

export function ApArTab({ boot, entityId, active }: { boot: Bootstrap; entityId: string; active: boolean }) {

  const { pending, run, setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const d = useDateFmt();
  const [settleId, setSettleId] = useState<string | null>(null);
  const [acc, setAcc] = useState("");
  const [payDate, setPayDate] = useState(todayISO());
  const accountOptions = accountsFor(boot.accounts, entityId);
  // D244 — ผู้ดูอย่างเดียวไม่เห็นปุ่มชำระ/ยกเลิก (เดิมโชว์แล้วกดไปเจอ error จาก DB)
  const canWrite = can(toRole(boot.role), "acct.write");
  const phone = usePhone();
  const [viewTx, setViewTx] = useState<string | null>(null);
  useEffect(() => { if (!active) setViewTx(null); }, [active]);

  // 🚨 D89 — รับ throw จากชั้นอ่าน ไม่งั้นหน้าลูกหนี้-เจ้าหนี้ค้างที่ "กำลังโหลด…"
  const { data, loading, err, reload } = useRead<ApAr>(
    () => getApArAction(entityId),
    [entityId],
    { skip: !active },
  );

  /**
   * เปิด/ปิดแถวชำระ — 🪤 เปิดแถวใหม่ต้องล้างบัญชี/วันที่ทุกครั้ง
   * เดิม state ใช้ร่วมทุกแถว: ชำระใบแรกเข้า "กสิกร" วันที่ 20/10 แล้วเปิดใบถัดไป
   * ช่องยังเติมค่าเดิมไว้ให้ → กดยืนยันเร็ว ๆ = ชำระผิดบัญชี/ผิดวันโดยไม่รู้ตัว (เจอตอนเทส D123)
   */
  function toggleSettle(txId: string) {
    setMsg(null);
    if (settleId === txId) { setSettleId(null); return; }
    setAcc("");
    setPayDate(todayISO());
    setSettleId(txId);
  }

  function doSettle(txId: string) {
    if (!acc) { setMsg({ ok: false, text: "เลือกบัญชีที่ใช้ชำระ" }); return; }
    run(() => settleApArAction({ txId, accountName: acc, paymentDate: payDate }), "บันทึกการชำระเรียบร้อย", () => { setSettleId(null); reload(); });
  }
  async function doVoid(r: Row) {
    if (!(await ask(voidConfirm({ group: r.poGroupId })))) return;
    run(() => voidTransactionAction(r.transactionId), "ยกเลิกเรียบร้อย", reload);
  }
  // ใครกดอะไรได้ = apArRowActions ที่เดียว (ตาราง + การ์ด) · บิลที่ระบบอื่นสร้าง: ยกเลิก = เทา + เหตุผล ชำระยังทำได้ (D230)
  const actionsOf = (r: Row) => {
    const go: Record<ApArActionKey, () => void> = { settle: () => toggleSettle(r.transactionId), void: () => doVoid(r) };
    return apArRowActions(r, canWrite).map((a) => ({ ...a, onClick: go[a.key], icon: ACTION_ICON[a.key], disabled: pending }));
  };
  const settleForm = (r: Row) => (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="บัญชีที่ใช้ชำระ"><Select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">— เลือก —</option>{accountOptions.map((a) => <option key={a.account_name} value={a.account_name}>{a.account_name}</option>)}</Select></Field>
        <Field label="วันที่ชำระ"><TextInput type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
        <Button tone="primary" pending={pending} onClick={() => doSettle(r.transactionId)}>ยืนยันชำระ</Button>
      </div>
      <p className="mt-1 text-xs text-faint">
        ยอดเงินในบัญชีจะขยับในวันที่ชำระ · บิลยังอยู่ในรายงานภาษีเดือนเดิม ({d.month(r.date)}) ไม่ย้ายตามวันที่ชำระ
      </p>
    </>
  );

  if (err && !data) return <LoadError err onRetry={reload} what="ยอดลูกหนี้-เจ้าหนี้" />;
  // D184 — โครงร่าง 3 การ์ด (เจ้าหนี้ · ลูกหนี้ · ยอดค้างจากออเดอร์) แทนตัวหนังสือ
  if (loading || !data) return (
    <div className="space-y-4">
      <SkeletonCard rows={3} cols={6} what="ยอดลูกหนี้-เจ้าหนี้" />
      <SkeletonCard rows={2} cols={6} />
      <SkeletonCard rows={2} cols={4} />
    </div>
  );

  const table = (title: string, rows: ApAr["payable"], total: number, dir: "in" | "out") => (
    <Card title={`${title} — รวม ${fmt(total)} บาท`}>
      {rows.length === 0 ? <p className="text-sm text-faint">ไม่มีรายการค้าง</p> : phone ? (
        <div className="space-y-2">
          {rows.map((r, i) => {
            const acts = actionsOf(r);
            const settle = acts.find((a) => a.key === "settle");
            const open = settleId === r.transactionId;
            return (
              <ListCard
                key={r.transactionId}
                hint={i === 0}
                title={r.contactName || r.description || "—"}
                amount={<span className={AMOUNT_DIR_CLASS[dir]}>{fmt(r.amount)}</span>}
                sub={<>
                  <div>{[r.contactName ? r.description : "", r.installment ? `งวด ${r.installment}` : ""].filter(Boolean).join(" · ")}</div>
                  <div className="text-faint">{[`บิล ${d.date(r.date)}`, r.dueDate ? `ครบกำหนด ${d.date(r.dueDate)}` : ""].filter(Boolean).join(" · ")}</div>
                </>}
                onOpen={() => setViewTx(r.transactionId)}
                openLabel={`ดูบิล ${r.transactionId}`}
                menuTitle={`${r.contactName || r.description} · ${fmt(r.amount)}`}
                actions={acts}
                below={open && <div className="border-t border-line-soft bg-raised p-3">{settleForm(r)}</div>}
              >
                {settle && <Button onClick={settle.onClick} disabled={settle.disabled} aria-expanded={open} className="w-full">{open ? "ปิดช่องชำระ" : settle.label}</Button>}
              </ListCard>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr className="text-left text-faint"><th>วันที่</th><th>คู่ค้า</th><th>รายละเอียด</th><th>ครบกำหนด</th><th className="num">ยอด</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const acts = actionsOf(r);
                const lock = acts.find((a) => a.reason)?.reason;
                const btn = (key: ApArActionKey) => {
                  const a = acts.find((x) => x.key === key);
                  return a && <Button size="sm" tone={a.tone} disabled={a.disabled || Boolean(a.reason)} aria-expanded={key === "settle" ? settleId === r.transactionId : undefined} onClick={a.onClick}>{a.label}</Button>;
                };
                return (
                <Fragment key={r.transactionId}>
                  <tr>
                    <td className="whitespace-nowrap">{d.date(r.date)}</td>
                    <td>{r.contactName}</td>
                    <td>{r.description}{r.installment ? ` [งวด ${r.installment}]` : ""}</td>
                    <td className="whitespace-nowrap">{d.date(r.dueDate)}</td>
                    <td className={`p-1 text-right font-medium ${AMOUNT_DIR_CLASS[dir]}`}>{fmt(r.amount)}</td>
                    <td>
                      {/* D184 — ชำระ = ปุ่มรอง · ยกเลิก = ปุ่มอันตรายแยกด้วยเส้นคั่น (กันนิ้วพลาด) */}
                      {acts.length > 0 && <ActionRow compact danger={btn("void")}>{btn("settle")}</ActionRow>}
                      {lock && <p className="mt-1 max-w-[16rem] text-xs text-faint">{lock}</p>}
                    </td>
                  </tr>
                  {settleId === r.transactionId && (
                    <tr className="bg-raised">
                      <td colSpan={6}>{settleForm(r)}</td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );

  return (
    <div className="space-y-4">
      {confirmNode}
      {viewTx && <BillDetailModal key={viewTx} txId={viewTx} entities={boot.entities} onClose={() => setViewTx(null)} />}
      {/* D119 — สำรองจ่ายรอเบิกคืน (เงินที่จ่ายแทนไปแล้ว ไม่ใช่หนี้ค้าง — จึงแยกการ์ดจาก AP/AR) */}
      <AdvanceCard boot={boot} entityId={entityId} active={active} />
      {table("เจ้าหนี้ (AP) — เราต้องจ่าย", data.payable, data.totalAP, "out")}
      {table("ลูกหนี้ (AR) — เขาต้องจ่ายเรา", data.receivable, data.totalAR, "in")}
      <Card title={`ยอดค้างจากออเดอร์ขาย${data.salesEntity ? ` ของกิจการ ${data.salesEntity}` : ""} (${data.salesOutstanding.length}) — อ่านอย่างเดียว`}>
        {/* D190 — ออเดอร์ขายเป็นของกิจการที่เลือกบนแถบบนเท่านั้น (ไม่ตามตัวกรองกิจการของหน้านี้) */}
        {data.salesHidden ? (
          <p className="text-sm text-faint">
            ออเดอร์ขายแสดงตามกิจการที่เลือกบนแถบบน (ตอนนี้ {data.salesEntity || "—"}) — จะดูออเดอร์ของกิจการ {entityId} ให้สลับแถบบนเป็นกิจการนั้น
          </p>
        ) : data.salesOutstanding.length === 0 ? <p className="text-sm text-faint">ไม่มียอดค้างจากออเดอร์ขาย</p> : (
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead><tr className="text-left text-faint"><th>ออเดอร์</th><th>ลูกค้า</th><th>สถานะ</th><th className="num">ยอดค้าง</th></tr></thead>
              <tbody>
                {data.salesOutstanding.map((r) => (
                  <tr key={r.quNo}><td className="c-k" data-l="ออเดอร์">{r.orderNo || r.quNo}</td><td className="c-t">{r.customerName}</td><td className="c-k" data-l="สถานะ">{r.status}</td><td className="c-a num">{fmt(r.outstanding)}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-faint">ไปกดเก็บเงินได้ที่ workspace ขาย (แก้ T2 — เห็นลูกหนี้ครบในที่เดียว)</p>
          </div>
        )}
      </Card>
    </div>
  );
}

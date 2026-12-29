"use client";

import { useMemo, useState } from "react";
import { getAdvancesAction, clearAdvancesAction, unclearAdvancesAction, advanceToPersonalAction } from "../actions";
import type { Bootstrap } from "./types";
import { Card, Field, RowBtn, Select, TextInput, fmt, todayISO, useSaver, useRead, LoadError } from "./ui";
import { CellCheck, TextBtn, useConfirm } from "@/lib/shared/ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { can, toRole } from "@/lib/shared/roles";
import {
  groupPendingAdvances,
  clearSelectionProblem,
  defaultRefundAccount,
  staleInvoiceWarn,
  accountsOf,
  type AdvanceGroup,
  type AdvanceRow,
} from "@/lib/accounting/advance";
import { Button, SkeletonCard } from "@/lib/shared/page";

type Data = Awaited<ReturnType<typeof getAdvancesAction>>;

/**
 * D119 — สำรองจ่ายรอเบิกคืน + เคลีย + ถอนการเคลีย (อยู่บนสุดของแท็บลูกหนี้-เจ้าหนี้)
 * ★ ด่าน/ข้อความตัดสินใน lib/accounting/advance (มีเทส A22) · ตัวตัดสินจริงคือ RPC ใน 0086
 */
export function AdvanceCard({ boot, entityId, active }: { boot: Bootstrap; entityId: string; active: boolean }) {
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const d = useDateFmt();
  const role = toRole(boot.role);
  const canWrite = can(role, "acct.write");
  const canUnclear = can(role, "acct.config");
  const [showAllCleared, setShowAllCleared] = useState(false);

  const { data, loading, err, reload } = useRead<Data>(() => getAdvancesAction(entityId), [entityId], { skip: !active });
  const groups = useMemo(() => groupPendingAdvances(data?.pending ?? []), [data]);
  const entName = (id: string) => boot.entities.find((e) => e.entity_id === id)?.name ?? "";
  const entLabel = (id: string) => (entName(id) ? `${id} — ${entName(id)}` : id);

  // กิจการเดียวในระบบ = สำรองจ่ายไม่มีความหมาย และไม่มีข้อมูลเก่า → ไม่ต้องโชว์การ์ดนี้เลย
  if (boot.entities.length < 2 && !(data && (data.pending.length || data.cleared.length))) return null;
  if (err && !data) return <LoadError err onRetry={reload} what="สำรองจ่าย" />;
  if (loading || !data) return <SkeletonCard rows={2} cols={5} what="สำรองจ่าย" />;

  const total = groups.reduce((s, g) => s + g.total, 0);

  async function toPersonal(r: AdvanceRow) {
    const ok = await ask({
      title: "ตัดเป็นค่าใช้จ่ายส่วนตัว?",
      detail:
        `บิล ${r.txId} (${fmt(r.netAmount)} บาท) จะกลายเป็นรายจ่ายของ ${entLabel(r.payer)} แทนการรอเบิกคืนจาก ${entLabel(r.target)}` +
        (r.vatAmount > 0
          ? `\n\nใบกำกับออกในนาม ${entName(r.target) || r.target} จึงขอคืนภาษีซื้อไม่ได้ — VAT ${fmt(r.vatAmount)} บาทรวมเป็นค่าใช้จ่าย (เงินที่จ่ายจริง ${fmt(r.netAmount)} บาทเท่าเดิม)`
          : "") +
        "\n\nทำแล้วกลับเป็นสำรองจ่ายไม่ได้ (ยังแก้หรือยกเลิกบิลได้ที่แท็บค้นบิล)",
      confirmText: "ตัดเป็นค่าใช้จ่ายส่วนตัว",
    });
    if (!ok) return;
    run(() => advanceToPersonalAction(r.txId), `ตัดบิล ${r.txId} เป็นค่าใช้จ่ายส่วนตัวแล้ว`, reload);
  }

  async function unclear(b: Data["cleared"][number]) {
    const ok = await ask({
      title: `ถอนการเคลีย ${b.clearId}?`,
      detail:
        `บิลรายจ่ายของ ${entLabel(b.target)} ${b.billIds.length} ใบ และรายการรับคืน ${fmt(b.total)} บาทเข้า ${b.refundAccount} จะถูกยกเลิก` +
        `\nบิลสำรองจ่าย ${b.advanceIds.length} ใบกลับไปเป็น "รอเบิกคืน"` +
        `\n\nถ้ายื่น ภพ.30 เดือนที่เคลีย (${d.month(b.date)}) ไปแล้ว ยอดภาษีซื้อจะต่างจากที่ยื่น`,
      confirmText: "ถอนการเคลีย",
    });
    if (!ok) return;
    run(() => unclearAdvancesAction(b.clearId), `ถอนการเคลีย ${b.clearId} แล้ว`, reload);
  }

  const cleared = showAllCleared ? data.cleared : data.cleared.slice(0, 10);

  return (
    <>
      {confirmNode}
      <Card title={`สำรองจ่ายรอเบิกคืน — รวม ${fmt(total)} บาท`}>
        {groups.length === 0 ? (
          <p className="text-sm text-faint">ไม่มีบิลสำรองจ่ายรอเบิกคืน · บันทึกได้ที่แท็บบันทึก เลือกประเภท <b>สำรองจ่าย</b></p>
        ) : (
          <div className="space-y-5">
            {groups.map((g) => (
              <AdvanceGroupBlock
                key={g.key}
                g={g}
                boot={boot}
                entLabel={entLabel}
                canWrite={canWrite}
                pending={pending}
                onToPersonal={toPersonal}
                onClear={async (rows, payAccount, refundAccount, date) => {
                  const sum = rows.reduce((s, r) => s + r.netAmount, 0);
                  const ok = await ask({
                    title: `เคลียสำรองจ่าย ${rows.length} ใบ?`,
                    detail:
                      `${entLabel(g.target)} จ่ายคืน ${fmt(sum)} บาท จาก ${payAccount} เข้า ${refundAccount || "บัญชีที่จ่ายออกไป"}` +
                      `\nระบบจะสร้างบิลรายจ่ายของ ${entName(g.target) || g.target} ${rows.length} ใบ ลงวันที่ ${d.date(date)} (ภาษีซื้อเข้า ภพ.30 เดือนนั้น)`,
                    confirmText: "เคลีย",
                  });
                  if (!ok) return false;
                  run(
                    () => clearAdvancesAction({ txIds: rows.map((r) => r.txId), payAccount, refundAccount, date }),
                    `เคลีย ${rows.length} ใบแล้ว — บิลรายจ่ายของ ${entName(g.target) || g.target} อยู่ในแท็บค้นบิล`,
                    reload,
                  );
                  return true;
                }}
              />
            ))}
          </div>
        )}
      </Card>

      {data.cleared.length > 0 && (
        <Card title={`เคลียแล้ว (${data.cleared.length})`}>
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead>
                <tr className="text-left text-faint">
                  <th>วันที่เคลีย</th><th>เลขที่</th><th>ซื้อให้</th><th>จ่ายคืนจาก</th><th>รับคืนเข้า</th>
                  <th className="num">ใบ</th><th className="num">ยอด</th><th></th>
                </tr>
              </thead>
              <tbody>
                {cleared.map((b) => (
                  <tr key={b.clearId}>
                    <td className="c-k whitespace-nowrap" data-l="วันที่เคลีย">{d.date(b.date)}</td>
                    <td className="c-k" data-l="เลขที่">{b.clearId}</td>
                    <td className="c-t">{entLabel(b.target)}</td>
                    <td className="c-k" data-l="จ่ายคืนจาก">{b.payAccount}</td>
                    <td className="c-k" data-l="รับคืนเข้า">{b.refundAccount}</td>
                    <td className="c-k num" data-l="จำนวนใบ">{b.advanceIds.length}</td>
                    <td className="c-a num">{fmt(b.total)}</td>
                    <td className="act c-x">
                      {canWrite && (
                        <>
                          <RowBtn
                            type="button"
                            onClick={() => unclear(b)}
                            disabled={pending || !canUnclear}
                            title={canUnclear ? "ยกเลิกบิลของกิจการปลายทาง + รายการรับคืน แล้วให้บิลสำรองจ่ายกลับไปรอเบิกคืน" : "ถอนการเคลียได้เฉพาะหัวหน้าบัญชีขึ้นไป"}
                          >
                            ถอนการเคลีย
                          </RowBtn>
                          {!canUnclear && <p className="mt-1 text-xs text-faint">ถอนได้เฉพาะหัวหน้าบัญชีขึ้นไป</p>}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.cleared.length > 10 && (
            <TextBtn tone="inherit" onClick={() => setShowAllCleared((v) => !v)} className="mt-2 text-sm text-muted hover:underline">
              {showAllCleared ? "แสดงแค่ 10 รายการล่าสุด" : `แสดงทั้งหมด ${data.cleared.length} รายการ`}
            </TextBtn>
          )}
        </Card>
      )}
    </>
  );
}

function AdvanceGroupBlock({
  g, boot, entLabel, canWrite, pending, onToPersonal, onClear,
}: {
  g: AdvanceGroup;
  boot: Bootstrap;
  entLabel: (id: string) => string;
  canWrite: boolean;
  pending: boolean;
  onToPersonal: (r: AdvanceRow) => void;
  onClear: (rows: AdvanceRow[], payAccount: string, refundAccount: string, date: string) => Promise<boolean>;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [payAccount, setPayAccount] = useState("");
  const [refundAccount, setRefundAccount] = useState("");
  const d = useDateFmt();
  const [date, setDate] = useState(todayISO());

  const chosen = g.rows.filter((r) => sel.includes(r.txId));
  const payOptions = accountsOf(boot.accounts, g.target);
  const refundOptions = accountsOf(boot.accounts, g.payer);
  // บัญชีรับคืนปริยาย = บัญชีที่จ่ายออกไป (ถ้าทุกใบที่เลือกจ่ายจากบัญชีเดียว) — ผู้ใช้เปลี่ยนได้
  const effRefund = refundAccount || defaultRefundAccount(chosen);
  const problem = clearSelectionProblem(chosen, date) ?? (!payAccount ? "เลือกบัญชีที่จ่ายคืน" : !effRefund ? "เลือกบัญชีที่รับเงินคืน" : null);
  const warn = staleInvoiceWarn(chosen, date);
  const chosenSum = chosen.reduce((s, r) => s + r.netAmount, 0);
  const allOn = sel.length === g.rows.length;

  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm text-ink">
          จ่ายโดย <b>{entLabel(g.payer)}</b> → ซื้อให้ <b>{entLabel(g.target)}</b>
        </div>
        <div className="text-sm text-muted">{g.rows.length} ใบ · รวม <b className="text-warn">{fmt(g.total)}</b> บาท{g.vatTotal > 0 ? ` (VAT ${fmt(g.vatTotal)})` : ""}</div>
      </div>
      <div className="overflow-x-auto">
        {/* มือถือไม่มีหัวตาราง ⇒ ช่อง "เลือกทั้งหมด" ย้ายมาอยู่เหนือรายการ */}
        {canWrite && (
          <label className="flex items-center gap-2 text-sm text-muted md:hidden">
            <input type="checkbox" checked={allOn} onChange={(e) => setSel(e.target.checked ? g.rows.map((r) => r.txId) : [])} /> เลือกทั้งหมด
          </label>
        )}
        <table className={`tbl tbl-cards ${canWrite ? "has-check" : ""}`}>
          <thead>
            <tr className="text-left text-faint">
              {canWrite && <th className="w-8"><CellCheck checked={allOn} onChange={(e) => setSel(e.target.checked ? g.rows.map((r) => r.txId) : [])} title="เลือกทั้งหมด" /></th>}
              <th>วันที่</th><th>คู่ค้า</th><th>รายละเอียด</th><th>ใบกำกับ</th><th>จ่ายจาก</th><th className="num">ยอด</th>{canWrite && <th></th>}
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r) => (
              <tr key={r.txId}>
                {canWrite && (
                  <td className="c-c"><CellCheck aria-label={`เลือก ${r.contactName || r.txId}`} checked={sel.includes(r.txId)} onChange={(e) => setSel((p) => (e.target.checked ? [...p, r.txId] : p.filter((x) => x !== r.txId)))} /></td>
                )}
                <td className="c-k whitespace-nowrap" data-l="วันที่">{d.date(r.date)}</td>
                <td className="c-t">{r.contactName}</td>
                <td className="c-s">{r.description}</td>
                <td className="c-k md:whitespace-nowrap" data-l="ใบกำกับ">{r.taxInvoiceNo || "-"}</td>
                <td className="c-k" data-l="จ่ายจาก">{r.accountName}</td>
                <td className="c-a num">{fmt(r.netAmount)}</td>
                {canWrite && (
                  <td className="act c-x">
                    <RowBtn type="button" onClick={() => onToPersonal(r)} disabled={pending} title="บริษัทไม่คืนเงินแล้ว — เปลี่ยนเป็นรายจ่ายของกิจการที่จ่าย">
                      ตัดเป็นส่วนตัว
                    </RowBtn>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canWrite && chosen.length > 0 && (
        <div className="mt-3 rounded-lg bg-raised p-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={`${entLabel(g.target)} จ่ายคืนจากบัญชี`}>
              <Select value={payAccount} onChange={(e) => setPayAccount(e.target.value)}>
                <option value="">— เลือก —</option>
                {payOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}
              </Select>
            </Field>
            <Field label="รับเงินคืนเข้าบัญชี">
              <Select value={effRefund} onChange={(e) => setRefundAccount(e.target.value)}>
                <option value="">— เลือก —</option>
                {refundOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}
              </Select>
            </Field>
            <Field label="วันที่เคลีย (วันที่บริษัทโอน)"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Button
              type="button"
              disabled={pending || problem !== null}
              onClick={async () => { if (await onClear(chosen, payAccount, effRefund, date)) { setSel([]); setRefundAccount(""); } }}
              tone="primary"
            >
              เคลีย {chosen.length} ใบ · {fmt(chosenSum)} บาท
            </Button>
          </div>
          {problem && <p className="mt-1 text-xs text-warn">ยังกดไม่ได้: {problem}</p>}
          {warn && <p className="mt-1 text-xs text-warn">{warn}</p>}
          <p className="mt-1 text-xs text-faint">
            บิลรายจ่ายของ {entLabel(g.target)} จะลงวันที่เคลีย (วันที่ใบกำกับคงตามใบจริง) — ภาษีซื้อเข้า ภพ.30 เดือนที่เคลีย
          </p>
        </div>
      )}
    </div>
  );
}

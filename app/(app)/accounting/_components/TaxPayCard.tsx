"use client";

/**
 * การ์ด "ชำระภาษี" ในแท็บเอกสารสรรพากร (D88)
 *
 * ★ **ไม่มีหน้าตั้งค่าแยก** — ป๊อปอัพนี้คือที่ตั้งค่า แล้วจำค่าที่ใช้ครั้งก่อนของแบบนั้น
 *   มาเติมให้รอบถัดไป (`prefs` มาจากแถวล่าสุดใน `tax_payments`)
 *   ครั้งแรกไม่มีอะไรให้จำ → ใช้ค่าปริยายจาก `lib/accounting/taxPay`
 *
 * 🚨 ตรรกะ "กดได้/ไม่ได้ และเพราะอะไร" อยู่ใน `lib/accounting/taxPay` ทั้งหมด
 *    ที่นี่แค่วาด — server action ตรวจซ้ำด้วยฟังก์ชันตัวเดียวกันก่อนเรียก RPC
 * ★ สมองเดียว สองหน้าตา (D251): `useTaxPay` + `taxRowView` ใช้ทั้งการ์ดจอคอมและ `TaxPhone`
 */

import { Modal, ModalCancel, useConfirm, SuggestInput } from "@/lib/shared/ui";
import { useState } from "react";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import {
  canPay,
  canUnpay,
  DEFAULT_SURCHARGE_CAT,
  DEFAULT_TAX_CAT,
  DEFAULT_TAX_PAYEE,
  TAX_KIND_FULL,
  taxTxDescription,
  taxPayBillDescription,
  paidAmountText,
  type TaxDueRow,
  type TaxKind,
} from "@/lib/accounting/taxPay";
import {
  filingBadge,
  filingHintText,
  fileWithoutFormWarn,
  stagesDescText,
  type FilingMethod,
} from "@/lib/accounting/taxFiling";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import {
  payTaxAction,
  unpayTaxAction,
  getTaxPayBoardAction,
  fileTaxAction,
  unfileTaxAction,
} from "../actions";
import type { AccountRow, Contact } from "./types";
import {
  Badge,
  Field,
  fmt,
  MissingHint,
  NumBox,
  RowBtn,
  SaveButton,
  Select,
  TextInput,
  todayISO,
  useSaver,
  useRead,
  LoadError,
} from "./ui";
import { SkeletonTable } from "@/lib/shared/page";

type Board = Awaited<ReturnType<typeof getTaxPayBoardAction>>;
type Prefs = Board["prefs"];
export type TaxPay = ReturnType<typeof useTaxPay>;

export function useTaxPay({ period, entityId, reloadKey, onFilingChanged }: {
  period: string;
  entityId: string;
  /** เปลี่ยนค่าเมื่อกดสร้างแบบในการ์ดข้างบน → โหลดกระดานใหม่ (สถานะ "สร้างแล้ว" เปลี่ยน) */
  reloadKey: number;
  /**
   * D180 — ยื่น/ถอนยื่น/จ่าย/ถอนจ่าย สำเร็จ → การ์ดอื่นในหน้าที่อ่านสถานะ "ยื่นแล้ว" ต้องโหลดใหม่
   * 🪤 เดิมการ์ด 50ทวิ ถือข้อมูลก่อนติ๊กยื่น ⇒ ป๊อปอัพยกเลิกใบไม่เตือนว่า ภงด. ยื่นแล้ว (เทสเบราว์เซอร์ 133.3)
   */
  onFilingChanged?: () => void;
}) {
  const [open, setOpen] = useState<TaxDueRow | null>(null);
  const { pending, run, setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const d = useDateFmt();

  // 🚨🚨 D89 — ถ้าอ่าน tax_payments ไม่ได้แล้วปล่อยผ่าน กระดานจะบอกว่า "ยังไม่เคยจ่าย"
  //    ทั้งที่จ่ายไปแล้ว → ผู้ใช้กดจ่ายซ้ำ · ต้องขึ้นแถบแดงและอย่าให้ตัดสินใจจากจอนี้
  const { data: board, err, reload: load } = useRead<Board>(
    () => getTaxPayBoardAction(period, entityId),
    [period, entityId, reloadKey],
    { skip: !entityId },
  );
  const changed = () => { load(); onFilingChanged?.(); };

  async function doUnpay(r: TaxDueRow) {
    if (!(await ask({
      title: `ถอนการบันทึกจ่าย ${r.label} งวดนี้?`,
      detail: `บิล ${r.payment?.tx_id ?? ""} จะกลายเป็น "ยกเลิก" (ไม่ถูกลบ) และยอดเงินในบัญชีจะกลับไปเท่าก่อนจ่าย`,
      confirmText: "ถอนการจ่าย",
      cancelText: "กลับ",
      danger: true,
    }))) return;
    // ★ D95 — จงใจไม่ถอน "ยื่นแล้ว" ตามไปด้วย: ถอนจ่ายเพราะกรอกยอดผิด ไม่ได้แปลว่าไม่ได้ยื่น
    run(() => unpayTaxAction(r.kind, r.period, entityId), "ถอนการบันทึกจ่ายแล้ว — บิลถูกยกเลิก", changed);
  }

  // ── D95 "ยื่นแล้ว" ── ปุ่มนี้ไม่แตะเงินหรือบิลใด ๆ เป็นการบันทึกเหตุการณ์ล้วน ๆ
  async function doFile(r: TaxDueRow) {
    const warn = fileWithoutFormWarn(r.formCreated);
    if (
      !(await ask({
        title: `บันทึกว่ายื่น ${r.label} งวด ${d.month(r.period)} แล้ว?`,
        detail: `ระบบจะหยุดเตือนงวดนี้เข้ากลุ่ม LINE (ไม่เกี่ยวกับการจ่ายเงิน)` + (warn ? `\n\n⚠ ${warn}` : ""),
        confirmText: "บันทึกว่ายื่นแล้ว",
      }))
    ) return;
    run(
      () => fileTaxAction({ kind: r.kind, period: r.period, entityId, filedOn: todayISO() }),
      "บันทึกว่ายื่นแล้ว — ปิดการเตือนของงวดนี้",
      changed,
    );
  }
  async function doUnfile(r: TaxDueRow) {
    if (!(await ask({
      title: `ถอนการบันทึกยื่น ${r.label} งวด ${d.month(r.period)}?`,
      detail: "ระบบจะกลับมาเตือนงวดนี้เข้ากลุ่ม LINE อีกครั้ง",
      confirmText: "ถอนการบันทึกยื่น",
      cancelText: "กลับ",
    }))) return;
    run(() => unfileTaxAction(r.kind, r.period, entityId), "ถอนการบันทึกยื่นแล้ว — ระบบจะเตือนงวดนี้อีกครั้ง", changed);
  }

  return { board, err, load, changed, open, setOpen, pending, setMsg, doUnpay, doFile, doUnfile, confirmNode };
}

export function TaxPayCard({
  period,
  entityId,
  accounts,
  expenseCats,
  contacts,
  canConfig,
  canWrite,
  reloadKey,
  onFilingChanged,
}: {
  period: string;
  entityId: string;
  accounts: AccountRow[];
  expenseCats: string[];
  contacts: Contact[];
  canConfig: boolean;
  canWrite: boolean;
  reloadKey: number;
  onFilingChanged?: () => void;
}) {
  const { board, err, load, changed, open, setOpen, pending, setMsg, doUnpay, doFile, doUnfile, confirmNode: dialog } = useTaxPay({ period, entityId, reloadKey, onFilingChanged });
  const d = useDateFmt();
  const box = "rounded-lg border border-line bg-card p-4";
  if (!entityId) return null;

  return (
    <div className={box}>
      {dialog}
      <h3 className="mb-1 font-semibold text-ink">ยื่นและชำระภาษี</h3>
      {/* 🚨 D89 — อ่านประวัติจ่ายไม่ได้ = กระดานอาจบอกว่า "ยังไม่เคยจ่าย" ทั้งที่จ่ายแล้ว */}
      <LoadError err={err} onRetry={load} what="สถานะการชำระภาษี" />
      <p className="mb-3 text-xs text-faint">
        กดจ่ายแล้วระบบบันทึกเป็น <b>รายจ่าย</b> ให้เลย (เงินออกจากบัญชีที่เลือก) — ไม่ต้องไปคีย์ที่แท็บบันทึกรายการอีก
        · ภงด.1 และ ประกันสังคม อยู่ที่หน้าเงินเดือน (ขาลงบัญชี) ไม่ได้อยู่ในนี้
      </p>
      {/*
        D95 — "ยื่นแล้ว" กับ "จ่ายแล้ว" เป็นคนละเรื่อง และหน้าจอต้องพูดให้ชัดว่าอันไหนคุมอะไร
        🚨 เดือนที่ยอดเป็นศูนย์ยัง **ต้องยื่น** — ปุ่มยื่นจึงกดได้เสมอ แม้ปุ่มจ่ายจะเทา
      */}
      <p className="mb-3 rounded-lg bg-raised px-3 py-2 text-xs text-muted">
        <b>ยื่นแล้ว</b> = บอกระบบว่าส่งแบบให้สรรพากรแล้ว → หยุดเตือนเข้ากลุ่ม LINE ·
        <b> จ่ายแล้ว</b> = เงินออกจากบัญชีจริง (ระบบลงบิลให้)
        · เดือนที่ไม่มียอดต้องชำระก็ยังต้องยื่น ภพ.30 → กด <b>ยื่นแล้ว</b> อย่างเดียวได้
        · บันทึกจ่ายสำเร็จ ระบบติ๊ก <b>ยื่นแล้ว</b> ให้เอง
        {board?.filingMethod
          ? ""
          : " · ยังไม่ได้ตั้งวิธียื่นของกิจการนี้ — ระบบใช้กำหนดของกระดาษ (ตั้งได้ที่ ตั้งค่า → กิจการ)"}
      </p>

      {!board ? (
        <SkeletonTable rows={3} cols={4} what="การชำระภาษี" />
      ) : (
        <div className="space-y-2">
          {board.rows.map((r) => (
            <TaxRow
              key={r.kind}
              row={r}
              canWrite={canWrite}
              canConfig={canConfig}
              pending={pending}
              method={board.filingMethod}
              onPay={() => { setMsg(null); setOpen(r); }}
              onUnpay={() => doUnpay(r)}
              onFile={() => { setMsg(null); doFile(r); }}
              onUnfile={() => { setMsg(null); doUnfile(r); }}
            />
          ))}
        </div>
      )}

      {board && board.history.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-muted pointer-coarse:py-3">ประวัติการชำระภาษีของกิจการนี้ ({board.history.length})</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead>
                <tr className="text-left text-faint">
                  <th>งวด</th><th>แบบ</th><th>วันที่จ่าย</th><th className="num">ยอด</th><th className="num">เบี้ยปรับ</th>
                  <th>บัญชี</th><th>บิล</th><th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {board.history.map((h, i) => (
                  <tr key={`${h.kind}-${h.period}-${i}`}>
                    <td className="c-k whitespace-nowrap" data-l="งวด">{d.month(h.period)}</td>
                    <td className="c-t">{h.kind === "vat" ? "ภพ.30" : h.kind === "pnd3" ? "ภงด.3" : "ภงด.53"}</td>
                    <td className="c-k whitespace-nowrap" data-l="วันที่จ่าย">{d.date(h.pay_date)}</td>
                    <td className="c-a num">{fmt(h.amount)}</td>
                    <td className="c-k num" data-l="เบี้ยปรับ">{h.surcharge ? fmt(h.surcharge) : "—"}</td>
                    <td className="c-k" data-l="บัญชี">{h.account_name ?? "—"}</td>
                    <td className="c-k text-xs" data-l="บิล">{h.tx_id ?? "—"}</td>
                    <td className="c-k" data-l="สถานะ">
                      {h.status !== "ปกติ" ? <Badge tone="neutral">ถอนแล้ว</Badge>
                        : h.tx_status === "ยกเลิก" ? <Badge tone="crit">บิลถูกยกเลิก</Badge>
                        : <Badge tone="ok">จ่ายแล้ว</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {open && (
        <PayModal
          row={open}
          entityId={entityId}
          accounts={accounts}
          expenseCats={expenseCats}
          contacts={contacts}
          prefs={board?.prefs ?? {}}
          onClose={() => setOpen(null)}
          onSaved={() => { setOpen(null); changed(); }}
        />
      )}
    </div>
  );
}

/** ป้าย/ข้อความของแต่ละแบบ — การ์ดจอคอมกับมือถือพูดคำเดียวกัน */
export function taxRowView(row: TaxDueRow, method: FilingMethod | null, d: ReturnType<typeof useDateFmt>) {
  const p = row.payment;
  const done = row.badge === "paid";
  // ★ ป้าย/ข้อความของการยื่นตัดสินใน lib ที่มีเทสคุม — ที่นี่แค่วาด (D84/D88)
  const fBadge = filingBadge(row.submitted);
  const fHint = filingHintText(
    { submitted: row.submitted, bySystem: row.submittedBySystem },
    stagesDescText(row.kind, row.period, method, d.day),
  );
  // ★ ป้ายสถานะตัดสินใน lib (มีเทสคุม) — ที่นี่แค่แปลงเป็นสีกับคำ
  const BADGE = {
    paid: ["ok", "จ่ายแล้ว"],
    voided: ["crit", "บิลถูกยกเลิก"],
    unfiled: ["neutral", "ยังไม่ได้สร้างแบบ"],
    due: ["warn", "ยังไม่จ่าย"],
    none: ["neutral", "ไม่มียอด"],
  } as const;
  // 🪤 ป้องกัน row เก่าที่ยังไม่มี badge (ข้อมูลค้างใน state ตอน hot-reload / deploy คาบเกี่ยว)
  //    destructure ค่าที่เป็น undefined = ทั้งแถวพังเป็น error boundary ทั้งการ์ด
  const [tone, badgeText] = BADGE[row.badge] ?? BADGE.none;
  const dueText = method === "efiling"
    ? `กำหนดยื่นออนไลน์ ${d.date(row.due.efiling)}`
    : method === "paper"
      ? `กำหนดยื่นกระดาษ ${d.date(row.due.paper)}`
      : `กำหนดยื่น ${d.date(row.due.paper)} · ยื่นออนไลน์ถึง ${d.date(row.due.efiling)}`;
  return { p, done, fBadge, fHint, tone, badgeText, dueText };
}

function TaxRow({
  row, canWrite, canConfig, pending, method, onPay, onUnpay, onFile, onUnfile,
}: {
  row: TaxDueRow; canWrite: boolean; canConfig: boolean; pending: boolean;
  method: FilingMethod | null;
  onPay: () => void; onUnpay: () => void; onFile: () => void; onUnfile: () => void;
}) {
  const d = useDateFmt();
  const { p, done, fBadge, fHint, tone, badgeText, dueText } = taxRowView(row, method, d);
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium text-ink">{TAX_KIND_FULL[row.kind]}</span>
        {/* 🚨 2 ป้ายเพราะเป็น 2 คำถาม — ยื่นแล้วยัง / จ่ายแล้วยัง (D95) */}
        <Badge tone={fBadge.tone}>{fBadge.text}</Badge>
        <Badge tone={tone}>{badgeText}</Badge>
        <span className="text-xs text-faint">
          {dueText}
        </span>
      </div>

      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        {/* ★ ยังไม่ได้สร้างแบบ = ยังไม่มียอดที่ยื่นจริง → บอกว่าเป็นยอดจากบิล ไม่ใช่ "ต้องชำระ 0.00"
            (เคยขึ้น "ยอดต้องชำระ 0.00" คู่กับป้าย "ไม่มียอด" ทั้งที่มียอดรออยู่จริง) */}
        {row.badge === "unfiled" ? (
          <span className="text-muted">
            ยอดจากบิลตอนนี้ <b className="tnum text-ink">{fmt(row.liveAmount)}</b> บาท
            <span className="text-faint"> — กดสร้างแบบเพื่อยืนยันยอดที่จะยื่นและจ่าย</span>
          </span>
        ) : (
          <span className="text-muted">
            ยอดต้องชำระ <b className="tnum text-ink">{fmt(row.amount)}</b> บาท
          </span>
        )}
        {/* 🚨 ยอดที่แช่ไว้ต่างจากยอดสด → โชว์ทั้งคู่ ไม่เลือกข้างให้ (D75) */}
        {row.drifted && (
          <span className="text-warn">
            ยอดที่คำนวณจากบิลตอนนี้ได้ {fmt(row.liveAmount)} — ต่างจากยอดที่ยื่นไว้
            {row.kind === "vat" ? " (มีการแก้บิลหลังสร้าง ภพ.30 · สร้างแบบใหม่ถ้าจะยื่นตามยอดใหม่)" : ""}
          </span>
        )}
        {done && p && (
          <span className="text-muted">
            จ่าย {d.date(p.pay_date)} · {paidAmountText(p)} · บิล {p.tx_id}
            {p.surcharge > 0 ? ` · เบี้ยปรับ ${fmt(p.surcharge)}` : ""}
          </span>
        )}
      </div>
      {/* D176 — หมายเหตุที่พิมพ์ตอนจ่าย เดิมเก็บแล้วไม่มีที่ไหนโชว์ */}
      {p?.note && (
        <p className="mt-1 text-xs text-muted">หมายเหตุ: {p.note}</p>
      )}

      {row.billVoided && (
        <p className="mt-1 text-xs text-crit">
          บิล {p?.tx_id} ถูกยกเลิกจากหน้าค้นบิลไปแล้ว — เงินไม่ได้ออกจากบัญชี
          แต่ระบบยังบันทึกงวดนี้ว่า &quot;จ่ายแล้ว&quot; อยู่ · กด <b>ถอนการบันทึกจ่าย</b> ก่อน แล้วจึงบันทึกจ่ายใหม่ได้
        </p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {/* ★ ปุ่มยื่นมาก่อนปุ่มจ่ายตามลำดับงานจริง (ยื่น → จ่าย) และกดได้แม้ไม่มียอด */}
        {!row.submitted ? (
          <RowBtn tone="primary" onClick={onFile} disabled={!canWrite || pending}>
            ยื่นแล้ว
          </RowBtn>
        ) : (
          <RowBtn
            onClick={onUnfile}
            disabled={!canConfig || pending}
            title={canConfig ? undefined : "ถอนได้เฉพาะผู้ที่ตั้งค่าหน้าบัญชีได้ (หัวหน้าบัญชี/เจ้าของกิจการ)"}
          >
            ถอนการบันทึกยื่น
          </RowBtn>
        )}
        <RowBtn tone={row.submitted && canPay(row) ? "primary" : "slate"} onClick={onPay} disabled={!canWrite || pending || !canPay(row)}>
          บันทึกจ่าย
        </RowBtn>
        {canUnpay(row) && (
          <RowBtn
            tone="red"
            onClick={onUnpay}
            disabled={!canConfig || pending}
            title={canConfig ? undefined : "ถอนได้เฉพาะผู้ที่ตั้งค่าหน้าบัญชีได้ (หัวหน้าบัญชี/เจ้าของกิจการ)"}
          >
            ถอนการบันทึกจ่าย
          </RowBtn>
        )}
      </div>
      {!canConfig && (row.submitted || canUnpay(row)) && (
        <p className="mt-1 text-xs text-faint">ปุ่มถอนใช้ได้เฉพาะผู้ที่ตั้งค่าหน้าบัญชีได้ (หัวหน้าบัญชี/เจ้าของกิจการ)</p>
      )}
      {/* คำอธิบายว่าทำไมปุ่มเทา — ไม่ใช่ตัวตัดสิน (D83) */}
      {/* คำอธิบายว่าทำไมปุ่มเทา — ไม่ใช่ตัวตัดสิน (D83)
          ★ จ่ายแล้วไม่ต้องขึ้นอะไร ป้าย "จ่ายแล้ว" บอกครบแล้ว (ขึ้นอีกบรรทัดว่า
            "ยังกดจ่ายไม่ได้" ข้าง ๆ ป้ายเขียวอ่านแล้วสับสน) */}
      {!done && (
        <MissingHint
          checks={[
            { label: "สิทธิ์บันทึกบัญชี", ok: canWrite },
            { label: row.blocked ?? "", ok: !row.blocked },
          ]}
          prefix="ยังกดจ่ายไม่ได้"
        />
      )}
      {/* สถานะการยื่น + วันที่จะถูกเตือน — ★ ข้อความมาจาก lib ที่มีเทสคุม */}
      <p className={`mt-1 text-xs ${row.submitted ? "text-faint" : "text-warn"}`}>{fHint}</p>
    </div>
  );
}

export function PayModal({
  row, entityId, accounts, expenseCats, contacts, prefs, onClose, onSaved,
}: {
  row: TaxDueRow;
  entityId: string;
  accounts: AccountRow[];
  expenseCats: string[];
  contacts: Contact[];
  prefs: Prefs;
  onClose: () => void;
  onSaved: () => void;
}) {
  const d = useDateFmt();
  const pref = prefs[row.kind] ?? {};
  const visibleAccounts = accountsFor(accounts, entityId);
  const [payDate, setPayDate] = useState(todayISO());
  const [amount, setAmount] = useState<number | "">(row.amount);
  const [surcharge, setSurcharge] = useState<number | "">("");
  const [accountName, setAccountName] = useState(pref.accountName || visibleAccounts[0]?.account_name || "");
  const [category, setCategory] = useState(pref.category || DEFAULT_TAX_CAT[row.kind]);
  const [surchargeCategory, setSurchargeCategory] = useState(pref.surchargeCategory || DEFAULT_SURCHARGE_CAT);
  const [contactName, setContactName] = useState(pref.contactName || DEFAULT_TAX_PAYEE);
  const [note, setNote] = useState("");
  const { pending, run } = useSaver();

  const amt = Number(amount) || 0;
  const sur = Number(surcharge) || 0;
  const checks = [
    { label: "วันที่จ่าย", ok: !!payDate },
    { label: "ยอดที่จ่าย", ok: amt > 0 },
    { label: "บัญชีที่จ่าย", ok: !!accountName.trim() },
    { label: "หมวดหมู่", ok: !!category.trim() },
    { label: "จ่ายให้", ok: !!contactName.trim() },
    { label: "หมวดของเบี้ยปรับ", ok: sur <= 0 || !!surchargeCategory.trim() },
  ];
  const ready = checks.every((c) => c.ok);

  function submit() {
    const contactId = contacts.find((c) => c.name.trim() === contactName.trim())?.contact_id ?? "";
    run(
      () =>
        payTaxAction({
          kind: row.kind as TaxKind,
          period: row.period,
          entityId,
          payDate,
          amount: amt,
          surcharge: sur,
          accountName: accountName.trim(),
          category: category.trim(),
          surchargeCategory: surchargeCategory.trim(),
          contactName: contactName.trim(),
          contactId,
          note: note.trim(),
        }),
      "บันทึกจ่ายเรียบร้อย — สร้างบิลรายจ่ายให้แล้ว",
      onSaved,
    );
  }

  const catOptions = [...new Set([DEFAULT_TAX_CAT[row.kind], DEFAULT_SURCHARGE_CAT, ...expenseCats])];
  const payeeOptions = [...new Set([DEFAULT_TAX_PAYEE, ...contacts.map((c) => c.name)])];

  return (
    // ไม่ส่ง onSubmit — บันทึกจ่ายภาษี = เงินออก ต้องกดปุ่มเอง (Enter ไม่ทำอะไร)
    <Modal
      title={`บันทึกจ่าย ${TAX_KIND_FULL[row.kind]}`}
      onClose={onClose}
      size="lg"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} disabled={pending}>ปิด</ModalCancel>
          <SaveButton pending={pending} disabled={!ready} onClick={submit}>บันทึกจ่าย</SaveButton>
        </>
      }
    >
        <p className="mb-3 text-xs text-faint">
          {taxTxDescription(row.kind, row.period)} · กำหนดยื่น {d.date(row.due.paper)} (ออนไลน์ถึง {d.date(row.due.efiling)})
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="วันที่จ่าย (วันที่เงินออกจากบัญชี)">
            <TextInput type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </Field>
          <Field label="ยอดที่จ่าย (บาท)">
            <NumBox value={amount} onChange={setAmount} />
          </Field>
          <Field label="จ่ายจากบัญชี">
            <Select value={accountName} onChange={(e) => setAccountName(e.target.value)}>
              <option value="">— เลือกบัญชี —</option>
              {visibleAccounts.map((a) => (
                <option key={a.account_name} value={a.account_name}>{a.account_name}</option>
              ))}
            </Select>
          </Field>
          <Field label="หมวดหมู่รายจ่าย">
            <SuggestInput options={catOptions} value={category} onChange={setCategory} placeholder={DEFAULT_TAX_CAT[row.kind]} />
          </Field>
          <Field label="จ่ายให้ (คู่ค้า)">
            <SuggestInput options={payeeOptions} value={contactName} onChange={setContactName} placeholder={DEFAULT_TAX_PAYEE} />
          </Field>
          <Field label="เบี้ยปรับ/เงินเพิ่ม (ถ้ายื่นช้า)">
            <NumBox value={surcharge} onChange={setSurcharge} blankZero />
          </Field>
          {sur > 0 && (
            <Field label="หมวดของเบี้ยปรับ (ต้องแยกจากตัวภาษี)">
              <SuggestInput options={catOptions} value={surchargeCategory} onChange={setSurchargeCategory} />
            </Field>
          )}
          <Field label="หมายเหตุ (ไม่บังคับ)">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="เช่น เลขที่อ้างอิงการชำระ" />
          </Field>
        </div>

        {/* D176 — บอกตรง ๆ ว่าบิลจะขึ้นคำอธิบายว่าอะไร (หมายเหตุไปอยู่ตรงนี้ด้วย ค้นบิลแล้วเจอ) */}
        <p className="mt-3 text-xs text-faint">
          คำอธิบายบนบิล: {taxPayBillDescription(row.kind as TaxKind, row.period, { note, amount: amt, computed: row.amount })}
        </p>

        {sur > 0 && (
          <p className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
            เบี้ยปรับ/เงินเพิ่มจะถูกบันทึกเป็น <b>บิลแยกอีกใบ</b> คนละหมวดกับตัวภาษี —
            เป็นรายจ่ายต้องห้ามที่ต้องบวกกลับตอนคำนวณภาษีเงินได้สิ้นปี รวมหมวดกันแล้วผู้ทำบัญชีแยกออกมาไม่ได้
          </p>
        )}
        {Math.abs(amt - row.amount) >= 0.005 && amt > 0 && (
          <p className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
            ยอดที่กรอกต่างจากยอดที่ระบบคำนวณไว้ ({fmt(row.amount)} บาท) — บันทึกได้ ·
            ยอดที่คำนวณจะต่อท้ายคำอธิบายบิล และการ์ดนี้จะแสดงทั้งยอดที่จ่ายจริงกับยอดที่คำนวณ ให้ย้อนตรวจได้
          </p>
        )}

        <MissingHint checks={checks} />
    </Modal>
  );
}

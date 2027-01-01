"use client";

/**
 * เอกสารสรรพากรบนมือถือ (D251) — งานของเดือนเรียงเป็นขั้น: ออก 50ทวิ → ภงด.3/53 → ภพ.30
 * ★ วางอย่างเดียว: การอ่าน/สร้างแบบอยู่ใน `TaxDocsTab` · ยื่น/จ่ายอยู่ใน `useTaxPay` ชุดเดียวกับจอคอม
 */
import { useState } from "react";
import { missingInvoiceListText } from "@/lib/accounting/calc";
import { taxRowActions, type TaxActionKey } from "@/lib/accounting/rowActions";
import { canUnpay, paidAmountText, TAX_KIND_FULL, type TaxDueRow } from "@/lib/accounting/taxPay";
import { fileStepBadge, mustFile, whtPendingNote, whtStepBadge, type StepBadge } from "@/lib/accounting/taxSteps";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { Group, PickRow, Row } from "@/lib/shared/phoneBits";
import { Modal } from "@/lib/shared/ui";
import type { Summaries, WhtBundle } from "./TaxDocsTab";
import { PayModal, taxRowView, useTaxPay, type TaxPay } from "./TaxPayCard";
import type { AccountRow, Contact } from "./types";
import { MonthBar, StickyBar } from "./phoneParts";
import { Badge, LoadError, fmt, todayISO } from "./ui";
import type { useWhtIssue } from "./useWhtIssue";
import { WhtCertSheet, WhtIssueSheet, type CertOps } from "./WhtPhone";

type Missing = { txId: string; date: string; contactName: string; description: string; amount: number; vat: number };

export function TaxPhone(p: {
  active: boolean; period: string; onPeriodChange: (ym: string) => void; entityId: string; isVat: boolean; canWrite: boolean; canConfig: boolean;
  accounts: AccountRow[]; expenseCats: string[]; contacts: Contact[]; payReload: number; onFilingChanged: () => void;
  wht: WhtBundle | null; fwd: number | null; /** null = ยังไม่รู้ (กำลังโหลด/อ่านไม่ได้) — ห้ามบอกว่า "ยังไม่ได้สร้างแบบ" */
  runs: Record<string, string> | null; missing: Missing[]; summaries: Summaries; err: boolean; reload: () => void; busy: boolean;
  genVat: () => void; genPnd: () => void; delSummary: (id: number) => void;
  issue: ReturnType<typeof useWhtIssue>; cert: CertOps;
}) {
  const d = useDateFmt();
  const pay = useTaxPay({ period: p.period, entityId: p.entityId, reloadKey: p.payReload, onFilingChanged: p.onFilingChanged });
  const [sheet, setSheet] = useState<"issue" | "certs" | "vat" | "paid" | null>(null);
  const { wht, canWrite } = p;
  // กระดานของเดือนก่อนยังค้างอยู่ระหว่างโหลดเดือนใหม่ = ยังไม่ใช่ของเดือนที่เลือก
  const board = pay.board && pay.board.rows.every((r) => r.period === p.period) ? pay.board : null;
  const pnd = board?.rows.filter((r) => r.kind !== "vat") ?? [], vat = board?.rows.filter((r) => r.kind === "vat") ?? [];
  const due = (rows: TaxDueRow[]): StepBadge | null => (board ? fileStepBadge(rows, board.filingMethod, todayISO(), d.day) : null);
  const waiting = <SkeletonCard rows={1} cols={2} />;
  const failed = <p className="py-2 text-muted">โหลดไม่สำเร็จ</p>;
  const rowsOf = (rows: TaxDueRow[]) => (board ? <FileRows rows={rows} pay={pay} canWrite={canWrite} canConfig={p.canConfig} /> : pay.err ? failed : waiting);
  /** สร้างแบบ = สิ่งแรกที่ต้องทำของขั้นนี้ (ยังไม่สร้าง = ปุ่มเข้ม) · ผู้ดูเปิดดูได้อย่างเดียว */
  const make = (key: string, name: string, go: () => void) => (
    <>
      <Button tone={canWrite && p.runs && !p.runs[key] ? "primary" : "secondary"} className="min-h-[44px] w-full" disabled={p.busy} onClick={go}>{canWrite ? "สร้าง" : "เปิดดู"} {name}</Button>
      <p className="mb-2 mt-1.5 text-sm text-muted">{!p.runs ? "ยังไม่ทราบว่าสร้างแบบแล้วหรือยัง" : p.runs[key] ? `สร้างแบบล่าสุด ${d.date(p.runs[key])}` : "ยังไม่ได้สร้างแบบของเดือนนี้ — สร้างเพื่อยืนยันยอดที่จะยื่นและจ่าย"}</p>
    </>
  );
  const open = p.active ? sheet : null;
  const note = whtPendingNote(wht?.pending.length ?? 0);
  const sum = p.summaries.find((s) => s.report_month === p.period);
  const miss = missingInvoiceListText(p.missing.length, p.missing.reduce((s, r) => s + r.vat, 0));
  const history = board?.history ?? [];
  return (
    <div>
      {pay.confirmNode}
      <StickyBar><MonthBar value={p.period} onChange={p.onPeriodChange} today={todayISO()} prefix="งานภาษีของ " /></StickyBar>
      <LoadError err={p.err} onRetry={p.reload} what="ข้อมูลเอกสารสรรพากร" />
      <LoadError err={pay.err} onRetry={pay.load} what="สถานะการชำระภาษี" />

      <Step title="1. ออก 50ทวิ" badge={wht && whtStepBadge(wht.pending.length, wht.history.length)}>
        {!wht ? (p.err ? failed : waiting) : (
          <>
            <p className="text-sm text-muted">หนังสือรับรองให้คนที่เราหักภาษีไว้ — ออกให้ครบก่อนยื่น ภงด.</p>
            {wht.pending.length > 0 && <Button tone="primary" className="mt-3 min-h-[44px] w-full" onClick={() => setSheet("issue")}>{canWrite ? "เลือกใบที่จะออก" : "ดูใบที่รอออก"}</Button>}
            <Button tone="secondary" className="mt-2 min-h-[44px] w-full" onClick={() => setSheet("certs")}>ใบที่ออกแล้วเดือนนี้ ({wht.history.length})</Button>
          </>
        )}
      </Step>

      <Step title="2. ภงด.3 / ภงด.53" badge={due(pnd)}>
        {note && <p className="mb-2 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">{note}</p>}
        {make("pnd_3_53", "ภงด.3/53", p.genPnd)}
        {rowsOf(pnd)}
      </Step>

      {p.isVat ? (
        <Step title="3. ภพ.30" badge={due(vat)}>
          {make("phor_por_30", "ภพ.30", p.genVat)}
          {rowsOf(vat)}
          {sum && <p className="tnum mt-1 text-sm text-muted">ยอดในแบบที่สร้างไว้: ภาษีขาย {fmt(sum.total_sales_vat as number)} · ภาษีซื้อ {fmt(sum.total_purchase_vat as number)} · ยกไป {fmt(sum.forwarded_vat_out as number)}</p>}
          <p className="mt-1 text-sm text-muted">ภาษีซื้อยกมา <b className="tnum text-ink">{p.fwd === null ? "…" : fmt(p.fwd)}</b> — เช็คว่าตรงกับ ภพ.30 เดือนก่อน</p>
          {miss && (
            <div className="mt-2 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm">
              <p className="font-medium text-warn">{miss.title}</p>
              <p className="text-muted">{miss.howTo}</p>
              {p.missing.map((r) => <Row key={r.txId} title={r.contactName || r.description || "-"} amount={fmt(r.amount)} sub={[d.date(r.date), r.contactName ? r.description : "", `VAT ${fmt(r.vat)}`].filter(Boolean).join(" · ")} />)}
            </div>
          )}
        </Step>
      ) : (
        <Step title="3. ภพ.30" badge={{ text: "ไม่ต้องยื่น", tone: "neutral" }}>
          <p className="text-sm text-muted">กิจการนี้ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงไม่มีภาษีขายให้ยื่น ภพ.30 · ภงด. และ 50ทวิ ยังต้องทำตามปกติ</p>
        </Step>
      )}

      <p className="mb-4 rounded-lg bg-raised px-3 py-2 text-sm text-muted">
        <b>ยื่นแล้ว</b> = ส่งแบบให้สรรพากรแล้ว ระบบหยุดเตือนเข้ากลุ่ม LINE · <b>บันทึกจ่าย</b> = เงินออกจากบัญชีจริง ระบบลงรายจ่ายและติ๊กยื่นแล้วให้เอง · เดือนที่ไม่มียอดก็ยังต้องยื่น ภพ.30
        {board && !board.filingMethod ? " · ยังไม่ได้ตั้งวิธียื่นของกิจการนี้ ระบบใช้กำหนดของกระดาษ (ตั้งได้ที่ ตั้งค่า → กิจการ)" : ""}
        {" "}· ภงด.1 และประกันสังคมอยู่ที่แอปเงินเดือน
      </p>
      <Group label="ย้อนหลัง">
        <PickRow label="ยอด ภพ.30 ที่บันทึกไว้" value={`${p.summaries.length} เดือน`} onClick={() => setSheet("vat")} />
        <PickRow label="ประวัติการชำระภาษี" value={board ? `${history.length} รายการ` : "…"} onClick={() => setSheet("paid")} />
      </Group>

      {open === "issue" && wht && <WhtIssueSheet rows={wht.pending} issue={p.issue} canWrite={canWrite} onClose={() => setSheet(null)} />}
      {open === "certs" && wht && <WhtCertSheet rows={wht.history} ops={p.cert} busy={p.busy} canWrite={canWrite} entityId={p.entityId} onChanged={p.reload} onClose={() => setSheet(null)} />}
      {open === "vat" && (
        <Modal title="ยอด ภพ.30 ที่บันทึกไว้" onClose={() => setSheet(null)}>
          {p.summaries.length === 0 && <p className="py-4 text-center text-muted">ยังไม่มี</p>}
          {p.summaries.map((s) => (
            <ListCard key={s.id as number} flat title={d.month(s.report_month as string)} amount={fmt(s.net_payable as number)}
              sub={<><div>ภาษีขาย {fmt(s.total_sales_vat as number)} · ภาษีซื้อ {fmt(s.total_purchase_vat as number)}</div><div>ยกมา {fmt(s.forwarded_vat_in as number)} · ยกไป {fmt(s.forwarded_vat_out as number)}</div></>}
              menuTitle={`ภพ.30 ${d.month(s.report_month as string)}`} actions={canWrite ? [{ key: "del", label: "ลบ", tone: "danger", onClick: () => p.delSummary(s.id as number) }] : []} />
          ))}
          <p className="mt-3 text-sm text-muted">ตัวเลขใหญ่ = ยอดต้องชำระ · สร้างแบบเดือนเดิมซ้ำ = ทับแถวเดิม</p>
        </Modal>
      )}
      {open === "paid" && (
        <Modal title="ประวัติการชำระภาษี" onClose={() => setSheet(null)}>
          {history.length === 0 && <p className="py-4 text-center text-muted">{board ? "ยังไม่มี" : "โหลดไม่สำเร็จ"}</p>}
          {history.map((h, i) => (
            <Row key={`${h.kind}-${h.period}-${i}`} amount={fmt(h.amount)}
              title={<>{h.kind === "vat" ? "ภพ.30" : h.kind === "pnd3" ? "ภงด.3" : "ภงด.53"} {d.month(h.period)} {h.status !== "ปกติ" ? <Badge tone="neutral">ถอนแล้ว</Badge> : h.tx_status === "ยกเลิก" ? <Badge tone="crit">บิลถูกยกเลิก</Badge> : <Badge tone="ok">จ่ายแล้ว</Badge>}</>}
              sub={[`จ่าย ${d.date(h.pay_date)}`, h.account_name, h.tx_id && `บิล ${h.tx_id}`, h.surcharge ? `เบี้ยปรับ ${fmt(h.surcharge)}` : ""].filter(Boolean).join(" · ")} />
          ))}
        </Modal>
      )}
      {p.active && pay.open && (
        <PayModal row={pay.open} entityId={p.entityId} accounts={p.accounts} expenseCats={p.expenseCats} contacts={p.contacts} prefs={pay.board?.prefs ?? {}}
          onClose={() => pay.setOpen(null)} onSaved={() => { pay.setOpen(null); pay.changed(); }} />
      )}
    </div>
  );
}

function Step({ title, badge, children }: { title: string; badge: StepBadge | null; children: React.ReactNode }) {
  return (
    <section className="mb-3 rounded-xl border border-line bg-card p-4">
      <div className="mb-2 flex items-start justify-between gap-3"><h3 className="text-base font-semibold text-ink">{title}</h3>{badge && <Badge tone={badge.tone}>{badge.text}</Badge>}</div>
      {children}
    </section>
  );
}

/** แบบในขั้นเดียวกัน (ภงด.3 + ภงด.53) — กำหนดยื่น/วันเตือน/เหตุที่จ่ายไม่ได้ พูดครั้งเดียวใต้ทั้งกลุ่ม */
function FileRows({ rows, pay, canWrite, canConfig }: { rows: TaxDueRow[]; pay: TaxPay; canWrite: boolean; canConfig: boolean }) {
  const d = useDateFmt();
  const left = rows.find((r) => !r.submitted && mustFile(r)) ?? rows.find((r) => !r.submitted) ?? rows[0];
  if (!left) return null;
  const v = taxRowView(left, pay.board?.filingMethod ?? null, d);
  const why = canWrite ? [...new Set(rows.filter((r) => !canUnpay(r) && r.blocked).map((r) => r.blocked))] : [];
  return (
    <>
      {rows.map((r) => <FileRow key={r.kind} r={r} pay={pay} canWrite={canWrite} canConfig={canConfig} />)}
      {why.map((x) => <p key={x} className="mt-2 text-sm text-muted">ยังกดจ่ายไม่ได้: {x}</p>)}
      <p className="mt-2 text-sm text-muted">{v.dueText}</p>
      <p className={`text-sm ${left.submitted ? "text-faint" : "text-warn"}`}>{v.fHint}</p>
    </>
  );
}

/** 1 แบบของงวด — ยอด · ยื่นแล้วยัง · จ่ายแล้วยัง · ปุ่ม */
function FileRow({ r, pay, canWrite, canConfig }: { r: TaxDueRow; pay: TaxPay; canWrite: boolean; canConfig: boolean }) {
  const d = useDateFmt();
  const { p, done, fBadge, tone, badgeText } = taxRowView(r, pay.board?.filingMethod ?? null, d);
  const go: Record<TaxActionKey, () => void> = { file: () => void pay.doFile(r), pay: () => pay.setOpen(r), unfile: () => void pay.doUnfile(r), unpay: () => void pay.doUnpay(r) };
  const acts = taxRowActions({ submitted: r.submitted, paid: canUnpay(r), blocked: r.blocked }, { canWrite, canConfig }).map((x) => ({ ...x, disabled: pay.pending, onClick: go[x.key] }));
  const main = acts.filter((x) => x.key === "file" || x.key === "pay");
  const unfiled = r.badge === "unfiled";
  return (
    <ListCard
      flat
      title={TAX_KIND_FULL[r.kind]}
      amount={fmt(unfiled ? r.liveAmount : r.amount)}
      sub={<>
        <div className="flex flex-wrap gap-1.5 py-1"><Badge tone={fBadge.tone}>{fBadge.text}</Badge><Badge tone={tone}>{badgeText}</Badge></div>
        <div>{unfiled ? "ยอดจากบิลตอนนี้" : "ยอดต้องชำระ"}</div>
        {r.drifted && <div className="text-warn">ยอดที่คำนวณจากบิลตอนนี้ได้ {fmt(r.liveAmount)} — ต่างจากยอดที่ยื่นไว้{r.kind === "vat" ? " (มีการแก้บิลหลังสร้าง ภพ.30 · สร้างแบบใหม่ถ้าจะยื่นตามยอดใหม่)" : ""}</div>}
        {done && p && <div>จ่าย {d.date(p.pay_date)} · {paidAmountText(p)} · บิล {p.tx_id}{p.surcharge > 0 ? ` · เบี้ยปรับ ${fmt(p.surcharge)}` : ""}</div>}
        {p?.note && <div>หมายเหตุ: {p.note}</div>}
        {r.billVoided && <div className="text-crit">บิล {p?.tx_id} ถูกยกเลิกจากหน้าค้นบิลไปแล้ว — เงินไม่ได้ออกจากบัญชี แต่ระบบยังบันทึกงวดนี้ว่า &quot;จ่ายแล้ว&quot; · กด ถอนการบันทึกจ่าย ก่อน แล้วจึงบันทึกจ่ายใหม่</div>}
      </>}
      menuTitle={`${TAX_KIND_FULL[r.kind]} ${d.month(r.period)}`}
      actions={acts}
    >
      {main.length > 0 && (
        <div className="flex gap-2">{main.map((x, i) => <Button key={x.key} tone={i === 0 && !x.reason && (x.key === "pay" || (mustFile(r) && r.formCreated)) ? "primary" : "secondary"} className="min-h-[44px] flex-1" disabled={x.disabled || !!x.reason} onClick={x.onClick}>{x.label}</Button>)}</div>
      )}
    </ListCard>
  );
}

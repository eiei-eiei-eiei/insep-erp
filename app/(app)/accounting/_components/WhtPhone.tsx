"use client";

/**
 * 50ทวิ บนมือถือ (D251) — ติ๊กเลือกใบที่จะออกแล้วกดครั้งเดียว · ใบที่ออกแล้ว: พิมพ์ซ้ำ/แก้/ยกเลิก
 * ★ วางอย่างเดียว: ค่าตั้งต้นของใบอยู่ `lib/accounting/whtIssue` · การออกใบอยู่ `useWhtIssue`
 */
import { useState } from "react";
import { whtCertActions, type WhtCertActionKey } from "@/lib/accounting/rowActions";
import { WHT_SEQ, whtFormOf, whtFormText, type WhtForm } from "@/lib/accounting/whtIssue";
import { WHT_QUEUE_NO_CONTACT, WHT_QUEUE_NO_CONTACT_HINT } from "@/lib/accounting/whtQueueLine";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { BIG, PickRow, PickSheet, Row } from "@/lib/shared/phoneBits";
import { Modal, SegmentedToggle, TextBtn } from "@/lib/shared/ui";
import { CancelWhtDialog } from "./CancelWhtDialog";
import type { WhtBundle, WhtCert } from "./TaxDocsTab";
import { CheckRow, DateChips, Lab } from "./phoneParts";
import { Badge, TextInput, fmt, todayISO } from "./ui";
import type { useWhtIssue } from "./useWhtIssue";

type Queue = WhtBundle["pending"][number];
export type CertOps = { pending: boolean; reprint: (h: WhtCert) => void; filedOf: (h: WhtCert) => string[]; save: (h: WhtCert, f: WhtForm, done: () => void) => void };

/** ตัวเลขขวามือของใบ = ภาษีที่หัก ไม่ใช่ยอดบิล */
const Held = ({ v }: { v: number }) => <><span className="text-sm font-normal text-muted">หัก </span>{fmt(v)}</>;

/** ช่องบนใบที่แก้ได้ — ใช้ทั้งก่อนออกและตอนแก้ใบที่ออกแล้ว */
function WhtFields({ f, set, noHint, issueDate, paymentDate }: { f: WhtForm; set: (x: Partial<WhtForm>) => void; noHint?: string; issueDate?: boolean; paymentDate?: boolean }) {
  const [pick, setPick] = useState(false);
  return (
    <div className="space-y-4">
      <div><Lab>ประเภท (ภงด.)</Lab><SegmentedToggle label="ประเภท (ภงด.)" className="flex w-full [&>button]:flex-1" options={[{ value: "ภ.ง.ด.3", label: "ภงด.3 บุคคล" }, { value: "ภ.ง.ด.53", label: "ภงด.53 นิติบุคคล" }]} value={f.pndType} onChange={(v) => set({ pndType: v })} /></div>
      <PickRow label="ประเภทเงินได้" value={WHT_SEQ.find((x) => x.v === f.seq)?.label} onClick={() => setPick(true)} />
      <label className="block"><Lab>ระบุประเภทเงินได้ (ถ้าอื่นๆ)</Lab><TextInput value={f.otherDesc} onChange={(e) => set({ otherDesc: e.target.value })} /></label>
      {paymentDate && <DateChips label="วันที่จ่าย" value={f.paymentDate} today={todayISO()} onChange={(v) => set({ paymentDate: v })} />}
      {issueDate && <DateChips label="วันที่ออกหนังสือ" value={f.issueDate} today={todayISO()} onChange={(v) => set({ issueDate: v })} />}
      <label className="block"><Lab>เลขที่หนังสือ</Lab><TextInput value={f.docNo} placeholder={noHint} onChange={(e) => set({ docNo: e.target.value })} /></label>
      {pick && <PickSheet title="ประเภทเงินได้" value={String(f.seq)} options={WHT_SEQ.map((x) => ({ value: String(x.v), label: x.label }))} onPick={(v) => set({ seq: Number(v) })} onClose={() => setPick(false)} />}
    </div>
  );
}

export function WhtIssueSheet({ rows, issue, canWrite, onClose }: { rows: Queue[]; issue: ReturnType<typeof useWhtIssue>; canWrite: boolean; onClose: () => void }) {
  const d = useDateFmt();
  const today = todayISO();
  const [forms, setForms] = useState<Record<string, WhtForm>>({});
  // เปิดมาติ๊กให้ทุกใบที่มีคู่ค้า — ใบที่ไม่มีชื่อผู้ถูกหักต้องตั้งใจติ๊กเอง
  const [sel, setSel] = useState<string[]>(() => rows.filter((r) => r.contactName.trim()).map((r) => r.transactionId));
  const [issueDate, setIssueDate] = useState(today);
  const [edit, setEdit] = useState<string | null>(null);
  const formOf = (r: Queue): WhtForm => ({ ...(forms[r.transactionId] ?? whtFormOf(r, today)), issueDate });
  const chosen = rows.filter((r) => sel.includes(r.transactionId));
  const editing = rows.find((r) => r.transactionId === edit);
  const why = chosen.length === 0 ? "ติ๊กเลือกใบที่จะออกก่อน" : !issueDate ? "เลือกวันที่ออกหนังสือ" : null;
  const line = (r: Queue) => `จ่าย ${d.date(formOf(r).paymentDate)} · ยอด ${fmt(r.amount)}`;
  return (
    <Modal title={`รอออก 50ทวิ (${rows.length})`} busy={issue.pending} onClose={onClose}
      footer={canWrite ? <Button tone="primary" className={BIG} pending={issue.pending} pendingText="กำลังออกใบ…" disabled={!!why} onClick={() => void issue.issue(chosen.map((p) => ({ p, f: formOf(p) })), onClose)}>ออก {chosen.length} ใบ + พิมพ์</Button> : undefined}>
      {rows.map((r) => {
        const name = r.contactName.trim() || WHT_QUEUE_NO_CONTACT;
        if (!canWrite) return <Row key={r.transactionId} title={name} amount={<Held v={r.whtAmount} />} sub={`${line(r)} · ${r.transactionId}`} />;
        return (
          <div key={r.transactionId} className="border-t border-line-soft pb-1 first:border-t-0">
            <CheckRow on={sel.includes(r.transactionId)} onChange={(v) => setSel((p) => (v ? [...p, r.transactionId] : p.filter((x) => x !== r.transactionId)))}
              title={<span className={r.contactName.trim() ? "" : "text-warn"}>{name}</span>} amount={<Held v={r.whtAmount} />} sub={line(r)} />
            {!r.contactName.trim() && <p className="pl-8 text-sm text-warn">{WHT_QUEUE_NO_CONTACT_HINT} ({r.transactionId})</p>}
            <div className="flex items-center justify-between gap-3 pl-8 text-sm text-muted">
              <span className="min-w-0">{whtFormText(formOf(r))}</span>
              <TextBtn tone="brand" aria-label={`แก้รายละเอียดใบ ${name}`} onClick={() => setEdit(r.transactionId)} className="shrink-0">แก้</TextBtn>
            </div>
          </div>
        );
      })}
      {rows.length === 0 && <p className="py-4 text-center text-muted">ไม่มีรายการค้าง</p>}
      {canWrite && rows.length > 0 && (
        <div className="border-t border-line-soft pt-3">
          <DateChips label="วันที่ออกหนังสือ (ทุกใบที่เลือก)" value={issueDate} today={today} onChange={setIssueDate} />
          {why && <p className="mt-3 text-sm text-muted">{why}</p>}
          <p className="mt-3 text-sm text-muted">1 บิล = 1 ใบ เลขรันต่อกันให้เอง · ยอดบนใบมาจากบิล ถ้าไม่ถูก (เช่น หักเฉพาะค่าทำของ ไม่รวมค่าขนส่ง) ให้แก้ <b>ยอดที่ใช้คิดหัก ณ ที่จ่าย</b> ที่บิลก่อนออก</p>
        </div>
      )}
      {editing && (
        <Modal title={editing.contactName.trim() || WHT_QUEUE_NO_CONTACT} onClose={() => setEdit(null)} footer={<Button tone="primary" className={BIG} onClick={() => setEdit(null)}>ตกลง</Button>}>
          <WhtFields f={formOf(editing)} paymentDate noHint="ว่าง = ระบบรันให้" set={(x) => setForms((m) => ({ ...m, [editing.transactionId]: { ...formOf(editing), ...x } }))} />
        </Modal>
      )}
    </Modal>
  );
}

export function WhtCertSheet({ rows, ops, busy, canWrite, entityId, onChanged, onClose }: { rows: WhtCert[]; ops: CertOps; busy: boolean; canWrite: boolean; entityId: string; onChanged: () => void; onClose: () => void }) {
  const d = useDateFmt();
  const [edit, setEdit] = useState<{ h: WhtCert; f: WhtForm } | null>(null);
  const [cancel, setCancel] = useState<WhtCert | null>(null);
  const go: Record<WhtCertActionKey, (h: WhtCert) => void> = {
    print: ops.reprint,
    edit: (h) => setEdit({ h, f: { docNo: h.docNo, pndType: h.pndType, seq: h.incomeSeq, otherDesc: h.incomeType, issueDate: h.issueDate, paymentDate: "" } }),
    cancel: setCancel,
  };
  return (
    <Modal title={`50ทวิ ที่ออกแล้ว (${rows.length})`} busy={busy || ops.pending} onClose={onClose}>
      {rows.length === 0 && <p className="py-4 text-center text-muted">เดือนนี้ยังไม่มีใบที่ออก</p>}
      {rows.map((h) => (
        <ListCard
          key={h.docNo}
          flat
          faded={h.cancelled}
          title={h.contactName || WHT_QUEUE_NO_CONTACT}
          amount={<Held v={h.whtAmount} />}
          sub={<>
            <div>เลขที่ <span className={h.cancelled ? "line-through" : ""}>{h.docNo}</span> · {h.pndType} · ออก {d.date(h.issueDate)}</div>
            {h.cancelled && <div><Badge tone="crit">ยกเลิกแล้ว</Badge> {[h.cancelledAt ? d.date(h.cancelledAt) : "", h.cancelReason].filter(Boolean).join(" · ")}</div>}
          </>}
          menuTitle={`50ทวิ เลขที่ ${h.docNo}`}
          actions={whtCertActions({ cancelled: !!h.cancelled }, canWrite).map((x) => ({ ...x, disabled: busy, onClick: () => go[x.key](h) }))}
        />
      ))}
      {canWrite && rows.length > 0 && <p className="mt-3 text-sm text-muted"><b>ยอดบนใบผิด</b> ให้กด ยกเลิกใบ แล้วแก้ยอดที่บิล แล้วออกใหม่ (ได้เลขใหม่)</p>}
      {edit && (
        <Modal title={`แก้ใบ 50ทวิ เลขที่ ${edit.h.docNo}`} busy={ops.pending} onClose={() => setEdit(null)}
          footer={<Button tone="primary" className={BIG} pending={ops.pending} onClick={() => ops.save(edit.h, edit.f, () => setEdit(null))}>บันทึก</Button>}>
          <WhtFields f={edit.f} issueDate set={(x) => setEdit({ h: edit.h, f: { ...edit.f, ...x } })} />
        </Modal>
      )}
      {cancel && (
        <CancelWhtDialog docNo={cancel.docNo} entityId={cancel.entityId || entityId} issueDate={cancel.issueDate} contactName={cancel.contactName} baseAmount={cancel.baseAmount} whtAmount={cancel.whtAmount}
          billCount={cancel.txIds.length} filed={ops.filedOf(cancel)} onClose={() => setCancel(null)} onDone={() => { setCancel(null); onChanged(); }} />
      )}
    </Modal>
  );
}

"use client";

/**
 * เอกสารยื่น บนมือถือ (D251 · รอบ 5) — งานของงวดเป็นรายการ พร้อมยอดและกำหนด · แตะ = แผ่นเอกสารนั้น
 * 🚨 ยอดมาจาก `FilingTab` (ค่าที่แช่ไว้ · เฉพาะงวดที่ลงบัญชีแล้ว) — ไฟล์นี้แค่วาง
 */
import { useState } from "react";
import type { PeriodRow } from "../data";
import { draftNotice, type DocFiling, type FiledDoc, type FilingDoc } from "@/lib/payroll/filingTasks";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { Empty, LoadError, Modal, fmt } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";
import { PhoneBar } from "./PhoneBar";

/** ข้อมูลของกลุ่มหนึ่ง (เดือน/ปี) — ไม่พร้อม = ไม่โชว์ยอด */
type Load = { loading: boolean; err: boolean; ready: boolean; empty: boolean; retry: () => void };

export function FilingPhone({ active, periods, filed, periodId, setPeriodId, month, year, yearBE, sums, title, doc, onDoc, body, draftNote, onPeriod, filingOf, dueOf, dueHint }: {
  active: boolean;
  periods: PeriodRow[];
  /** งวดที่ลงบัญชีแล้ว (ใหม่ → เก่า) — เลือกได้เฉพาะพวกนี้ */
  filed: PeriodRow[];
  periodId: string;
  setPeriodId: (id: string) => void;
  month: Load;
  year: Load;
  yearBE: number;
  sums: { pnd1: { wht: number; people: number }; sso: { total: number; people: number }; pnd1k: { wht: number; people: number }; certs: { done: number; total: number } };
  title: Record<FilingDoc, string>;
  doc: FilingDoc | null;
  onDoc: (d: FilingDoc | null) => void;
  /** เนื้อเอกสารที่เปิดอยู่ (ตาราง/ปุ่มชุดเดียวกับจอคอม) */
  body: React.ReactNode;
  /** ยอดทั้งปีข้ามงวดร่างไหนไปบ้าง */
  draftNote: React.ReactNode;
  onPeriod?: () => void;
  /** บันทึกว่ายื่นแล้วหรือยัง (งวด/ปีที่เลือกอยู่) */
  filingOf: (k: FiledDoc) => DocFiling | null;
  /** กำหนดยื่นตามวิธียื่นของกิจการ + คำบอกเมื่อยังไม่ได้ตั้งวิธียื่น */
  dueOf: (k: FilingDoc) => string;
  dueHint: string | null;
}) {
  useTopbar();
  const df = useDateFmt();
  const [picking, setPicking] = useState(false);
  const name = (p: { year: number; month: number }) => df.month(`${p.year}-${String(p.month).padStart(2, "0")}`);
  const at = filed.findIndex((p) => p.periodId === periodId);
  const notice = draftNotice(periods, name);
  const open = (d: FilingDoc) => () => onDoc(d);
  const note = (k: FiledDoc, who: string) => {
    const f = filingOf(k);
    return f ? <>{who} · <span className="font-medium text-ok">ยื่นแล้ว{f.filedOn ? ` ${df.date(f.filedOn)}` : ""}</span></> : `${who} · ${dueOf(k)}`;
  };
  return (
    <div>
      {filed.length > 0 && (
        <PhoneBar
          label={at >= 0 ? `งวด ${name(filed[at])}` : "เลือกงวด"}
          onOlder={at >= 0 && at < filed.length - 1 ? () => setPeriodId(filed[at + 1].periodId) : null}
          onNewer={at > 0 ? () => setPeriodId(filed[at - 1].periodId) : null}
          onPick={() => setPicking(true)}
        />
      )}
      {notice && (
        <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          {notice}
          {onPeriod && <Button className="mt-2 w-full" onClick={onPeriod}>ไปงวดจ่าย</Button>}
        </div>
      )}
      {filed.length === 0 && <Empty>— ยังไม่มีงวดที่ลงบัญชีแล้ว จึงยังออกเอกสารยื่นไม่ได้ —</Empty>}

      {filed.length > 0 && (
        <>
          <LoadError err={month.err} onRetry={month.retry} what="ข้อมูลเอกสารยื่นของงวด" />
          {month.loading && !month.ready && <SkeletonCard what="เอกสารของงวด" />}
          {month.ready && month.empty && <Empty>— งวดนี้ไม่มีรายการเงินเดือน —</Empty>}
          {month.ready && !month.empty && (
            <Group label={`ทุกเดือน · งวด ${at >= 0 ? name(filed[at]) : ""}`}>
              <PickRow label="ภ.ง.ด.1" value={<b className="tnum">{fmt(sums.pnd1.wht)}</b>} note={note("pnd1", `ผู้มีเงินได้ ${sums.pnd1.people} ราย`)} onClick={open("pnd1")} />
              <PickRow label="สปส.1-10" value={<b className="tnum">{fmt(sums.sso.total)}</b>} note={note("sso110", `เงินสมทบลูกจ้างรวมนายจ้าง ${sums.sso.people} คน`)} onClick={open("sso110")} />
            </Group>
          )}
          <LoadError err={year.err} onRetry={year.retry} what="ข้อมูลเอกสารยื่นทั้งปี" />
          {year.loading && !year.ready && <SkeletonCard what="เอกสารทั้งปี" />}
          {year.ready && !year.empty && (
            <Group label={`ทุกปี · ปีภาษี ${yearBE}`}>
              <PickRow label="ภ.ง.ด.1ก" value={<b className="tnum">{fmt(sums.pnd1k.wht)}</b>} note={note("pnd1k", `ผู้มีเงินได้ ${sums.pnd1k.people} ราย`)} onClick={open("pnd1k")} />
              <PickRow label="50 ทวิ" value={`ออกแล้ว ${sums.certs.done} จาก ${sums.certs.total} คน`} note={dueOf("wht50")} onClick={open("wht50")} />
            </Group>
          )}
          {year.ready && draftNote}
          {(month.ready || year.ready) && dueHint && <p className="px-1 text-xs text-muted">{dueHint}</p>}
        </>
      )}

      {picking && active && (
        <PickSheet
          title="เลือกงวด"
          options={filed.map((p) => ({ value: p.periodId, label: `งวด ${name(p)}`, sub: p.periodId, find: p.periodId }))}
          value={periodId}
          onPick={setPeriodId}
          onClose={() => setPicking(false)}
          empty="ยังไม่มีงวดที่ลงบัญชีแล้ว"
        />
      )}
      {doc && active && <Modal title={title[doc]} onClose={() => onDoc(null)}><div className="space-y-3">{body}</div></Modal>}
    </div>
  );
}

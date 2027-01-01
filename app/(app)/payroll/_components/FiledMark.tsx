"use client";

/**
 * "ยื่นแล้ว" ของเอกสารเงินเดือน (D251 · migration 0146) — จอคอมกับมือถือใช้ชุดนี้ชุดเดียว
 * 🚨 เป็นการจดเหตุการณ์เท่านั้น: ไม่ได้ส่งแบบให้ราชการ และไม่แตะยอดเงิน
 */
import { useState } from "react";
import { FILED_LABEL, UNFILE_REASON, filedOnError, filingOf, type DocFiling, type FiledDoc } from "@/lib/payroll/filingTasks";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { Badge, Field, Modal, ModalCancel, SaveButton, TextInput, useConfirm, useSaver } from "@/lib/shared/ui";
import { fileDocAction, unfileDocAction } from "../actions";

type Target = { kind: FiledDoc; period: string; name: string };

/** ปุ่มทั้งสอง + กล่องถาม · `dialogs` + `confirmNode` ต้องวาง**หลัง**แผ่นเอกสารใน JSX (ไม่งั้นอยู่ใต้แผ่น) */
export function useFiled(filings: readonly DocFiling[], canConfig: boolean) {
  const { entityId } = useScreenEntity();
  const [asking, setAsking] = useState<Target | null>(null);
  const [filedOn, setFiledOn] = useState("");
  const { pending, run } = useSaver();
  const { ask, confirmNode } = useConfirm();
  const today = bangkokDateISO();
  const why = filedOnError(filedOn, today);

  async function undo(t: Target) {
    if (!(await ask({ title: `ถอนการบันทึกยื่น ${t.name}?`, detail: "เอกสารนี้จะกลับเป็น \"ยังไม่ได้บันทึกว่ายื่น\" · ยอดเงินไม่เปลี่ยน", confirmText: "ถอนการบันทึกยื่น", cancelText: "กลับ" }))) return;
    run(() => unfileDocAction(entityId, t.kind, t.period), "ถอนการบันทึกยื่นแล้ว");
  }

  const mark = (t: Target, due: string) => (
    <FiledMark filing={filingOf(filings, t.kind, t.period)} due={due} pending={pending} canUndo={canConfig}
      onFile={() => { setFiledOn(today); setAsking(t); }} onUndo={() => void undo(t)} />
  );
  const dialogs = (
    <>
      {asking && (
        <Modal title={`ยื่น ${FILED_LABEL[asking.kind]} แล้ว`} onClose={() => setAsking(null)} busy={pending}
          footer={<>
            <ModalCancel onClick={() => setAsking(null)} />
            <SaveButton pending={pending} disabled={why !== null}
              onClick={() => run(() => fileDocAction(entityId, { kind: asking.kind, period: asking.period, filedOn }), `บันทึกว่ายื่น ${asking.name} แล้ว`, () => setAsking(null))}>
              บันทึกว่ายื่นแล้ว
            </SaveButton>
          </>}
        >
          <p className="mb-3 font-medium text-ink">{asking.name}</p>
          <Field label="วันที่ยื่น"><TextInput type="date" max={today} value={filedOn} onChange={(e) => setFiledOn(e.target.value)} /></Field>
          {why && <p className="mt-1 text-sm text-warn">{why}</p>}
          <p className="mt-3 text-sm text-muted">จดไว้เตือนตัวเองเท่านั้น ระบบไม่ได้ส่งแบบให้ราชการ และยอดเงินไม่เปลี่ยน</p>
        </Modal>
      )}
    </>
  );
  return { mark, dialogs, confirmNode };
}

function FiledMark({ filing, due, pending, canUndo, onFile, onUndo }: {
  filing: DocFiling | null; due: string; pending: boolean; canUndo: boolean; onFile: () => void; onUndo: () => void;
}) {
  const d = useDateFmt();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-card px-3 py-2 text-sm">
      {filing
        ? <Badge tone="ok">ยื่นแล้ว{filing.filedOn ? ` ${d.date(filing.filedOn)}` : ""}</Badge>
        : <Badge>ยังไม่ได้บันทึกว่ายื่น</Badge>}
      {/* มือถือ: กำหนดยื่นลงบรรทัดของตัวเอง ไม่เบียดกับปุ่ม */}
      {!filing && <span className="text-muted max-md:order-last max-md:w-full">{due}</span>}
      {filing
        ? <Button size="sm" className="ml-auto" disabled={pending || !canUndo} onClick={onUndo}>ถอนการบันทึกยื่น</Button>
        : <Button size="sm" className="ml-auto" disabled={pending} onClick={onFile}>ยื่นแล้ว</Button>}
      {filing && !canUndo && <span className="w-full text-xs text-muted">{UNFILE_REASON}</span>}
    </div>
  );
}

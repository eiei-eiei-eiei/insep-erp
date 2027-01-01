"use client";

/**
 * แดชบอร์ดบัญชีบนมือถือ (D251) — ตัวเลขของช่วงที่เลือก + งานที่รออยู่ตอนนี้ (แตะแล้วไปหน้างาน)
 * ★ วางอย่างเดียว: ตัวเลขมาจาก `DashboardTab` · งานนับที่ `lib/accounting/todo` ตัวเดียวกับเลขแดงบนแถบล่าง
 */
import { useState } from "react";
import type { Todo } from "@/lib/accounting/todo";
import { todoRows, type TodoGo } from "@/lib/accounting/todoRows";
import { WHT_QUEUE_NO_CONTACT } from "@/lib/accounting/whtQueueLine";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconChevronRight } from "@/lib/shared/icons";
import { Button, SkeletonCard, SkeletonStats } from "@/lib/shared/page";
import type { usePeriod } from "@/lib/shared/periodPicker";
import { BIG, Group, PickRow, Row } from "@/lib/shared/phoneBits";
import { Modal, TextBtn } from "@/lib/shared/ui";
import type { Dash } from "./DashboardTab";
import { PeriodBar, StickyBar } from "./phoneParts";
import { LoadError, fmt } from "./ui";

export function DashPhone(p: {
  active: boolean; period: ReturnType<typeof usePeriod>;
  data: Dash | null; loading: boolean; /** ตัวเลขของช่วงก่อนยังค้างอยู่ระหว่างโหลดช่วงใหม่ */ refreshing: boolean; err: boolean; reload: () => void;
  todo: { data: Todo | null; err: boolean; reload: () => void };
  onGo: (go: TodoGo) => void;
}) {
  const d = useDateFmt();
  const [list, setList] = useState(false);
  const dash = p.data?.dash;
  const jobs = p.todo.data ? todoRows(p.todo.data) : null;
  const wait = p.data?.whtPending ?? [];
  return (
    <div>
      <StickyBar><PeriodBar period={p.period} dateLabel="วันที่ใบกำกับ (ไม่มี = วันที่รายการ)" /></StickyBar>
      {p.period.error ? <p className="py-6 text-center text-sm text-warn">{p.period.error}</p> : (
        <>
          <LoadError err={p.err} onRetry={p.reload} what="แดชบอร์ด" />
          {!dash || p.loading ? (p.err ? <p className="py-4 text-center text-muted">โหลดไม่สำเร็จ</p> : <SkeletonStats count={4} mdCols={4} what="แดชบอร์ด" />) : (
            <>
              <div className={`grid grid-cols-2 gap-2 ${p.refreshing ? "opacity-50" : ""}`}>
                <Num label="รับ" v={dash.netIncome} tone="text-ok" />
                <Num label="จ่าย" v={dash.netExpense} tone="text-crit" />
                <Num label="กำไร (รับ − จ่าย)" v={dash.netIncome - dash.netExpense} tone={dash.netIncome - dash.netExpense >= 0 ? "text-ok" : "text-crit"} />
                <Num label="VAT (ขาย − ซื้อ)" v={dash.vatOut - dash.vatIn} />
              </div>
              <p className="tnum px-1 pt-2 text-sm text-muted">ภาษีขาย {fmt(dash.vatOut)} · ภาษีซื้อ {fmt(dash.vatIn)}</p>
              <p className="px-1 text-sm text-faint">นับตามวันที่ใบกำกับ (ไม่มี = วันที่รายการ) จึงอาจไม่ตรงกับ ภพ.30</p>
            </>
          )}
        </>
      )}

      <LoadError err={p.todo.err} onRetry={p.todo.reload} what="งานที่รออยู่" />
      {(jobs || !p.todo.err) && (
        <Group label="งานที่รออยู่ตอนนี้">
          {!jobs ? <SkeletonCard rows={2} cols={1} /> : jobs.length === 0 ? <p className="py-4 text-center text-muted">ไม่มีงานค้าง</p> : jobs.map((j) => (
            <TextBtn key={j.go} tone="inherit" onClick={() => p.onGo(j.go)} className="flex min-h-[52px] w-full items-center gap-3 border-t border-line-soft text-left text-base text-ink first:border-t-0">
              <span className="min-w-0 flex-1">{j.text}</span><IconChevronRight size={18} className="shrink-0 text-faint" />
            </TextBtn>
          ))}
        </Group>
      )}
      {dash && !p.loading && !p.period.error && (
        <Group label="ในช่วงที่เลือก">
          <PickRow label="ยังไม่ออก 50ทวิ" value={`${wait.length} ใบ`} onClick={() => setList(true)} />
        </Group>
      )}
      {p.active && list && (
        <Modal title={`รายจ่ายที่ยังไม่ออก 50ทวิ (${wait.length})`} onClose={() => setList(false)} footer={wait.length > 0 ? <Button tone="primary" className={BIG} onClick={() => { setList(false); p.onGo("wht"); }}>ไปหน้าเอกสารสรรพากร</Button> : undefined}>
          {wait.length === 0 && <p className="py-4 text-center text-muted">ไม่มีรายการค้างออกหนังสือรับรอง</p>}
          {wait.map((r) => <Row key={r.transactionId} title={r.contactName || WHT_QUEUE_NO_CONTACT} amount={<><span className="text-sm font-normal text-muted">หัก </span>{fmt(r.whtAmount)}</>} sub={[d.date(r.pendDateISO), r.category, `ยอดที่จ่าย ${fmt(r.amount)}`].filter(Boolean).join(" · ")} />)}
        </Modal>
      )}
    </div>
  );
}

const Num = ({ label, v, tone = "text-ink" }: { label: string; v: number; tone?: string }) => (
  <div className="rounded-xl border border-line bg-card px-3 py-3">
    <div className="text-sm text-muted">{label}</div>
    {/* ตัวเลขเงินห้ามตัดกลาง — หลักล้านบนจอ 320 ต้องพอดีช่อง */}
    <div className={`tnum whitespace-nowrap font-bold ${tone} ${fmt(v).length > 11 ? "text-base" : "text-lg"}`}>{fmt(v)}</div>
  </div>
);

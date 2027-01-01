"use client";

import { getDashboardRangeAction, getTodoAction } from "../actions";
import { Card, Stat, fmt, useRead, LoadError } from "./ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { SkeletonCard, SkeletonStats } from "@/lib/shared/page";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { useDataVersion } from "@/lib/shared/dataChanged";
import { usePhone } from "@/lib/shared/usePhone";
import type { TodoGo } from "@/lib/accounting/todoRows";
import { DashPhone } from "./DashPhone";

export type Dash = Awaited<ReturnType<typeof getDashboardRangeAction>>;

export function DashboardTab({ entityId, active, onGo }: { entityId: string; active: boolean; onGo: (go: TodoGo) => void }) {
  // โหลดเมื่อแท็บถูกเปิด (active) + refetch ทุกครั้งที่กลับมา — โชว์ข้อมูลเดิมค้างไว้ระหว่างโหลด (ไม่กระพริบ)
  // 🚨 D89 — useRead รับ throw จากชั้นอ่าน · ไม่งั้นแดชบอร์ดค้างที่ "กำลังโหลด…" ตลอดกาล
  const d = useDateFmt();
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง (ค่าเริ่มต้นเดือนนี้ · เดิมดูได้ทีละเดือนจากหัวหน้าบัญชี)
  const period = usePeriod(bangkokDateISO());
  const { data, loading, refreshing, err, reload } = useRead<Dash>(
    () => getDashboardRangeAction(period.range, entityId),
    [period.range.from, period.range.to, entityId],
    { skip: !active || !!period.error },
  );
  // D251 — งานที่รออยู่ (มือถือ) · บันทึกอะไรจากแท็บไหนก็นับใหม่
  const phone = usePhone();
  const changed = useDataVersion("accounting");
  const todo = useRead(() => getTodoAction(entityId), [entityId, changed], { skip: !active || !phone });
  if (phone) return (
    <DashPhone active={active} period={period} data={data ?? null} loading={loading} refreshing={refreshing} err={!!err} reload={reload} todo={{ data: todo.data ?? null, err: !!todo.err, reload: todo.reload }} onGo={onGo} />
  );
  const picker = (
    <Card title="ช่วงเวลา">
      <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} dateLabel="วันที่ใบกำกับ (ไม่มี = วันที่รายการ)" />
    </Card>
  );

  if (period.error) return <div className="space-y-4">{picker}</div>;
  if (err && !data) return <div className="space-y-4">{picker}<LoadError err onRetry={reload} what="แดชบอร์ด" /></div>;
  // D184 — โครงร่างรูปเดียวกับหน้าจริง (การ์ดตัวเลข 4+2 + ตาราง 50ทวิ) แทน "กำลังโหลด…" ตัวหนังสือ
  if (loading || !data) return (
    <div className="space-y-4">
      {picker}
      <SkeletonStats count={4} mdCols={4} what="แดชบอร์ด" />
      <SkeletonStats count={2} mdCols={2} />
      <SkeletonCard rows={3} cols={5} />
    </div>
  );
  const { netIncome, netExpense, vatOut, vatIn } = data.dash;

  return (
    <div className="space-y-4">
      {picker}
      {/* ข้อมูลเดิมยังอยู่ แต่ต้องบอกว่ารอบล่าสุดโหลดไม่สำเร็จ — ตัวเลขอาจไม่ใช่ของตอนนี้ */}
      <LoadError err={err} onRetry={reload} what="แดชบอร์ด" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="รายรับสุทธิ" value={fmt(netIncome)} tone="green" />
        <Stat label="รายจ่ายสุทธิ" value={fmt(netExpense)} tone="red" />
        <Stat label="ภาษีขาย (VAT out)" value={fmt(vatOut)} />
        <Stat label="ภาษีซื้อ (VAT in)" value={fmt(vatIn)} />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-2">
        <Stat label="กำไรสุทธิ (รับ − จ่าย)" value={fmt(netIncome - netExpense)} tone={netIncome - netExpense >= 0 ? "green" : "red"} />
        <Stat label="VAT สุทธิ (ขาย − ซื้อ)" value={fmt(vatOut - vatIn)} />
      </div>

      <Card title={`รายจ่ายที่ยังไม่ออก 50ทวิ (${data.whtPending.length} รายการ)`}>
        {data.whtPending.length === 0 ? (
          <p className="text-sm text-faint">ไม่มีรายการค้างออกหนังสือรับรอง</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead><tr className="text-left text-faint"><th>วันที่</th><th>คู่ค้า</th><th>หมวดหมู่</th><th className="num">ยอดที่จ่าย</th><th className="num">หัก ณ ที่จ่าย</th></tr></thead>
              <tbody>
                {data.whtPending.map((p) => (
                  <tr key={p.transactionId}>
                    <td className="c-k whitespace-nowrap" data-l="วันที่">{d.date(p.pendDateISO)}</td>
                    <td className="c-t">{p.contactName}</td>
                    <td className="c-s">{p.category}</td>
                    <td className="c-a num">{fmt(p.amount)}</td>
                    <td className="c-k num" data-l="หัก ณ ที่จ่าย">{fmt(p.whtAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-faint">ออกใบ 50ทวิ ได้ที่แท็บ “เอกสารสรรพากร” ในหน้าบัญชีนี้</p>
          </div>
        )}
      </Card>
      <p className="text-xs text-faint">* Dashboard กรองช่วงด้วยวันที่ใบกำกับ (fallback วันที่รายการ) — จงใจต่างจาก ภพ.30 ตามระบบเดิม</p>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { showToast } from "@/lib/shared/toast";
import { Card, Field, Select, Empty, LoadError } from "@/lib/shared/ui";
import { Button, SkeletonTable } from "@/lib/shared/page";
import { downloadXlsx } from "@/lib/shared/tableExport";
import {
  buildCalcReport,
  calcCellText,
  calcReportTable,
  calcReportTitle,
  PERIOD_STATUS_LABEL,
  type CalcColumnGroup,
} from "@/lib/payroll/calcReport";
import { printCalcReport } from "@/lib/payroll/calcReportHtml";
import { slipCompany } from "@/lib/payroll/slip";
import { getPeriodCalcAction } from "../read-actions";
import type { EmployeeRow, PeriodRow } from "../data";
import type { PayrollConfig } from "./PayrollApp";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { PickSheet } from "@/lib/shared/phoneBits";
import { PhoneBar } from "./PhoneBar";

/**
 * รายงานการคำนวณเงินเดือนรายคน ของงวดเดียว (D196)
 * แถว = พนักงาน · คอลัมน์ = ทุกขั้นของการคำนวณตามการตั้งค่าของกิจการนี้ (ช่องกรอก · ตัวแปร · รายการ)
 *
 * ★ ตัวเลข/ประโยคทั้งหมดมาจาก `lib/payroll/calcReport` (มีเทสคุม) — ที่นี่แค่วาด
 * 🚨 แสดงค่าที่แช่ไว้เท่านั้น ไม่คิดเงินใหม่ (D66/D75)
 */

/** สีหัวคอลัมน์ตามขั้น — ให้ตาจับได้ว่าช่องไหนเป็นของที่กรอก ช่องไหนเป็นผล */
const GROUP_HEAD: Record<CalcColumnGroup, string> = {
  person: "",
  days: "",
  input: "bg-brand-soft",
  variable: "bg-raised",
  base: "",
  earning: "bg-ok-bg",
  deduction: "bg-crit-bg",
  summary: "",
};

export function PeriodCalcReport({
  config,
  employees,
  periods,
  active,
}: {
  config: PayrollConfig;
  employees: EmployeeRow[];
  periods: PeriodRow[];
  active: boolean;
}) {
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const [periodId, setPeriodId] = useState(periods[0]?.periodId ?? "");
  const [src, setSrc] = useState<Awaited<ReturnType<typeof getPeriodCalcAction>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  const [exporting, setExporting] = useState(false);
  const phone = usePhone();
  /** มือถือ: คนที่กางดูทุกขั้นการคำนวณอยู่ */
  const [openEmp, setOpenEmp] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const load = useCallback(
    (id: string) => {
      if (!id) return;
      setLoading(true);
      setErr(false);
      getPeriodCalcAction(entityId, id)
        .then((d) => {
          setSrc(d);
          setLoading(false);
        })
        .catch(() => {
          // 🚨 D89 — อ่านไม่ได้ ≠ ไม่มีข้อมูล
          setSrc(null);
          setErr(true);
          setLoading(false);
        });
    },
    [entityId],
  );

  useEffect(() => {
    if (active && periodId) load(periodId);
  }, [active, periodId, load]);

  const report = useMemo(() => {
    if (!src?.period) return null;
    return buildCalcReport(
      { year: src.period.year, month: src.period.month, workDaysStd: src.period.workDaysStd, status: src.period.status },
      src.items,
      employees,
      { inputs: config.inputs, components: config.components, variables: config.variables, settings: config.settings },
    );
  }, [src, employees, config]);

  const periodLabel = src?.period
    ? df.docMonth(`${src.period.year}-${String(src.period.month).padStart(2, "0")}`)
    : "";

  function doPrint() {
    if (!report || !src?.period) return;
    // 🚨 หัวเอกสารต้องเป็นชื่อกิจการจริง (ตัวตัดสินเดียวกับสลิป)
    const company = slipCompany(src.entity);
    if ("error" in company) {
      showToast({ ok: false, text: company.error });
      return;
    }
    printCalcReport(report, {
      companyName: company.companyName,
      periodLabel,
      statusLabel: PERIOD_STATUS_LABEL[src.period.status],
    });
  }

  async function doExcel() {
    if (!report) return;
    setExporting(true);
    try {
      const name = calcReportTitle(periodLabel).replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, "_");
      await downloadXlsx(calcReportTable(report), `${name}.xlsx`, { sheetName: "การคำนวณ" });
    } catch {
      showToast({ ok: false, text: "สร้างไฟล์ Excel ไม่สำเร็จ — ลองใหม่อีกครั้ง" });
    } finally {
      setExporting(false);
    }
  }

  if (periods.length === 0) {
    return <Empty>— ยังไม่มีงวดเงินเดือน (สร้างงวดที่แท็บงวดจ่าย) —</Empty>;
  }

  const at = periods.findIndex((p) => p.periodId === periodId);
  const name = (p: PeriodRow) => `งวด ${df.month(`${p.year}-${String(p.month).padStart(2, "0")}`)}`;
  const none = report !== null && report.rows.length === 0;

  return (
    <div className="space-y-4">
      {phone && (
        <>
          <PhoneBar
            label={at >= 0 ? name(periods[at]) : "เลือกงวด"}
            onOlder={at >= 0 && at < periods.length - 1 ? () => setPeriodId(periods[at + 1].periodId) : null}
            onNewer={at > 0 ? () => setPeriodId(periods[at - 1].periodId) : null}
            onPick={() => setPicking(true)}
          />
          <div className="flex gap-2">
            <Button className="flex-1" onClick={doPrint} disabled={!report || none}>พิมพ์ / ภาพ</Button>
            <Button className="flex-1" onClick={doExcel} pending={exporting} pendingText="กำลังสร้างไฟล์…" disabled={!report || none}>Excel</Button>
          </div>
          {none && <p className="text-sm text-warn">งวดนี้ยังไม่มีพนักงาน — พิมพ์/ดาวน์โหลดไม่ได้</p>}
          {picking && active && (
            <PickSheet
              title="เลือกงวด"
              options={periods.map((p) => ({ value: p.periodId, label: name(p), sub: `${PERIOD_STATUS_LABEL[p.status]} · ${p.periodId}`, find: p.periodId }))}
              value={periodId}
              onPick={setPeriodId}
              onClose={() => setPicking(false)}
              empty="ยังไม่มีงวด"
            />
          )}
        </>
      )}
      {!phone && <Card title="เลือกงวด">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem]">
            <Field label="งวด">
              <Select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
                {periods.map((p) => (
                  <option key={p.periodId} value={p.periodId}>
                    {p.periodId} ({PERIOD_STATUS_LABEL[p.status]})
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={doPrint} disabled={!report || report.rows.length === 0}>
              พิมพ์ / คัดลอกเป็นภาพ
            </Button>
            <Button onClick={doExcel} pending={exporting} pendingText="กำลังสร้างไฟล์…" disabled={!report || report.rows.length === 0}>
              ดาวน์โหลด Excel
            </Button>
          </div>
        </div>
        {/* ปุ่มเทาต้องบอกเหตุผลบนจอ (D83) */}
        {report && report.rows.length === 0 && (
          <p className="mt-2 text-xs text-warn">งวดนี้ยังไม่มีพนักงาน — พิมพ์/ดาวน์โหลดไม่ได้</p>
        )}
      </Card>}

      {loading && <SkeletonTable rows={5} cols={8} what="รายงานการคำนวณ" />}
      <LoadError err={err} onRetry={() => load(periodId)} what="รายงานการคำนวณ" />

      {!loading && src && !src.period && <Empty>— ไม่พบงวดนี้ในกิจการที่เลือกอยู่ —</Empty>}

      {!loading && report && report.rows.length > 0 && (
        <Card title={calcReportTitle(periodLabel)}>
          <ul className="mb-3 space-y-1 text-xs">
            {report.captions.map((c) => (
              <li key={c.text} className={c.tone === "warn" ? "rounded bg-warn-bg px-2 py-1 text-warn" : "text-faint"}>
                {c.text}
              </li>
            ))}
          </ul>
          {phone && <div className="space-y-2">
            {report.rows.map((r) => {
              const isOpen = openEmp === r.empId;
              const cell = (k: string) => { const c = report.columns.find((x) => x.key === k); return c ? calcCellText(c, r.cells[k]) : ""; };
              return (
                <ListCard key={r.empId}
                  title={cell("name")}
                  amount={r.saved ? cell("net") : "—"}
                  meta={<span className="text-xs text-faint">{isOpen ? "ซ่อน ▲" : "ดูทุกขั้น ▼"}</span>}
                  sub={<>
                    <div>{[cell("empId"), cell("wage")].filter(Boolean).join(" · ")}</div>
                    {r.notes.length > 0 && <div className="text-warn">{r.notes.join(" · ")}</div>}
                  </>}
                  onOpen={() => setOpenEmp(isOpen ? null : r.empId)}
                  openLabel={`${isOpen ? "ซ่อน" : "ดู"}การคำนวณของ ${cell("name")}`}
                  below={isOpen && (
                    <dl className="border-t border-line-soft">
                      {report.columns.filter((c) => c.key !== "name" && c.key !== "empId").map((c) => (
                        <div key={c.key} className={`flex items-start justify-between gap-3 border-b border-line-soft px-3 py-1.5 last:border-b-0 ${GROUP_HEAD[c.group]}`}>
                          <dt className="min-w-0 text-xs text-ink">
                            {c.label}
                            {c.formula && <span className="block text-[11px] leading-tight text-faint">{c.formula}</span>}
                          </dt>
                          <dd className={`tnum shrink-0 text-right text-sm ${c.key === "net" || c.key === "gross" ? "font-semibold" : ""}`}>
                            {calcCellText(c, r.cells[c.key]) || "—"}
                            {r.marks[c.key] && <span className="block text-[11px] text-faint">{r.marks[c.key]}</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                />
              );
            })}
            <ListCard title="รวมทุกคน" amount={calcCellText(report.columns.find((c) => c.key === "net")!, report.totals.net ?? 0)}
              sub={report.columns.filter((c) => c.money && c.group === "summary" && c.key !== "net").map((c) => `${c.label} ${calcCellText(c, report.totals[c.key] ?? 0)}`).join(" · ")} />
          </div>}
          {!phone && <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr className="text-left align-bottom text-faint">
                  {report.columns.map((c, i) => (
                    <th
                      key={c.key}
                      // 🪤 เทสเบราว์เซอร์ D196: `.tbl thead th` เป็น nowrap → บรรทัดสูตรยาวไม่ตัด ตารางกว้าง 3,681px บนมือถือ
                      //    ⇒ ให้หัวคอลัมน์นี้ตัดบรรทัด + จำกัดความกว้าง
                      className={`${c.numeric ? "num" : ""} ${GROUP_HEAD[c.group]} ${i === 0 ? "sticky left-0 z-10 bg-card" : ""} min-w-[5.5rem] max-w-[13rem] whitespace-normal align-bottom`}
                    >
                      <span className="block font-semibold text-ink">{c.label}</span>
                      {c.formula && (
                        <span className="block text-[11px] font-normal normal-case leading-tight tracking-normal">{c.formula}</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.empId} className={r.stale || !r.saved ? "bg-warn-bg" : ""}>
                    {report.columns.map((c, i) => (
                      <td
                        key={c.key}
                        className={`${c.numeric ? "num" : ""} ${i === 0 ? `sticky left-0 z-10 whitespace-nowrap ${r.stale || !r.saved ? "bg-warn-bg" : "bg-card"}` : ""}`}
                      >
                        {calcCellText(c, r.cells[c.key])}
                        {r.marks[c.key] && <span className="block text-[11px] text-faint">{r.marks[c.key]}</span>}
                        {i === 0 && r.notes.length > 0 && (
                          <span className="block text-[11px] text-warn">{r.notes.join(" · ")}</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="font-semibold">
                  {report.columns.map((c, i) => (
                    <td key={c.key} className={`${c.numeric ? "num" : ""} ${i === 0 ? "sticky left-0 z-10 bg-card" : ""}`}>
                      {i === 0 ? "รวม" : c.money ? calcCellText(c, report.totals[c.key] ?? 0) : ""}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>}
        </Card>
      )}
    </div>
  );
}

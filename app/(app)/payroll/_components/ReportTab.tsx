"use client";

import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { useCallback, useEffect, useState } from "react";
import { Card, Field, NumBox, Empty, fmt, LoadError } from "@/lib/shared/ui";
import { buildPayrollReport, netByPeriod, type PayrollReport } from "@/lib/payroll/report";
import { yearBEfromCE } from "@/lib/payroll/filings";
import { usePhone } from "@/lib/shared/usePhone";
import { useTopbar } from "@/lib/shared/useTopbar";
import { PhoneBar } from "./PhoneBar";
import { YearOverview } from "./ReportPhone";
import { getPayrollReportAction } from "../read-actions";
import { SkeletonCard, SkeletonTable } from "@/lib/shared/page";
import { PeriodCalcReport } from "./PeriodCalcReport";
import type { EmployeeRow, PeriodRow } from "../data";
import type { PayrollConfig } from "./PayrollApp";

type ReportView = "calc" | "year";
const REPORT_VIEW_LABEL: Record<ReportView, string> = {
  calc: "การคำนวณรายงวด",
  year: "สรุปทั้งปี",
};
const REPORT_VIEWS: ReportView[] = ["calc", "year"];

/**
 * แท็บรายงาน — 2 ส่วน สลับด้วยแถบบน (ผูก URL `?view=` แบบหน้าสต็อกบาร์ D128)
 *   · การคำนวณรายงวด (D196) — งวดเดียว แถว = พนักงาน คอลัมน์ = ทุกขั้นการคำนวณตามการตั้งค่า
 *   · สรุปทั้งปี — บัญชีลงเป็นก้อน (ยอดสุทธิ/นำส่ง) ข้างในก้อนเป็นอะไรบ้าง แยกตามรายการ × รายคน
 *
 * ★ ไม่ต้องมีตารางใหม่ — ข้อมูลมาจาก `payroll_items` ที่แช่ไว้ตอนกดบันทึกอยู่แล้ว
 */
export function ReportTab({
  active,
  config,
  employees,
  periods,
}: {
  active: boolean;
  config: PayrollConfig;
  employees: EmployeeRow[];
  periods: PeriodRow[];
}) {
  useTopbar();
  const phone = usePhone();
  const [picked, setViewState] = useState<ReportView | null>(null);
  // มือถือเปิดมาเห็นภาพรวมทั้งปีก่อน (D251) · จอคอมเริ่มที่การคำนวณรายงวดเหมือนเดิม
  const view = picked ?? (phone ? "year" : "calc");
  // อ่าน ?view= หลัง mount (อ่านตอน render = server กับ client ได้ค่าไม่ตรงกัน)
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "calc" || v === "year") setViewState(v);
  }, []);
  const setView = (v: ReportView) => {
    setViewState(v);
    const params = new URLSearchParams(window.location.search);
    params.set("view", v);
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  };

  return (
    <>
    {/* ก่อนรู้ว่าเป็นมือถือ (วาดจาก server) — โครงร่างแทนจอคอม */}
    {phone ? null : <div className="md:hidden"><SkeletonCard /></div>}
    <div className={phone ? "space-y-4" : "space-y-4 max-md:hidden"}>
      <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-card" role="tablist">
        {REPORT_VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={`px-2 py-2 text-sm pointer-coarse:min-h-[44px] ${
              view === v ? "bg-brand-soft font-semibold text-brand" : "text-muted hover:bg-raised"
            }`}
          >
            {REPORT_VIEW_LABEL[v]}
          </button>
        ))}
      </div>
      <div className={view === "calc" ? "" : "hidden"}>
        <PeriodCalcReport config={config} employees={employees} periods={periods} active={active && view === "calc"} />
      </div>
      <div className={view === "year" ? "" : "hidden"}>
        <YearReport active={active && view === "year"} periods={periods} phone={phone} />
      </div>
    </div>
    </>
  );
}

/** สรุปทั้งปี (ของเดิมของแท็บรายงาน) */
function YearReport({ active, periods, phone }: { active: boolean; periods: PeriodRow[]; phone: boolean }) {
  const { entityId } = useScreenEntity();
  const [year, setYear] = useState(new Date().getFullYear());
  const [report, setReport] = useState<PayrollReport | null>(null);
  const [months, setMonths] = useState<ReturnType<typeof netByPeriod>>([]);
  // มือถือเลื่อนได้เฉพาะปีที่มีงวด (และปีนี้) — จอคอมพิมพ์ปีเองเหมือนเดิม
  const years = [...new Set([new Date().getFullYear(), ...periods.map((p) => p.year)])].sort((a, b) => b - a);
  const at = years.indexOf(year);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);

  const load = useCallback((y: number) => {
    setLoading(true);
    setErr(false);
    getPayrollReportAction(entityId, y)
      .then((src) => {
        setReport(buildPayrollReport(src));
        setMonths(netByPeriod(src));
        setLoading(false);
      })
      .catch(() => {
        // 🚨 D89 — ยอดทั้งปีที่โหลดไม่ครบต้องไม่ขึ้นจอเหมือนของจริง
        setErr(true);
        setLoading(false);
      });
  }, [entityId]);

  useEffect(() => { if (active) load(year); }, [active, year, load]);

  const earn = report?.components.filter((c) => c.kind === "earning") ?? [];
  const ded = report?.components.filter((c) => c.kind === "deduction") ?? [];

  return (
    <div className="space-y-4">
      {phone ? (
        <PhoneBar
          what="ปี"
          label={`ปี ${yearBEfromCE(year)}`}
          onOlder={at < years.length - 1 ? () => setYear(years[at + 1]) : null}
          onNewer={at > 0 ? () => setYear(years[at - 1]) : null}
        />
      ) : <Card title="เลือกปี">
        <div className="max-w-[10rem]">
          <Field label="ปี (ค.ศ.)">
            <NumBox value={year} onChange={(v) => setYear(v === "" ? new Date().getFullYear() : v)} />
          </Field>
        </div>
        {/* คงไว้บนจอ (D173 เฟส 2b) — ไม่เห็นแล้วเข้าใจว่างวดหาย */}
        <p className="mt-2 text-xs text-faint">
          ตัวเลขมาจากงวดที่<b>กดคำนวณ &amp; บันทึกแล้ว</b> — งวดร่างที่ยังไม่บันทึกจะไม่โผล่
        </p>
      </Card>}

      {loading && <SkeletonTable rows={5} cols={6} what="รายงานเงินเดือน" />}
      <LoadError err={err} onRetry={() => load(year)} what="รายงานเงินเดือน" />

      {!loading && report && report.rows.length === 0 && (
        <Empty>— ปี {phone ? yearBEfromCE(year) : year} ยังไม่มีงวดที่บันทึกไว้ —</Empty>
      )}

      {!loading && report && report.rows.length > 0 && (
        <>
          {phone && <YearOverview year={year} net={report.total.net} months={months} />}
          <Card title={`สรุปทั้งบริษัท ปี ${phone ? yearBEfromCE(year) : year}`}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr className="text-left text-faint"><th>รายการ</th><th className="num">รวมทั้งปี</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>ค่าจ้างฐาน (เงินเดือน/ค่าแรง)</td>
                    <td className="num">{fmt(report.total.baseAmount)}</td>
                  </tr>
                  {earn.map((c) => (
                    <tr key={c.code}><td>{c.name}</td><td className="num">{fmt(c.total)}</td></tr>
                  ))}
                  <tr className="font-semibold">
                    <td>รวมเงินได้</td><td className="num">{fmt(report.total.gross)}</td>
                  </tr>
                  {ded.map((c) => (
                    <tr key={c.code}><td>หัก {c.name}</td><td className="num">−{fmt(c.total)}</td></tr>
                  ))}
                  <tr><td>หัก ประกันสังคม (ส่วนลูกจ้าง)</td><td className="num">−{fmt(report.total.sso)}</td></tr>
                  <tr><td>หัก ภาษี ณ ที่จ่าย</td><td className="num">−{fmt(report.total.wht)}</td></tr>
                  <tr className="font-semibold">
                    <td>จ่ายจริงให้พนักงาน</td><td className="num">{fmt(report.total.net)}</td>
                  </tr>
                  <tr>
                    <td>ประกันสังคม (ส่วนนายจ้าง — รายจ่ายเพิ่มของบริษัท)</td>
                    <td className="num">{fmt(report.total.ssoEmployer)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td>ต้นทุนพนักงานรวมของบริษัท</td>
                    <td className="num">{fmt(report.total.gross + report.total.ssoEmployer)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="แยกรายคน" help="ใช้ดู performance ได้ — เช่นใครทำคอมมิชชั่นได้เท่าไร ใครทำล่วงเวลาเยอะ">
            <div className="overflow-x-auto">
              <table className="tbl tbl-cards">
                <thead>
                  <tr className="text-left text-faint">
                    <th>ชื่อ</th><th>กลุ่ม</th><th className="num">งวด</th>
                    <th className="num">ค่าจ้างฐาน</th>
                    {report.components.map((c) => <th key={c.code} className="num">{c.name}</th>)}
                    <th className="num">รวมได้</th><th className="num">ปกส.</th>
                    <th className="num">ภาษี</th><th className="num">จ่ายจริง</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r) => (
                    <tr key={r.empId}>
                      <td className="c-t md:whitespace-nowrap">{r.empName}</td>
                      <td className="c-s"><span className="md:hidden">กลุ่ม </span>{r.groupCode ?? "—"}</td>
                      <td className="c-k num" data-l="งวด">{r.periods}</td>
                      <td className="c-k num" data-l="ค่าจ้างฐาน">{fmt(r.baseAmount)}</td>
                      {/* มือถือ: รายการที่คนนี้ไม่ได้ ไม่ต้องกินที่ */}
                      {report.components.map((c) => (
                        <td key={c.code} className={`c-k num ${r.byComponent[c.code] ? "" : "max-md:hidden"}`} data-l={c.name}>
                          {r.byComponent[c.code] ? fmt(r.byComponent[c.code]) : "—"}
                        </td>
                      ))}
                      <td className="c-k num" data-l="รวมได้">{fmt(r.gross)}</td>
                      <td className="c-k num" data-l="ปกส.">{fmt(r.sso)}</td>
                      <td className="c-k num" data-l="ภาษี">{fmt(r.wht)}</td>
                      <td className="c-a num font-semibold">{fmt(r.net)}<div className="text-xs font-normal text-faint md:hidden">จ่ายจริง</div></td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="c-t" colSpan={3}>รวม</td>
                    <td className="c-k num" data-l="ค่าจ้างฐาน">{fmt(report.total.baseAmount)}</td>
                    {report.components.map((c) => (
                      <td key={c.code} className="c-k num" data-l={c.name}>{fmt(c.total)}</td>
                    ))}
                    <td className="c-k num" data-l="รวมได้">{fmt(report.total.gross)}</td>
                    <td className="c-k num" data-l="ปกส.">{fmt(report.total.sso)}</td>
                    <td className="c-k num" data-l="ภาษี">{fmt(report.total.wht)}</td>
                    <td className="c-a num">{fmt(report.total.net)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
          {phone && <p className="px-1 text-xs text-muted">นับเฉพาะงวดที่กดคำนวณและบันทึกแล้ว</p>}
        </>
      )}
    </div>
  );
}

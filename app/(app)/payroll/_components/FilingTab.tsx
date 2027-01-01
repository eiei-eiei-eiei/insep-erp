"use client";

import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { showToast } from "@/lib/shared/toast";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card, Field, Select, NumBox, TextInput, Empty, Stat, RowBtn, SaveButton, useSaver, fmt, Modal, ModalCancel, LoadError,
} from "@/lib/shared/ui";
import {
  pnd1Rows, sso110Rows, pnd1kRows, wht50Totals, yearBEfromCE, empDisplayName, countsForFiling,
  PND1_COUNT_LABEL, PND1_TAXED_LABEL, PND1_COUNT_NOTE,
  type FilingItem, type FilingEmployee,
} from "@/lib/payroll/filings";
import {
  pnd1Html, sso110Html, pnd1kHtml, openFilingDoc, toTsv, thaiMonthYear, formatNationalId,
  type FilingEntity,
} from "@/lib/payroll/filingHtml";
import { getFilingPeriodAction, getFilingYearAction } from "../read-actions";
import { issueEmp50TawiAction, nextEmpWhtDocNoAction } from "../actions";
import type { PeriodRow, EmpCertRow } from "../data";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import type { FilingMethod } from "@/lib/shared/filingMethod";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { SkeletonCard, SkeletonTable, Button } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { FILED_LABEL, certProgress, filedPeriodOf, filingDue, filingMethodHint, filingOf, isFiledDoc, type DocFiling, type FiledDoc, type FilingDoc } from "@/lib/payroll/filingTasks";
import { useFiled } from "./FiledMark";
import { FilingPhone } from "./FilingPhone";

/**
 * แท็บ "เอกสารยื่น" — ภงด.1 · สปส.1-10 · ภงด.1ก · 50ทวิ
 *
 * 🎯 ออกแบบรอบ **"คนกรอกเว็บราชการเอง"** ไม่ใช่ "คนพิมพ์กระดาษ" (ผู้ใช้ยืนยัน 2026-08-19)
 *    → กล่องยอดรวมตัวใหญ่ + ปุ่มคัดลอกตาราง เป็นของหลัก · พิมพ์เป็นของรอง
 *
 * 🚨 ตัวเลขทุกตัวมาจาก `payroll_items` ที่แช่ไว้ตอนกดบันทึกงวด **ไม่คำนวณสดจาก config**
 *    (ดูเหตุผลเต็มในหัว `lib/payroll/filings.ts`)
 */

type Doc = FilingDoc;

const DOC_LABEL: Record<Doc, string> = {
  pnd1: "ภ.ง.ด.1 (รายเดือน)",
  sso110: "สปส.1-10 (รายเดือน)",
  pnd1k: "ภ.ง.ด.1ก (รายปี)",
  wht50: "50 ทวิ (รายคน/ปี)",
};

const EMPTY_ENTITY: FilingEntity = { entityId: "", name: "" };

const isMonthly = (d: Doc) => d === "pnd1" || d === "sso110";

/** ข้อมูลเอกสารยื่น 1 ชุด (รายงวด หรือ ทั้งปี) — มือถือถือ 2 ชุดพร้อมกันเพื่อโชว์ยอดทุกเอกสารในรายการเดียว (D251) */
function useFilingData(entityId: string, monthly: boolean, periodId: string, year: number, on: boolean) {
  const [entity, setEntity] = useState<FilingEntity>(EMPTY_ENTITY);
  const [items, setItems] = useState<FilingItem[]>([]);
  const [emps, setEmps] = useState<FilingEmployee[]>([]);
  const [certs, setCerts] = useState<EmpCertRow[]>([]);
  const [period, setPeriod] = useState<PeriodRow | null>(null);
  const [draftPeriodIds, setDraftPeriodIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  /** ข้อมูลที่ถืออยู่ตอนนี้เป็นของอะไร — เซ็ตพร้อมข้อมูลเสมอ (ดู `ready` ข้างล่าง) */
  const [loadedKey, setLoadedKey] = useState("");

  const key = monthly ? `p:${periodId}` : `y:${year}`;

  const load = useCallback(() => {
    if (monthly && !periodId) return;
    setLoading(true);
    const p = monthly
      ? getFilingPeriodAction(entityId, periodId).then((d) => {
          setPeriod(d.period);
          setCerts([]);
          setDraftPeriodIds([]);
          return d;
        })
      : getFilingYearAction(entityId, year).then((d) => {
          setPeriod(null);
          setCerts(d.certs);
          setDraftPeriodIds(d.draftPeriodIds);
          return d;
        });
    setErr(false);
    p.then((d) => {
      setEntity(d.entity);
      setItems(d.items);
      setEmps(d.emps);
      setLoadedKey(monthly ? `p:${periodId}` : `y:${year}`);
      setLoading(false);
    }).catch(() => {
      // 🚨 D89 — เอกสารพวกนี้ยื่นสรรพากร/ประกันสังคม · โหลดไม่ครบต้องไม่ปล่อยให้กดพิมพ์
      setErr(true);
      setLoading(false);
    });
  }, [entityId, monthly, periodId, year]);

  useEffect(() => { if (on) load(); }, [on, load]);

  /**
   * 🚨 ห้าม render เอกสารด้วยข้อมูลของเอกสารคนละชนิด
   *
   * `setLoading(true)` อยู่ใน `load()` ซึ่งถูกเรียกจาก useEffect = **หลัง** render ที่ `doc`
   * เปลี่ยนไปแล้ว → เฟรมนั้น doc เป็นรายเดือนแต่ `items` ยังเป็นชุดทั้งปี ทำให้ใบแนบ
   * ภ.ง.ด.1 ของเดือนเดียวขึ้นยอด**ทั้งปี** ชั่วขณะ (React ฟ้อง duplicate key มาตลอด)
   * → กดปุ่มคัดลอก/พิมพ์จังหวะนั้น = ได้เอกสารยื่นที่ยอดผิด
   *
   * 🪤 กันทั้งคลาสด้วยการผูก "ข้อมูล" กับ "ข้อมูลนี้เป็นของอะไร" ไว้ด้วยกัน — เช็ค `loading` อย่างเดียวไม่พอ
   */
  const ready = !loading && loadedKey === key;
  return { entity, items, emps, certs, period, draftPeriodIds, loading, err, ready, load };
}

export function FilingTab({ periods, filings, method, canConfig, active, onPeriod }: { periods: PeriodRow[]; filings: DocFiling[]; method: FilingMethod | null; canConfig: boolean; active: boolean; onPeriod?: () => void }) {
  const { entityId } = useScreenEntity();
  const phone = usePhone();
  const [doc, setDoc] = useState<Doc>("pnd1");
  /** เอกสารที่เปิดแผ่นอยู่ (มือถือ) */
  const [sheet, setSheet] = useState<Doc | null>(null);
  // มือถือ: ชุดแรก = งวดที่เลือกเสมอ · ชุดทั้งปีอยู่อีกก้อน
  const monthly = phone || isMonthly(doc);

  // 🚨 งวดร่างต้องเลือกไม่ได้ตั้งแต่แรก — เอกสารยื่นนับเฉพาะงวดที่ลงบัญชีแล้ว (D81)
  //    `periods` มี status ติดมาจาก getPeriods() อยู่แล้ว ไม่ต้อง query เพิ่ม
  const filedPeriods = periods.filter((p) => countsForFiling(p.status));

  const [periodId, setPeriodId] = useState(filedPeriods[0]?.periodId ?? "");
  const [year, setYear] = useState(filedPeriods[0]?.year ?? new Date().getFullYear());

  const main = useFilingData(entityId, monthly, periodId, year, active);
  const annual = useFilingData(entityId, false, "", year, active && phone);
  const { entity, items, emps, certs, period, draftPeriodIds, loading, err, ready, load } = main;

  const monthLabel = period ? thaiMonthYear(period.month, yearBEfromCE(period.year)) : "";
  const yearBE = yearBEfromCE(year);
  const filed = useFiled(filings, canConfig);
  const df = useDateFmt();
  // กำหนดของแบบรายเดือนนับจากเดือนที่จ่ายจริง (ไม่ได้กรอกวันจ่าย = เดือนของงวด)
  const sel = periods.find((p) => p.periodId === periodId);
  const payMonth = sel?.payDate?.slice(0, 7) ?? (sel ? `${sel.year}-${String(sel.month).padStart(2, "0")}` : `${year}-12`);
  const dueOf = (k: FilingDoc) => filingDue(k, { method, payMonth, day: df.date });
  const filedMark = (k: FiledDoc) => filed.mark({
    kind: k, period: filedPeriodOf(k, periodId, year),
    name: `${FILED_LABEL[k]} ${isMonthly(k) ? `งวด ${monthLabel}` : `ปีภาษี ${yearBE}`}`,
  }, dueOf(k));

  if (phone) {
    const load2 = (d: typeof main) => ({ loading: d.loading, err: d.err, ready: d.ready, empty: d.items.length === 0, retry: d.load });
    const p1 = pnd1Rows(items, emps), sso = sso110Rows(items, emps), p1k = pnd1kRows(annual.items, annual.emps);
    const shown = sheet && !isMonthly(sheet) ? annual : main;
    return (
      <>
      <FilingPhone
        active={active} periods={periods} filed={filedPeriods} periodId={periodId} month={load2(main)} year={load2(annual)} yearBE={yearBE} title={DOC_LABEL}
        setPeriodId={(id) => { setPeriodId(id); const p = periods.find((x) => x.periodId === id); if (p) setYear(p.year); }}
        sums={{
          pnd1: { wht: p1.totalWht, people: p1.count }, sso: { total: sso.grandTotal, people: sso.count },
          pnd1k: { wht: p1k.totalWht, people: p1k.count }, certs: certProgress(annual.items.map((i) => i.empId), annual.certs),
        }}
        doc={sheet} onDoc={setSheet} onPeriod={onPeriod} filingOf={(k) => filingOf(filings, k, filedPeriodOf(k, periodId, year))} dueOf={dueOf} dueHint={filingMethodHint(method)}
        draftNote={<DraftNote periodIds={annual.draftPeriodIds} />}
        body={!shown.ready ? <SkeletonCard what="เอกสารยื่น" /> : <>
          {sheet && isFiledDoc(sheet) && filedMark(sheet)}
          {sheet === "pnd1" ? <Pnd1View entity={entity} items={items} emps={emps} monthLabel={monthLabel} />
            : sheet === "sso110" ? <Sso110View entity={entity} items={items} emps={emps} monthLabel={monthLabel} />
              : sheet === "pnd1k" ? <><DraftNote periodIds={annual.draftPeriodIds} /><Pnd1kView entity={annual.entity} items={annual.items} emps={annual.emps} yearBE={yearBE} /></>
                : <Wht50View entity={annual.entity} items={annual.items} emps={annual.emps} yearBE={yearBE} certs={annual.certs} onIssued={annual.load} />}
        </>}
      />
      {active && <>{filed.dialogs}{filed.confirmNode}</>}
      </>
    );
  }

  return (
    <>
    {/* ก่อนรู้ว่าเป็นมือถือ (วาดจาก server) — โครงร่างแทนการ์ดจอคอม */}
    <div className="md:hidden"><SkeletonCard /></div>
    <div className="space-y-4 max-md:hidden">
      <Card title="เลือกเอกสาร">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="เอกสาร">
            <Select value={doc} onChange={(e) => setDoc(e.target.value as Doc)}>
              {(Object.keys(DOC_LABEL) as Doc[]).map((d) => (
                <option key={d} value={d}>{DOC_LABEL[d]}</option>
              ))}
            </Select>
          </Field>
          {monthly ? (
            <Field label="งวด">
              <Select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
                {filedPeriods.length === 0 && <option value="">— ยังไม่มีงวดที่ลงบัญชีแล้ว —</option>}
                {filedPeriods.map((p) => (
                  <option key={p.periodId} value={p.periodId}>
                    {thaiMonthYear(p.month, yearBEfromCE(p.year))}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="ปีภาษี (ค.ศ.)">
              <NumBox value={year} onChange={(v) => setYear(v === "" ? new Date().getFullYear() : v)} />
            </Field>
          )}
        </div>
        <p className="mt-2 text-xs text-faint">
          นับเฉพาะงวดที่ <b>ลงบัญชีแล้ว</b> (ครบทุกขาหรือบางขาก็ได้) —
          งวดร่างที่ยังไม่ลงบัญชีสักขา<b>ไม่นับ</b> และเลือกที่นี่ไม่ได้ ·
          ต้องไปลงบัญชีที่แท็บ <b>งวดจ่าย</b> ก่อน
          {!monthly && <> · ปี {year} = พ.ศ. {yearBE}</>}
        </p>
      </Card>

      {loading && <SkeletonTable rows={4} cols={5} what="เอกสารยื่น" />}
      {/* 🚨 D89 — เอกสารยื่นราชการ · โหลดไม่ครบแล้วพิมพ์ = ยื่นขาดคน/ยอดผิด */}
      <LoadError err={err} onRetry={load} what="ข้อมูลเอกสารยื่น" />

      {!loading && !monthly && <DraftNote periodIds={draftPeriodIds} />}

      {ready && items.length === 0 && (
        <Empty>
          {filedPeriods.length === 0
            ? "— ยังไม่มีงวดที่ลงบัญชีแล้ว จึงยังออกเอกสารยื่นไม่ได้ —"
            : `— ไม่มีงวดที่ลงบัญชีแล้ว${monthly ? "ในงวดนี้" : ` ในปี ${year}`} —`}
        </Empty>
      )}

      {ready && items.length > 0 && isFiledDoc(doc) && <>
        {filedMark(doc)}
        {filingMethodHint(method) && <p className="text-xs text-muted">{filingMethodHint(method)}</p>}
      </>}
      {ready && items.length > 0 && doc === "pnd1" && (
        <Pnd1View entity={entity} items={items} emps={emps} monthLabel={monthLabel} />
      )}
      {ready && items.length > 0 && doc === "sso110" && (
        <Sso110View entity={entity} items={items} emps={emps} monthLabel={monthLabel} />
      )}
      {ready && items.length > 0 && doc === "pnd1k" && (
        <Pnd1kView entity={entity} items={items} emps={emps} yearBE={yearBE} />
      )}
      {ready && items.length > 0 && doc === "wht50" && (
        <Wht50View
          entity={entity} items={items} emps={emps} yearBE={yearBE}
          certs={certs} onIssued={load}
        />
      )}
    </div>
    {active && <>{filed.dialogs}{filed.confirmNode}</>}
    </>
  );
}

// ── ชิ้นส่วนที่ใช้ร่วม ─────────────────────────────────────────────────────────

/**
 * D220 — ปุ่มคู่ "คัดลอกตาราง · เปิดเอกสาร" ใช้ `Button` 3 ระดับ (เดิม RowBtn tone brand → ขาวจาง ไม่ตามธีม)
 * คัดลอก = primary (ของหลักของแท็บ — ผู้ใช้กรอกเว็บราชการเอง) · เปิดเอกสาร = secondary
 * ★ จอสัมผัส 44px มาจาก `Button` ตัวกลางเอง (D229 — เดิมคลาส `min-h-[44px] sm:min-h-0` ตามความกว้างจอ)
 */

/** ปุ่มคัดลอกตาราง — ตัวช่วยหลักของแท็บนี้ (ผู้ใช้กรอกเว็บราชการเอง) */
function CopyBtn({ headers, rows }: { headers: string[]; rows: (string | number)[][] }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      tone="primary"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(toTsv(headers, rows));
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          showToast({ ok: false, text: "คัดลอกไม่สำเร็จ — เบราว์เซอร์ไม่อนุญาต" });
        }
      }}
    >
      {done ? "คัดลอกแล้ว ✓" : "คัดลอกตาราง"}
    </Button>
  );
}

/** ป้ายเตือนงวดเก่าที่ยังไม่มีฐานภาษีแช่ไว้ — ห้าม fallback เงียบ ๆ */
function FallbackNote({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
      ⚠ งวดนี้บันทึกไว้ก่อนระบบแยก &ldquo;ฐานภาษี&rdquo; ออกจาก &ldquo;รวมเงินได้&rdquo; —
      ช่องเงินได้จึงใช้<b>ยอดรวมเงินได้</b>แทน · ถ้ามีรายการที่ไม่ติดธงภาษี
      ให้กด <b>คำนวณ &amp; บันทึก</b> งวดนั้นใหม่เพื่อให้ตัวเลขตรง
    </div>
  );
}

/**
 * ป้ายบอกว่ายอดทั้งปี **ข้ามงวดไหนไปบ้าง** (D81)
 *
 * 🚨 ห้ามข้ามงวดเงียบ ๆ — ผู้ใช้เห็นยอดปีในแท็บ *รายงาน* (นับทุกงวดที่บันทึกไว้)
 *    ไม่ตรงกับแท็บนี้ (นับเฉพาะที่ลงบัญชีแล้ว) แล้วไล่หาสาเหตุไม่เจอ
 *    บทเรียน D75: ต่างกันได้ แต่ต้องบอกให้ชัดว่าอันไหนคืออันไหน
 */
function DraftNote({ periodIds }: { periodIds: string[] }) {
  if (periodIds.length === 0) return null;
  const months = periodIds
    .map((id) => {
      const m = /^PR-(\d{4})-(\d{2})$/.exec(id);
      return m ? thaiMonthYear(Number(m[2]), yearBEfromCE(Number(m[1]))) : id;
    })
    .join(" · ");
  return (
    <div className="rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
      ⚠ ยอดทั้งปีนี้<b>ไม่รวม {periodIds.length} งวดที่ยังเป็นงวดร่าง</b> — {months}
      <br />
      งวดร่าง = ยังไม่ได้ลงบัญชีสักขา จึงยังไม่นับเป็นเงินได้ที่จ่ายจริง ·
      ถ้าจ่ายไปแล้วให้ไป<b>ลงบัญชีที่แท็บ งวดจ่าย</b> แล้วยอดจะรวมให้เอง
    </div>
  );
}

function DocActions({ children }: { children: React.ReactNode }) {
  return <div className="mb-3 flex flex-wrap gap-2">{children}</div>;
}

// ── ภ.ง.ด.1 ──────────────────────────────────────────────────────────────────
function Pnd1View({
  entity, items, emps, monthLabel,
}: { entity: FilingEntity; items: FilingItem[]; emps: FilingEmployee[]; monthLabel: string }) {
  const r = pnd1Rows(items, emps);
  const headers = ["ที่", "ชื่อ-สกุล", "เลขประจำตัวผู้เสียภาษี", "เงินได้", "ภาษีที่หัก"];
  const tsvRows = r.rows.map((x) => [x.seq, x.name, x.nationalId, x.income, x.wht]);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={PND1_COUNT_LABEL} value={`${r.count} ราย`} />
        <Stat label={PND1_TAXED_LABEL} value={`${r.countWithTax} ราย`} />
        <Stat label="เงินได้รวม" value={fmt(r.totalIncome)} />
        <Stat label="ภาษีนำส่ง" value={fmt(r.totalWht)} tone="green" />
      </div>
      {/* D215 — บอกบนจอว่าช่องจำนวนรายใช้ค่าไหน (คำเตือนราชการอยู่บนจอ ไม่ใช่ ⓘ · D173) */}
      <p className="mt-2 text-xs text-muted">{PND1_COUNT_NOTE}</p>

      <Card title={`ใบแนบ ภ.ง.ด.1 — ${monthLabel}`}>
        <FallbackNote show={r.usedGrossFallback} />
        <DocActions>
          <CopyBtn headers={headers} rows={tsvRows} />
          <Button size="sm" onClick={() => openFilingDoc(`ภงด1 ${monthLabel}`, pnd1Html(entity, monthLabel, r))}>
            เปิดเอกสาร (พิมพ์ · PDF · แชร์)
          </Button>
        </DocActions>
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards">
            <thead>
              <tr className="text-left text-faint">
                <th>ที่</th><th>ชื่อ-สกุล</th><th>เลขประจำตัวผู้เสียภาษี</th>
                <th className="num">เงินได้</th><th className="num">ภาษีที่หัก</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.empId}>
                  <td className="max-md:hidden">{x.seq}</td>
                  <td className="c-t"><span className="md:hidden">{x.seq}. </span>{x.name}</td>
                  <td className="c-s tnum">{formatNationalId(x.nationalId) || "—"}</td>
                  <td className="c-a num">{fmt(x.income)}</td>
                  <td className="c-s num max-md:text-left"><span className="md:hidden">ภาษีที่หัก </span>{fmt(x.wht)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-faint">
          ★ คนที่ภาษีเป็น 0 <b>ต้องอยู่ในใบแนบด้วย</b> — แบบถามจำนวน &ldquo;ผู้มีเงินได้&rdquo;
          ไม่ใช่จำนวนผู้ถูกหักภาษี
        </p>
      </Card>
    </>
  );
}

// ── สปส.1-10 ─────────────────────────────────────────────────────────────────
function Sso110View({
  entity, items, emps, monthLabel,
}: { entity: FilingEntity; items: FilingItem[]; emps: FilingEmployee[]; monthLabel: string }) {
  const r = sso110Rows(items, emps);
  const headers = ["ที่", "เลข ปกส./เลขบัตร", "ชื่อ-สกุล", "ค่าจ้างจริง", "เงินสมทบ"];
  const tsvRows = r.rows.map((x) => [x.seq, x.ssoRef, x.name, x.wage, x.sso]);
  const excluded = items.length - r.count;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="ผู้ประกันตน" value={`${r.count} คน`} />
        <Stat label="ค่าจ้างจริงรวม" value={fmt(r.totalWage)} />
        <Stat label="ส่วนลูกจ้าง" value={fmt(r.totalEmployee)} />
        <Stat label="รวมนำส่ง" value={fmt(r.grandTotal)} tone="green" />
      </div>

      <Card title={`สปส.1-10 — ${monthLabel}`}>
        <DocActions>
          <CopyBtn headers={headers} rows={tsvRows} />
          <Button size="sm" onClick={() => openFilingDoc(`สปส1-10 ${monthLabel}`, sso110Html(entity, monthLabel, r))}>
            เปิดเอกสาร (พิมพ์ · PDF · แชร์)
          </Button>
        </DocActions>
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards">
            <thead>
              <tr className="text-left text-faint">
                <th>ที่</th><th>เลข ปกส./เลขบัตร</th><th>ชื่อ-สกุล</th>
                <th className="num">ค่าจ้างจริง</th><th className="num">เงินสมทบ</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.empId}>
                  <td className="max-md:hidden">{x.seq}</td>
                  <td className="c-s tnum">{x.ssoRef || "—"}</td>
                  <td className="c-t"><span className="md:hidden">{x.seq}. </span>{x.name}</td>
                  <td className="c-a num">{x.wageEstimated ? "≈ " : ""}{fmt(x.wage)}</td>
                  <td className="c-s num max-md:text-left"><span className="md:hidden">เงินสมทบ </span>{fmt(x.sso)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.usedWageEstimate && (
          <div className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
            ≈ งวดนี้บันทึกก่อนระบบเก็บค่าจ้างจริงไว้ — คนที่ค่าจ้างเกินเพดานประกันสังคม
            แสดงเป็น<b>ค่าจ้างฐาน</b> (ยังไม่รวมรายการเพิ่มที่เข้าฐานประกันสังคม ถ้ามี) · เงินสมทบไม่กระทบ
          </div>
        )}
        <div className="mt-3 rounded-lg bg-raised px-3 py-2 text-xs text-muted">
          เงินสมทบส่วนนายจ้าง <b>{fmt(r.totalEmployer)}</b> บาท ·
          รวมนำส่งทั้งสิ้น <b>{fmt(r.grandTotal)}</b> บาท
          <br />
          ★ ค่าจ้างจริง = ค่าจ้างที่เข้าเกณฑ์ประกันสังคม <b>ไม่ตัดเพดาน</b> · เงินสมทบคิดจากค่าจ้างไม่เกินเพดานตามกฎหมาย
          {excluded > 0 && (
            <>
              <br />
              ★ ไม่นับ <b>{excluded} คน</b> ที่ตั้งไว้ว่า &ldquo;ยกเว้นประกันสังคม&rdquo;
              ในทะเบียนพนักงาน (ไม่ใช่ผู้ประกันตน)
            </>
          )}
        </div>
      </Card>
    </>
  );
}

// ── ภ.ง.ด.1ก ─────────────────────────────────────────────────────────────────
function Pnd1kView({
  entity, items, emps, yearBE,
}: { entity: FilingEntity; items: FilingItem[]; emps: FilingEmployee[]; yearBE: number }) {
  const r = pnd1kRows(items, emps);
  const headers = ["ที่", "ชื่อ-สกุล", "เลขประจำตัวผู้เสียภาษี", "เงินได้ทั้งปี", "ภาษีหักทั้งปี"];
  const tsvRows = r.rows.map((x) => [x.seq, x.name, x.nationalId, x.income, x.wht]);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={PND1_COUNT_LABEL} value={`${r.count} ราย`} />
        <Stat label={PND1_TAXED_LABEL} value={`${r.countWithTax} ราย`} />
        <Stat label="เงินได้ทั้งปี" value={fmt(r.totalIncome)} />
        <Stat label="ภาษีนำส่งทั้งปี" value={fmt(r.totalWht)} tone="green" />
      </div>
      {/* D215 — บอกบนจอว่าช่องจำนวนรายใช้ค่าไหน (คำเตือนราชการอยู่บนจอ ไม่ใช่ ⓘ · D173) */}
      <p className="mt-2 text-xs text-muted">{PND1_COUNT_NOTE}</p>

      <Card title={`ภ.ง.ด.1ก — ปีภาษี ${yearBE}`}>
        <FallbackNote show={r.usedGrossFallback} />
        <DocActions>
          <CopyBtn headers={headers} rows={tsvRows} />
          <Button size="sm" onClick={() => openFilingDoc(`ภงด1ก ${yearBE}`, pnd1kHtml(entity, yearBE, r))}>
            เปิดเอกสาร (พิมพ์ · PDF · แชร์)
          </Button>
        </DocActions>
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards">
            <thead>
              <tr className="text-left text-faint">
                <th>ที่</th><th>ชื่อ-สกุล</th><th>เลขประจำตัวผู้เสียภาษี</th>
                <th className="num">งวด</th>
                <th className="num">เงินได้ทั้งปี</th><th className="num">ภาษีหักทั้งปี</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.empId}>
                  <td className="max-md:hidden">{x.seq}</td>
                  <td className="c-t"><span className="md:hidden">{x.seq}. </span>{x.name}</td>
                  <td className="c-s tnum">{formatNationalId(x.nationalId) || "—"}</td>
                  <td className="c-s num max-md:text-left"><span className="md:hidden">รวม </span>{x.periods}<span className="md:hidden"> งวด</span></td>
                  <td className="c-a num">{fmt(x.income)}</td>
                  <td className="c-s num max-md:text-left"><span className="md:hidden">ภาษีหักทั้งปี </span>{fmt(x.wht)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-faint">
          ★ ยอดรวมที่นี่ต้องเท่ากับผลบวกของ ภ.ง.ด.1 ทุกงวดในปีนั้น (มีเทสคุมไว้)
        </p>
      </Card>
    </>
  );
}

// ── 50 ทวิ ───────────────────────────────────────────────────────────────────
function Wht50View({
  entity, items, emps, yearBE, certs, onIssued,
}: {
  entity: FilingEntity;
  items: FilingItem[];
  emps: FilingEmployee[];
  yearBE: number;
  certs: EmpCertRow[];
  onIssued: () => void;
}) {
  const df = useDateFmt();
  const router = useRouter();
  const { pending, run } = useSaver();
  const [target, setTarget] = useState<{ empId: string; name: string } | null>(null);
  const [docNo, setDocNo] = useState("");
  const [issueDate, setIssueDate] = useState(bangkokDateISO()); // D161: เดิมวันที่ UTC

  // รายชื่อที่มีงวดในปีนั้น (เรียงตามรหัส) — ออกใบให้ได้ทุกคนแม้ภาษี 0
  const empIds = [...new Set(items.map((i) => i.empId))].sort();
  const certOf = (empId: string) => certs.find((c) => c.empId === empId);

  // 🚨 ต้องเป็น entity จริง — ส่งค่าว่างไปขอเลข 50ทวิ = ขอเลขของกิจการผิดตัว แล้ว**ออกเลขซ้ำกับใบที่มีอยู่**
  //    และ RPC จะ fallback ไป 'EID01' ที่ฮาร์ดโค้ดไว้ ซึ่งผิดกิจการทันทีสำหรับลูกค้ารายอื่น
  const entityId = entity.entityId;

  async function openIssue(empId: string, name: string) {
    setTarget({ empId, name });
    setDocNo(await nextEmpWhtDocNoAction(entityId));
  }

  return (
    <Card title={`50 ทวิ — ปีภาษี ${yearBE}`}>
      <p className="mb-3 text-xs text-faint">
        ★ <b>ออกให้ได้ทุกคน แม้ภาษีเป็น 0</b> — ม.50 ทวิ ไม่ได้ยกเว้นกรณีไม่มีภาษี
        และลูกจ้างต้องใช้ใบนี้ไปยื่น ภ.ง.ด.91 ของตัวเอง
        <br />
        ★ เลขที่เอกสารต่อเนื่อง<b>ชุดเดียวกับใบ 50ทวิ ของคู่ค้า</b>ในแท็บบัญชี
      </p>

      <div className="overflow-x-auto">
        <table className="tbl tbl-cards">
          <thead>
            <tr className="text-left text-faint">
              <th>รหัส</th><th>ชื่อ-สกุล</th><th className="num">งวด</th>
              <th className="num">เงินได้ทั้งปี</th><th className="num">ภาษีทั้งปี</th>
              <th className="num">ประกันสังคม</th><th>ใบที่ออกแล้ว</th><th></th>
            </tr>
          </thead>
          <tbody>
            {empIds.map((empId) => {
              const t = wht50Totals(items, empId);
              const cert = certOf(empId);
              // ชื่อปัจจุบันเสมอ · snapshot เป็น fallback ตอนพนักงานถูกลบ (D80)
              // 🪤 ใบที่ **ออกไปแล้ว** ต้องคงชื่อที่พิมพ์ลงกระดาษไปแล้ว — ใบนั้นอยู่ในมือพนักงานจริง
              //    พิมพ์ซ้ำต้องได้ข้อความเดิมเป๊ะ ไม่งั้นเอกสาร 2 ใบเลขเดียวกันชื่อไม่ตรงกัน
              const name =
                cert?.empName ||
                empDisplayName(emps, empId, items.find((i) => i.empId === empId)?.empName) ||
                empId;
              return (
                <tr key={empId}>
                  <td className="c-s tnum">{empId}</td>
                  <td className="c-t">{name}</td>
                  <td className="c-k num" data-l="งวด">{t.periods}</td>
                  <td className="c-a num">{fmt(t.income)}</td>
                  <td className="c-k num" data-l="ภาษีทั้งปี">{fmt(t.wht)}</td>
                  <td className="c-k num" data-l="ประกันสังคม">{fmt(t.sso)}</td>
                  <td className="c-s text-xs">
                    <span className="md:hidden">ใบที่ออกแล้ว </span>
                    {cert ? `${cert.docNo} (${df.date(cert.issueDate)})` : <span className="text-faint">—</span>}
                  </td>
                  <td className={`md:whitespace-nowrap ${cert ? "max-md:hidden" : "c-x"}`}>
                    {cert ? (
                      <span className="text-xs text-faint">ออกแล้ว</span>
                    ) : (
                      <RowBtn onClick={() => openIssue(empId, name)}>ออก 50ทวิ</RowBtn>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {target && (
        <Modal
          title={`ออก 50 ทวิ — ${target.name}`}
          onClose={() => setTarget(null)}
          busy={pending}
          footer={
            <>
              <ModalCancel onClick={() => setTarget(null)} />
              <SaveButton
                pending={pending}
                onClick={() => {
                  const t = wht50Totals(items, target.empId);
                  const e = emps.find((x) => x.empId === target.empId);
                  run(
                    () => issueEmp50TawiAction(entityId, {
                      docNo, empId: target.empId, empName: target.name,
                      address: e?.address ?? "", taxYearBE: yearBE,
                      income: t.income, whtAmount: t.wht, issueDate,
                    }),
                    "ออกเอกสารแล้ว",
                    () => { setTarget(null); onIssued(); router.refresh(); },
                  );
                }}
              >
                ออกเอกสาร
              </SaveButton>
            </>
          }
        >
            <div className="space-y-3">
              <Field label="เลขที่เอกสาร">
                <TextInput value={docNo} onChange={(e) => setDocNo(e.target.value)} />
              </Field>
              <Field label="วันที่ออกหนังสือ">
                <TextInput type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
              </Field>
            </div>
            <p className="mt-3 text-xs text-faint">
              เงินได้ทั้งปี <b>{fmt(wht50Totals(items, target.empId).income)}</b> ·
              ภาษี <b>{fmt(wht50Totals(items, target.empId).wht)}</b> บาท
              <br />
              ★ ออกได้ <b>ครั้งเดียวต่อคนต่อปีภาษี</b> — DB กันใบซ้ำไว้ (ลูกจ้างถือ 2 ใบไปยื่นภาษีไม่ได้)
            </p>
        </Modal>
      )}

      <p className="mt-3 text-xs text-faint">
        เอกสาร PDF ของ 50ทวิ พิมพ์จากแท็บ <b>บัญชี → เอกสารสรรพากร</b> (ใช้ฟอร์ม AcroForm ตัวเดียวกัน)
        — ใบที่ออกจากที่นี่จะไปโผล่ในทะเบียนเดียวกัน
      </p>
    </Card>
  );
}


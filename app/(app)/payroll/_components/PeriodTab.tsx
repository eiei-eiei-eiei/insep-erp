"use client";

import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { showToast } from "@/lib/shared/toast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { Card, Field, NumBox, SaveButton, Select, TextInput, useSaver, Empty, LoadError, fmt, useConfirm, TextBtn } from "@/lib/shared/ui";
import { calcPayrollLine } from "@/lib/payroll/calc";
import { ratesOn } from "@/lib/payroll/sso";
import { printSlips, slipCompany, type SlipCompany, type SlipData } from "@/lib/payroll/slip";
import type { FilingEntity } from "@/lib/payroll/filingHtml";
import { filedBeforeUnpost, type DocFiling } from "@/lib/payroll/filingTasks";
import { legCoverage, legTotal, suggestLegDate } from "@/lib/payroll/legs";
import { shownLine, differsFromStored, employeeForCalc, tableCaption, overStdEmpIds, rebaseNotice, periodDraftDirty, lockedBannerText } from "@/lib/payroll/periodView";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { notInPeriodReason } from "@/lib/payroll/employment";
import { formulaWorkDays, overrideFromInput, resolveWorkDays, ruleOf, storedOverride, workDayCaption } from "@/lib/payroll/workDays";
import type { PayrollLine } from "@/lib/payroll/types";
import { groupTaxWarnings, periodContext, type TaxPriorRow } from "@/lib/payroll/taxYear";
import { TaxDetailModal } from "./TaxDetailModal";
import {
  createPeriodAction,
  savePeriodLinesAction,
  postPayrollAction,
  unpostPayrollAction,
  removePeriodLineAction,
  type LineInput,
  type SaveResult,
} from "../actions";
import { getPeriodDetailAction } from "../read-actions";
import type { EmployeeRow, ItemRow, PeriodRow } from "../data";
import type { PayrollConfig } from "./PayrollApp";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { SkeletonCard, SkeletonTable, Button } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { coverageNote, frozenNets, legsResult, periodSaved, type PrevNets } from "@/lib/payroll/periodSteps";
import { PeriodPhone } from "./PeriodPhone";

/**
 * แท็บงวดจ่าย
 *
 * 🪤 พรีวิวสดบนหน้าจอเรียก `calcPayrollLine` **ตัวเดียวกับที่ฝั่ง server ใช้ตอนบันทึก**
 *    ห้ามเขียนสูตรซ้ำที่นี่เด็ดขาด (ระบบเดิมบน GAS เขียนซ้ำ 2 ที่ แล้วใบเบี้ยขยัน
 *    กับยอดที่จ่ายจริงจะเพี้ยนกันทันทีที่แก้เกณฑ์ที่เดียว)
 */


/**
 * ความกว้างขั้นต่ำของช่องกรอกในตารางงวด
 * 🪤 ช่องกรอกเป็น `w-full` → คอลัมน์กว้างเท่าหัวคอลัมน์ หัวสั้น ("ลากิจ" · "โบนัส") เหลือที่ให้ตัวเลข ~24px
 *    พิมพ์ 5000 แล้วช่องโชว์ "500" = ตัวเลขบนจอไม่ตรงกับค่าที่บันทึก (ค่าที่บันทึกถูก แต่คนกรอกมองไม่เห็น)
 *    ใช้ min-width ไม่ใช่ width — `w-*` ชนกับ `w-full` ใน inputCls แล้วแพ้ (บทเรียน B-8 D96)
 *    5.5rem = เหลือที่ให้ตัวเลข ~64px พอสำหรับ 8 หลัก (ตารางเลื่อนซ้ายขวาได้อยู่แล้ว)
 */
const CELL_W = "min-w-[5.5rem]";

export function PeriodTab({
  config,
  employees,
  periods,
  filings,
  active,
  onFiling,
}: {
  config: PayrollConfig;
  employees: EmployeeRow[];
  periods: PeriodRow[];
  filings: DocFiling[];
  active: boolean;
  /** ไปแท็บเอกสารยื่น (ปุ่มขั้นถัดไปของงวดที่ลงบัญชีครบ · มือถือ) */
  onFiling?: () => void;
}) {
  const phone = usePhone();
  const df = useDateFmt();
  const router = useRouter();
  const { pending, run, setMsg } = useSaver();
  const { entityId } = useScreenEntity();
  const { confirmNode, ask } = useConfirm();
  const now = new Date();

  const [periodId, setPeriodId] = useState(periods[0]?.periodId ?? "");
  const [period, setPeriod] = useState<PeriodRow | null>(periods[0] ?? null);
  const [items, setItems] = useState<ItemRow[]>([]);
  /** กิจการของงวด — หัวสลิป · null = อ่านไม่สำเร็จ (ปุ่มพิมพ์บอกผู้ใช้เอง) */
  const [entity, setEntity] = useState<FilingEntity | null>(null);
  /** ยอดงวดก่อนหน้าของปีเดียวกัน — ใช้คิดภาษีสะสม (D242) */
  const [taxPrior, setTaxPrior] = useState<TaxPriorRow[]>([]);
  /** คนที่เปิดดูที่มาของภาษี */
  const [taxOf, setTaxOf] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, LineInput>>({});
  /** ค่าที่โหลดมาตอนเปิดงวด/หลังบันทึก — ไว้เทียบว่ามีอะไรแก้ค้าง (D173 งานค้าง ข้อ 1) */
  const [baseline, setBaseline] = useState<Record<string, LineInput>>({});
  // D226 (B7) — มีงวดให้เปิดตั้งแต่แรก = "กำลังอ่าน" ตั้งแต่ render แรก (เดิม false → ก่อน effect ยิงอ่าน จอแวบ
  //   "ยังไม่มีพนักงานในงวดนี้" + เดือนปัจจุบัน ~0.5 วิ · อ่านยังไม่เสร็จ ≠ ไม่มีข้อมูล D89)
  const [loading, setLoading] = useState(Boolean(periods[0]?.periodId));
  /** D89/D197 — อ่านงวดไม่สำเร็จ (อ่านไม่ได้ ≠ งวดว่าง) */
  const [loadErr, setLoadErr] = useState(false);
  /** งวดที่ข้อมูลบนจอ (items/draft) เป็นของมันจริง ๆ — ไว้ตัดสินตอนโหลดพลาดว่าจะคงตารางไว้ได้ไหม */
  const shownId = useRef<string | null>(null);

  // ฟอร์มสร้างงวด
  // D226 (B7) — ฟอร์มเริ่มจากงวดที่เปิดอยู่ (เดิมโชว์เดือนปัจจุบันจนกว่าอ่านเสร็จ)
  const [year, setYear] = useState(periods[0]?.year ?? now.getFullYear());
  const [month, setMonth] = useState(periods[0]?.month ?? now.getMonth() + 1);
  const [workDaysStd, setWorkDaysStd] = useState(periods[0]?.workDaysStd ?? 30);
  const [payDate, setPayDate] = useState(periods[0]?.payDate ?? "");
  const [postDate, setPostDate] = useState("");
  /** สุทธิที่แช่ไว้ของ ธ.ค. ปีก่อน — งวด ม.ค. ไม่มีเดือนก่อนอยู่ใน `taxPrior` (ปีเดียวกันเท่านั้น) */
  const [lastDec, setLastDec] = useState<PrevNets & { of: string }>({ of: "", state: "loading", nets: {} });

  const load = useCallback((id: string) => {
    if (!id) return;
    setLoading(true);
    setLoadErr(false);
    getPeriodDetailAction(entityId, id).then((d) => {
      shownId.current = id;
      setPeriod(d.period);
      setItems(d.items);
      setTaxPrior(d.taxPrior);
      setEntity(d.entity);
      // ★ D151 — ฟอร์มด้านบนต้องเป็นค่าของงวดที่เลือก ไม่งั้นกด "เติมพนักงาน" แล้ววันมาตรฐาน
      //   กับวันจ่ายของงวดถูกเขียนทับด้วยค่าปริยายของฟอร์มโดยไม่รู้ตัว
      if (d.period) {
        setYear(d.period.year);
        setMonth(d.period.month);
        setWorkDaysStd(d.period.workDaysStd);
        setPayDate(d.period.payDate ?? "");
      }
      const loaded: Record<string, LineInput> = Object.fromEntries(d.items.map((i) => [i.empId, {
        empId: i.empId,
        workDaysOverride: storedOverride(i.inputs, d.period?.workDaysStd ?? 0),
        values: i.inputs.values ?? {},
        manual: i.inputs.manual ?? {},
        whtOverride: i.inputs.whtOverride ?? null,
      }]));
      setDraft(loaded);
      setBaseline(loaded);
      setLoading(false);
    }).catch(() => {
      // 🚨 D89/D197 — อ่านไม่ได้ต้องฟ้อง ไม่ใช่โชว์ "ยังไม่มีพนักงานในงวดนี้"
      // ★ โหลดซ้ำงวดเดิมพลาด (เช่น หลังบันทึก) → คงตาราง+ตัวเลขที่กรอกค้างไว้ ไม่ให้หาย
      //   เปลี่ยนไปงวดอื่นแล้วพลาด → ล้างของงวดเก่าออก ไม่งั้นปุ่มบันทึกจะเอาแถวงวดเก่าไปเขียนทับงวดใหม่
      if (shownId.current !== id) {
        shownId.current = null;
        setPeriod(null);
        setItems([]);
        setTaxPrior([]);
        setEntity(null);
        setDraft({});
        setBaseline({});
      }
      setLoadErr(true);
      setLoading(false);
    });
  }, [entityId]);

  useEffect(() => { if (active && periodId) load(periodId); }, [active, periodId, load]);

  // D251 — มือถือเทียบยอดกับเดือนก่อน: งวด ม.ค. ต้องอ่าน ธ.ค. ปีก่อนเอง (จอคอมไม่ได้ใช้ จึงไม่อ่าน)
  const janId = phone && period?.month === 1 ? `PR-${period.year - 1}-12` : "";
  const janSaved = janId !== "" && periods.some((p) => p.periodId === janId);
  useEffect(() => {
    if (!janSaved) return;
    let live = true;
    getPeriodDetailAction(entityId, janId)
      .then((d) => { if (live) setLastDec({ of: janId, state: "ok", nets: frozenNets(d.items) }); })
      .catch(() => { if (live) setLastDec({ of: janId, state: "fail", nets: {} }); });
    return () => { live = false; };
  }, [entityId, janId, janSaved]);

  const locked = period != null && period.status !== "draft";
  // D173 — เตือนก่อนออกจากหน้าเมื่อแก้ตัวเลขในตารางแล้วยังไม่กด "คำนวณและบันทึก" · หลังบันทึก load() ตั้ง baseline ใหม่ = หายเอง
  useUnsaved(periodDraftDirty(locked, draft, baseline), "งวดเงินเดือนที่แก้ค้างไว้");

  // ── พรีวิวสด ────────────────────────────────────────────────────────────────
  const rates = useMemo(
    () => (period ? ratesOn(config.rates, lastDayISO(period.year, period.month)) : null),
    [period, config.rates],
  );

  /**
   * วันทำงานของแต่ละแถว — ตัวคิดเดียวกับฝั่ง server (`resolveWorkDays`)
   * ★ งวดที่ลงบัญชีแล้วใช้ค่าที่แช่ไว้ แก้สูตรทีหลังต้องไม่ขยับ
   */
  const days = useMemo(() => {
    const out: Record<string, number> = {};
    if (!period) return out;
    for (const it of items) {
      const d = draft[it.empId];
      const emp = employees.find((e) => e.empId === it.empId);
      out[it.empId] = locked || !d || !emp
        ? it.inputs.workDays ?? period.workDaysStd
        : resolveWorkDays(emp.wageType, config.workDayRules, period.workDaysStd, d.values, d.workDaysOverride);
    }
    return out;
  }, [items, draft, period, locked, employees, config.workDayRules]);

  const live = useMemo(() => {
    if (!period || !rates) return {} as Record<string, PayrollLine>;
    const out: Record<string, PayrollLine> = {};
    for (const it of items) {
      const d = draft[it.empId];
      if (!d) continue;
      const emp = empOf(it, employees);
      const row = employees.find((e) => e.empId === it.empId);
      if (!emp || !row) continue;
      out[it.empId] = calcPayrollLine(
        emp,
        { workDays: days[it.empId] ?? 0, values: d.values, manual: d.manual, whtOverride: d.whtOverride },
        config.components,
        rates,
        config.settings,
        periodContext(period, row, taxPrior, config.components),
        config.variables,
      );
    }
    return out;
  }, [items, draft, days, period, rates, config, employees, taxPrior]);

  /**
   * ค่าที่ "เอาไปแสดง" — ตัดสินจาก **สถานะของงวด** ไม่ใช่ว่าเคยบันทึกไว้หรือยัง
   *
   * | งวด | แสดง | เพราะ |
   * |---|---|---|
   * | ลงบัญชีแล้ว (`locked`) | **ค่าที่แช่ไว้** | เป็นบันทึกทางประวัติศาสตร์ — ต้องตรงกับที่ยื่น/ลงบัญชีไปแล้ว และแก้อะไรไม่ได้อยู่แล้ว |
   * | ร่าง | **ค่าที่คิดสด** | ยังทำงานอยู่ · แก้เงินเดือน/ชนิดค่าจ้างของพนักงานแล้วต้องเห็นผลทันที |
   *
   * 🪤 D73 เคยให้ "ร่างที่เคยบันทึกแล้ว" โชว์ค่าที่แช่ไว้ด้วย → ผู้ใช้แก้ฐานเงินเดือนในทะเบียน
   *    พนักงานแล้วเปิดงวดร่างมาดู เห็นยอดเดิม เลยเข้าใจว่า **"คำนวณผิด"**
   *    → ตัวเลขที่ต่างจากที่บันทึกไว้ต้อง **แสดงคู่กัน** (คอลัมน์สุทธิมีบรรทัด "บันทึกไว้ …")
   *      ไม่ใช่เลือกโชว์อันใดอันหนึ่งแล้วให้เดาเอง
   */
  const shown = useMemo(() => {
    const out: Record<string, PayrollLine> = {};
    for (const it of items) {
      const stored = storedLine(it);
      const v = shownLine(locked, stored, live[it.empId]);
      if (v) out[it.empId] = v;
    }
    return out;
  }, [items, live, locked]);

  /** ค่าที่บันทึกไว้ของแถวที่ **ต่างจากที่กำลังแสดง** — เอาไปโชว์คู่กันให้เห็นทั้งสองอัน */
  const storedDiff = useMemo(() => {
    const out: Record<string, PayrollLine> = {};
    for (const it of items) {
      const st = storedLine(it);
      if (st && differsFromStored(st, shown[it.empId])) out[it.empId] = st;
    }
    return out;
  }, [items, shown]);

  const drifted = Object.keys(storedDiff).length;

  /** เรื่องภาษีที่ต้องตรวจก่อนบันทึก — เฉพาะงวดที่ยังแก้ได้ */
  const taxNotes = useMemo(
    () => (locked ? [] : groupTaxWarnings(items.map((it) => ({ name: nameOf(it, employees), tax: shown[it.empId]?.tax })))),
    [locked, items, employees, shown],
  );
  const taxItem = taxOf ? items.find((it) => it.empId === taxOf) : undefined;
  const taxLine = taxOf ? shown[taxOf] : undefined;

  const totals = useMemo(() => {
    const v = Object.values(shown);
    return {
      gross: v.reduce((s, l) => s + l.gross, 0),
      sso: v.reduce((s, l) => s + l.sso, 0),
      wht: v.reduce((s, l) => s + l.wht, 0),
      net: v.reduce((s, l) => s + l.net, 0),
    };
  }, [shown]);

  // รายการ manual = คอลัมน์กรอกเองในตาราง
  const manualComps = config.components.filter((c) => c.method === "manual" && c.active !== false);

  function setVal(empId: string, key: string, v: number, bucket: "values" | "manual") {
    setDraft((p) => ({ ...p, [empId]: { ...p[empId], [bucket]: { ...p[empId][bucket], [key]: v } } }));
  }

  /** แก้ช่องอื่นของแถว (วันมาทำงาน / override ภาษี) */
  function setRow(empId: string, patch: Partial<LineInput>) {
    setDraft((p) => ({ ...p, [empId]: { ...p[empId], ...patch } }));
  }

  /** หลังเขียนสำเร็จ — โหลดงวดใหม่ + รายชื่องวด + เลขแดงบนแถบล่าง */
  function reload(id = periodId) {
    load(id);
    router.refresh();
    emitDataChanged("payroll");
  }

  function doSave() {
    run(() => savePeriodLinesAction(entityId, periodId, Object.values(draft)), "คำนวณและบันทึกแล้ว", () => reload());
  }

  function doPost(legCode: string, name: string, date: string) {
    if (!date) { showToast({ ok: false, text: "เลือกวันที่ลงบัญชีก่อน" }); return; }
    run(() => postPayrollAction(entityId, periodId, legCode, date), `ลงบัญชี${name}แล้ว`, () => reload());
  }

  /** ถอนงวดที่ยื่นแบบไปแล้ว = เตือน ไม่บล็อก */
  const filedText = filedBeforeUnpost(filings, periodId);
  const filedNote = filedText ? `\n\n⚠ ${filedText}` : "";

  async function doUnpost(legCode: string, name: string) {
    if (!(await ask({ title: `ถอนการลงบัญชี${name}?`, detail: `รายการในบัญชีจะถูกเปลี่ยนเป็น "ยกเลิก" (ไม่ได้ลบทิ้ง)${filedNote}`, confirmText: "ถอนการลงบัญชี", cancelText: "กลับ", danger: true }))) return;
    run(() => unpostPayrollAction(entityId, periodId, legCode), "ถอนแล้ว", () => reload());
  }

  /**
   * ลง/ถอนหลายขาในปุ่มเดียว (มือถือ · D251) — ทีละขาด้วย action ตัวเดิม · ขาไหนพลาดหยุดแล้วบอก
   * ★ ไม่ได้คำตอบ ≠ ไม่สำเร็จ — โหลดงวดใหม่เสมอ ให้เห็นว่าขาไหนลงไปแล้วจริง (กดซ้ำ server ปฏิเสธขาที่ลงแล้ว)
   */
  function eachLeg(verb: "ลงบัญชี" | "ถอน", legs: { name: string; act: () => Promise<SaveResult> }[], then?: () => void) {
    const done: string[] = [];
    let stop: { name: string; error: string } | null = null;
    run(async () => {
      for (const l of legs) {
        let r: SaveResult;
        try {
          r = await l.act();
        } catch (e) {
          unstable_rethrow(e);
          r = { ok: false, error: thrownText(e, NO_REPLY_TEXT) };
        }
        if (!r.ok) { stop = { name: l.name, error: r.error ?? "ทำไม่สำเร็จ" }; break; }
        done.push(l.name);
      }
      return { ok: true };
    }, "", () => {
      setMsg(legsResult(verb, done, stop));
      reload();
      then?.();
    });
  }
  function doPostMany(legs: { code: string; name: string; date: string }[], then?: () => void) {
    eachLeg("ลงบัญชี", legs.map((l) => ({ name: l.name, act: () => postPayrollAction(entityId, periodId, l.code, l.date) })), then);
  }
  async function doUnpostMany(legs: { code: string; name: string }[]) {
    if (!(await ask({ title: "ถอนการลงบัญชีทั้งงวด?", detail: `${legs.map((l) => l.name).join(" · ")} ในบัญชีจะถูกเปลี่ยนเป็น "ยกเลิก" (ไม่ได้ลบทิ้ง) แล้วกลับมาแก้ตัวเลขได้${filedNote}`, confirmText: "ถอนการลงบัญชี", cancelText: "กลับ", danger: true }))) return;
    eachLeg("ถอน", legs.map((l) => ({ name: l.name, act: () => unpostPayrollAction(entityId, periodId, l.code) })));
  }

  async function removeLine(it: ItemRow, extra = "") {
    if (await ask({ title: `เอา ${nameOf(it, employees)} ออกจากงวดนี้?`, detail: `ค่าที่กรอกไว้ของคนนี้ในงวดจะหายไปด้วย${extra}`, confirmText: "เอาออก" })) {
      run(() => removePeriodLineAction(entityId, periodId, it.empId), "เอาออกจากงวดแล้ว", () => { load(periodId); emitDataChanged("payroll"); });
    }
  }

  /** สร้างงวด / แก้วันมาตรฐาน-วันจ่าย / เติมพนักงาน จากค่าในฟอร์ม */
  function savePeriodForm(then?: () => void) {
    run(() => createPeriodAction(entityId, { year, month, workDaysStd, payDate }), "สร้าง/อัปเดตงวดแล้ว", (d) => {
      const r = d as { periodId: string; rebased: number; kept: number };
      setPeriodId(r.periodId);
      reload(r.periodId);
      const text = rebaseNotice(r.rebased, r.kept, workDaysStd);
      if (text) setMsg({ ok: true, warn: r.kept > 0, text });
      then?.();
    });
  }

  /** หัวบรรทัดค่าจ้างฐาน — สลิปกับแผ่นรายคนบนมือถือใช้คำเดียวกัน */
  function baseLabelOf(it: ItemRow): string {
    const wage = empOf(it, employees)?.wageType;
    return wage === "monthly" ? "เงินเดือน" : `${wage === "daily" ? "ค่าแรง" : "เงินเดือน"} (${days[it.empId] ?? 0} วัน)`;
  }

  /** สลิป 1 ใบ — ตัวเลขชุดเดียวกับที่ตารางแสดง (`shown`: ลงบัญชีแล้ว = ค่าที่แช่ไว้ · ร่าง = คิดสด) */
  function slipOf(it: ItemRow, company: SlipCompany): SlipData {
    const l = shown[it.empId];
    return {
      ...company,
      // D161 เฟส 3 — รูปแบบเอกสารของกิจการ · เดิม `11/2026` (ค.ศ.) + วันจ่ายเป็น ISO ดิบ `2026-11-25`
      periodLabel: df.docMonth(`${period!.year}-${String(period!.month).padStart(2, "0")}`),
      payDate: period!.payDate ? df.docDate(period!.payDate) : undefined,
      empName: nameOf(it, employees),
      empId: it.empId,
      groupLabel: it.groupCode ?? undefined,
      baseLabel: baseLabelOf(it),
      baseAmount: l?.baseAmount ?? it.baseAmount,
      items: l?.items ?? [],
      sso: l?.sso ?? it.sso,
      wht: l?.wht ?? it.wht,
      gross: l?.gross ?? it.gross,
      net: l?.net ?? it.net,
    };
  }

  /** พิมพ์สลิป — ไม่ส่ง = ทั้งงวด · ส่งแถวเดียว = คนเดียว */
  function doPrint(only?: ItemRow) {
    if (!period) return;
    // 🚨 หัวสลิปต้องเป็นชื่อกิจการจริง — อ่านไม่ได้/ยังไม่ตั้งชื่อ = ไม่พิมพ์ พร้อมบอกเหตุผล
    const company = slipCompany(entity);
    if ("error" in company) { showToast({ ok: false, text: company.error }); return; }
    const rows = only ? [only] : items;
    const slips = rows.filter((it) => draft[it.empId]).map((it) => slipOf(it, company));
    if (slips.length === 0) { showToast({ ok: false, text: "งวดนี้ยังไม่มีพนักงาน" }); return; }
    printSlips(slips);
  }

  const posted = (code: string) => Boolean(period?.postState?.[code]);

  // งวดของปี/เดือนในฟอร์ม — มีแล้ว = ปุ่มคือการแก้ ไม่ใช่การสร้าง
  const formPeriod = periods.find((p) => p.year === year && p.month === month);
  const stdChanging = formPeriod != null && formPeriod.workDaysStd !== workDaysStd;

  // 🚨 D151 — ตัวหารเล็กกว่าตัวคูณ = จ่ายเกินเงินเดือน · เตือนเฉพาะงวดที่ยังแก้ได้
  const overStd = !period || locked ? [] : overStdEmpIds(
    items.map((it) => ({
      empId: it.empId,
      wageType: employees.find((e) => e.empId === it.empId)?.wageType,
      workDays: days[it.empId] ?? 0,
    })),
    period.workDaysStd,
  );
  const overStdEdited = overStd.filter((id) => draft[id]?.workDaysOverride != null);

  function backToFormula(ids: string[]) {
    setDraft((p) => {
      const next = { ...p };
      for (const id of ids) next[id] = { ...next[id], workDaysOverride: null };
      return next;
    });
  }

  // บรรทัดเหนือตาราง — บอกว่าวันทำงานมาจากอะไร เฉพาะชนิดค่าจ้างที่มีคนในงวดนี้
  const inputLabels = Object.fromEntries(config.inputs.map((i) => [i.code, i.label]));
  const dayCaption = workDayCaption(
    items.flatMap((it) => employees.find((e) => e.empId === it.empId)?.wageType ?? []),
    config.workDayRules,
    inputLabels,
  );

  // ── ตัวเลขคุมกันลงรายจ่ายซ้ำ/ขาด ────────────────────────────────────────────
  //    ขาที่ลูกค้าตั้งเองอาจยอดซ้อนกันได้ และไม่มีอะไรใน DB ฟ้อง → ต้องโชว์ให้เห็น
  const legLines = items.map((it) => {
    const l = shown[it.empId];
    return {
      gross: l?.gross ?? it.gross,
      net: l?.net ?? it.net,
      sso: l?.sso ?? it.sso,
      ssoEmployer: it.ssoEmployer,
      wht: l?.wht ?? it.wht,
      items: l?.items ?? [],
    };
  });
  const coverage = legCoverage(config.legs, legLines);

  const taxModal = taxItem && taxLine?.tax && (
    <TaxDetailModal name={nameOf(taxItem, employees)} tax={taxLine.tax} charged={taxLine.wht} onClose={() => setTaxOf(null)} />
  );

  let phoneView: React.ReactNode = null;
  if (phone) {
    const dirty = periodDraftDirty(locked, draft, baseline);
    const wageOf = (id: string) => employees.find((e) => e.empId === id)?.wageType;
    const prevRows = period ? taxPrior.filter((r) => r.month === period.month - 1) : [];
    const prev: PrevNets = period?.month !== 1
      ? { state: prevRows.length > 0 ? "ok" : "none", nets: frozenNets(prevRows) }
      : !janSaved ? { state: "none", nets: {} } : lastDec.of === janId ? lastDec : { state: "loading", nets: {} };
    phoneView = (
        <PeriodPhone
          p={{
            active, pending, ask, periods, periodId, setPeriodId, period, locked, dirty, loading, loadErr, noRates: !rates, prev,
            saved: periodSaved(items.map((it) => ({ stored: storedLine(it) !== null, differs: Boolean(storedDiff[it.empId]) })), dirty),
            retry: () => load(periodId),
            rows: items.filter((it) => draft[it.empId]).map((it) => {
              const wage = wageOf(it.empId);
              return {
                it, empId: it.empId, name: nameOf(it, employees), wage, days: days[it.empId] ?? 0, draft: draft[it.empId], line: shown[it.empId],
                formula: wage && period ? formulaWorkDays(ruleOf(config.workDayRules, wage), period.workDaysStd, draft[it.empId].values) : period?.workDaysStd ?? 0,
                savedNet: storedDiff[it.empId]?.net, out: outOfPeriod(it, employees, period, df.date), baseLabel: baseLabelOf(it), overStd: overStd.includes(it.empId),
              };
            }),
            totals, drifted, taxNotes, overStdEdited, inputs: config.inputs, manualComps, setVal, setRow, backToFormula, openTax: setTaxOf,
            save: doSave, print: doPrint, removeLine,
            legs: !period ? [] : config.legs.filter((l) => l.active !== false).map((l) => ({
              code: l.code, name: l.name, split: l.splitByEmployee === true, amount: legTotal(l, legLines), posted: posted(l.code),
              date: posted(l.code) ? period.postState[l.code]?.date ?? "" : postDate || suggestLegDate(l, period),
            })),
            coverage, postDate, setPostDate, postMany: doPostMany, unpost: doUnpost, unpostMany: doUnpostMany,
            form: { year, month, workDaysStd, payDate, setYear, setMonth, setWorkDaysStd, setPayDate, existing: formPeriod, stdChanging, save: savePeriodForm },
            onFiling,
          }}
        />
    );
  }

  return (
    <>
    {phoneView ?? (<>
    {/* ก่อนรู้ว่าเป็นมือถือ (วาดจาก server) — โครงร่างแทนตารางจอคอม */}
    <div className="md:hidden"><SkeletonCard /></div>
    <div className="space-y-4 max-md:hidden">
      <Card title="เลือก / สร้างงวด">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          <Field label="งวดที่มีอยู่">
            <Select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
              <option value="">— เลือกงวด —</option>
              {periods.map((p) => (
                <option key={p.periodId} value={p.periodId}>
                  {p.periodId} ({p.status === "draft" ? "ร่าง" : p.status === "partial" ? "ลงบัญชีบางส่วน" : "ลงบัญชีครบ"})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="ปี (ค.ศ.)"><NumBox value={year} onChange={(v) => setYear(v === "" ? now.getFullYear() : v)} /></Field>
          <Field label="เดือน"><NumBox value={month} onChange={(v) => setMonth(v === "" ? 1 : v)} /></Field>
          <Field
            label="วันทำงานมาตรฐาน"
            help={<>&ldquo;วันทำงานมาตรฐาน&rdquo; คือตัวหารของพนักงานแบบลดตามวันมาทำงาน — ตกลงกันภายในว่าจะใช้ 30 วัน
              หรือจำนวนวันจริงของเดือนนั้น</>}
          >
            <NumBox value={workDaysStd} onChange={(v) => setWorkDaysStd(v === "" ? 0 : v)} />
          </Field>
          <Field label="วันจ่ายเงินเดือน"><TextInput type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
        </div>
        {stdChanging && (
          <p className="mt-2 text-xs text-warn">
            งวด {formPeriod.periodId} จะเปลี่ยนวันทำงานมาตรฐานจาก {formPeriod.workDaysStd} เป็น {workDaysStd} วัน ·
            แถวที่ใช้สูตรจะคิดใหม่ ส่วนแถวที่แก้รายคนไว้คงค่าเดิม
          </p>
        )}
        <div className="mt-3">
          <SaveButton
            pending={pending}
            onClick={() => savePeriodForm()}
          >
            {formPeriod ? "บันทึกงวด / เติมพนักงานที่ยังไม่มี" : "สร้างงวดใหม่"}
          </SaveButton>
        </div>
      </Card>

      <LoadError err={loadErr} onRetry={() => load(periodId)} what="งวดเงินเดือน" />

      {period && (
        <>
          {lockedBannerText(period.status) && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">{lockedBannerText(period.status)}</div>
          )}
          {drifted > 0 && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
              ⚠ มี <b>{drifted}</b> คนที่ยอด<b>ยังไม่ตรงกับที่บันทึกไว้</b> —
              เกิดจากแก้เกณฑ์การคำนวณ แก้ข้อมูลในทะเบียนพนักงาน (เงินเดือน / ชนิดค่าจ้าง / ค่าลดหย่อน)
              หรือแก้งวดก่อนหน้าของปีเดียวกัน หลังบันทึกงวดนี้
              <br />
              {locked ? (
                <>
                  งวดนี้ลงบัญชีไปแล้ว → ตัวเลขที่แสดงคือ<b>ค่าที่บันทึกไว้</b> (ตรงกับที่ยื่น/ลงบัญชี) ·
                  ถ้าต้องแก้จริงต้องถอนการลงบัญชีก่อน
                </>
              ) : (
                <>
                  ตัวเลขที่แสดงคือ<b>ยอดที่คำนวณใหม่แล้ว</b> แต่<b>ยังไม่ได้บันทึก</b> —
                  แท็บรายงานและบัญชียังเป็นยอดเดิม (ดูบรรทัด &ldquo;บันทึกไว้ …&rdquo; ในคอลัมน์สุทธิ) ·
                  กด <b>คำนวณ &amp; บันทึก</b> เพื่อให้ตรงกัน
                </>
              )}
            </div>
          )}
          {!rates && (
            <div className="rounded-lg bg-crit-bg px-3 py-2 text-sm text-crit">
              ยังไม่มีชุดอัตราที่มีผลถึงงวดนี้ — ไปตั้งที่แท็บ &ldquo;ตั้งค่าการคำนวณ&rdquo; ก่อน
            </div>
          )}

          {overStd.length > 0 && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
              ⚠ มี <b>{overStd.length}</b> คนที่วันทำงานมากกว่าวันมาตรฐาน ({period.workDaysStd} วัน) —
              คนกลุ่มนี้จะได้เงินเกินเงินเดือนเต็ม
              {overStdEdited.length > 0 && (
                <>
                  <TextBtn onClick={() => backToFormula(overStdEdited)} disabled={pending} tone="inherit" className="ml-2 font-semibold underline">
                    กลับไปใช้สูตร
                  </TextBtn>
                  <span className="ml-1">แล้วกด <b>คำนวณ &amp; บันทึก</b></span>
                </>
              )}
            </div>
          )}

          {!loading && taxNotes.length > 0 && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
              ⚠ ภาษีหัก ณ ที่จ่ายที่ต้องตรวจก่อนบันทึก
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {taxNotes.map((g) => <li key={g.text}><b>{g.names.join(", ")}</b> — {g.text}</li>)}
              </ul>
            </div>
          )}

          <Card title={`ตารางงวด ${period.periodId} · วันทำงานมาตรฐาน ${period.workDaysStd} วัน`}>
            {loading ? (
              <SkeletonTable rows={5} cols={7} what="งวดเงินเดือน" />
            ) : items.length === 0 ? (
              <Empty>— ยังไม่มีพนักงานในงวดนี้ (กด &ldquo;สร้างงวด / เติมพนักงาน&rdquo;) —</Empty>
            ) : (
              <div className="overflow-x-auto">
                {dayCaption && !locked && <p className="mb-2 text-xs text-faint">{dayCaption} (ตั้งที่แท็บตั้งค่าการคำนวณ · ช่องว่างในตารางคิดจากสูตร พิมพ์ทับได้รายคน)</p>}
                {/* D244 — มือถือ: 1 คน = 1 การ์ด (ชื่อ + สุทธิ บนสุด · ช่องกรอก 2 ช่องต่อแถว · ยอดที่คิดได้ · ปุ่ม) */}
                <table className="tbl tbl-cards">
                  <thead>
                    <tr className="text-left text-faint">
                      <th>ชื่อ</th>
                      <th className="num">วันทำงาน</th>
                      {config.inputs.map((i) => <th key={i.code} className="num">{i.label}</th>)}
                      {manualComps.map((c) => <th key={c.code} className="num">{c.name}</th>)}
                      <th className="num">ภาษี (override)</th>
                      <th className="num">รวมได้</th>
                      <th className="num">ปกส.</th>
                      <th className="num">ภาษี</th>
                      <th className="num">สุทธิ</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => {
                      const d = draft[it.empId];
                      const l = shown[it.empId];
                      if (!d) return null;
                      const wage = employees.find((e) => e.empId === it.empId)?.wageType;
                      const formula = wage ? formulaWorkDays(ruleOf(config.workDayRules, wage), period.workDaysStd, d.values) : period.workDaysStd;
                      return (
                        <tr key={it.empId}>
                          <td className="c-t md:whitespace-nowrap">
                            {nameOf(it, employees)}
                            {/* ★ แถวที่ถูกเติมไปก่อนหน้าแล้วตอนนี้ไม่เข้าเงื่อนไขแล้ว — ต้องเห็นว่าทำไม
                                ไม่ใช่หายไปเองเงียบ ๆ (ผู้ใช้ต้องตัดสินใจลบเอง) */}
                            {outOfPeriod(it, employees, period, df.date) && (
                              <div className="text-xs font-normal text-warn">
                                ⚠ {outOfPeriod(it, employees, period, df.date)}
                              </div>
                            )}
                          </td>
                          <td className="c-f num" data-l="วันทำงาน">
                            {wage === "monthly" ? (
                              <span className="text-xs text-faint">เต็มเดือน</span>
                            ) : locked ? (
                              <NumBox value={days[it.empId] ?? 0} readOnly className={CELL_W} />
                            ) : (
                              <>
                                {/* ★ ว่าง = ใช้สูตร ตัวเลขจางคือค่าที่คิดได้ · พิมพ์ทับ = แก้รายคน */}
                                <NumBox
                                  value={d.workDaysOverride ?? ""}
                                  placeholder={String(formula)}
                                  className={CELL_W}
                                  onChange={(v) => setRow(it.empId, { workDaysOverride: overrideFromInput(v, formula) })}
                                />
                                {d.workDaysOverride != null && (
                                  <TextBtn onClick={() => backToFormula([it.empId])} tone="brand" className="mt-0.5 block w-full text-left text-xs hover:underline md:text-right">
                                    ใช้สูตร ({formula})
                                  </TextBtn>
                                )}
                              </>
                            )}
                          </td>
                          {config.inputs.map((i) => (
                            <td key={i.code} className="c-f num" data-l={i.label}>
                              <NumBox value={d.values[i.code] ?? 0} blankZero readOnly={locked} className={CELL_W}
                                onChange={(v) => setVal(it.empId, i.code, v === "" ? 0 : v, "values")} />
                            </td>
                          ))}
                          {manualComps.map((c) => (
                            <td key={c.code} className="c-f num" data-l={c.name}>
                              <NumBox value={d.manual[c.code] ?? 0} blankZero readOnly={locked} className={CELL_W}
                                onChange={(v) => setVal(it.empId, c.code, v === "" ? 0 : v, "manual")} />
                            </td>
                          ))}
                          <td className="c-f num" data-l="ภาษี (พิมพ์ทับ)">
                            <NumBox value={d.whtOverride ?? ""} blankZero readOnly={locked} className={CELL_W}
                              onChange={(v) => setRow(it.empId, { whtOverride: v === "" ? null : v })} />
                          </td>
                          <td className="c-k num" data-l="รวมได้">{fmt(l?.gross ?? it.gross)}</td>
                          <td className="c-k num" data-l="ปกส.">{fmt(l?.sso ?? it.sso)}</td>
                          <td className="c-k num" data-l="ภาษี">
                            {fmt(l?.wht ?? it.wht)}
                            {l?.tax && l.tax.wht !== l.wht && (
                              <div className="text-xs text-faint max-md:whitespace-normal">ระบบคิดได้ {fmt(l.tax.wht)}</div>
                            )}
                            {l?.tax && (
                              <TextBtn onClick={() => setTaxOf(it.empId)} tone="brand" className="block w-full text-left text-xs hover:underline md:text-right">
                                ที่มา
                              </TextBtn>
                            )}
                          </td>
                          <td className="c-a num font-semibold">
                            {fmt(l?.net ?? it.net)}
                            <div className="text-xs font-normal text-faint md:hidden">สุทธิ</div>
                            {/* ★ ต่างจากที่บันทึกไว้ = โชว์ทั้งสองอัน ไม่ให้ต้องเดาว่าเลขไหนคือเลขไหน
                                (ที่บันทึกไว้ = ตัวที่รายงาน/บัญชีใช้อยู่ตอนนี้) */}
                            {storedDiff[it.empId] && (
                              <div className="font-normal text-xs text-warn">
                                บันทึกไว้ {fmt(storedDiff[it.empId].net)}
                              </div>
                            )}
                          </td>
                          <td className="c-x md:whitespace-nowrap">
                            <TextBtn
                              onClick={() => doPrint(it)}
                              title={`สลิปของ ${nameOf(it, employees)} — พิมพ์ / คัดลอกเป็นภาพ / แชร์`}
                              tone="brand"
                              className="mr-3 text-xs hover:underline"
                            >สลิป</TextBtn>
                            {!locked && (
                              <TextBtn
                                disabled={pending}
                                onClick={() => void removeLine(it)}
                                tone="crit"
                                className="text-xs hover:underline"
                              >เอาออก</TextBtn>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="font-semibold">
                      <td className="c-t" colSpan={2 + config.inputs.length + manualComps.length + 1}>รวมทั้งงวด</td>
                      <td className="c-k num" data-l="รวมได้">{fmt(totals.gross)}</td>
                      <td className="c-k num" data-l="ปกส.">{fmt(totals.sso)}</td>
                      <td className="c-k num" data-l="ภาษี">{fmt(totals.wht)}</td>
                      <td className="c-a num">{fmt(totals.net)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <SaveButton pending={pending} onClick={doSave} disabled={loading || locked || !rates || items.length === 0}>
                คำนวณ &amp; บันทึก
              </SaveButton>
              <Button tone="secondary" onClick={() => doPrint()} disabled={loading || items.length === 0}>
                พิมพ์สลิปทั้งงวด
              </Button>
              <span className="text-xs text-faint">{tableCaption(locked)}</span>
            </div>
          </Card>

          <Card title="ลงบัญชี" help={<>ขาลงบัญชีตั้งได้เองที่แท็บ &ldquo;ตั้งค่าการคำนวณ&rdquo; — ลงกี่ก้อนก็ได้</>}>
            {/* 🚨 ตัวเลขคุม: ขาที่ตั้งไว้ต้องครอบเงินที่บริษัทจ่ายจริงพอดี
                เกิน = ลงรายจ่ายซ้ำ · ขาด = รายจ่ายตกหล่น · เตือนไม่บล็อก */}
            <div className={`mb-3 rounded-lg px-3 py-2 text-sm ${coverage.ok ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn"}`}>
              ยอดรวมของขาที่ตั้งไว้ <b>{fmt(coverage.legsTotal)}</b> ·
              ยอดที่ควรลงทั้งหมด (รวมเงินได้ + สมทบนายจ้าง) <b>{fmt(coverage.shouldBe)}</b>
              {coverageNote(coverage, fmt)}
            </div>

            {config.legs.length === 0 ? (
              <Empty>— ยังไม่ได้ตั้งขาลงบัญชี (ไปที่แท็บตั้งค่าการคำนวณ) —</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead>
                    <tr className="text-left text-faint">
                      <th>ขา</th><th className="num">ยอด</th><th>วันที่</th><th>สถานะ</th><th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {config.legs.filter((l) => l.active !== false).map((l) => {
                      const amount = legTotal(l, legLines);
                      const date = postDate || suggestLegDate(l, period);
                      const on = posted(l.code);
                      return (
                        <tr key={l.code}>
                          <td className="c-t md:whitespace-nowrap">{l.name}
                            <span className="ml-1 text-xs text-faint">{l.splitByEmployee ? "(แยกรายคน)" : ""}</span>
                          </td>
                          <td className="c-a num">{fmt(amount)}</td>
                          <td className="c-s text-xs"><span className="md:hidden">วันที่ลงบัญชี </span>{df.date(on ? (period.postState[l.code]?.date ?? "") : date)}</td>
                          <td className="c-s">{on ? <span className="text-ok">ลงแล้ว</span> : <span className="text-faint">ยังไม่ลง</span>}</td>
                          <td className="c-x md:whitespace-nowrap">
                            {on ? (
                              <TextBtn onClick={() => doUnpost(l.code, l.name)} disabled={pending} tone="crit" className="text-xs hover:underline">ถอน</TextBtn>
                            ) : (
                              <TextBtn onClick={() => doPost(l.code, l.name, date)} disabled={pending} tone="brand" className="text-xs hover:underline">ลงบัญชี</TextBtn>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-3 max-w-xs">
              <Field label="วันที่ลงบัญชี (เว้นไว้ = ใช้วันที่แนะนำของแต่ละขา)">
                <TextInput type="date" value={postDate} onChange={(e) => setPostDate(e.target.value)} />
              </Field>
            </div>
          </Card>
        </>
      )}
    </div>
    </>)}
    {/* วางท้ายสุดเสมอ — บนมือถือกล่องถาม/ที่มาภาษีเปิดซ้อนบนแผ่นรายคน/แผ่นลงบัญชี วางก่อนหน้า = ไปอยู่ใต้แผ่น */}
    {taxModal}
    {confirmNode}
    </>
  );
}

/**
 * ชื่อที่เอาไปแสดง — **ชื่อปัจจุบันจากทะเบียนพนักงานเสมอ**
 *
 * 🪤 `payroll_items.emp_name` เป็น snapshot ตอนสร้างแถว → แก้ชื่อในทะเบียนแล้วงวดเดิม
 *    ยังเป็นชื่อเก่า (ผู้ใช้แจ้ง) · snapshot มีไว้กันชื่อหายตอนลบพนักงานออกจากทะเบียน
 *    จึงใช้เป็น **fallback** ไม่ใช่ตัวหลัก
 * ★ กติกาที่ใช้ทั้งโมดูล: **ชื่อ = ค่าปัจจุบัน · ตัวเงิน = ค่าที่แช่ไว้**
 *   (ชื่อสะกดผิดต้องแก้ให้ถูกทุกที่ · แต่ยอดเงินที่ยื่นไปแล้วห้ามขยับ)
 */
function nameOf(it: ItemRow, employees: EmployeeRow[]): string {
  return employees.find((x) => x.empId === it.empId)?.name || it.empName;
}

/**
 * ประกอบ Employee ให้ engine — **ใช้ตัวประกอบตัวเดียวกับฝั่งบันทึก** (`employeeForCalc`)
 * 🚨 เดิมที่นี่ใช้ `it.groupCode ?? e.groupCode` (กลุ่มที่แช่ไว้ในแถวงวด) ส่วนฝั่ง server
 *    ใช้กลุ่มปัจจุบัน → ย้ายพนักงานข้ามกลุ่มแล้ว **ยอดบนจอกับยอดที่บันทึกจริงคนละตัว**
 */
function empOf(it: ItemRow, employees: EmployeeRow[]) {
  const e = employees.find((x) => x.empId === it.empId);
  return e ? employeeForCalc(e) : null;
}

/** เหตุผลว่าแถวนี้ไม่เข้าเงื่อนไขของงวดแล้ว (null = ปกติ) */
function outOfPeriod(it: ItemRow, employees: EmployeeRow[], period: PeriodRow | null, date: (iso: string) => string): string | null {
  if (!period) return null;
  const e = employees.find((x) => x.empId === it.empId);
  if (!e) return "ไม่พบในทะเบียนพนักงานแล้ว";
  return notInPeriodReason(
    { startDate: e.startDate, endDate: e.endDate, active: e.active },
    period.year,
    period.month,
    date,
  );
}

function lastDayISO(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * ผลคำนวณที่ **แช่ไว้แล้ว** ของแถวนี้ (จาก `payroll_items.computed`)
 * คืน null ถ้ายังไม่เคยกดบันทึก — ผู้เรียกจะได้ fallback ไปใช้ค่าที่คิดสด
 * ★ เช็ค `gross` เพราะงวดที่สร้างแล้วยังไม่บันทึกจะมี `computed` เป็น {} ว่าง
 */
function storedLine(it: ItemRow): PayrollLine | null {
  const c = it.computed as unknown as PayrollLine | undefined;
  if (!c || typeof c.gross !== "number") return null;
  return c;
}


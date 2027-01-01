"use client";

import { showToast } from "@/lib/shared/toast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
// 🔴 ห้าม import pdf-lib / lib/pdf/excise แบบ static ที่นี่ — แท็บนี้อยู่ในแอปผลิตแล้ว
//    static import = ทุกคนที่เปิดแอปผลิตต้องโหลด pdf-lib + fontkit ทั้งที่ส่วนใหญ่ไม่ได้ออกฟอร์ม
//    (ตอนอยู่ /reports ต้นทุนนี้ถูกกักไว้หน้าเดียว) → โหลดตอนกดสร้าง PDF เท่านั้น
import { EXCISE_TEMPLATE_KEY, FONT_KEY, type ExciseKind } from "@/lib/pdf/keys";
import { downloadBlob, MIME } from "@/lib/shared/download";
import { showPdfWaiting, showPdfWindow } from "@/lib/shared/pdfViewer";
import { pdfBatchResult, type PdfFile } from "@/lib/shared/pdfDoc";
import { planExciseJobs, type ExciseJobCandidate } from "@/lib/production/exciseJobs";
import { getPdfAssetUrl } from "../../actions";
import {
  getExciseOptionsAction, getExciseReportData, getExciseReportRunsAction, markExciseRunAction,
  getExciseMonthCloseAction, closeExciseMonthAction, reopenExciseMonthAction, recomputeExciseHiddenAction,
  type MonthCloseView,
} from "../excise-actions";
import { ReportChecklist } from "../../_components/ReportChecklist";
import { ExcisePhone } from "./ExcisePhone";
import { Faces } from "./ProdBits";
import { TextInput } from "./ui";
import { LoadError, useConfirm, useRead } from "@/lib/shared/ui";
import { thrownText } from "@/lib/shared/dbError";
import {
  closeStatus, monthCloseBadge, closeWarnText, pendingRecomputeText, driftSummary, recomputeResultText, reopenConfirm,
} from "@/lib/production/monthClose";
import { lotsPendingAtMonthEnd, type RedistillLot, type RedistillRound } from "@/lib/production/redistill";
import { getRedistillLotsAtMonthEndAction } from "../actions";
import { reminderHintText } from "@/lib/production/exciseReminder";
import { can, capHolderText, type Role } from "@/lib/shared/roles";
import { visibleExciseForms } from "@/lib/production/calc";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

// report_key ของ report_runs ↔ ฟอร์ม ภส. (FLOW sec 6 — "เดือนนี้สร้างครบยัง")
// 🚨 `needs` ต้องตรงกับเงื่อนไขที่ซ่อนกล่องเลือกรายการด้านล่าง (จำนวนสินค้าต่อประเภท)
//    หลุดจากกันเมื่อไหร่ = เช็กลิสต์นับใบที่หน้าจอเดียวกันไม่ยอมให้ออก
//    → โรงกลั่นล้วนขึ้น "ยังไม่ครบ" ตลอดกาล (เจอตอนเทสลูกค้าใหม่ 2026-09-06)
const EXCISE_CHECKLIST: { key: string; label: string; needs?: "distilled" | "fermented" }[] = [
  { key: "phor_so_07_01", label: "ภส.๐๗-๐๑/๑ บัญชีวัตถุดิบ" },
  { key: "phor_so_07_02_1", label: "ภส.๐๗-๐๒/๑(๑) บัญชีผลิตสุรากลั่น", needs: "distilled" },
  { key: "phor_so_07_02_1_chae", label: "ภส.๐๗-๐๒/๑(๑) บัญชีผลิตสุราแช่", needs: "fermented" },
  { key: "phor_so_07_02_2", label: "ภส.๐๗-๐๒/๑(๒) บัญชีสุราบรรจุขวด" },
  { key: "phor_so_07_04", label: "ภส.๐๗-๐๔ งบเดือน" },
];
export const RUN_KEY: Record<ExciseKind, string> = {
  "0701": "phor_so_07_01",
  "0702_1": "phor_so_07_02_1",
  "0702_1_chae": "phor_so_07_02_1_chae",
  "0702_2": "phor_so_07_02_2",
  "0704": "phor_so_07_04",
};

type Opt = {
  entities: { entity_id: string; name: string; excise_id: string | null }[];
  materials: { material_id: string; name: string; unit: string | null }[];
  products: { product_id: string; name: string; degree: number | null; bottle_size_l: number | null }[];
  productNames: string[];
  /** D78 — ชื่อสุราแยกตามประเภท (ฟอร์มผลิตคนละใบ) + รายชื่อที่ตั้งประเภทไม่ครบ/ไม่ตรงกัน */
  productNamesDistilled: string[];
  productNamesFermented: string[];
  namesNoProcess: string[];
  namesMixedProcess: string[];
};

function nowMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

async function mergePdfs(PDFDocument: typeof import("pdf-lib").PDFDocument, arrays: Uint8Array[]): Promise<Uint8Array> {
  if (arrays.length === 1) return arrays[0];
  const merged = await PDFDocument.create();
  for (const b of arrays) {
    const src = await PDFDocument.load(b);
    const pages = await merged.copyPages(src, src.getPageIndices());
    pages.forEach((p) => merged.addPage(p));
  }
  return merged.save();
}

/** ★ ตัวจริงอยู่ที่ `lib/shared/download.ts` แล้ว (D82) — ที่นี่เหลือแค่ห่อให้เรียกสั้นเหมือนเดิม */
function download(bytes: Uint8Array, name: string) {
  downloadBlob(bytes as BlobPart, name, MIME.pdf);
}

const EMPTY_OPT: Opt = {
  entities: [], materials: [], products: [], productNames: [],
  productNamesDistilled: [], productNamesFermented: [], namesNoProcess: [], namesMixedProcess: [],
};

/**
 * แท็บ "รายงานสรรพสามิต" ของแอปผลิต — ออกฟอร์ม ภส.๐๗ ทั้ง 4 ตัว
 * (เดิมเป็น workspace แยก /reports · ยุบเข้ามาเป็นแท็บแล้ว — DECISIONS D62)
 *
 * ★ โหลดตัวเลือกตอนเปิดแท็บครั้งแรกเท่านั้น (prop active) ไม่ใช่ตอนเปิดแอปผลิต —
 *   คนส่วนใหญ่เข้าแอปผลิตมาลงหมัก/กลั่น ไม่ได้มาออกฟอร์มราชการทุกครั้ง
 */
function useExcise(active: boolean, role: Role) {
  const df = useDateFmt();
  const [options, setOptions] = useState<Opt>(EMPTY_OPT);
  const [loaded, setLoaded] = useState(false);
  const [optErr, setOptErr] = useState(false);
  const [optTry, setOptTry] = useState(0);
  // ทาง Y (D189) — ฟอร์มเป็นของ "กิจการที่เลือกอยู่บนแถบบน" เท่านั้น (เลิกดร็อปดาวน์กิจการในแท็บ)
  //   เดิม D186 กรองตามดร็อปดาวน์ · ตอนนี้ RLS เห็นแค่กิจการที่เลือก ⇒ เลือกอย่างอื่นในแท็บ = ได้ฟอร์มว่าง
  const { entityId, name: entityName } = useScreenEntity();
  const [month, setMonth] = useState(nowMonth());
  const [busy, setBusy] = useState(false);
  // D134 — ผลการทำรายการขึ้นเป็นป้ายลอย (showToast) ไม่มีแถบในหน้าแล้ว
  const setMsg = (m: { ok: boolean; text: string; warn?: boolean } | null) => { if (m) showToast(m); };

  // เลือกรายการต่อฟอร์ม (default เลือกทั้งหมด — เติมให้ตอนตัวเลือกโหลดเสร็จ)
  const [sel0701, setSel0701] = useState<string[]>([]);
  const [sel0702_1, setSel0702_1] = useState<string[]>([]);
  const [sel0702_1_chae, setSel0702_1Chae] = useState<string[]>([]);
  const [sel0702_2, setSel0702_2] = useState<string[]>([]);
  const [en, setEn] = useState({ "0701": true, "0702_1": true, "0702_1_chae": true, "0702_2": true, "0704": true });

  useEffect(() => {
    if (!active || loaded) return;
    let alive = true;
    setOptErr(false);
    getExciseOptionsAction(entityId).then((o) => {
      if (!alive) return;
      setOptions(o);
      setSel0701(o.materials.map((m) => m.material_id));
      setSel0702_1(o.productNamesDistilled);
      setSel0702_1Chae(o.productNamesFermented);
      setSel0702_2(o.products.map((p) => p.product_id));
      setLoaded(true);
    }).catch((e) => {
      // D89/D186 — อ่านทะเบียนไม่สำเร็จ (หรือได้ไม่ครบ) ต้องฟ้อง ไม่ใช่ค้างหน้าว่างเงียบ ๆ
      if (!alive) return;
      setOptErr(true); // D251 — มือถือขึ้นแถบแดง + ลองใหม่ (ไม่ค้างโครงร่าง)
      setMsg({ ok: false, text: thrownText(e, "โหลดรายการสำหรับฟอร์มไม่สำเร็จ") });
    });
    return () => { alive = false; };
  }, [active, loaded, entityId, optTry]);

  const selectedExcise = options.entities.find((e) => e.entity_id === entityId)?.excise_id;

  const assetCache = useRef<Record<string, Uint8Array>>({});

  // D245 — เช็กลิสต์พ่วงเดือนไว้กับข้อมูล: ยังไม่ได้อ่าน/อ่านไม่ได้/ยังเป็นของเดือนก่อน = null (ไม่รู้) ห้ามแสดงเป็น "ยังไม่ได้สร้าง"
  const runsRead = useRead(
    async () => ({ month, runs: await getExciseReportRunsAction(month, entityId) }),
    [month, entityId],
    { skip: !month || !entityId },
  );
  const runs = runsRead.data?.month === month ? runsRead.data.runs : null;
  const { confirmNode, ask } = useConfirm();

  // ── ปิดเดือนสรรพสามิต (D91) ────────────────────────────────────────────────
  // D94 — ล็อตกลั่นซ้ำที่กลั่นเสร็จแล้วแต่ยังไม่ปรับดีกรี ณ สิ้นเดือนที่กำลังจะปิด
  //   🚨 ช่วงนี้คือช่วงเดียวที่บัญชีห่างจากของจริง (ฟอร์มบอกว่ายกไปปรุงหมดแล้ว แต่ยอดที่จะ
  //      กลายเป็นสุราปรุงยังไม่เข้าบัญชี) → ต้องบอกก่อนกดปิด ไม่ใช่ให้ไปเจอตอนเจ้าหน้าที่มาตรวจ
  const [lots, setLots] = useState<{ lots: RedistillLot[]; rounds: RedistillRound[] } | null>(null);
  const [mc, setMc] = useState<MonthCloseView | null>(null);
  const [mcErr, setMcErr] = useState<string | null>(null);
  const setMcMsg = (m: { text: string; tone: "ok" | "warn" | "err" } | null) => {
    if (m) showToast({ ok: m.tone !== "err", warn: m.tone === "warn", text: m.text });
  };
  const [mcBusy, setMcBusy] = useState(false);
  const [mcNote, setMcNote] = useState("");

  const loadClose = useCallback(() => {
    if (!month || !entityId) { setMc(null); return; }
    // ★ ไม่ล้างของเดิมทิ้งตอน error — ผู้ใช้ที่กำลังดูอยู่ต้องไม่เสียของ (D89)
    getExciseMonthCloseAction(month, entityId)
      .then((v) => { setMc(v); setMcErr(null); })
      .catch((e: unknown) => setMcErr(thrownText(e, "อ่านสถานะปิดเดือนไม่สำเร็จ")));
  }, [month, entityId]);
  useEffect(() => { loadClose(); setMcMsg(null); setMcNote(""); }, [loadClose]);
  // ★ อ่านตามเดือนที่ดู (ทุกล็อตที่อาจค้าง ณ สิ้นเดือนนั้น — ไม่ใช่ 50 ล็อตล่าสุด) ·
  //   เปลี่ยนเดือน/สลับแท็บกลับมาก็โหลดใหม่ (ล็อตเปลี่ยนที่แท็บกลั่นซ้ำ)
  // 🚨 อ่านไม่ได้ต้องฟ้อง (D89) — เดิม catch แล้ว setLots(null) = คำเตือนหายเงียบ ๆ
  //    ซึ่งหน้าตาเหมือน "ไม่มีล็อตค้าง" ทุกประการ
  const [lotsErr, setLotsErr] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !month) return;
    let alive = true;
    setLots(null);
    setLotsErr(null);
    getRedistillLotsAtMonthEndAction(month)
      .then((r) => {
        if (!alive) return;
        setLots({
          lots: r.lots as unknown as RedistillLot[],
          rounds: r.rounds as unknown as RedistillRound[],
        });
      })
      .catch((e: unknown) => {
        if (alive) setLotsErr(thrownText(e, "อ่านล็อตกลั่นซ้ำไม่สำเร็จ"));
      });
    return () => { alive = false; };
  }, [active, month]);

  const st = closeStatus(mc?.rows ?? []);
  const badge = monthCloseBadge(st);
  const mayClose = can(role, "prod.config");
  const drift = driftSummary(st.active?.totals ?? null, mc?.currentTotals ?? null);
  // ใบที่โรงนี้ออกได้จริง — สัญญาณเดียวกับกล่องเลือกรายการด้านล่าง
  const checklist = visibleExciseForms(EXCISE_CHECKLIST, {
    distilled: options.productNamesDistilled.length > 0,
    fermented: options.productNamesFermented.length > 0,
  });
  const doneRuns = runs ? checklist.filter((i) => runs[i.key]).length : null;
  // 🚨 ต้องรู้ทิศทาง ไม่ใช่แค่จำนวน — "จะเอาออก" กับ "จะเอากลับมาแสดง" เป็นคนละเรื่องกันคนละทาง
  const pendingN = (mc?.pending.toHide ?? 0) + (mc?.pending.toShow ?? 0);
  const pending = mc ? pendingRecomputeText(mc.pending) : null;
  // D92 — บอกให้รู้ว่ามีการเตือนเข้า LINE อยู่ และรู้เมื่อการเตือนถูกปิดเพราะยังไม่กรอกเลขสรรพสามิต
  const hint = reminderHintText({ hasExciseId: !!selectedExcise, closed: st.closed, period: month, day: df.day });

  async function runClose(
    fn: () => Promise<{ ok: boolean; error?: string; changed?: number; toHide?: number; toShow?: number }>,
    okText: string,
  ) {
    setMcBusy(true);
    setMcMsg(null);
    try {
      const r = await fn();
      if (!r.ok) { setMcMsg({ text: r.error ?? "ทำรายการไม่สำเร็จ", tone: "err" }); return; }
      // 🚨 "ไม่มีอะไรเปลี่ยน" ไม่ใช่ความสำเร็จแบบเดียวกับ "เปลี่ยนแล้ว" — ต้องแยกสีให้เห็น (D79)
      const t = typeof r.changed === "number"
        ? recomputeResultText({ toHide: r.toHide ?? 0, toShow: r.toShow ?? 0 })
        : { text: okText, warn: false };
      setMcMsg({ text: t.text, tone: t.warn ? "warn" : "ok" });
      setMcNote("");
      loadClose();
    } finally {
      setMcBusy(false);
    }
  }

  const close = () => runClose(() => closeExciseMonthAction(month, entityId, mcNote), "ปิดเดือนแล้ว");
  const recompute = () => runClose(() => recomputeExciseHiddenAction(month, entityId), "คำนวณใหม่แล้ว");
  const reopen = async () => {
    if (!(await ask(reopenConfirm(df.month(month))))) return;
    void runClose(() => reopenExciseMonthAction(month, entityId, mcNote), "ถอนปิดเดือนแล้ว");
  };

  async function fetchAsset(path: string): Promise<Uint8Array> {
    if (assetCache.current[path]) return assetCache.current[path];
    const { url, error } = await getPdfAssetUrl(path);
    if (!url) throw new Error(error || "โหลดไฟล์ template ไม่ได้: " + path);
    const res = await fetch(url);
    if (!res.ok) throw new Error("โหลด template ล้มเหลว: " + path);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assetCache.current[path] = bytes;
    return bytes;
  }

  function toggle(list: string[], set: (v: string[]) => void, v: string) {
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  }

  /**
   * D219 เฟส 3 — สร้างทุกฟอร์มที่เลือก แล้วเปิดในหน้าต่างไฟล์ PDF (ดูตัวอย่างก่อน · ดาวน์โหลด · พิมพ์ · แชร์)
   * เดิมดาวน์โหลดเงียบทีละไฟล์ ไม่ได้เห็นก่อน · ฟอร์มที่ 3 ล้ม = ป้ายแดงทั้งที่ 2 ไฟล์แรกได้ไปแล้ว
   * 🚨 ไบต์ที่ดาวน์โหลด/พิมพ์ = ตัวที่ fillExciseForm สร้าง (ชื่อไฟล์เดิม) — พรีวิวเป็นแค่ภาพดู
   * 🪤 เปิดหน้าต่างก่อน await ใด ๆ (popup blocker) · ตรวจสิ่งที่ไม่ต้องรอ server ก่อนเปิด (ไม่ทิ้งแท็บเปล่า)
   */
  async function generate() { return openForms(en); }

  /** ฟอร์มที่จะเปิดในหน้าต่างเดียว — จอคอม = ที่ติ๊ก · มือถือ = ใบเดียว หรือทุกใบ (D251) */
  async function openForms(on: Record<ExciseKind, boolean>) {
    if (!month) { setMsg({ ok: false, text: "เลือกเดือนก่อน" }); return; }
    if (!entityId) { setMsg({ ok: false, text: "เลือกกิจการก่อน" }); return; }
    // D226 (B5) — ฟอร์มที่ไม่มีรายการในทะเบียนเลย = ข้าม + บอกในผลลัพธ์ (เหลือง) แทนบล็อกทั้งชุด · กติกาอยู่ planExciseJobs
    const candidates: ExciseJobCandidate<ExciseKind>[] = [];
    if (on["0701"]) candidates.push({ kind: "0701", ids: sel0701, available: options.materials.length, file: "ภส07-01_วัตถุดิบ", label: "ภส.07-01 วัตถุดิบ" });
    if (on["0702_1"] && options.productNamesDistilled.length > 0) candidates.push({ kind: "0702_1", ids: sel0702_1, available: options.productNamesDistilled.length, file: "ภส07-02-1_ผลิตสุรากลั่น", label: "ภส.07-02/1 ผลิตสุรากลั่น" });
    if (on["0702_1_chae"] && options.productNamesFermented.length > 0) candidates.push({ kind: "0702_1_chae", ids: sel0702_1_chae, available: options.productNamesFermented.length, file: "ภส07-02-1_ผลิตสุราแช่", label: "ภส.07-02/1 ผลิตสุราแช่" });
    if (on["0702_2"]) candidates.push({ kind: "0702_2", ids: sel0702_2, available: options.products.length, file: "ภส07-02-2_สุราขวด", label: "ภส.07-02/2 สุราขวด" });
    if (on["0704"]) candidates.push({ kind: "0704", ids: [""], available: null, file: "ภส07-04_งบเดือน", label: "ภส.07-04 งบเดือน" });
    const { jobs, skipped, error: planErr } = planExciseJobs(candidates);
    if (planErr) { setMsg({ ok: false, text: planErr }); return; }

    const w = window.open("", "_blank");
    if (w) showPdfWaiting(w, "กำลังสร้างฟอร์ม ภส.…");
    setBusy(true);
    setMsg(null);
    try {
      // โหลด pdf-lib + ตัวเติมฟอร์มตอนนี้เท่านั้น (ดูเหตุผลที่หัวไฟล์)
      const [{ PDFDocument }, { fillExciseForm }] = await Promise.all([
        import("pdf-lib"),
        import("@/lib/pdf/excise"),
      ]);
      const font = await fetchAsset(FONT_KEY);

      const done: PdfFile[] = [];
      const failed: { name: string; error: string }[] = [];
      for (const j of jobs) {
        try {
          const tpl = await fetchAsset(EXCISE_TEMPLATE_KEY[j.kind]);
          const parts: Uint8Array[] = [];
          for (const id of j.ids) {
            const data = await getExciseReportData(j.kind, month, id, entityId);
            parts.push(await fillExciseForm(j.kind, data, tpl, font));
          }
          const bytes = await mergePdfs(PDFDocument, parts);
          await markExciseRunAction(RUN_KEY[j.kind], month, entityId); // ติ๊ก checklist (ไม่กระทบตัว PDF)
          done.push({ label: j.label, fileName: `${j.file}_${month}.pdf`, bytes });
        } catch (e) {
          // ฟอร์มหนึ่งล้มไม่ลากฟอร์มที่ได้แล้วลงไปด้วย — ได้เท่าไหร่ให้เท่านั้น แล้วบอกตัวที่ล้ม (D79)
          failed.push({ name: j.file, error: thrownText(e) });
        }
      }

      if (done.length > 0 && w && !w.closed) {
        showPdfWindow(w, `ฟอร์ม ภส. ${df.month(month)}`, done);
      } else {
        w?.close();
        // หน้าต่างถูกบล็อก/ถูกปิด = ดาวน์โหลดตรง ๆ แบบเดิม (ไม่ทิ้งไฟล์ที่สร้างเสร็จแล้ว)
        for (const f of done) {
          download(f.bytes, f.fileName);
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      const r = pdfBatchResult(done.map((f) => f.fileName), failed, !!w && !w.closed, skipped);
      setMsg({ ok: r.tone !== "err", warn: r.tone === "warn", text: r.text });
      runsRead.reload();
    } catch (e) {
      w?.close();
      setMsg({ ok: false, text: thrownText(e) });
    } finally {
      setBusy(false);
    }
  }

  const anyMaster = useMemo(
    () => options.materials.length + options.products.length,
    [options],
  );

  // D80 — ขนาดขวดที่น่าจะกรอกเป็นมิลลิลิตร (ไม่มีขวดขายปลีกใหญ่กว่า 5 ลิตร)
  const bigBottles = useMemo(
    () => options.products.filter((p) => (Number(p.bottle_size_l) || 0) > 5),
    [options],
  );

  return {
    df, options, loaded, optErr, entityId, entityName, month, setMonth, busy, sel0701, setSel0701, sel0702_1, setSel0702_1, sel0702_1_chae, setSel0702_1Chae, sel0702_2, setSel0702_2, en, setEn, selectedExcise, runsRead, runs, lots, lotsErr, mcErr, mcBusy, mcNote, setMcNote, st, badge, mayClose, drift, checklist, doneRuns, pendingN, pending, hint, generate, openForms, close, recompute, reopen, toggle, anyMaster, bigBottles, confirmNode,
    reloadClose: loadClose,
    retryOptions: () => setOptTry((n) => n + 1),
  };
}
export type Excise = ReturnType<typeof useExcise>;

export function ExciseTab({ active, role }: { active: boolean; role: Role }) {
  const f = useExcise(active, role);
  return (<>
    {f.confirmNode}
    <Faces phone={<ExcisePhone active={active} f={f} />} desk={<ExciseDesk f={f} />} />
  </>);
}

/** คำเตือนทะเบียนที่กระทบฟอร์ม — จอคอม/มือถือใช้ร่วม */
export function MasterWarnings({ f: { anyMaster, options, bigBottles } }: { f: Excise }) {
  return (
    <>
      {anyMaster === 0 && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ยังไม่มีข้อมูลวัตถุดิบ/สินค้า — เพิ่ม master (หรือรัน seed ทดสอบ) ก่อนออกรายงาน
        </div>
      )}

      {/* D78 🚨 ห้าม default เป็นสุรากลั่น — เดาแล้วออกฟอร์มผิดใบโดยไม่มีอะไรฟ้อง */}
      {options.namesNoProcess.length > 0 && (
        <div className="mb-4 rounded-lg bg-crit-bg px-3 py-2 text-sm text-crit">
          สินค้าเหล่านี้ยังไม่ได้ตั้ง <b>ประเภทสุรา</b> (สุรากลั่น / สุราแช่) จึงยัง<b>ออกฟอร์มบัญชีผลิตให้ไม่ได้</b>:{" "}
          <b>{options.namesNoProcess.join(", ")}</b>
          <br />ตั้งได้ที่แท็บ <b>จัดการข้อมูล → สินค้า / สุรา</b> (ฟอร์มวัตถุดิบ · สุราบรรจุขวด · งบเดือน ยังออกได้ตามปกติ)
        </div>
      )}
      {options.namesMixedProcess.length > 0 && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ชื่อสุราเหล่านี้มีหลายแถวที่ <b>ประเภทสุราไม่ตรงกัน</b>: <b>{options.namesMixedProcess.join(", ")}</b>
          <br />รายงานรวมยอดตาม<b>ชื่อสุรา</b> — ถ้าประเภทไม่ตรงกันระบบจะยึดแถวแรกที่เจอ ควรแก้ให้ตรงกันก่อนยื่น
        </div>
      )}

      {/*
        D80 — ที่นี่คือจุดที่ขนาดขวดผิดหน่วยกลายเป็นเลขบนเอกสารราชการจริง
        🚨 ภส.๐๗-๐๒/๑(๒) คิดลิตร = จำนวนขวด × bottle_size_l · กรอก 330 แทน 0.33
           = ปริมาตรบนฟอร์มพันเท่า และไม่มีอะไรฟ้องจนกว่าเจ้าหน้าที่จะทัก
      */}
      {bigBottles.length > 0 && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          สินค้าเหล่านี้ตั้ง <b>ขนาดขวดเกิน 5 ลิตร/ขวด</b> — น่าจะกรอกเป็น <b>มิลลิลิตร</b>:{" "}
          <b>{bigBottles.map((p) => `${p.name} ${p.bottle_size_l} ล.`).join(", ")}</b>
          <br />ฟอร์ม <b>ภส.๐๗-๐๒/๑(๒)</b> คิดปริมาตรจาก <b>จำนวนขวด × ขนาดขวด</b> —
          ถ้าหน่วยผิด ปริมาณบนฟอร์มจะมากกว่าความจริงพันเท่า · แก้ที่แท็บ <b>จัดการข้อมูล → สินค้า / สุรา</b>
        </div>
      )}
    </>
  );
}

/** D94 — ล็อตกลั่นซ้ำที่ค้างระหว่างทาง ณ สิ้นเดือนนี้ */
export function StuckLots({ f: { lots, lotsErr, month } }: { f: Excise }) {
  if (lotsErr) {
    return (
      <div className="mb-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">
        <p className="font-medium">ตรวจล็อตกลั่นซ้ำที่ค้างสิ้นเดือนไม่ได้ — อ่านข้อมูลไม่สำเร็จ</p>
        <p className="mt-1 text-xs">
          {lotsErr} · ยังไม่รู้ว่ามีล็อตที่กลั่นเสร็จแต่ยังไม่ปรับดีกรีหรือไม่ — ลองรีเฟรชหน้าก่อนกดปิดเดือน
        </p>
      </div>
    );
  }
  if (!lots) return null;
  const byLot: Record<string, RedistillRound[]> = {};
  for (const r of lots.rounds) (byLot[r.lot_no] = byLot[r.lot_no] ?? []).push(r);
  const stuck = lotsPendingAtMonthEnd(lots.lots, byLot, month);
  if (stuck.length === 0) return null;
  return (
    <div className="mb-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">
      <p className="font-medium">
        มีล็อตกลั่นซ้ำที่กลั่นเสร็จแล้วแต่ยังไม่ได้ปรับดีกรี {stuck.length} ล็อต
      </p>
      <ul className="mt-1 space-y-0.5 text-xs">
        {stuck.map((l) => (
          <li key={l.lotNo}>
            {l.lotNo} · {l.productName} — {l.vol.toFixed(2)} ล. {l.abv} ดีกรี
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs">
        ยอดพวกนี้ออกจากถังสุรากลั่นไปแล้ว (ฟอร์มหักออกตั้งแต่วันยกออก) แต่ยังไม่เข้าช่องสุราปรุง
        ⇒ <b>ยอดคงเหลือบนฟอร์มสิ้นเดือนนี้จะต่ำกว่าของที่มีอยู่จริงในโรง</b> ·
        ถ้าปรับดีกรีทันในเดือนนี้ ให้ไปปิดล็อตที่แท็บ <b>กลั่นซ้ำ</b> ก่อนแล้วค่อยกดปิดเดือน
      </p>
    </div>
  );
}

/** ข้อมูลตอนนี้ต่างจากค่าที่แช่ไว้ตอนปิดเดือน */
export function Drift({ f: { drift } }: { f: Excise }) {
  if (drift.length === 0) return null;
  return (
    <div className="mb-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">
      <p className="font-medium">ข้อมูลปัจจุบันต่างจากตอนปิดเดือน {drift.length} รายการ</p>
      <ul className="mt-1 space-y-0.5 text-xs">
        {drift.slice(0, 8).map((d) => (
          <li key={`${d.group}-${d.key}`}>
            {d.group} · {d.key}: {d.before} → {d.after}
          </li>
        ))}
      </ul>
      {drift.length > 8 && <p className="mt-1 text-xs">…และอีก {drift.length - 8} รายการ</p>}
      <p className="mt-1 text-xs">ถ้ายังไม่ได้ยื่นจริง ให้ถอนปิดเดือนแล้วออกฟอร์มใหม่</p>
    </div>
  );
}

function ExciseDesk({ f }: { f: Excise }) {
  const {
    df, options, loaded, optErr, retryOptions, entityId, entityName, month, setMonth, busy, sel0701, setSel0701, sel0702_1, setSel0702_1, sel0702_1_chae, setSel0702_1Chae, sel0702_2, setSel0702_2,
    en, setEn, selectedExcise, runsRead, runs, mcErr, mcBusy, mcNote, setMcNote, st, badge, mayClose, checklist, doneRuns, pendingN, pending, hint, generate, close, recompute, reopen, toggle,
  } = f;
  const box = "rounded-lg border border-line bg-card p-4";
  const chk = "flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-raised cursor-pointer";

  // D251 — อ่านทะเบียนไม่ได้ ≠ กำลังโหลด (เดิมจอคอมค้างโครงร่างจนรีเฟรชเอง)
  if (!loaded) return optErr ? <LoadError err onRetry={retryOptions} what="รายการสำหรับฟอร์ม" /> : <SkeletonCard rows={4} cols={5} what="รายงานสรรพสามิต" />;

  return (
    <div>
      <MasterWarnings f={f} />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        {/* D189 (ทาง Y) — กิจการของฟอร์ม = กิจการที่เลือกอยู่บนแถบบน (เปลี่ยนที่แถบบน ไม่ใช่ในแท็บนี้)
            ยังโชว์เลขสรรพสามิตเพราะมันขึ้นหัวฟอร์ม */}
        <label className="text-sm">
          <span className="mb-1 block text-muted">กิจการ (เปลี่ยนที่แถบบน)</span>
          <span className="block rounded-lg border border-line px-3 py-2 text-ink">
            {entityId} — {entityName}
          </span>
          <span className={`mt-1 block text-xs ${selectedExcise ? "text-faint" : "text-crit"}`}>
            {selectedExcise
              ? `เลขสรรพสามิต: ${selectedExcise}`
              : "กิจการนี้ยังไม่มีเลขสรรพสามิต — หัวฟอร์มจะว่าง (กรอกที่ ตั้งค่า → กิจการ)"}
          </span>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">เดือน</span>
          <TextInput type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        <Button
          onClick={generate}
          disabled={busy}
          tone="primary"
        >
          {busy ? "กำลังสร้าง…" : "สร้าง PDF ที่เลือก"}
        </Button>
      </div>

      <div className="mb-4">
        <LoadError err={runsRead.err} onRetry={runsRead.reload} what="เช็กลิสต์ฟอร์มของเดือนนี้" />
        {!runs && !runsRead.err && month && <SkeletonCard rows={2} cols={3} what="เช็กลิสต์ฟอร์มของเดือนนี้" />}
        {runs && <ReportChecklist
          title="เช็กลิสต์ฟอร์มสรรพสามิตของเดือนนี้"
          month={month}
          items={checklist}
          runs={runs}
          note="ติ๊กอัตโนมัติเมื่อกดสร้าง PDF ฟอร์มนั้น (แยกตามกิจการ) — เอกสารสรรพากร (ภพ.30/ภงด./50ทวิ) อยู่ที่ บัญชี → แท็บเอกสารสรรพากร"
        />}
      </div>

      {/*
        ปิดเดือนสรรพสามิต (D91) — 🚨 อยู่ **นอก** ReportChecklist โดยตั้งใจ
        คอมโพเนนต์นั้นใช้ร่วมกับแท็บเอกสารสรรพากรฝั่งบัญชี ซึ่งไม่มีเรื่องปิดเดือน
      */}
      {entityId && month && (
        <div className="mb-4 rounded-lg border border-line bg-card p-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-ink">ปิดบัญชีสรรพสามิตของเดือนนี้</h3>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                badge.tone === "ok" ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn"
              }`}
            >
              {badge.text}
            </span>
            <span className="text-xs text-faint">เดือน {df.month(month)}</span>
          </div>

          {mcErr && <div className="mb-2 rounded-lg border border-crit-line bg-crit-bg px-3 py-2 text-sm text-crit">{mcErr}</div>}

          <p className="mb-3 text-xs text-faint">
            การกดสร้าง PDF <b>ไม่ล็อกอะไร</b> — พิมพ์บัญชีประจำวันให้เจ้าหน้าที่ตรวจได้ตลอด ·
            ปิดเดือนคือการบอกระบบว่า <b>ยื่นงบเดือนไปแล้ว</b> หลังจากนั้นการยกเลิกบิลจะไม่เปลี่ยนตัวเลขบนฟอร์มของเดือนนี้
          </p>

          <StuckLots f={f} />

          {st.closed && st.active ? (
            <>
              <p className="mb-2 text-sm text-muted">
                ปิดเมื่อ {df.date(st.active.closedAt)}
                {st.active.closedBy ? ` โดย ${st.active.closedBy}` : ""}
                {st.active.note ? ` — ${st.active.note}` : ""}
              </p>
              <Drift f={f} />
            </>
          ) : (
            <>
              {doneRuns !== null && closeWarnText(doneRuns, checklist.length) && (
                <p className="mb-2 text-sm text-warn">{closeWarnText(doneRuns, checklist.length)}</p>
              )}
              {pending && <p className="mb-2 text-sm text-warn">{pending}</p>}
            </>
          )}

          {hint && (
            <p className={`mb-2 text-sm ${hint.warn ? "text-warn" : "text-faint"}`}>{hint.text}</p>
          )}

          {st.reopenedTimes > 0 && (
            <p className="mb-2 text-xs text-faint">เดือนนี้เคยถูกถอนปิดมาแล้ว {st.reopenedTimes} ครั้ง</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-48 flex-1">
              <TextInput
                value={mcNote}
                onChange={(e) => setMcNote(e.target.value)}
                placeholder="หมายเหตุ (ไม่บังคับ)"
                disabled={!mayClose || mcBusy}
                className="text-sm"
              />
            </div>
            {st.closed ? (
              <Button tone="secondary"
                type="button"
                disabled={!mayClose || mcBusy}
                onClick={reopen}>
                ถอนปิดเดือน
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  disabled={!mayClose || mcBusy}
                  onClick={close}
                  tone="primary"
                >
                  ปิดเดือน
                </Button>
                <Button tone="secondary"
                  type="button"
                  disabled={!mayClose || mcBusy || pendingN === 0}
                  onClick={recompute}
                  
                  title={pendingN === 0 ? "ไม่มีคู่ จ่าย/รับ ที่ต้องปรับ" : undefined}>
                  คำนวณใหม่ตามจริง
                </Button>
              </>
            )}
          </div>
          {mayClose && !st.closed && pendingN === 0 && (
            <p className="mt-2 text-xs text-muted">ปุ่ม คำนวณใหม่ตามจริง ใช้ไม่ได้ตอนนี้ — ไม่มีคู่ จ่าย/รับ ที่ต้องปรับ</p>
          )}
          {!mayClose && (
            <p className="mt-2 text-sm text-warn">
              ปิด/ถอนปิดเดือนได้เฉพาะ {capHolderText("prod.config")} — บทบาทนี้ดูสถานะได้อย่างเดียว
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={box}>
          <label className="mb-2 flex items-center gap-2 font-semibold text-ink">
            <input type="checkbox" checked={en["0701"]} onChange={(e) => setEn({ ...en, "0701": e.target.checked })} />
            ภส.๐๗-๐๑/๑ บัญชีวัตถุดิบ (ต่อวัตถุดิบ)
          </label>
          <div className="max-h-48 space-y-0.5 overflow-y-auto pl-6">
            {options.materials.map((m) => (
              <label key={m.material_id} className={chk}>
                <input type="checkbox" checked={sel0701.includes(m.material_id)} onChange={() => toggle(sel0701, setSel0701, m.material_id)} />
                {m.name} {m.unit ? `(${m.unit})` : ""}
              </label>
            ))}
          </div>
        </div>

        {/* D78: ฟอร์มผลิตแยกใบตามประเภทสุรา — กล่องที่ไม่มีสินค้าเลยจะไม่โผล่ */}
        {options.productNamesDistilled.length > 0 && (
          <div className={box}>
            <label className="mb-2 flex items-center gap-2 font-semibold text-ink">
              <input type="checkbox" checked={en["0702_1"]} onChange={(e) => setEn({ ...en, "0702_1": e.target.checked })} />
              ภส.๐๗-๐๒/๑(๑) บัญชีผลิต<b>สุรากลั่น</b> (ต่อชื่อสุรา)
            </label>
            <div className="max-h-48 space-y-0.5 overflow-y-auto pl-6">
              {options.productNamesDistilled.map((n) => (
                <label key={n} className={chk}>
                  <input type="checkbox" checked={sel0702_1.includes(n)} onChange={() => toggle(sel0702_1, setSel0702_1, n)} />
                  {n}
                </label>
              ))}
            </div>
          </div>
        )}

        {options.productNamesFermented.length > 0 && (
          <div className={box}>
            <label className="mb-2 flex items-center gap-2 font-semibold text-ink">
              <input type="checkbox" checked={en["0702_1_chae"]} onChange={(e) => setEn({ ...en, "0702_1_chae": e.target.checked })} />
              ภส.๐๗-๐๒/๑(๑) บัญชีผลิต<b>สุราแช่</b> (ต่อชื่อสุรา)
            </label>
            <div className="max-h-48 space-y-0.5 overflow-y-auto pl-6">
              {options.productNamesFermented.map((n) => (
                <label key={n} className={chk}>
                  <input type="checkbox" checked={sel0702_1_chae.includes(n)} onChange={() => toggle(sel0702_1_chae, setSel0702_1Chae, n)} />
                  {n}
                </label>
              ))}
            </div>
            <p className="mt-2 pl-6 text-xs text-faint">คนละกระดาษกับฉบับสุรากลั่น แม้เลขฟอร์มบนหัวกระดาษจะเหมือนกัน</p>
          </div>
        )}

        <div className={box}>
          <label className="mb-2 flex items-center gap-2 font-semibold text-ink">
            <input type="checkbox" checked={en["0702_2"]} onChange={(e) => setEn({ ...en, "0702_2": e.target.checked })} />
            ภส.๐๗-๐๒/๑(๒) บัญชีสุราบรรจุขวด (ต่อสินค้า)
          </label>
          <div className="max-h-48 space-y-0.5 overflow-y-auto pl-6">
            {options.products.map((p) => (
              <label key={p.product_id} className={chk}>
                <input type="checkbox" checked={sel0702_2.includes(p.product_id)} onChange={() => toggle(sel0702_2, setSel0702_2, p.product_id)} />
                {p.name} {p.degree ? `${p.degree}%` : ""} {p.bottle_size_l ? `${p.bottle_size_l}L` : ""}
              </label>
            ))}
          </div>
        </div>

        <div className={box}>
          <label className="mb-2 flex items-center gap-2 font-semibold text-ink">
            <input type="checkbox" checked={en["0704"]} onChange={(e) => setEn({ ...en, "0704": e.target.checked })} />
            ภส.๐๗-๐๔/๑ งบเดือน (รวมทั้งกิจการ)
          </label>
          <p className="pl-6 text-sm text-faint">ออกทั้งเดือน ไม่ต้องเลือกรายการ</p>
        </div>
      </div>
    </div>
  );
}

"use client";

import { thrownText } from "@/lib/shared/dbError";
import { useConfirm } from "@/lib/shared/ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { showToast } from "@/lib/shared/toast";
import { useEffect, useRef, useState } from "react";
import { taxReportHtml, whtReportHtml } from "@/lib/accounting/reportHtml";
import { showDocWindow } from "@/lib/shared/docViewer";

/** ภพ.30 / ภงด.3/53 — 1 `.page` = 1 หน้ากระดาษ = 1 ภาพ (D219) */
const REPORT_VIEWER = { pageSelector: ".page" };
import { missingInvoiceListText } from "@/lib/accounting/calc";
import { WHT_SEQ, whtDocOf, whtFormOf, whtIssueInput, whtUpdateInput, type WhtForm } from "@/lib/accounting/whtIssue";
import { buildWht50PrintData } from "@/lib/accounting/wht";
import type { Wht50Doc } from "@/lib/pdf/wht50";
import { showPdfWaiting, showPdfWindow } from "@/lib/shared/pdfViewer";
import { wht50File, type PdfFile } from "@/lib/shared/pdfDoc";
import { downloadBlob, MIME } from "@/lib/shared/download";
import { WHT_TEMPLATE_KEY, FONT_KEY } from "@/lib/pdf/keys"; // ค่าคงที่เท่านั้น — ไม่ดึง pdf-lib เข้า bundle
import {
  getTaxReportBundleAction,
  getWhtBundleAction,
  getWht50ContextAction,
  getTxPaymentDateAction,
  getForwardedVatAction,
  nextWhtDocNoAction,
  recordTaxSummaryAction,
  markReportRunAction,
  issueWhtAction,
  updateWhtAction,
  listTaxSummariesAction,
  deleteTaxSummaryAction,
  getReportRunsAction,
  getMissingInvoicesAction,
} from "../actions";
import { getPdfAssetUrl } from "../../actions";
import { ReportChecklist } from "../../_components/ReportChecklist";
import { TaxPayCard } from "./TaxPayCard";
import { dueDateOf } from "@/lib/accounting/taxPay";
import type { AccountRow, Contact } from "./types";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { Badge, Field, Help, IconBtn, RowBtn, Select, TextInput, fmt, todayISO, useSaver, LoadError } from "./ui";
import { whtCertFiledPeriods } from "@/lib/accounting/whtCancel";
import { whtQueueHead, WHT_QUEUE_NO_CONTACT, WHT_QUEUE_NO_CONTACT_HINT } from "@/lib/accounting/whtQueueLine";
import { CancelWhtDialog } from "./CancelWhtDialog";
import { Button, SkeletonTable } from "@/lib/shared/page";
import { MonthStepper } from "@/lib/shared/periodPicker";
import { usePhone } from "@/lib/shared/usePhone";
import { TaxPhone } from "./TaxPhone";
import { useWhtIssue } from "./useWhtIssue";

/** ★ กำหนดยื่นเติมตอน render (ขึ้นกับเดือนที่เลือก) — ดู `dueDateOf` ใน lib/accounting/taxPay */
const TAX_CHECKLIST = [
  { key: "phor_por_30", label: "ภพ.30 — รายงานภาษีซื้อ-ขาย" },
  { key: "pnd_3_53", label: "ภงด.3 / ภงด.53 — หัก ณ ที่จ่าย" },
];

export type WhtBundle = Awaited<ReturnType<typeof getWhtBundleAction>>;
type Pending = WhtBundle["pending"][number];
export type WhtCert = WhtBundle["history"][number];
type History = WhtBundle["history"][number];
export type Summaries = Awaited<ReturnType<typeof listTaxSummariesAction>>;

/** เปิดแท็บเปล่าทันทีใน onClick (ก่อน await) — กัน popup blocker บนมือถือ/iPad */
function openBlankTab(): Window | null {
  return window.open("", "_blank");
}

/**
 * 4.3 — `isVat` = กิจการที่เลือกอยู่จดทะเบียน VAT ไหม
 * ไม่จด VAT → **ซ่อนเฉพาะ ภพ.30** (ยื่นไม่ได้ ไม่มีภาษีขายให้ยื่น)
 * ★ ภงด./50ทวิ ยังต้องมี — ผู้ไม่จด VAT ยังต้องหัก ณ ที่จ่ายและออกหนังสือรับรองตามกฎหมาย
 *   (เลือก "ทุกกิจการ" = entityId 'ALL' → ยังโชว์ ภพ.30 เพราะรวมกิจการที่จด VAT ด้วย)
 */
export function TaxDocsTab({
  period, onPeriodChange, entityId, active, isVat = true, accounts, expenseCats, contacts, canConfig, canWrite,
}: {
  period: string;
  /** D201 — ตัวเลือกเดือนย้ายจากหัวหน้าบัญชีมาอยู่ในแท็บนี้ (เอกสารยื่นเป็นรายเดือนตามกฎหมาย) */
  onPeriodChange: (ym: string) => void;
  entityId: string;
  active: boolean;
  isVat?: boolean;
  accounts: AccountRow[];
  expenseCats: string[];
  contacts: Contact[];
  canConfig: boolean;
  canWrite: boolean;
}) {
  const d = useDateFmt();
  const [busy, setBusy] = useState(false);
  // 🚨 ต้องมีระดับ "warn" — สร้างแบบสำเร็จแต่ติ๊กเช็กลิสต์ไม่ผ่าน = **สำเร็จบางส่วน**
  //    ขึ้นเขียวเฉย ๆ = โกหก · ขึ้นแดงเฉย ๆ = ผู้ใช้นึกว่าไม่ได้อะไรเลย (บทเรียน D79)
  // D134 — ผลการทำรายการขึ้นเป็นป้ายลอย (showToast) ไม่มีแถบในหน้าแล้ว
  const setMsg = (m: { ok: boolean; text: string; warn?: boolean } | null) => { if (m) showToast(m); };
  const { confirmNode, ask } = useConfirm();
  const [fwd, setFwd] = useState<number | null>(null);
  const [wht, setWht] = useState<WhtBundle | null>(null);
  const [summaries, setSummaries] = useState<Summaries>([]);
  const [runs, setRuns] = useState<Record<string, string>>({});
  // D124 — บิลซื้อมี VAT ที่ยังไม่กรอกเลขใบกำกับ (นับอยู่ใน ภพ.30 แล้ว · ทาง ก)
  const [missing, setMissing] = useState<Awaited<ReturnType<typeof getMissingInvoicesAction>>>([]);
  // 🚨 D89 — โหลดข้อมูลของเอกสารยื่นไม่สำเร็จ ต้องบอก ไม่ใช่โชว์ยอดที่ขาดข้อมูล
  const [loadErr, setLoadErr] = useState(false);
  // ★ กดสร้างแบบแล้วสถานะ "สร้างแล้ว" ของการ์ดชำระภาษีต้องเปลี่ยนตาม (เงื่อนไขปุ่มจ่าย)
  const [payReload, setPayReload] = useState(0);
  const assetCache = useRef<Record<string, Uint8Array>>({});
  const realEntity = entityId === "ALL" ? "" : entityId;
  const phone = usePhone();
  /** เดือน+กิจการของข้อมูลที่อยู่ใน state — มือถือไม่โชว์งานของเดือนก่อนระหว่างโหลดเดือนใหม่ */
  const [at, setAt] = useState("");
  const key = `${realEntity}|${period}`;

  async function fetchAsset(path: string): Promise<Uint8Array> {
    if (assetCache.current[path]) return assetCache.current[path];
    const { url, error } = await getPdfAssetUrl(path);
    if (!url) throw new Error(error || "โหลด template ไม่ได้: " + path);
    const res = await fetch(url);
    if (!res.ok) throw new Error("โหลด template ล้มเหลว");
    const bytes = new Uint8Array(await res.arrayBuffer());
    assetCache.current[path] = bytes;
    return bytes;
  }

  function reload() {
    if (!realEntity) { setWht(null); setFwd(null); return; }
    // D245 — โหลดซ้ำหลังสร้าง/ลบแบบไม่ได้ = จอยังโชว์ชุดเก่าอยู่ ต้องขึ้นแถบแดง
    const bad = () => setLoadErr(true);
    setLoadErr(false);
    getWhtBundleAction(period, realEntity).then(setWht).catch(bad);
    getForwardedVatAction(period, realEntity).then(setFwd).catch(bad);
    listTaxSummariesAction(realEntity).then(setSummaries).catch(bad);
    getReportRunsAction(period, realEntity).then(setRuns).catch(bad);
    getMissingInvoicesAction(period, realEntity).then(setMissing).catch(bad);
  }
  useEffect(() => {
    if (!active) return;
    if (!realEntity) { setWht(null); setFwd(null); setSummaries([]); setRuns({}); setMissing([]); return; }
    let alive = true;
    // 🚨 D89 — 4 ก้อนนี้ป้อนเอกสารที่ยื่นสรรพากร · อ่านไม่ได้ต้องขึ้นแถบแดง
    //    ไม่ใช่ปล่อยให้หน้าจอโชว์ยอดที่ขาดข้อมูลแล้วผู้ใช้กดพิมพ์
    setLoadErr(false);
    Promise.all([
      getWhtBundleAction(period, realEntity),
      getForwardedVatAction(period, realEntity),
      listTaxSummariesAction(realEntity),
      getReportRunsAction(period, realEntity),
      getMissingInvoicesAction(period, realEntity),
    ])
      .then(([w, f, s, r, m]) => {
        if (!alive) return;
        setWht(w); setFwd(f); setSummaries(s); setRuns(r); setMissing(m); setAt(`${realEntity}|${period}`);
      })
      .catch(() => { if (alive) setLoadErr(true); });
    return () => { alive = false; };
  }, [period, realEntity, active]);

  /** `viewOnly` = ผู้ดูอย่างเดียว (มือถือ) — เปิดแบบดูได้ ไม่บันทึกยอด/ไม่ติ๊กเช็กลิสต์ */
  async function genPhorPor30(viewOnly = false) {
    const w = openBlankTab(); // เปิดก่อน await กัน popup blocker
    setBusy(true); setMsg(null);
    try {
      const b = await getTaxReportBundleAction(period, realEntity);
      if (viewOnly) { if (w) showDocWindow(w, taxReportHtml(period, b.entity, b.taxReport), REPORT_VIEWER); setBusy(false); return; }
      await recordTaxSummaryAction(period, realEntity, b.taxReport);
      const mark = await markReportRunAction("phor_por_30", period, realEntity);
      // D219 — หน้าต่างเอกสารกลาง: พิมพ์ · คัดลอกเป็นภาพ · แชร์ (เดิมปุ่มพิมพ์ฝังในหน้า มือถือแชร์ไม่ได้)
      if (w) showDocWindow(w, taxReportHtml(period, b.entity, b.taxReport), REPORT_VIEWER);
      setMsg(mark.ok
        // สำเร็จบางส่วน (บันทึกแล้วแต่ไม่ได้หน้าพิมพ์) = เหลือง ไม่ใช่เขียว (D79) · เทสเบราว์เซอร์ 2026-12-01
        ? w
          ? { ok: true, text: "สร้าง ภพ.30 แล้ว — พิมพ์ · ดาวน์โหลด PDF · แชร์ ได้จากแถบบนแท็บใหม่ (สร้างซ้ำเดือนเดิมจะทับยอดยกไปของเดิม ไม่ซ้ำ)" }
          : { ok: false, warn: true, text: "บันทึกยอด ภพ.30 แล้ว แต่เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาต popup แล้วกดสร้างใหม่เพื่อพิมพ์" }
        : { ok: false, warn: true, text: `บันทึกยอด ภพ.30 แล้ว แต่ติ๊กเช็กลิสต์ไม่สำเร็จ — ${mark.error ?? ""} (ปุ่มบันทึกจ่ายจะยังกดไม่ได้จนกว่าจะติ๊กผ่าน)` });
      reload();
      setPayReload((n) => n + 1);
    } catch (e) { if (w) w.close(); setMsg({ ok: false, text: thrownText(e) }); }
    setBusy(false);
  }
  async function genPnd(viewOnly = false) {
    const w = openBlankTab();
    setBusy(true); setMsg(null);
    try {
      const b = await getTaxReportBundleAction(period, realEntity);
      if (viewOnly) { if (w) showDocWindow(w, whtReportHtml(period, b.entity, b.whtReport), REPORT_VIEWER); setBusy(false); return; }
      const mark = await markReportRunAction("pnd_3_53", period, realEntity);
      if (w) showDocWindow(w, whtReportHtml(period, b.entity, b.whtReport), REPORT_VIEWER);
      setMsg(mark.ok
        ? w
          ? { ok: true, text: "สร้าง ภงด.3/53 แล้ว — พิมพ์ · ดาวน์โหลด PDF · แชร์ ได้จากแถบบนแท็บใหม่" }
          : { ok: false, warn: true, text: "ติ๊กเช็กลิสต์ ภงด.3/53 แล้ว แต่เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาต popup แล้วกดสร้างใหม่เพื่อพิมพ์" }
        : { ok: false, warn: true, text: `ออกรายงาน ภงด.3/53 แล้ว แต่ติ๊กเช็กลิสต์ไม่สำเร็จ — ${mark.error ?? ""} (ปุ่มบันทึกจ่ายจะยังกดไม่ได้จนกว่าจะติ๊กผ่าน)` });
      // 🪤 ห้ามติ๊กเช็กลิสต์เองฝั่ง client — เคยเขียน setRuns() ตรง ๆ แล้วเช็กลิสต์ขึ้นว่า
      //    "สร้างแล้ว" ทั้งที่ DB ปฏิเสธการเขียน (RLS) = หน้าจอโกหกโดยไม่มีอะไรฟ้อง
      //    ต้องอ่านกลับจากเซิร์ฟเวอร์เสมอ
      reload();
      setPayReload((n) => n + 1);
    } catch (e) { if (w) w.close(); setMsg({ ok: false, text: thrownText(e) }); }
    setBusy(false);
  }

  /** 1 ใบ = 1 ไฟล์ */
  async function buildWhtFiles(docs: Wht50Doc[]): Promise<PdfFile[]> {
    const [{ buildWht50Pdf }, tpl, font] = await Promise.all([
      import("@/lib/pdf/wht50"), // โหลด pdf-lib เฉพาะตอนกดพิมพ์ (code-split ออกจาก bundle หน้าบัญชี)
      fetchAsset(WHT_TEMPLATE_KEY),
      fetchAsset(FONT_KEY),
    ]);
    const files: PdfFile[] = [];
    for (const doc of docs) files.push(wht50File(doc.docNo, await buildWht50Pdf([doc], tpl, font)));
    return files;
  }

  // D219 เฟส 3 — เปิดในหน้าต่างไฟล์ PDF (ดูตัวอย่าง · ดาวน์โหลด · พิมพ์ · แชร์) แทนการพาแท็บไปที่ blob เปล่า ๆ
  //   (มือถือ: แท็บ blob ไม่มีปุ่มอะไรเลย · ไฟล์ไม่มีชื่อ) · ไบต์ที่ดาวน์โหลด/พิมพ์ = ตัวเดียวกับที่ pdf-lib สร้าง
  async function buildAndOpenWht(doc: Wht50Doc, target?: Window | null) {
    const win = target ?? window.open("", "_blank");
    if (win) showPdfWaiting(win, "กำลังสร้าง 50ทวิ…");
    const [file] = await buildWhtFiles([doc]);
    // หน้าต่างถูกบล็อก = ดาวน์โหลดไฟล์ให้ตรง ๆ (ไม่ทิ้งผู้ใช้ไว้มือเปล่า)
    if (win) showPdfWindow(win, `50ทวิ ${doc.docNo}`, [file]);
    else downloadBlob(file.bytes as BlobPart, file.fileName, MIME.pdf);
  }
  async function delSummary(id: number) {
    if (!(await ask({ title: "ลบแถวนี้?", confirmText: "ลบ", danger: true }))) return;
    // D134 — เดิมลบแล้วโหลดใหม่เงียบ ๆ ไม่บอกผล (ลบไม่สำเร็จก็ไม่รู้)
    const r = await deleteTaxSummaryAction(id);
    setMsg(r.ok ? { ok: true, text: "ลบแถวแล้ว" } : { ok: false, text: r.error ?? "ลบไม่สำเร็จ" });
    reload();
  }

  async function reprint(h: History) {
    const w = openBlankTab(); // เปิดก่อน await
    setBusy(true); setMsg(null);
    try {
      // ระบุสาขาด้วย contact_id ที่เก็บไว้ตอนออกใบ (ใบเก่าไม่มี → fallback ชื่อเหมือนเดิม, D30/D42)
      const ctx = await getWht50ContextAction(h.entityId || realEntity, h.contactName, h.contactId || undefined);
      const payDate = (await getTxPaymentDateAction(h.txIds[0])) ?? h.issueDate;
      const print = buildWht50PrintData({ docNo: h.docNo, whtAmount: h.whtAmount, transactionDate: h.issueDate, paymentDate: payDate });
      await buildAndOpenWht({
        docNo: h.docNo, entInfo: ctx.entInfo, payeeName: ctx.payee.name, payeeAddress: ctx.payee.address, payeeTaxId: ctx.payee.taxId,
        pndType: h.pndType, seq: h.incomeSeq, otherDesc: h.incomeType, amount: h.baseAmount, whtAmount: h.whtAmount,
        dateText: print.dateText, bahtText: print.bahtText, issueDateISO: h.issueDate,
      }, w);
    } catch (e) { if (w) w.close(); setMsg({ ok: false, text: thrownText(e) }); }
    setBusy(false);
  }

  const many = useWhtIssue({ entityId: realEntity, onIssued: reload, buildFiles: buildWhtFiles });
  const certSave = useSaver();
  const dialog = <>{confirmNode}</>;
  const box = "rounded-lg border border-line bg-card p-4";
  if (!realEntity) return <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">กด &quot;เฉพาะกิจการนี้&quot; ที่หัวหน้าบัญชีก่อนออกเอกสารสรรพากร — เอกสารออกให้กิจการบนแถบบน</div>;

  const filedOf = (h: History) => (wht ? whtCertFiledPeriods(h.txIds, wht.txDates, wht.pndFilings.filter((f) => f.entity_id === (h.entityId || realEntity)), d.month) : []);
  if (phone) return (
    <>
      {dialog}
      <TaxPhone
        active={active} period={period} onPeriodChange={onPeriodChange} entityId={realEntity} isVat={isVat} canWrite={canWrite} canConfig={canConfig}
        accounts={accounts} expenseCats={expenseCats} contacts={contacts} payReload={payReload} onFilingChanged={reload}
        wht={at === key ? wht : null} fwd={at === key ? fwd : null} runs={at === key ? runs : null} missing={at === key ? missing : []} summaries={summaries} err={loadErr} reload={reload} busy={busy}
        genVat={() => genPhorPor30(!canWrite)} genPnd={() => genPnd(!canWrite)} delSummary={(id) => void delSummary(id)}
        issue={many} cert={{ pending: certSave.pending, reprint, filedOf, save: (h, f, done) => certSave.run(() => updateWhtAction(whtUpdateInput(h.entityId || realEntity, h.docNo, f)), "แก้ไขแล้ว", () => { reload(); done(); }) }}
      />
    </>
  );
  return (
    <div className="space-y-4">
      {dialog}
      <MonthStepper value={period} onChange={onPeriodChange} today={todayISO()} />
      {/* 🚨 D89 — เอกสารชุดนี้ยื่นสรรพากร · โหลดไม่ครบแล้วพิมพ์ออกไป = ยอดที่ยื่นผิด */}
      <LoadError err={loadErr} what="ข้อมูลเอกสารสรรพากร" />

      <ReportChecklist
        month={period}
        items={(isVat ? TAX_CHECKLIST : TAX_CHECKLIST.filter((i) => i.key !== "phor_por_30")).map((i) => ({
          ...i,
          due: dueDateOf(i.key === "phor_por_30" ? "vat" : "pnd3", period).paper,
        }))}
        runs={runs}
        today={todayISO()}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {isVat ? (
          <div className={box}>
            <h3 className="mb-1 font-semibold text-ink">ภพ.30 — รายงานภาษีซื้อ-ขาย</h3>
            <p className="mb-2 text-sm text-muted">ภาษีซื้อยกมา (เดือนก่อน): <b>{fwd === null ? "…" : fmt(fwd)}</b> <span className="text-xs text-faint">← เช็คว่าตรงกับ ภพ.30 เดือนก่อน</span></p>
            <Button onClick={() => genPhorPor30()} disabled={busy} tone="primary">สร้าง ภพ.30</Button>
            <MissingInvoiceList rows={missing} />
          </div>
        ) : (
          <div className={box}>
            <h3 className="mb-1 font-semibold text-ink">ภพ.30 — ไม่ต้องยื่น</h3>
            <p className="text-sm text-muted">กิจการนี้ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงไม่มีภาษีขายให้ยื่น ภพ.30</p>
            <p className="mt-1 text-xs text-faint">ภงด. และ 50ทวิ ยังต้องทำตามปกติ — หัก ณ ที่จ่ายไม่เกี่ยวกับการจดทะเบียน VAT</p>
          </div>
        )}
        <div className={box}>
          <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-ink">ภงด.3 / ภงด.53<Help>แยกบุคคล/นิติบุคคลอัตโนมัติ</Help></h3>
          <Button onClick={() => genPnd()} disabled={busy} tone="primary">สร้าง ภงด.3/53</Button>
        </div>
      </div>

      {/* D88 — ชำระภาษี: กดจ่ายแล้วบันทึกรายจ่ายให้เลย */}
      <TaxPayCard
        period={period}
        entityId={realEntity}
        accounts={accounts}
        expenseCats={expenseCats}
        contacts={contacts}
        canConfig={canConfig}
        canWrite={canWrite}
        reloadKey={payReload}
        // D180 — ติ๊กยื่น ภงด. แล้วการ์ด 50ทวิ ต้องรู้ทันที (เตือนในป๊อปอัพยกเลิกใบ)
        onFilingChanged={reload}
      />

      {/* tax_summaries management */}
      <div className={box}>
        <h3 className="mb-2 font-semibold text-ink">ประวัติยอด ภพ.30 ที่บันทึกไว้</h3>
        {summaries.length === 0 ? <p className="text-sm text-faint">— ยังไม่มี —</p> : (
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead><tr className="text-left text-faint"><th>เดือน</th><th className="num">ภาษีขาย</th><th className="num">ภาษีซื้อ</th><th className="num">ยกมา</th><th className="num">ต้องชำระ</th><th className="num">ยกไป</th><th></th></tr></thead>
              <tbody>
                {summaries.map((s) => (
                  <tr key={s.id as number}>
                    <td className="c-t whitespace-nowrap">{d.month(s.report_month as string)}</td>
                    <td className="c-k num" data-l="ภาษีขาย">{fmt(s.total_sales_vat as number)}</td>
                    <td className="c-k num" data-l="ภาษีซื้อ">{fmt(s.total_purchase_vat as number)}</td>
                    <td className="c-k num" data-l="ยกมา">{fmt(s.forwarded_vat_in as number)}</td>
                    <td className="c-a num"><span className="block text-[11px] font-normal text-faint md:hidden">ต้องชำระ</span>{fmt(s.net_payable as number)}</td>
                    <td className="c-k num" data-l="ยกไป">{fmt(s.forwarded_vat_out as number)}</td>
                    <td className="c-x">{canWrite && <IconBtn tone="red" aria-label={`ลบสรุปภาษีแถวที่ ${s.id}`} title="ลบแถวนี้" onClick={() => void delSummary(s.id as number)}><IconTrash size={16} /></IconBtn>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-faint">สร้าง ภพ.30 เดือนเดิมซ้ำ = ทับแถวเดิม (ไม่เพิ่มซ้ำ) · ลบได้ถ้าต้องการล้าง</p>
          </div>
        )}
      </div>

      {/* 50ทวิ */}
      <div className={box}>
        <h3 className="mb-2 font-semibold text-ink">50ทวิ — หนังสือรับรองหัก ณ ที่จ่าย (เลขรันแยกต่อกิจการ)</h3>
        {!wht ? <SkeletonTable rows={3} cols={6} what="50ทวิ" /> : (
          <>
            <p className="mb-2 text-sm text-muted">ยังไม่ออกใบ ({wht.pending.length})</p>
            {wht.pending.length === 0 ? <p className="text-sm text-faint">— ไม่มีรายการค้าง —</p> :
              wht.pending.map((p) => <IssueRow key={p.transactionId} p={p} entityId={p.entityId || realEntity} onIssued={reload} onBuild={buildAndOpenWht} setMsg={setMsg} canWrite={canWrite} />)}

            <p className="mb-2 mt-4 text-sm text-muted">ออกแล้วเดือนนี้ ({wht.history.length})</p>
            {wht.history.length === 0 ? <p className="text-sm text-faint">— ไม่มี —</p> : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead><tr className="text-left text-faint"><th>เลขที่</th><th>วันออก</th><th>คู่ค้า</th><th>ประเภท</th><th className="num">ภาษีหัก</th><th></th></tr></thead>
                  <tbody>
                    {wht.history.map((h) => (
                      <EditRow
                        key={h.docNo} h={h} entityId={realEntity} onSaved={reload} onReprint={() => reprint(h)} busy={busy} canWrite={canWrite}
                        // D180 — ภงด. ที่ยื่นแล้วซึ่งอาจมีบิลของใบนี้ (เตือนในป๊อปอัพยกเลิก · fn_cancel_wht เช็คซ้ำ)
                        filed={filedOf(h)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-xs text-faint">เลือกประเภทเงินได้ก่อนออก → จำนวนเงิน/ภาษี/วันจ่าย จะลงในแถวประเภทนั้นของฟอร์ม · แก้เลข/วันออก/ประเภทได้ที่รายการที่ออกแล้ว · <b>ยอดบนใบผิด</b> ให้กด ยกเลิกใบ แล้วแก้ยอดที่บิล แล้วออกใหม่ (ได้เลขใหม่)</p>
          </>
        )}
      </div>
    </div>
  );
}

// ── แถวออกหนังสือ (ฟอร์มกรอกก่อนออก) ─────────────────────────────────────────
function IssueRow({ p, entityId, onIssued, onBuild, setMsg, canWrite }: {
  /** D244 — ผู้ดูอย่างเดียวเห็นรายการค้าง แต่ไม่มีปุ่มออกหนังสือ */
  canWrite: boolean;
  p: Pending; entityId: string; onIssued: () => void; onBuild: (d: Wht50Doc, w?: Window | null) => Promise<void>;
  setMsg: (m: { ok: boolean; text: string; warn?: boolean } | null) => void;
}) {
  const { pending, run } = useSaver();
  const [open, setOpen] = useState(false);
  const [docNo, setDocNo] = useState("");
  const [init] = useState(() => whtFormOf(p, todayISO()));
  const [pndType, setPndType] = useState(init.pndType);
  const [seq, setSeq] = useState(init.seq);
  const [otherDesc, setOtherDesc] = useState(init.otherDesc);
  const d = useDateFmt();
  const [issueDate, setIssueDate] = useState(init.issueDate);
  const [paymentDate, setPaymentDate] = useState(init.paymentDate);

  // 🪤 D162 — ปุ่มเดียวทำ 2 หน้าที่ (ออกหนังสือ / ซ่อน) แต่เดิมสั่งเปิดอย่างเดียว ⇒ ป้าย "ซ่อน" กดแล้วไม่มีอะไรเกิดขึ้น
  async function toggleForm() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!docNo) setDocNo(await nextWhtDocNoAction(entityId));
  }
  function issue() {
    if (!docNo.trim()) { setMsg({ ok: false, text: "กรอกเลขที่หนังสือ" }); return; }
    const no = docNo.trim();
    const form: WhtForm = { docNo: no, pndType, seq, otherDesc, issueDate, paymentDate };
    const w = window.open("", "_blank"); // เปิดก่อน await กัน popup blocker
    run(
      async () => {
        const r = await issueWhtAction(whtIssueInput(p, form, no, entityId));
        if (!r.ok) w?.close(); // บันทึกไม่ผ่าน = ไม่มีอะไรให้พิมพ์ ห้ามทิ้งแท็บเปล่าค้าง
        return r;
      },
      `บันทึก 50ทวิ เลขที่ ${no} แล้ว`,
      () => {
        // 🚨 D162 — ใบถูกบันทึกแล้วตั้งแต่ตรงนี้ ⇒ โหลดรายการใหม่ก่อนสร้าง PDF เสมอ
        //    เดิมโหลดใหม่หลังสร้าง PDF สำเร็จเท่านั้น: PDF ล้ม = รายการค้างที่ "ยังไม่ออกใบ" ทั้งที่ออกแล้ว
        //    แล้วผู้ใช้กดออกซ้ำ
        onIssued();
        void (async () => {
          try {
            const ctx = await getWht50ContextAction(entityId, p.contactName, p.contactId || undefined);
            await onBuild(whtDocOf(p, form, no, ctx), w);
          } catch (e) {
            // 🚨 D162 — เดิม error ตรงนี้ถูกทิ้งเงียบ ๆ (onOk แบบ async ไม่มีใครรอ) = แท็บเปล่าค้าง ไม่มีอะไรบอก
            //    บันทึกได้ แต่พิมพ์ไม่ได้ = สำเร็จบางส่วน → เหลือง ไม่ใช่เขียว (D79)
            w?.close();
            const why = thrownText(e);
            setMsg({ ok: false, warn: true, text: `บันทึก 50ทวิ เลขที่ ${no} แล้ว แต่สร้าง PDF ไม่ได้ (${why}) — กด พิมพ์ซ้ำ ที่รายการ "ออกแล้วเดือนนี้" (อย่ากดออกใหม่)` });
          }
        })();
      },
    );
  }

  // D198 — ไม่มีคู่ค้า/หมวด = ไม่ขึ้น `· ·` + เตือนว่าใบ 50ทวิ จะไม่มีชื่อผู้ถูกหัก
  const head = whtQueueHead(p, fmt(p.amount), fmt(p.whtAmount));

  return (
    <div className="mb-2 rounded-lg border border-line-soft p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {d.date(p.pendDateISO)} ·{" "}
          {head.noContact ? <b className="text-warn">⚠ {WHT_QUEUE_NO_CONTACT}</b> : <b>{head.contact}</b>} · {head.rest}
          {head.noContact && <span className="block text-xs text-warn">{WHT_QUEUE_NO_CONTACT_HINT} ({p.transactionId})</span>}
        </span>
        {canWrite && <Button onClick={toggleForm} tone="primary" size="sm">{open ? "ซ่อน" : "ออกหนังสือ"}</Button>}
      </div>
      {open && (
        <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-3">
          <Field label="เลขที่หนังสือ"><TextInput value={docNo} onChange={(e) => setDocNo(e.target.value)} /></Field>
          <Field label="ประเภท (ภงด.)"><Select value={pndType} onChange={(e) => setPndType(e.target.value)}><option>ภ.ง.ด.3</option><option>ภ.ง.ด.53</option></Select></Field>
          <Field label="ประเภทเงินได้"><Select value={seq} onChange={(e) => setSeq(Number(e.target.value))}>{WHT_SEQ.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}</Select></Field>
          <Field label="ระบุประเภทเงินได้ (ถ้าอื่นๆ)"><TextInput value={otherDesc} onChange={(e) => setOtherDesc(e.target.value)} /></Field>
          <Field label="วันที่จ่าย"><TextInput type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} /></Field>
          <Field label="วันที่ออกหนังสือ"><TextInput type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></Field>
          {/* D179 — บอกบนจอว่าใบจะพิมพ์ยอดไหน + แก้ที่ไหน (ยอดอยู่ที่บิล ใบ 50ทวิ กับ ภงด.3/53 ต้องได้เลขเดียวกัน) */}
          <p className="col-span-2 text-xs text-faint md:col-span-3">จำนวนเงินที่จ่ายบนใบ = <b className="tnum">{fmt(p.amount)}</b> · ภาษีที่หัก <b className="tnum">{fmt(p.whtAmount)}</b> — ถ้ายอดจ่ายไม่ถูก (เช่น หักเฉพาะค่าทำของ ไม่รวมค่าขนส่ง) ให้แก้ช่อง <b>ยอดที่ใช้คิดหัก ณ ที่จ่าย</b> ที่หน้าแก้บิล {p.transactionId} ก่อนออก</p>
          <div className="col-span-2 md:col-span-3"><Button onClick={issue} disabled={pending} tone="primary">ออก + พิมพ์</Button></div>
        </div>
      )}
    </div>
  );
}

// ── แถวใบที่ออกแล้ว (แก้ไข + พิมพ์ซ้ำ) ────────────────────────────────────────
function EditRow({ h, entityId, onSaved, onReprint, busy, canWrite, filed }: {
  h: History; entityId: string; onSaved: () => void; onReprint: () => void; busy: boolean;
  canWrite: boolean; filed: string[];
}) {
  const { pending, run } = useSaver();
  const [edit, setEdit] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [docNo, setDocNo] = useState(h.docNo);
  const d = useDateFmt();
  const [issueDate, setIssueDate] = useState(h.issueDate);
  const [pndType, setPndType] = useState(h.pndType);
  const [seq, setSeq] = useState(h.incomeSeq);
  const [incomeType, setIncomeType] = useState(h.incomeType);

  function save() {
    run(() => updateWhtAction(whtUpdateInput(entityId, h.docNo, { docNo, issueDate, pndType, seq, otherDesc: incomeType })), "แก้ไขแล้ว", () => { setEdit(false); onSaved(); });
  }

  // D180 — ใบที่ยกเลิกแล้ว: โชว์ไว้พร้อมเหตุผล (เลขยังอยู่ในทะเบียน ไม่ถูกนำกลับมาใช้)
  //   ไม่มีปุ่มพิมพ์/แก้/ยกเลิก — เอกสารปิดแล้ว (fn_update_wht ปฏิเสธซ้ำ)
  if (h.cancelled) {
    return (
      <tr className="text-faint">
        <td className="c-k line-through" data-l="เลขที่">{h.docNo}</td><td className="c-k whitespace-nowrap" data-l="วันออก">{d.date(h.issueDate)}</td><td className="c-t">{h.contactName}</td><td className="c-k" data-l="ประเภท">{h.pndType}</td><td className="c-a num line-through">{fmt(h.whtAmount)}</td>
        <td className="c-x text-xs">
          <Badge tone="crit">ยกเลิกแล้ว</Badge>
          <span className="ml-1">{h.cancelledAt ? d.date(h.cancelledAt) : ""}{h.cancelReason ? ` · ${h.cancelReason}` : ""}</span>
        </td>
      </tr>
    );
  }

  return (
    <>
      <tr>
        <td className="c-k" data-l="เลขที่">{h.docNo}</td><td className="c-k whitespace-nowrap" data-l="วันออก">{d.date(h.issueDate)}</td><td className="c-t">{h.contactName}</td><td className="c-k" data-l="ประเภท">{h.pndType}</td><td className="c-a num">{fmt(h.whtAmount)}</td>
        <td className="c-x whitespace-nowrap">
          <RowBtn onClick={onReprint} disabled={busy}>พิมพ์ซ้ำ</RowBtn>
          {canWrite && <IconBtn aria-label={`แก้ไขใบ 50ทวิ เลขที่ ${h.docNo}`} title="แก้" onClick={() => setEdit((v) => !v)} className="ml-2 inline-grid align-middle"><IconEdit size={16} /></IconBtn>}
          {canWrite && <RowBtn tone="red" onClick={() => setCancelOpen(true)} disabled={busy} className="ml-2">ยกเลิกใบ</RowBtn>}
        </td>
      </tr>
      {cancelOpen && (
        <CancelWhtDialog
          docNo={h.docNo} entityId={h.entityId || entityId} issueDate={h.issueDate} contactName={h.contactName}
          baseAmount={h.baseAmount} whtAmount={h.whtAmount} billCount={h.txIds.length} filed={filed}
          onClose={() => setCancelOpen(false)}
          onDone={() => { setCancelOpen(false); onSaved(); }}
        />
      )}
      {edit && (
        <tr className="bg-raised"><td colSpan={6}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <Field label="เลขที่"><TextInput value={docNo} onChange={(e) => setDocNo(e.target.value)} /></Field>
            <Field label="วันออก"><TextInput type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></Field>
            <Field label="ประเภท"><Select value={pndType} onChange={(e) => setPndType(e.target.value)}><option>ภ.ง.ด.3</option><option>ภ.ง.ด.53</option></Select></Field>
            <Field label="ประเภทเงินได้"><Select value={seq} onChange={(e) => setSeq(Number(e.target.value))}>{WHT_SEQ.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}</Select></Field>
            <Field label="ระบุ (อื่นๆ)"><TextInput value={incomeType} onChange={(e) => setIncomeType(e.target.value)} /></Field>
          </div>
          <div className="mt-2 flex gap-2"><Button onClick={save} disabled={pending} tone="primary">บันทึก</Button></div>
        </td></tr>
      )}
    </>
  );
}

/**
 * D124 (ทาง ก) — บิลซื้อมี VAT ที่ยังไม่กรอกเลขใบกำกับ **นับอยู่ใน ภพ.30 แล้ว** แต่ต้องเห็นทุกใบ
 * ★ หัวข้อ/วิธีแก้ตัดสินใน lib (`missingInvoiceListText`) · ไม่มีบิล = ไม่ render อะไร
 */
function MissingInvoiceList({ rows }: { rows: { txId: string; date: string; contactName: string; description: string; amount: number; vat: number }[] }) {
  const d = useDateFmt();
  const t = missingInvoiceListText(rows.length, rows.reduce((s, r) => s + r.vat, 0));
  if (!t) return null;
  return (
    <div className="mt-3 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs">
      <p className="font-medium text-warn">⚠️ {t.title}</p>
      <p className="mt-0.5 text-muted">{t.howTo}</p>
      <div className="mt-2 max-h-56 overflow-auto">
        <table className="tbl tbl-cards">
          <thead><tr className="text-left text-faint"><th>วันที่</th><th>คู่ค้า</th><th>รายละเอียด</th><th className="num">ยอด</th><th className="num">VAT</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.txId} title={r.txId}>
                <td className="c-k whitespace-nowrap" data-l="วันที่">{d.date(r.date)}</td>
                <td className="c-t">{r.contactName || "-"}</td>
                <td className="c-s">{r.description || "-"}</td>
                <td className="c-a num">{fmt(r.amount)}</td>
                <td className="c-k num" data-l="VAT">{fmt(r.vat)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

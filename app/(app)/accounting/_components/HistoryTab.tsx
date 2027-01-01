"use client";

import { useMemo, useState } from "react";
import { getItemHistoryAction, searchPriceHistoryAction } from "../actions";
import type { Bootstrap } from "./types";
import { Card, Combobox, Field, RowBtn, fmt, todayISO, useRead, LoadError } from "./ui";
import { CellCheck, SearchInput } from "@/lib/shared/ui";
import { showToast } from "@/lib/shared/toast";
import { useDataVersion } from "@/lib/shared/dataChanged";
import { copyText, downloadXlsx } from "@/lib/shared/tableExport";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { billTotalLabel, billTotalsNote, PRICE_CHECK_TYPE } from "@/lib/accounting/billTotals";
import { priceHistoryTotals, singleItemSummary, priceHistoryCapNote, priceHistoryTable, toTsv } from "@/lib/accounting/priceHistory";
import { SkeletonTable } from "@/lib/shared/page";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { LoadMore, useLoadMore } from "@/lib/shared/loadMoreButton";
import { usePhone } from "@/lib/shared/usePhone";
import { PricePhone } from "./PricePhone";

/** D202 — ประวัติราคาโหลดทีละเท่านี้ (= PRICE_HISTORY_MAX ฝั่ง server) */
const PRICE_STEP = 10000;
import { bangkokDateISO } from "@/lib/shared/datetime";

export type HistRow = Awaited<ReturnType<typeof searchPriceHistoryAction>>["rows"][number];
type Hist = Awaited<ReturnType<typeof searchPriceHistoryAction>>;
type ItemHist = Awaited<ReturnType<typeof getItemHistoryAction>>;

/** ตัวเลือกช่องพิมพ์ค้น: "ทั้งหมด" บนสุด + ยุบค่าซ้ำ */
function withAll(values: string[]) {
  return [{ value: "", label: "ทั้งหมด" }, ...[...new Set(values.filter(Boolean))].map((v) => ({ value: v, label: v }))];
}

export function HistoryTab({ boot, entityId, active }: { boot: Bootstrap; entityId: string; active: boolean }) {
  const d = useDateFmt();
  const phone = usePhone();
  const [itemName, setItemName] = useState("");
  const [contact, setContact] = useState("");
  const [job, setJob] = useState("");
  const [category, setCategory] = useState("");
  const [includePriceCheck, setIncludePriceCheck] = useState(true);
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง · ค่าเริ่มต้นเดือนนี้ (D140 เคยตั้งต้น "ทั้งหมด" — ผู้ใช้สั่งให้ทุกหน้าเริ่มเดือนนี้)
  //   มือถือเริ่มที่ปีนี้ (เจ้าของสั่ง 2026-12-30 · D251) — ของส่วนใหญ่ซื้อเดือนละครั้ง เดือนเดียวไม่มีอะไรให้เทียบ
  const period = usePeriod(bangkokDateISO(), { initial: phone ? "year" : "month" });
  const range = period.range;
  const rangeErr = period.error;

  // 🚨 D89 — ผ่าน useRead: อ่านไม่ได้ = แถบแดง ไม่ใช่ค้าง "กำลังโหลด…" หรือตารางว่างที่อ่านว่า "ไม่มีประวัติ"
  // D181 — บันทึกบิล/เช็คราคาแล้วโหลดใหม่ (กันกรณีสลับแท็บมาก่อนบันทึกเสร็จ แล้วค้างข้อมูลเก่า)
  const dataVersion = useDataVersion("accounting");
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 10,000 รายการ (ตรงกับ PRICE_HISTORY_MAX ฝั่ง server) · เปลี่ยนตัวกรอง = กลับไปเริ่ม
  const page = useLoadMore(PRICE_STEP, [entityId, contact, job, category, includePriceCheck, range.from, range.to].join("|"));
  const { data, loading, refreshing, err, reload } = useRead<Hist>(
    () => searchPriceHistoryAction({
      entityId, contact: contact || undefined, job: job || undefined, category: category || undefined,
      includePriceCheck, from: range.from, to: range.to, max: page.limit,
    }),
    [entityId, contact, job, category, includePriceCheck, range.from, range.to, dataVersion, page.limit],
    { skip: !active || !!rangeErr },
  );
  const { data: hist } = useRead<ItemHist>(() => getItemHistoryAction(entityId), [entityId], { skip: !active });

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shown = useMemo(() => {
    const t = itemName.trim().toLowerCase();
    if (!t) return rows;
    return rows.filter((r) => r.itemName.toLowerCase().includes(t));
  }, [rows, itemName]);

  // D181 — ติ๊กเลือกรายการ (แบบระบบเดิม _js_history: เลือกแล้วรวมราคา) → ส่งออก Excel / คัดลอก
  //   เก็บเป็น itemId · ส่งออกเฉพาะที่เลือก*และยังโชว์อยู่* (ถูกกรองซ่อนไปแล้ว = ไม่ส่งของที่มองไม่เห็น)
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const pickedShown = useMemo(() => shown.filter((r) => picked.has(r.itemId)), [shown, picked]);
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;
  const togglePick = (id: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleAll = () => setPicked((p) => {
    const n = new Set(p);
    if (allPicked) shown.forEach((r) => n.delete(r.itemId)); else shown.forEach((r) => n.add(r.itemId));
    return n;
  });
  const pickedNet = useMemo(() => pickedShown.reduce((s, r) => s + r.netTotal, 0), [pickedShown]);
  const exportRows = pickedShown.length > 0 ? pickedShown : shown;
  const exportWhat = pickedShown.length > 0 ? `ที่เลือก ${pickedShown.length}` : `ทั้งหมด ${shown.length}`;
  const [exporting, setExporting] = useState(false);
  async function doExcel() {
    setExporting(true);
    try {
      await downloadXlsx(priceHistoryTable(exportRows), `ประวัติราคา-${todayISO()}.xlsx`, { sheetName: "ประวัติราคา", dateCols: [0] });
      showToast({ ok: true, text: `ดาวน์โหลด Excel แล้ว (${exportRows.length} รายการ)` });
    } catch {
      showToast({ ok: false, text: "สร้างไฟล์ Excel ไม่สำเร็จ — ลองใหม่ หรือใช้ปุ่มคัดลอกตารางแทน" });
    } finally {
      setExporting(false);
    }
  }
  async function doCopy() {
    const ok = await copyText(toTsv(priceHistoryTable(exportRows)));
    showToast(ok
      ? { ok: true, text: `คัดลอก ${exportRows.length} รายการแล้ว — ไปที่ Excel คลิกช่องแรกแล้วกด Ctrl+V` }
      : { ok: false, text: "เบราว์เซอร์ไม่ยอมให้คัดลอก — ใช้ปุ่มดาวน์โหลด Excel แทน" });
  }
  const anyBillDisc = shown.some((r) => r.billDiscounted);

  const totals = useMemo(() => priceHistoryTotals(shown), [shown]);
  const single = useMemo(() => singleItemSummary(shown, PRICE_CHECK_TYPE), [shown]);
  const capNote = data ? priceHistoryCapNote(data.loaded, data.total) : "";
  const totalsNote = billTotalsNote(totals, false);

  const contactOptions = useMemo(() => withAll(boot.contacts.map((c) => c.name)), [boot.contacts]);
  const jobOptions = useMemo(() => withAll(hist?.itemJobs ?? []), [hist]);
  const categoryOptions = useMemo(() => withAll(hist?.itemCategories ?? []), [hist]);

  const more = data && <LoadMore shown={data.loaded} total={data.total} hasMore={(data.total ?? 0) > data.loaded} step={PRICE_STEP} onMore={page.more} pending={refreshing} />;
  if (phone) return (
    <PricePhone
      active={active} entities={boot.entities} period={period} text={itemName} setText={setItemName}
      contact={{ value: contact, set: setContact, options: contactOptions }} job={{ value: job, set: setJob, options: jobOptions }} category={{ value: category, set: setCategory, options: categoryOptions }}
      includeCheck={includePriceCheck} setIncludeCheck={setIncludePriceCheck}
      rows={shown} loading={loading} refreshing={refreshing} err={!!err} reload={reload} capNote={capNote} more={more}
      totals={totals} totalsNote={totalsNote} single={single} anyBillDisc={anyBillDisc}
      picked={picked} togglePick={togglePick} clearPick={() => setPicked(new Set())} pickedCount={pickedShown.length} pickedNet={pickedNet} allPicked={allPicked} toggleAll={toggleAll}
      exportWhat={exportWhat} exporting={exporting} doExcel={() => void doExcel()} doCopy={() => void doCopy()}
    />
  );

  // ล้าง (× ในช่อง) = ทุกคู่ค้า/งาน/หมวด
  const pick = (value: string, set: (v: string) => void, options: { value: string; label: string }[], what: string) => (
    <Combobox options={options} value={value} onChange={set} placeholder={`พิมพ์ค้น${what}…`} />
  );

  return (
    <div className="space-y-4">
      <Card title="ค้นประวัติราคาสินค้า/วัตถุดิบ">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="ชื่อสินค้า"><SearchInput value={itemName} onChange={setItemName} placeholder="พิมพ์ชื่อสินค้า…" /></Field>
          <Field label="คู่ค้า">{pick(contact, setContact, contactOptions, "คู่ค้า")}</Field>
          <Field label="งาน">{pick(job, setJob, jobOptions, "งาน")}</Field>
          <Field label="หมวด">{pick(category, setCategory, categoryOptions, "หมวด")}</Field>
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} dateLabel="วันที่รายการ" />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includePriceCheck} onChange={(e) => setIncludePriceCheck(e.target.checked)} /> รวมใบเช็คราคา</label>
        </div>
        <p className="mt-1 text-xs text-faint">กรองตามกิจการที่เลือกด้านบน ({entityId === "ALL" ? "ทุกกิจการ" : entityId})</p>
      </Card>

      {/* ช่วงเวลาผิด = ไม่มีผลลัพธ์ · เดิมหัวการ์ดยังโชว์จำนวนของช่วงก่อนหน้าค้างไว้ (เทสเบราว์เซอร์ 2026-12-01) */}
      <Card title={rangeErr ? "ผลลัพธ์" : `ผลลัพธ์ (${shown.length})`}>
        <LoadError err={err} onRetry={reload} what="ประวัติราคา" />
        {refreshing && <p className="mb-2 text-xs text-brand">กำลังโหลดข้อมูลล่าสุด…</p>}
        {capNote && <p className="mb-2 text-xs text-warn">{capNote}</p>}
        {rangeErr ? <p className="text-sm text-faint">— แก้ช่วงเวลาก่อน —</p> : loading ? <SkeletonTable rows={6} cols={7} what="ประวัติราคา" /> : shown.length === 0 ? (
          <p className="text-sm text-faint">{err ? "— โหลดไม่สำเร็จ —" : refreshing ? "กำลังโหลด…" : "— ไม่มีรายการ —"}</p>
        ) : (
          <>
            {/* D140 — ยอดรวมแยกตามประเภท (ตัวบวกเดียวกับหน้าค้นบิล) */}
            <div className="mb-3 rounded-lg border border-line bg-raised p-3 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {totals.byType.map((t) => (
                  <div key={t.type}>
                    <span className="text-faint">{billTotalLabel(t.type)} {t.count} รายการ · </span>
                    <b className="tnum text-ink">{fmt(t.total)}</b>
                  </div>
                ))}
                {totals.incomeMinusExpense !== null && totals.byType.some((t) => t.type === "รายรับ") && totals.byType.some((t) => t.type === "รายจ่าย") && (
                  <div>
                    <span className="text-faint">รายรับ − รายจ่าย · </span>
                    <b className={`tnum ${totals.incomeMinusExpense < 0 ? "text-crit" : "text-ok"}`}>{fmt(totals.incomeMinusExpense)}</b>
                  </div>
                )}
                {totals.byType.length === 0 && <span className="text-faint">ไม่มีรายการที่นับยอดได้</span>}
              </div>
              {single && (
                <p className="mt-1">
                  <span className="text-faint">{single.itemName} · จำนวนรวม </span><b className="tnum text-ink">{fmt(single.quantity)}</b>
                  {single.avgPrice !== null && <><span className="text-faint"> · ราคาเฉลี่ย/หน่วย </span><b className="tnum text-ink">{fmt(single.avgPrice)}</b></>}
                </p>
              )}
              <p className="mt-1 text-xs text-faint">ยอดเป็นยอดก่อน VAT หลังหักส่วนลดรายบรรทัด{totalsNote ? ` · ${totalsNote}` : ""}</p>
            </div>

            {/* D181 — ติ๊กเลือก · รวมที่เลือก · ส่งออก */}
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-faint">
                {pickedShown.length > 0
                  ? <>เลือก <b className="text-ink">{pickedShown.length}</b> รายการ · รวมสุทธิ (ก่อน VAT) <b className="tnum text-ink">{fmt(pickedNet)}</b></>
                  : "ติ๊กหน้ารายการเพื่อเลือก — ไม่ติ๊ก = ส่งออกทั้งหมดที่เห็น"}
              </span>
              <span className="ml-auto flex flex-wrap gap-2">
                {pickedShown.length > 0 && <RowBtn type="button" onClick={() => setPicked(new Set())}>ล้างที่เลือก</RowBtn>}
                <RowBtn type="button" tone="primary" onClick={doExcel} disabled={exporting}>{exporting ? "กำลังสร้างไฟล์…" : `ดาวน์โหลด Excel (${exportWhat})`}</RowBtn>
                <RowBtn type="button" onClick={doCopy}>{`คัดลอกตาราง (${exportWhat})`}</RowBtn>
              </span>
            </div>

            <div className={`overflow-x-auto ${refreshing ? "opacity-60" : ""}`}>
              {/* มือถือไม่มีหัวตาราง ⇒ ช่อง "เลือกทั้งหมด" อยู่เหนือรายการ */}
              <label className="flex items-center gap-2 text-sm text-muted md:hidden">
                <input type="checkbox" checked={allPicked} onChange={toggleAll} /> เลือกทั้งหมดที่เห็น
              </label>
              <table className="tbl tbl-cards has-check">
                <thead><tr className="text-left text-faint">
                  <th className="w-8"><CellCheck checked={allPicked} onChange={toggleAll} aria-label="เลือกทั้งหมดที่เห็น" /></th>
                  <th>วันที่</th><th>รายการ</th><th>คู่ค้า</th><th>ประเภท</th><th>หมวด</th><th>งาน</th><th className="num">จำนวน</th>
                  <th className="num">ราคา/หน่วย (ex)</th><th className="num">รวม (ก่อน VAT)</th><th className="num">ราคา/หน่วยสุทธิ</th>
                </tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.itemId} className={r.type === PRICE_CHECK_TYPE ? "text-faint" : undefined}>
                      <td className="c-c"><CellCheck checked={picked.has(r.itemId)} onChange={() => togglePick(r.itemId)} aria-label={`เลือก ${r.itemName}`} /></td>
                      <td className="c-k whitespace-nowrap" data-l="วันที่">{d.date(r.date)}</td><td className="c-t">{r.itemName}</td><td className="c-s">{r.contactName}</td><td className="c-k" data-l="ประเภท">{r.type}</td>
                      <td className="c-k" data-l="หมวด">{r.category}</td><td className="c-k" data-l="งาน">{r.job}</td>
                      <td className="c-k num" data-l="จำนวน">{fmt(r.quantity)}</td><td className="c-k num" data-l="ราคา/หน่วย (ex)">{fmt(r.exVat)}</td><td className="c-k num" data-l="รวม (ก่อน VAT)">{fmt(r.totalPrice)}</td>
                      <td className="c-a num whitespace-nowrap"><span className="block text-[11px] font-normal text-faint md:hidden">ราคา/หน่วยสุทธิ</span>{r.netUnit === null ? "—" : fmt(r.netUnit)}{r.billDiscounted && <span className="text-warn"> †</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {more}
            <p className="mt-2 text-xs text-faint">
              ราคา/หน่วยสุทธิ = ยอดก่อน VAT หลังหักส่วนลดทุกชั้น ÷ จำนวน · ใบเช็คราคา = ราคาที่กรอก
              {anyBillDisc && <> · <span className="text-warn">†</span> บิลที่มีส่วนลดท้ายบิล — เกลี่ยส่วนลดนั้นลงแต่ละรายการตามสัดส่วนยอดเงินแล้ว (คอลัมน์ &quot;รวม&quot; ยังไม่หักส่วนลดท้ายบิล)</>}
            </p>
          </>
        )}
      </Card>
    </div>
  );
}

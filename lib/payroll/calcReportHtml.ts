import { calcCellText, calcReportTitle, type CalcReport } from "./calcReport";
import { showToast } from "../shared/toast";
import { mountDocViewer, viewerHead } from "../shared/docViewer";

/**
 * lib/payroll/calcReportHtml — รายงานการคำนวณเงินเดือนรายงวด เป็นเอกสาร (D196)
 * หน้าต่างเอกสารตัวเดียวกับสลิป/ขาย/บาร์ (`lib/shared/docViewer.ts`): พิมพ์ · คัดลอกเป็นภาพ · แชร์
 *
 * 🚨 ดำบนขาวเสมอ ห้ามใช้ token ธีมของแอป (บทเรียน D43 — โหมดมืดแล้วพิมพ์ได้กระดาษพื้นดำ)
 * ★ กระดาษ A4 แนวนอน — คอลัมน์เยอะ (ตามการตั้งค่าของบริษัท) · ตัวเล็กลงเมื่อคอลัมน์เกิน 16
 */

export type CalcDocMeta = {
  companyName: string;
  /** งวดที่จัดรูปตามรูปแบบเอกสาร (D161) */
  periodLabel: string;
  /** "ร่าง" / "ลงบัญชีบางส่วน" / "ลงบัญชีครบ" */
  statusLabel: string;
};

const CSS = (small: boolean) => `
  @import url('https://fonts.googleapis.com/css2?family=Sarabun:wght@400;700&display=swap');
  * { box-sizing: border-box; }
  body { font-family: "Sarabun","TH Sarabun New",sans-serif; margin: 0; color: #000; background: #fff; font-size: ${small ? 10 : 12}px; }
  .rep { padding: 6mm; }
  h1 { font-size: 16px; margin: 0; }
  .muted { color: #444; font-size: ${small ? 9 : 11}px; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 4px; margin-bottom: 6px; }
  .cap { margin: 0 0 6px; padding-left: 14px; }
  .cap li { color: #333; font-size: ${small ? 9 : 11}px; }
  .cap li.warn { color: #000; font-weight: 700; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #999; padding: 2px 4px; vertical-align: top; }
  th { background: #f1f5f9; text-align: center; font-weight: 700; max-width: 30mm; overflow-wrap: anywhere; }
  th .f { display: block; font-weight: 400; color: #444; font-size: ${small ? 8 : 9.5}px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td .m { display: block; font-size: ${small ? 8 : 9}px; color: #444; }
  tr.tot td { font-weight: 700; border-top: 2px solid #000; }
  @page { size: A4 landscape; margin: 6mm; }
`;

/**
 * แผ่นบนจอกว้างเท่า A4 แนวนอน — หัวคอลัมน์ (มีบรรทัดสูตรยาว) ตัดบรรทัดเอง ตารางจึงพอดีกระดาษ
 * 🪤 เทสเบราว์เซอร์ D196: เดิม `width: max-content` → บรรทัดสูตรไม่ตัด แผ่นกว้าง 2,463px (A4 แนวนอน ≈ 1,120px)
 * ★ ถ้าคอลัมน์เยอะจนบีบไม่ลงจริง ๆ ตารางล้นออกขวาได้ (ภาพที่คัดลอกยังครบ) แต่ปกติตัดบรรทัดพอ
 */
const SHEET_CSS = `@media screen {
  .dv-sheet { width: 297mm; padding: 0; }
}`;

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

export function calcReportDocument(report: CalcReport, meta: CalcDocMeta): string {
  const title = calcReportTitle(meta.periodLabel);
  const small = report.columns.length > 16;
  const head = report.columns
    .map((c) => `<th>${esc(c.label)}${c.formula ? `<span class="f">${esc(c.formula)}</span>` : ""}</th>`)
    .join("");
  const body = report.rows
    .map((r) => {
      const tds = report.columns.map((c, i) => {
        const mark = r.marks[c.key] ? `<span class="m">${esc(r.marks[c.key])}</span>` : "";
        const notes = i === 0 && r.notes.length ? `<span class="m">${esc(r.notes.join(" · "))}</span>` : "";
        return `<td class="${c.numeric ? "num" : ""}">${esc(calcCellText(c, r.cells[c.key]))}${mark}${notes}</td>`;
      });
      return `<tr>${tds.join("")}</tr>`;
    })
    .join("");
  const tot = report.columns
    .map((c, i) => `<td class="${c.numeric ? "num" : ""}">${i === 0 ? "รวม" : c.money ? esc(calcCellText(c, report.totals[c.key] ?? 0)) : ""}</td>`)
    .join("");

  return (
    `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>` +
    `<style>${CSS(small)}</style>${viewerHead(SHEET_CSS, "width=1180")}</head><body>` +
    `<div class="rep" data-doc-title="${esc(title)}" data-doc-no="${esc(meta.periodLabel)}">` +
    `<div class="head"><div><h1>${esc(meta.companyName)}</h1><div class="muted">${esc(title)}</div></div>` +
    `<div class="muted">สถานะงวด: ${esc(meta.statusLabel)} · ${report.rows.length} คน</div></div>` +
    `<ul class="cap">${report.captions.map((c) => `<li class="${c.tone}">${esc(c.text)}</li>`).join("")}</ul>` +
    `<table><thead><tr>${head}</tr></thead><tbody>${body}<tr class="tot">${tot}</tr></tbody></table>` +
    `</div></body></html>`
  );
}

/**
 * เปิดหน้าต่างรายงาน — 🪤 ต้องเรียกตรงจากการกดปุ่ม (ห้าม await ก่อน `window.open` ไม่งั้นโดนบล็อก popup)
 */
export function printCalcReport(report: CalcReport, meta: CalcDocMeta): void {
  const w = window.open("", "_blank", "width=1200,height=900");
  if (!w) {
    showToast({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างรายงาน — โปรดอนุญาต popup แล้วลองใหม่" });
    return;
  }
  w.document.open();
  w.document.write(calcReportDocument(report, meta));
  w.document.close();
  let mounted = false;
  const ready = () => {
    if (mounted) return;
    mounted = true;
    mountDocViewer(w, () => { w.focus(); w.print(); }, { pageSelector: ".rep" });
    w.focus();
  };
  setTimeout(() => {
    const fonts = (w.document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.ready) fonts.ready.then(ready).catch(ready);
    else ready();
  }, 300);
}

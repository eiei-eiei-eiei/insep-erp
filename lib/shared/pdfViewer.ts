/**
 * pdfViewer — "หน้าต่างเอกสาร" สำหรับไฟล์ PDF ตัวจริง (50ทวิ · ภส. · D219 เฟส 3)
 *
 * พี่น้องของ `docViewer.ts` (เอกสาร HTML) — แถบมืดด้านบน ป้ายเหนือแต่ละไฟล์ ปุ่มชื่อเดียวกัน
 * ต่างกันตรงที่เอกสารพวกนี้เป็น PDF ที่ pdf-lib เติมลงแบบฟอร์มราชการ (พิกัดเป๊ะ) — จึง:
 *
 * 🚨 ดาวน์โหลด · แชร์ · พิมพ์ = **ไบต์ PDF ตัวจริง** ที่ส่งเข้ามา ห้ามแตะ/ห้ามสร้างใหม่จากภาพ
 *    (กติกาเหล็ก #3) · พิมพ์หลายไฟล์รวมเป็นไฟล์เดียวด้วย `copyPages` (คัดลอกหน้าเดิม ไม่วาดใหม่)
 * 🚨 ภาพบนจอวาดด้วย pdf.js ไว้ "ดูก่อน" อย่างเดียว — มือถือฝัง PDF ในหน้าเว็บไม่ได้ (iOS เห็นหน้าแรกหน้าเดียว ·
 *    Android ไม่ขึ้นเลย) จึงต้องวาดเอง · พรีวิวพังไม่กระทบปุ่มใด ๆ
 * 🪤 pdf.js "ย้าย" ArrayBuffer ที่ส่งให้ไปไว้ใน worker (ต้นฉบับกลายเป็น 0 ไบต์) → ส่ง `.slice()` เสมอ
 *    ไม่งั้นกดดาวน์โหลดหลังพรีวิวเสร็จได้ไฟล์เปล่า
 * 🪤 ฟอนต์: pdf.js ปกติลงฟอนต์เป็น FontFace ใน document ของแอป แต่ canvas อยู่ใน document ของหน้าต่างเอกสาร
 *    → หาชื่อฟอนต์ไม่เจอ ตัวไทยเพี้ยน · ใช้ `disableFontFace` ให้วาดตัวอักษรเป็นเส้นแทน
 * 🪤 `w` ต้องเปิดตรงจากการกดปุ่ม (ก่อน await) — caller เปิดเอง เหมือน `showDocWindow`
 */
import { viewerHead } from "./docViewer";
import {
  PDF_PREVIEW_FAILED_TEXT,
  PDF_PREVIEW_NOTE,
  PDF_PRINT_HINT,
  pdfDownloadAllLabel,
  pdfPrintAllLabel,
  pdfShareAllLabel,
  pdfShareDisabledReason,
  pdfSheetWidthMm,
  type PdfFile,
  type PdfShareSupport,
} from "./pdfDoc";

type PopupWin = Window & { File: typeof File; Blob: typeof Blob; URL: typeof URL };

const PDF_MIME = "application/pdf";

/** แผ่นบนจอกว้างตามหน้า PDF (ตั้ง inline ต่อแผ่น) แต่ไม่เกินจอ · ทั้งก้อนอยู่ใน @media screen */
const PDF_SHEET_CSS = `@media screen {
  body { margin: 0; font-family: 'Kanit', 'Sarabun', sans-serif; }
  .dv-sheet, .dv-page { max-width: calc(100% - 16px); }
  .dv-sheet canvas { display: block; width: 100%; height: auto; }
  .dv-note { width: min(210mm, calc(100% - 16px)); margin: 12px auto 0; font: 13px 'Kanit', sans-serif; color: #475569; }
  .dv-wait { padding: 48px 16px; text-align: center; font: 14px 'Kanit', sans-serif; color: #64748b; }
}
@media print {
  body > * { display: none !important; }
  body::after { content: ${JSON.stringify(PDF_PRINT_HINT)}; font: 16px sans-serif; }
}`;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** หน้าต่างระหว่างรอสร้างไฟล์ — เปิดทันทีตอนกด (กัน popup blocker) แล้วค่อยเขียนของจริงทับ */
export function showPdfWaiting(w: Window, text = "กำลังสร้างเอกสาร…"): void {
  w.document.open();
  w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(text)}</title>${viewerHead(PDF_SHEET_CSS)}</head><body><div class="dv-wait">${esc(text)}</div></body></html>`);
  w.document.close();
}

function detectShare(w: PopupWin): PdfShareSupport {
  const nav = w.navigator;
  if (typeof nav.share !== "function") return "no-api";
  try {
    const probe = new w.File([new Uint8Array([0])], "x.pdf", { type: PDF_MIME });
    if (typeof nav.canShare === "function" && !nav.canShare({ files: [probe] })) return "no-files";
  } catch {
    return "no-files";
  }
  return "ok";
}

function el<K extends keyof HTMLElementTagNameMap>(d: Document, tag: K, attrs: Record<string, string> = {}, text = "") {
  const e = d.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
}

/**
 * เปิดไฟล์ PDF ชุดหนึ่งในหน้าต่างเอกสาร — แถบบน: พิมพ์ · ดาวน์โหลด · แชร์ (ทั้งชุด) ·
 * เหนือแต่ละไฟล์: ดาวน์โหลด · แชร์ · พิมพ์ (ไฟล์นั้น) · ใต้ป้าย = ภาพตัวอย่างทุกหน้า
 */
export function showPdfWindow(win: Window, title: string, files: PdfFile[]): void {
  const w = win as PopupWin;
  w.document.open();
  w.document.write(
    `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>${viewerHead(PDF_SHEET_CSS)}</head><body></body></html>`,
  );
  w.document.close();
  const d = w.document;

  // ── แถบบนสุด ────────────────────────────────────────────
  const many = files.length > 1;
  const bar = el(d, "div", { class: "dv-bar no-print" });
  const btnPrint = el(d, "button", { class: "dv-btn primary", type: "button" }, pdfPrintAllLabel(files.length));
  const btnDl = el(d, "button", { class: "dv-btn", type: "button", "data-act": "download-all" }, pdfDownloadAllLabel(files.length));
  const btnShare = el(d, "button", { class: "dv-btn", type: "button" }, pdfShareAllLabel(files.length));
  const why = el(d, "span", { class: "dv-hint dv-why" });
  const status = el(d, "div", { class: "dv-status", role: "status", "aria-live": "polite" });
  bar.append(btnPrint, btnDl, btnShare, why, status);
  d.body.append(bar, el(d, "p", { class: "dv-note no-print" }, PDF_PREVIEW_NOTE));

  const say = (text: string, tone: "" | "ok" | "warn" | "err" = "") => {
    status.textContent = text;
    status.className = `dv-status ${tone}`;
  };

  const support = detectShare(w);
  const shareWhy = pdfShareDisabledReason(support);
  btnShare.disabled = shareWhy !== "";
  btnShare.title = shareWhy;
  why.textContent = shareWhy; // มือถือไม่มีเมาส์ชี้ค้าง — เหตุผลต้องเป็นตัวหนังสือบนจอ (D83)

  // ── ไฟล์ละส่วน: ป้าย + ปุ่ม + ที่วางภาพตัวอย่าง ──────────────
  const slots = files.map((f) => {
    const head = el(d, "div", { class: "dv-page no-print" });
    const lab = el(d, "label", {}, f.label);
    const dl = el(d, "button", { class: "dv-btn", type: "button", "data-act": "download" }, "ดาวน์โหลด");
    const sh = el(d, "button", { class: "dv-btn", type: "button", "data-act": "share" }, "แชร์");
    const pr = el(d, "button", { class: "dv-btn", type: "button", "data-act": "print" }, "พิมพ์");
    sh.disabled = shareWhy !== "";
    sh.title = shareWhy;
    head.append(lab, dl, sh);
    if (many) head.append(pr); // ไฟล์เดียว = ปุ่มพิมพ์บนแถบทำสิ่งเดียวกันอยู่แล้ว
    const holder = el(d, "div", { class: "dv-pages" });
    holder.append(el(d, "div", { class: "dv-sheet dv-wait" }, "กำลังวาดตัวอย่าง…"));
    d.body.append(head, holder);
    dl.addEventListener("click", () => download(f));
    sh.addEventListener("click", () => void share([f]));
    pr.addEventListener("click", () => void print([f]));
    return { head, holder };
  });

  btnDl.addEventListener("click", () => void downloadAll());
  btnShare.addEventListener("click", () => void share(files));
  btnPrint.addEventListener("click", () => void print(files));

  // ── ดาวน์โหลด (ไบต์ตัวจริง) ──────────────────────────────
  function blobOf(f: PdfFile): Blob {
    return new w.Blob([f.bytes as BlobPart], { type: PDF_MIME });
  }
  function download(f: PdfFile) {
    const url = w.URL.createObjectURL(blobOf(f));
    const a = el(d, "a", { href: url, download: f.fileName });
    d.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => w.URL.revokeObjectURL(url), 10_000);
    say(`ดาวน์โหลด "${f.fileName}" แล้ว`, "ok");
  }
  async function downloadAll() {
    // เว้นจังหวะทีละไฟล์ — กดรัวพร้อมกันแล้วเบราว์เซอร์บางตัวเก็บแค่ไฟล์แรก (ทางเดิมของ ภส.)
    for (let i = 0; i < files.length; i++) {
      download(files[i]);
      if (i < files.length - 1) await new Promise((r) => w.setTimeout(r, 400));
    }
    if (many) say(`ดาวน์โหลดแล้ว ${files.length} ไฟล์ (ถ้าเบราว์เซอร์ถามว่าอนุญาตให้ดาวน์โหลดหลายไฟล์ ให้กดอนุญาต)`, "ok");
  }

  // ── แชร์ ────────────────────────────────────────────────
  async function share(list: PdfFile[]) {
    const fs = list.map((f) => new w.File([f.bytes as BlobPart], f.fileName, { type: PDF_MIME }));
    if (typeof w.navigator.canShare === "function" && !w.navigator.canShare({ files: fs })) {
      say("เบราว์เซอร์นี้แชร์ไฟล์ชุดนี้ไม่ได้ — ใช้ปุ่มดาวน์โหลดแทน", "warn");
      return;
    }
    try {
      await w.navigator.share({ files: fs });
      say(`ส่งเข้าเมนูแชร์แล้ว ${fs.length} ไฟล์`, "ok");
    } catch (e) {
      if ((e as DOMException)?.name === "AbortError") return;
      say("แชร์ไม่สำเร็จ — ลองกดอีกครั้ง หรือใช้ปุ่มดาวน์โหลดแทน", "warn");
    }
  }

  // ── พิมพ์ (ไบต์ตัวจริง) ──────────────────────────────────
  // จอคอม: พิมพ์จาก iframe ที่เปิดไฟล์ PDF ในหน้าต่างนี้ (กล่องพิมพ์ขึ้นเลย)
  // มือถือ/แท็บเล็ต: iframe พิมพ์ PDF ไม่ได้ → เปิดตัวไฟล์ให้ แล้วพิมพ์จากเมนูของตัวเปิด PDF
  let frame: HTMLIFrameElement | null = null;
  async function print(list: PdfFile[]) {
    const desktop = w.matchMedia?.("(pointer: fine)").matches ?? false;
    // 🪤 มือถือ: เปิดแท็บก่อน await (รวมไฟล์) — เปิดหลังรอ = หมดจังหวะที่ผู้ใช้กด เบราว์เซอร์บล็อก
    const tab = desktop ? null : w.open("", "_blank");
    let bytes = list[0].bytes;
    if (list.length > 1) {
      say("กำลังรวมไฟล์สำหรับพิมพ์…");
      const { PDFDocument } = await import("pdf-lib");
      const merged = await PDFDocument.create();
      for (const f of list) {
        const src = await PDFDocument.load(f.bytes);
        for (const p of await merged.copyPages(src, src.getPageIndices())) merged.addPage(p);
      }
      bytes = await merged.save();
    }
    const url = w.URL.createObjectURL(new w.Blob([bytes as BlobPart], { type: PDF_MIME }));
    if (!desktop) {
      if (tab) tab.location.href = url;
      else w.location.href = url;
      say("เปิดไฟล์ PDF แล้ว — กดพิมพ์จากเมนูแชร์/เมนูของตัวเปิดไฟล์", "ok");
      return;
    }
    frame?.remove();
    frame = el(d, "iframe", { class: "no-print", title: "พิมพ์", style: "position:fixed;right:0;bottom:0;width:0;height:0;border:0" });
    frame.addEventListener("load", () => {
      try {
        frame!.contentWindow!.focus();
        frame!.contentWindow!.print();
        say("");
      } catch {
        w.open(url, "_blank");
        say("เปิดไฟล์ PDF ในแท็บใหม่แล้ว — กดพิมพ์จากตัวเปิดไฟล์", "warn");
      }
    });
    frame.src = url;
    d.body.appendChild(frame);
    say("กำลังเปิดหน้าพิมพ์…");
  }

  // ── ภาพตัวอย่าง (pdf.js) ─────────────────────────────────
  void (async () => {
    try {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
      for (let i = 0; i < files.length; i++) {
        if (w.closed) return;
        const { holder } = slots[i];
        // 🪤 .slice() — pdf.js ย้าย buffer ไป worker · ไม่ copy = ไบต์ที่จะดาวน์โหลดหายเหลือ 0
        const doc = await pdfjs.getDocument({ data: files[i].bytes.slice(), disableFontFace: true }).promise;
        holder.replaceChildren();
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          // ภาพกว้าง ~1,400 px — ตัวหนังสือในช่องฟอร์มยังอ่านออกเมื่อซูมบนมือถือ
          const vp = page.getViewport({ scale: Math.min(3, Math.max(1.5, 1400 / base.width)) });
          const sheet = el(d, "div", { class: "dv-sheet" });
          sheet.style.width = `${pdfSheetWidthMm(base.width)}mm`;
          const canvas = el(d, "canvas");
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);
          sheet.appendChild(canvas);
          holder.appendChild(sheet);
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
          // ป้ายกว้างเท่าแผ่นแรกของไฟล์ (หน้าตาเดียวกับหน้าต่างเอกสาร HTML)
          if (n === 1) slots[i].head.style.width = `${pdfSheetWidthMm(base.width)}mm`;
        }
        await doc.destroy();
      }
    } catch {
      for (const { holder } of slots) {
        if (holder.querySelector("canvas")) continue;
        holder.replaceChildren(el(d, "div", { class: "dv-sheet dv-wait" }, PDF_PREVIEW_FAILED_TEXT));
      }
      say(PDF_PREVIEW_FAILED_TEXT, "warn");
    }
  })();
  w.focus();
}

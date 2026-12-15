/**
 * docViewer — แถบปุ่มในหน้าต่างเอกสาร: พิมพ์ · ดาวน์โหลด PDF · คัดลอกเป็นภาพ · แชร์ (D105 · บาร์ D106 · PDF D219)
 *
 * ใช้ร่วมทั้งแอป: เอกสารขาย A4 (`app/(app)/sales/_components/print.ts`) · บิลบาร์ 58/80 มม. (`lib/bar/print80.ts`)
 *   · สลิป/รายงานคำนวณเงินเดือน · ภพ.30/ภงด.3/53 (`lib/accounting/reportHtml.ts`) · ภงด.1/1ก/สปส.1-10 (D219)
 * 🚨 ห้ามก๊อปไฟล์นี้ไปอีกชุด — ต่างกันแค่ "หน้ากระดาษคืออะไร" (`pageSelector`) กับ CSS ของแผ่น (`viewerHead`)
 *
 * เดิมหน้าต่างเอกสารเปิดหน้าพิมพ์ให้ทันที — ตอนนี้แสดงเอกสารพร้อมแถบปุ่มให้เลือกเอง
 * (คนที่จะส่ง LINE อย่างเดียวไม่ต้องกดปิดหน้าพิมพ์ทุกครั้ง)
 *
 * 🚨 ภาพถ่ายจาก DOM ชุดเดียวกับที่พิมพ์ — ห้ามมีเอกสารเวอร์ชันภาพแยก
 * 🚨 แถบปุ่มทุกชิ้นมีคลาส `no-print` — ห้ามติดไปบนกระดาษ
 *
 * 🪤 โค้ดนี้รันอยู่ใน "หน้าต่างแอป" แต่จับ DOM ของ "หน้าต่างเอกสาร" (popup) — ทุก API ที่ผูกกับ
 *    การกดปุ่ม/โฟกัส (clipboard · share · File · URL) ต้องเรียกผ่าน `w` ของหน้าต่างเอกสาร
 *    ใช้ของหน้าต่างแอป = "Document is not focused" / ไม่นับว่าผู้ใช้กดเอง
 * 🪤 แชร์ต้องกดแล้วเรียก share ทันที (มือถือหมดสิทธิ์ถ้ารอนาน) → แปลงภาพเตรียมไว้ตั้งแต่เปิดหน้าต่าง
 *    ไม่ใช่แปลงตอนกด
 * 🪤 เมนูแชร์ของมือถือเอารูปออกทีหลังไม่ได้ → เลือกรูปด้วยช่องติ๊กในหน้านี้ก่อนกดแชร์
 */
import {
  docImageFileName,
  docPageLabel,
  docPdfFileName,
  pdfButtonLabel,
  pdfDisabledReason,
  pdfPageSizePt,
  PDF_DONE_NOTE,
  shareAllLabel,
  shareDisabledReason,
  IMAGE_FAILED_TEXT,
  type ImageState,
  type ShareSupport,
} from "./docImage";
import { lendPopupFrames } from "./popupFrames";

/**
 * CSS ของหน้าต่างเอกสาร — กระดาษที่พิมพ์ยังเป็น CSS เดิมของแต่ละโมดูลทุกอย่าง
 * `sheetCss` = หน้าตาของ "แผ่น" บนจอ (ขนาดกระดาษ/ขอบ) ของโมดูลนั้น · ต้องอยู่ใน `@media screen` เอง
 * `viewport` = meta viewport ของหน้าต่างเอกสาร (A4 ใช้ width=860 ให้มือถือย่อทั้งแผ่นพอดีจอ)
 * สีเป็น hex โดยตั้งใจ — หน้าต่างเอกสารอยู่นอกแอป ไม่มี token/ธีม (เอกสารต้องดำบนขาวเสมอ)
 */
export function viewerHead(sheetCss: string, viewport = "width=device-width, initial-scale=1"): string {
  return `<meta name="viewport" content="${viewport}">
<style>
@media screen {
  body { background: #e2e8f0 !important; }
  .dv-sheet { box-sizing: border-box; margin: 0 auto 32px; background: #fff; box-shadow: 0 1px 4px rgba(15,23,42,.25); }
}
${sheetCss}
@media print {
  .no-print { display: none !important; }
  .dv-sheet { width: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; }
}
.dv-bar { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 16px; background: #0f172a; color: #f8fafc; font: 15px 'Kanit', sans-serif; }
.dv-page { width: var(--dv-w, 210mm); min-width: min(100%, 340px); box-sizing: border-box; padding: 0 8px; margin: 20px auto 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font: 14px 'Kanit', sans-serif; color: #0f172a; }
.dv-page label { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; cursor: pointer; font-weight: 500; }
.dv-page input { width: 20px; height: 20px; }
.dv-btn { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #94a3b8; background: #fff; color: #0f172a; cursor: pointer; }
.dv-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.dv-bar .dv-btn { border-color: #475569; }
.dv-btn:disabled { opacity: .45; cursor: not-allowed; }
.dv-status { flex-basis: 100%; font-size: 14px; min-height: 1.2em; }
.dv-status.ok { color: #86efac; } .dv-status.warn { color: #fde047; } .dv-status.err { color: #fca5a5; }
.dv-hint { font-size: 13px; color: #cbd5e1; }
</style>`;
}

export type ViewerOptions = {
  /** ตัวเลือก "หน้ากระดาษ" 1 หน้า = 1 ภาพ · ป้าย/เลขที่อ่านจาก data-doc-title / data-doc-copy / data-doc-no */
  pageSelector: string;
  /** ความละเอียดภาพ — กระดาษแคบ (บิล 80 มม.) ใช้สูงกว่าให้ตัวหนังสือคมเมื่อซูม */
  pixelRatio?: number;
};

type Page = {
  sheet: HTMLElement;
  label: string;
  fileName: string;
  check: HTMLInputElement;
  blob: Promise<Blob>;
  resolve: (b: Blob) => void;
  reject: (e: unknown) => void;
};

// popup ใช้ global ของตัวเอง (ClipboardItem/File/URL) — ประกาศแบบหลวม เพราะ lib.dom ไม่รู้จักหน้าต่างอื่น
type PopupWin = Window & {
  ClipboardItem?: typeof ClipboardItem;
  File: typeof File;
  Blob: typeof Blob;
  URL: typeof URL;
};

function el<K extends keyof HTMLElementTagNameMap>(d: Document, tag: K, attrs: Record<string, string> = {}, text = "") {
  const e = d.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
}

function detectShare(w: PopupWin): ShareSupport {
  const nav = w.navigator;
  if (typeof nav.share !== "function") return "no-api";
  try {
    const probe = new w.File([new Uint8Array([0])], "x.png", { type: "image/png" });
    if (typeof nav.canShare === "function" && !nav.canShare({ files: [probe] })) return "no-files";
  } catch {
    return "no-files";
  }
  return "ok";
}

/** Safari วาดภาพจาก foreignObject ครั้งแรกมักขาดฟอนต์/รูป — ต้องวาดทิ้งหนึ่งรอบก่อน */
function isSafari(w: Window): boolean {
  const ua = w.navigator.userAgent;
  return /safari/i.test(ua) && !/chrome|chromium|crios|android/i.test(ua);
}

/**
 * เขียนเอกสารลงหน้าต่างที่เปิดไว้แล้ว → รอฟอนต์ → ติดแถบปุ่ม (พิมพ์ · คัดลอกเป็นภาพ · แชร์)
 *
 * ★ ทางเข้าหลักของ "หน้าต่างเอกสาร" (D219) — เอกสารใหม่ทุกชิ้นเปิดผ่านตัวนี้
 *   ไม่เขียน `document.write` + `w.print()` เองอีก (เคยมี 3 แบบในแอป: เด้งกล่องพิมพ์เอง ·
 *   ปุ่มพิมพ์ฝังในหน้า · แถบปุ่ม → ภงด.53 บนมือถือไม่มีทางดาวน์โหลด/แชร์)
 * 🪤 `w` ต้องเปิดตรงจากการกดปุ่ม (ก่อน await) ไม่งั้นเบราว์เซอร์บล็อก popup — caller เปิดเอง
 * 🚨 ไม่เปิดกล่องพิมพ์เอง — ผู้ใช้เลือกเองจากแถบ (คนที่จะแชร์ไม่ต้องกดปิดหน้าพิมพ์ทุกครั้ง · D105)
 */
export function showDocWindow(w: Window, html: string, opts: ViewerOptions): void {
  w.document.open();
  w.document.write(html);
  w.document.close();
  // รอฟอนต์โหลดก่อนติดแถบ — ก่อนหน้านั้นภาพที่แปลงจะขาดฟอนต์
  let mounted = false;
  const ready = () => {
    if (mounted) return;
    mounted = true;
    mountDocViewer(
      w,
      () => {
        w.focus();
        w.print();
      },
      opts,
    );
    w.focus();
  };
  setTimeout(() => {
    const fonts = (w.document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.ready) fonts.ready.then(ready).catch(ready);
    else ready();
  }, 300);
}

/**
 * ติดตั้งแถบปุ่มลงหน้าต่างเอกสาร — เรียกหลังเขียน HTML + ฟอนต์โหลดเสร็จ
 * `print` = ฟังก์ชันพิมพ์ (คำนวณย่อหน้าให้พอดี A4 ก่อน) ของ print.ts
 */
export function mountDocViewer(win: Window, print: () => void, opts: ViewerOptions) {
  const w = win as PopupWin;
  const d = w.document;
  const containers = Array.from(d.querySelectorAll<HTMLElement>(opts.pageSelector));
  const single = containers.length === 1;

  // ── แถบบนสุด ────────────────────────────────────────────
  const bar = el(d, "div", { class: "dv-bar no-print" });
  const btnPrint = el(d, "button", { class: "dv-btn primary", type: "button" }, "พิมพ์");
  // D219 เฟส 2 — PDF ประกอบจากภาพชุดเดียวกับคัดลอก/แชร์ · ใช้ได้ทุกเครื่อง (มือถือที่แชร์ไม่ได้ก็ยังได้ไฟล์)
  const btnPdf = el(d, "button", { class: "dv-btn", type: "button", "data-act": "pdf" });
  const btnShare = el(d, "button", { class: "dv-btn", type: "button" });
  const hint = el(d, "span", { class: "dv-hint" }, single ? "" : "คัดลอกเป็นภาพได้ทีละหน้าที่ปุ่มเหนือแต่ละหน้า");
  // มือถือไม่มีการชี้เมาส์ค้าง → title มองไม่เห็น · เหตุผลที่ปุ่มแชร์เทาต้องเป็นตัวหนังสือบนจอ (D83)
  const why = el(d, "span", { class: "dv-hint dv-why" });
  const status = el(d, "div", { class: "dv-status", role: "status", "aria-live": "polite" });
  bar.append(btnPrint, btnPdf, btnShare, why, hint, status);
  d.body.insertBefore(bar, d.body.firstChild);

  const say = (text: string, tone: "" | "ok" | "warn" | "err" = "") => {
    status.textContent = text;
    status.className = `dv-status ${tone}`;
  };

  const support = detectShare(w);
  let state: ImageState = "loading";
  let pdfBusy = false;
  const pages: Page[] = [];

  const refresh = () => {
    const selected = pages.filter((p) => p.check.checked).length;
    btnShare.textContent = shareAllLabel(selected, pages.length);
    const reason = shareDisabledReason(support, selected, state);
    btnShare.disabled = reason !== "";
    btnShare.title = reason;
    btnPdf.textContent = pdfButtonLabel(selected, pages.length);
    const pdfWhy = pdfDisabledReason(selected, state);
    btnPdf.disabled = pdfWhy !== "" || pdfBusy;
    btnPdf.title = pdfWhy;
    // ระหว่างเตรียมภาพ บรรทัดสถานะบอกอยู่แล้ว · ภาพเสียก็บอกในสถานะ — ไม่พูดซ้ำสองที่
    // ไม่ได้เลือกหน้าเลย = ทั้ง PDF และแชร์กดไม่ได้ด้วยเหตุผลเดียวกัน → บอกครั้งเดียว
    why.textContent = state === "ready" ? (selected === 0 ? pdfWhy : reason) : "";
    for (const p of pages) {
      const share = p.sheet.previousElementSibling?.querySelector<HTMLButtonElement>("[data-act=share]");
      const copy = p.sheet.previousElementSibling?.querySelector<HTMLButtonElement>("[data-act=copy]");
      const one = shareDisabledReason(support, 1, state);
      if (share) {
        share.disabled = one !== "";
        share.title = one;
      }
      if (copy) {
        copy.disabled = state === "failed";
        copy.title = state === "failed" ? IMAGE_FAILED_TEXT : "";
      }
    }
  };

  // ── ห่อแต่ละหน้าเป็นแผ่นกระดาษ + แถบของหน้านั้น ───────────
  containers.forEach((c, i) => {
    const sheet = el(d, "div", { class: "dv-sheet" });
    c.parentNode!.insertBefore(sheet, c);
    sheet.appendChild(c);

    const label = docPageLabel(c.dataset.docTitle || "", c.dataset.docCopy || "");
    const head = el(d, "div", { class: "dv-page no-print" });
    const lab = el(d, "label");
    const check = el(d, "input", { type: "checkbox" });
    check.checked = true;
    check.addEventListener("change", refresh);
    // หน้าเดียว = ไม่มีอะไรให้เลือก → ไม่มีช่องติ๊ก (ติ๊กออกแล้วแชร์ไม่ได้ = กับดักเปล่า ๆ)
    if (single) lab.append(d.createTextNode(label));
    else lab.append(check, d.createTextNode(`${i + 1}. ${label}`));
    const copy = el(d, "button", { class: "dv-btn", type: "button", "data-act": "copy" }, "คัดลอกเป็นภาพ");
    const share = el(d, "button", { class: "dv-btn", type: "button", "data-act": "share" }, "แชร์หน้านี้");
    head.append(lab, copy, share);
    sheet.parentNode!.insertBefore(head, sheet);

    let resolve!: (b: Blob) => void;
    let reject!: (e: unknown) => void;
    const blob = new Promise<Blob>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    blob.catch(() => {}); // กัน unhandled rejection — ความผิดพลาดแสดงผ่าน state
    const page: Page = { sheet, label, fileName: docImageFileName(label, c.dataset.docNo, i), check, blob, resolve, reject };
    pages.push(page);

    copy.addEventListener("click", () => void copyPage(page));
    share.addEventListener("click", () => void sharePages([page]));
  });

  btnPrint.addEventListener("click", print);
  btnShare.addEventListener("click", () => void sharePages(pages.filter((p) => p.check.checked)));
  btnPdf.addEventListener("click", () => void downloadPdf(pages.filter((p) => p.check.checked)));
  refresh();

  // ── คัดลอก ──────────────────────────────────────────────
  async function copyPage(p: Page) {
    const CI = w.ClipboardItem;
    if (CI && w.navigator.clipboard?.write) {
      try {
        // ส่ง Promise เข้า ClipboardItem ตรง ๆ — Safari ยอมเฉพาะแบบนี้ (ต้องอยู่ในจังหวะที่ผู้ใช้กด)
        await w.navigator.clipboard.write([new CI({ "image/png": p.blob })]);
        say(`คัดลอก "${p.label}" แล้ว — ไปกดวาง (Ctrl+V หรือกดค้างแล้วเลือกวาง) ในแชทได้เลย`, "ok");
        return;
      } catch {
        // ตกไปดาวน์โหลดแทน
      }
    }
    try {
      download(await p.blob, p.fileName);
      say(`เบราว์เซอร์นี้คัดลอกภาพไม่ได้ — ดาวน์โหลด "${p.fileName}" ให้แทนแล้ว`, "warn");
    } catch {
      say(IMAGE_FAILED_TEXT, "err");
    }
  }

  function download(b: Blob, name: string) {
    const url = w.URL.createObjectURL(b);
    const a = el(d, "a", { href: url, download: name });
    d.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => w.URL.revokeObjectURL(url), 10_000);
  }

  // ── ดาวน์โหลด PDF (D219 เฟส 2) ─────────────────────────
  // 🚨 ใช้ภาพที่เตรียมไว้แล้ว ไม่ถ่ายใหม่ — PDF = สิ่งเดียวกับที่คัดลอก/แชร์ (ซึ่งถ่ายจาก DOM ชุดที่พิมพ์)
  // 🪤 โหลด pdf-lib ตอนกดเท่านั้น (ไม่ลากเข้า bundle ของหน้าที่เปิดเอกสาร)
  async function downloadPdf(list: Page[]) {
    if (list.length === 0 || pdfBusy) return;
    pdfBusy = true;
    refresh();
    say("กำลังรวมเป็นไฟล์ PDF…");
    try {
      const blobs = await Promise.all(list.map((p) => p.blob));
      const { PDFDocument } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const ratio = opts.pixelRatio ?? 2;
      for (const b of blobs) {
        const png = await pdf.embedPng(new Uint8Array(await b.arrayBuffer()));
        const [pw, ph] = pdfPageSizePt(png.width, png.height, ratio);
        pdf.addPage([pw, ph]).drawImage(png, { x: 0, y: 0, width: pw, height: ph });
      }
      if (d.title) pdf.setTitle(d.title);
      const bytes = await pdf.save();
      const name = docPdfFileName(d.title, list[0].label, list[0].sheet.firstElementChild?.getAttribute("data-doc-no") ?? undefined);
      download(new w.Blob([bytes as BlobPart], { type: "application/pdf" }), name);
      say(`ดาวน์โหลด "${name}" แล้ว (${list.length} หน้า) — ${PDF_DONE_NOTE}`, "ok");
    } catch {
      say("สร้างไฟล์ PDF ไม่สำเร็จ — ยังกดพิมพ์ → บันทึกเป็น PDF ได้ตามปกติ", "err");
    } finally {
      pdfBusy = false;
      refresh();
    }
  }

  // ── แชร์ ────────────────────────────────────────────────
  async function sharePages(list: Page[]) {
    if (list.length === 0) return;
    // ภาพเตรียมเสร็จแล้ว (ปุ่มเปิดเมื่อ state=ready) → await ตรงนี้คืนค่าทันที ไม่กินเวลาของจังหวะกด
    const blobs = await Promise.all(list.map((p) => p.blob));
    const files = blobs.map((b, i) => new w.File([b], list[i].fileName, { type: "image/png" }));
    // ส่งเฉพาะไฟล์ — ใส่ title/text คู่กันแล้วบางแอปบน Android ทิ้งรูปไปส่งแต่ข้อความ
    if (typeof w.navigator.canShare === "function" && !w.navigator.canShare({ files })) {
      say("เบราว์เซอร์นี้แชร์ภาพชุดนี้ไม่ได้ — ใช้ปุ่มคัดลอกเป็นภาพทีละหน้าแทน", "warn");
      return;
    }
    try {
      await w.navigator.share({ files });
      say(`ส่งเข้าเมนูแชร์แล้ว ${files.length} รูป`, "ok");
    } catch (e) {
      if ((e as DOMException)?.name === "AbortError") return; // ผู้ใช้กดยกเลิกเอง
      say("แชร์ไม่สำเร็จ — ลองกดอีกครั้ง หรือใช้ปุ่มคัดลอกเป็นภาพแทน", "warn");
    }
  }

  // ── แปลงภาพเตรียมไว้ (ทีละหน้า) ─────────────────────────
  // จับเวลาด้วย timer ของหน้าต่างเอกสาร (timer ของแท็บแอปที่ถูกซ่อนถูกหน่วงจนไม่น่าเชื่อถือ)
  const withTimeout = <T,>(p: Promise<T>, ms: number) =>
    new Promise<T>((res, rej) => {
      const t = w.setTimeout(() => rej(new Error("timeout")), ms);
      p.then(
        (v) => {
          w.clearTimeout(t);
          res(v);
        },
        (e) => {
          w.clearTimeout(t);
          rej(e);
        },
      );
    });
  const release = lendPopupFrames(window, w);
  w.addEventListener("pagehide", release);

  void (async () => {
    try {
      const { toBlob, getFontEmbedCSS } = await import("html-to-image");
      const fontEmbedCSS = pages.length ? await getFontEmbedCSS(pages[0].sheet) : "";
      const imgOpts = {
        pixelRatio: opts.pixelRatio ?? 2, // ตัวหนังสือคมเมื่อซูมดูในแชท
        backgroundColor: "#ffffff",
        fontEmbedCSS,
        style: { margin: "0", boxShadow: "none" },
      };
      const warm = isSafari(w);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        say(`กำลังเตรียมภาพ ${i + 1}/${pages.length}…`);
        if (w.closed) return; // ปิดหน้าต่างไปแล้ว — หยุดงาน ไม่กินหน่วยความจำต่อ
        // 🚨 ห้ามค้างเงียบตลอดกาลอีก — เกิน 45 วินาทีต่อหน้า = ถือว่าล้มเหลว แล้วบอกผู้ใช้
        if (warm) await withTimeout(toBlob(p.sheet, imgOpts), 45_000);
        const b = await withTimeout(toBlob(p.sheet, imgOpts), 45_000);
        if (!b) throw new Error("empty image");
        p.resolve(b);
      }
      state = "ready";
      say("");
    } catch {
      state = "failed";
      for (const p of pages) p.reject(new Error("render failed"));
      say(IMAGE_FAILED_TEXT, "err");
    } finally {
      release();
    }
    refresh();
  })();
}

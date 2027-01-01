"use client";

import { useState } from "react";
import { whtDocOf, whtIssueInput, whtIssueResult, type WhtForm, type WhtQueueRow } from "@/lib/accounting/whtIssue";
import type { Wht50Doc } from "@/lib/pdf/wht50";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { downloadBlob, MIME } from "@/lib/shared/download";
import type { PdfFile } from "@/lib/shared/pdfDoc";
import { showPdfWaiting, showPdfWindow } from "@/lib/shared/pdfViewer";
import { showToast } from "@/lib/shared/toast";
import { getWht50ContextAction, issueWhtAction, nextWhtDocNoAction } from "../actions";

/**
 * ออก 50ทวิ หลายใบในครั้งเดียว (มือถือ · D251) — 1 บิล = 1 ใบ เหมือนจอคอม
 * ★ ออกทีละใบตามลำดับ (เลขรันต่อกัน) เจอใบที่ไม่ผ่านแล้วหยุด ไม่ข้ามไปใบถัดไป
 */
export function useWhtIssue({ entityId, onIssued, buildFiles }: { entityId: string; onIssued: () => void; buildFiles: (docs: Wht50Doc[]) => Promise<PdfFile[]> }) {
  const [pending, setPending] = useState(false);
  async function issue(list: { p: WhtQueueRow; f: WhtForm }[], done: () => void) {
    if (pending || list.length === 0) return;
    const w = window.open("", "_blank"); // เปิดก่อน await กัน popup blocker
    if (w) showPdfWaiting(w, "กำลังออก 50ทวิ…");
    setPending(true);
    const issued: string[] = [], ok: { p: WhtQueueRow; f: WhtForm; no: string }[] = [];
    let error: string | null = null, pdfError: string | null = null;
    try {
      for (const { p, f } of list) {
        const no = f.docNo.trim() || (await nextWhtDocNoAction(entityId));
        const r = await issueWhtAction(whtIssueInput(p, f, no, entityId));
        if (!r.ok) { error = r.error ?? "ออกใบไม่สำเร็จ"; break; }
        issued.push(no); ok.push({ p, f, no });
      }
    } catch (e) { error = thrownText(e, NO_REPLY_TEXT); }
    // 🚨 D162 — โหลดรายการใหม่ก่อนสร้าง PDF เสมอ (PDF ล้ม = ใบที่ออกแล้วต้องไม่ค้างในคิว ไม่งั้นกดออกซ้ำ)
    onIssued();
    if (issued.length > 0) emitDataChanged("accounting");
    if (issued.length === 0) w?.close();
    else try {
      const docs = await Promise.all(ok.map(async ({ p, f, no }) => whtDocOf(p, f, no, await getWht50ContextAction(entityId, p.contactName, p.contactId || undefined))));
      const files = await buildFiles(docs);
      if (w) showPdfWindow(w, `50ทวิ ${issued.join(", ")}`, files);
      else for (const x of files) downloadBlob(x.bytes as BlobPart, x.fileName, MIME.pdf);
    } catch (e) { w?.close(); pdfError = thrownText(e); }
    setPending(false);
    showToast(whtIssueResult({ total: list.length, issued, error, pdfError }));
    if (issued.length > 0) done();
  }
  return { pending, issue };
}

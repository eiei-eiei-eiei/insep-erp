"use client";

import { useMemo } from "react";
import { companyHeaderPreviewHtml } from "../../sales/_components/print";
import type { CompanyInfo } from "@/lib/sales/company";
import type { DocLogoPosition, DocLogoSize } from "@/lib/sales/docLogo";
import { BAR_LOGO_MAX_H_MM, barLogoMaxWmm } from "@/lib/bar/print80";

/**
 * พรีวิวโลโก้ 3 จุด (D208) — แถบเมนู · หัวเอกสารขาย · บิลบาร์ ด้วยกรอบขนาดเดียวกับของจริง
 * ★ หัวเอกสารเรียก `companyHeaderPreviewHtml` ตัวเดียวกับตอนพิมพ์ (ห้ามวาดจำลอง — D96)
 * ★ บิลบาร์ใช้เพดาน + ฟิลเตอร์ขาวดำชุดเดียวกับ print80 (BAR_LOGO_MAX_H_MM / barLogoMaxWmm) — กระดาษจริงยังต้องพิมพ์ดูด้วยตา
 * ★ พื้นกระดาษขาวตายตัว (ไม่ตามธีม) — เป็นกระดาษ ไม่ใช่หน้าจอแอป
 */
export function LogoPreviews({
  url,
  company,
  position,
  size,
  showDoc,
  showBar,
}: {
  url: string;
  company: CompanyInfo;
  position: DocLogoPosition;
  size: DocLogoSize;
  showDoc: boolean;
  showBar: boolean;
}) {
  const ok = /^https?:\/\//i.test(url);
  const doc = useMemo(
    () => (showDoc ? companyHeaderPreviewHtml(ok ? { ...company, logoUrl: url, logoPosition: position, logoSize: size } : company) : ""),
    [showDoc, ok, company, url, position, size],
  );
  const initial = company.name.trim().slice(0, 1) || "?";

  return (
    <div className="mt-4 space-y-4">
      <div>
        <span className="mb-1 block text-xs font-medium tracking-wide text-muted">ตัวอย่างบนแถบเมนู</span>
        <div className="flex max-w-sm items-center gap-2 rounded border border-line bg-nav px-3 py-2.5 text-ink">
          {ok ? (
            // eslint-disable-next-line @next/next/no-img-element -- ลิงก์ภายนอก (ขนาดเดียวกับ nav.tsx)
            <img src={url} alt="" className="h-6 w-auto max-w-[6rem] shrink-0 rounded object-contain" />
          ) : (
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-brand text-[10px] font-bold text-on-brand">{initial}</span>
          )}
          <span className="truncate text-[15px] font-bold tracking-tight">{company.name || "ชื่อกิจการ"}</span>
        </div>
      </div>

      {showDoc && (
        <div>
          <span className="mb-1 block text-xs font-medium tracking-wide text-muted">ตัวอย่างหัวเอกสารขาย (ขนาดจริงบนกระดาษ A4)</span>
          <div className="overflow-x-auto rounded border border-line" style={{ background: "#fff" }}>
            {/* กว้างเท่าพื้นที่พิมพ์ A4 จริง (210 − ขอบ 10×2) — กรอบโลโก้เป็น มม. ⇒ แคบกว่านี้ชื่อบริษัทถูกบีบเกินจริง */}
            <div className="min-w-[190mm]" dangerouslySetInnerHTML={{ __html: doc }} />
          </div>
        </div>
      )}

      {showBar && (
        <div>
          <span className="mb-1 block text-xs font-medium tracking-wide text-muted">
            ตัวอย่างบนบิลบาร์ 80 มม. (ใช้เมื่อผังบิลไม่ได้ใส่โลโก้ของบาร์เอง และเปิดบล็อกโลโก้ไว้)
          </span>
          <div className="w-[80mm] max-w-full rounded border border-line px-[4mm] py-[3mm] text-center" style={{ background: "#fff", color: "#000" }}>
            {ok ? (
              // eslint-disable-next-line @next/next/no-img-element -- ลิงก์ภายนอก
              <img
                src={url}
                alt=""
                className="mx-auto block h-auto w-auto object-contain"
                style={{ maxWidth: `${barLogoMaxWmm(80)}mm`, maxHeight: `${BAR_LOGO_MAX_H_MM}mm`, filter: "grayscale(1) contrast(2)" }}
              />
            ) : (
              <span className="block text-xs" style={{ color: "#666" }}>(ไม่มีโลโก้)</span>
            )}
            <span className="mt-1 block text-sm font-bold">{company.name || "ชื่อร้าน"}</span>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { useRef } from "react";
import { uploadLogoAction } from "../actions";
import { Button } from "@/lib/shared/page";
import { Help, TextInput, useSaver } from "@/lib/shared/ui";
import { LOGO_MAX_BYTES, LOGO_RULE_TEXT, logoUrlError, logoUrlHint, type LogoPurpose } from "@/lib/shared/logo";

/**
 * ช่องโลโก้ (D205) — ปุ่มอัปโหลดรูป + พรีวิว + ช่องวางลิงก์ (ยังวางลิงก์เองได้)
 * ใช้ 2 ที่: ตั้งค่า → กิจการ (โลโก้ของกิจการ) · บาร์ → ตั้งค่า → รูปแบบบิล (โลโก้บิลบาร์)
 *
 * ★ อัปโหลดแล้ว **แค่เติมลิงก์ลงช่อง** — ยังไม่บันทึก ผู้ใช้กดบันทึกของการ์ดเอง (ตัวเตือน "ยังไม่ได้บันทึก" ทำงานเหมือนช่องอื่น)
 *   ไฟล์เก่าของช่องนี้ถูกลบตอนบันทึก (ไม่ใช่ตอนอัปโหลด — อัปแล้วไม่บันทึก รูปเดิมต้องยังขึ้น)
 * ★ ไม่ใช้ `<Field>` เพราะนั่นคือ `<label>` — ปุ่มข้างในจะโดนคลิกแทนกันเมื่อแตะป้าย
 */
export function LogoField({
  label,
  help,
  value,
  onChange,
  purpose,
  entityId,
  emptyText = "ไม่มีโลโก้",
}: {
  label: string;
  help?: React.ReactNode;
  value: string;
  onChange: (url: string) => void;
  purpose: LogoPurpose;
  /** กิจการของจอ — server ตรวจกับแถบบนอีกชั้น (entity_guard) */
  entityId: string;
  /** ข้อความในกรอบพรีวิวตอนไม่มีโลโก้ (บอกว่าจะเกิดอะไรแทน) */
  emptyText?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const { pending, run, setMsg } = useSaver();
  const url = value.trim();
  const err = logoUrlError(url);
  const hint = err ? null : logoUrlHint(url);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // เลือกไฟล์เดิมซ้ำได้ (ไม่งั้น onChange ไม่ยิงรอบสอง)
    if (!file) return;
    // ตรวจขนาดก่อนส่ง — ไฟล์ใหญ่เกินเพดานของ server action จะได้ error ที่อ่านไม่รู้เรื่อง
    if (file.size > LOGO_MAX_BYTES) {
      setMsg({ ok: false, text: `ไฟล์ใหญ่ ${(file.size / 1024 / 1024).toFixed(2)} MB — เกิน 1 MB ย่อรูปก่อน` });
      return;
    }
    const fd = new FormData();
    fd.set("file", file);
    fd.set("purpose", purpose);
    fd.set("entityId", entityId);
    run(() => uploadLogoAction(fd), "อัปโหลดรูปแล้ว — กดบันทึกของการ์ดนี้เพื่อใช้รูปนี้", (data) => {
      if (typeof data === "string") onChange(data);
    });
  }

  return (
    <div className="text-sm">
      <span className="mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted">
        {label}
        {help && <Help>{help}</Help>}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        {/* พรีวิว — พื้นตามธีม (โลโก้พื้นโปร่งจะเห็นว่าขึ้นบนแถบเมนูทั้งโหมดสว่าง/มืดอย่างไร) */}
        <div className="grid h-16 w-28 shrink-0 place-items-center overflow-hidden rounded border border-line bg-raised">
          {url && !err ? (
            // eslint-disable-next-line @next/next/no-img-element -- ลิงก์ภายนอก ขนาดไม่แน่นอน (เหมือนหน้า login)
            <img src={url} alt="ตัวอย่างโลโก้" className="max-h-14 max-w-[6.5rem] object-contain" />
          ) : (
            <span className="px-2 text-center text-xs text-faint">{emptyText}</span>
          )}
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" size="sm" pending={pending} pendingText="กำลังอัปโหลด…" onClick={() => fileRef.current?.click()}>
              อัปโหลดรูป
            </Button>
            {url && (
              <Button tone="secondary" size="sm" disabled={pending} onClick={() => onChange("")}>
                เอาโลโก้ออก
              </Button>
            )}
          </div>
          <span className="block text-xs text-faint">{LOGO_RULE_TEXT}</span>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          aria-label={`เลือกไฟล์${label}`}
          onChange={onPick}
        />
      </div>
      <TextInput
        className="mt-2"
        aria-label={`ลิงก์${label}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="หรือวางลิงก์รูป https://…/logo.png"
      />
      {(err || hint) && <span className="mt-1 block text-xs text-warn">{err ?? hint}</span>}
    </div>
  );
}

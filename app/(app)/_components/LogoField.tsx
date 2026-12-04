"use client";

import { useRef, useState } from "react";
import { uploadLogoAction } from "../actions";
import { Button } from "@/lib/shared/page";
import { Help, TextInput, useSaver } from "@/lib/shared/ui";
import { LOGO_MAX_BYTES, logoUrlError, logoUrlHint, type LogoPurpose } from "@/lib/shared/logo";
import { LOGO_SIZE_ADVICE, prepareLogoFile, type PreparedLogo } from "@/lib/shared/logoImage";

/**
 * ช่องโลโก้ (D205) — ปุ่มอัปโหลดรูป + พรีวิว + ช่องวางลิงก์ (ยังวางลิงก์เองได้)
 * ใช้ 2 ที่: ตั้งค่า → กิจการ (โลโก้ของกิจการ) · บาร์ → ตั้งค่า → รูปแบบบิล (โลโก้บิลบาร์)
 *
 * ★ อัปโหลดแล้ว **แค่เติมลิงก์ลงช่อง** — ยังไม่บันทึก ผู้ใช้กดบันทึกของการ์ดเอง (ตัวเตือน "ยังไม่ได้บันทึก" ทำงานเหมือนช่องอื่น)
 *   ไฟล์เก่าของช่องนี้ถูกลบตอนบันทึก (ไม่ใช่ตอนอัปโหลด — อัปแล้วไม่บันทึก รูปเดิมต้องยังขึ้น)
 * ★ ไม่ใช้ `<Field>` เพราะนั่นคือ `<label>` — ปุ่มข้างในจะโดนคลิกแทนกันเมื่อแตะป้าย
 * ★ D208 — ก่อนส่ง: ตัดขอบว่าง + ย่อให้อยู่ใน 1,200×600 (`prepareLogoFile`) แล้วบอกขนาดจริง + คำเตือนรูปทรง (เหลือง ไม่บล็อก)
 *   ถอดรหัสรูปไม่ได้ = ส่งไฟล์เดิม ให้ server ตอบว่าไม่ใช่รูป (ข้อความเดียวกับเดิม)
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
  const { pending, run } = useSaver();
  // D208 — ผลการเตรียมรูปของลิงก์ที่อัปล่าสุด (โชว์เฉพาะเมื่อช่องยังเป็นลิงก์นั้น — แก้ช่องเอง = หายไป)
  const [info, setInfo] = useState<{ url: string; p: PreparedLogo } | null>(null);
  const url = value.trim();
  const err = logoUrlError(url);
  const hint = err ? null : logoUrlHint(url);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // เลือกไฟล์เดิมซ้ำได้ (ไม่งั้น onChange ไม่ยิงรอบสอง)
    if (!file) return;
    let prepared: PreparedLogo | null = null;
    run(
      async () => {
        prepared = await prepareLogoFile(file, LOGO_MAX_BYTES);
        const up = prepared?.file ?? file;
        // ตรวจขนาดก่อนส่ง (หลังย่อแล้ว) — ไฟล์ใหญ่เกินเพดานของ server action จะได้ error ที่อ่านไม่รู้เรื่อง
        if (up.size > LOGO_MAX_BYTES) {
          return { ok: false, error: `ไฟล์ใหญ่ ${(up.size / 1024 / 1024).toFixed(2)} MB — เกิน 1 MB ย่อรูปก่อน` };
        }
        const fd = new FormData();
        fd.set("file", up);
        fd.set("purpose", purpose);
        fd.set("entityId", entityId);
        return uploadLogoAction(fd);
      },
      "อัปโหลดรูปแล้ว — กดบันทึกของการ์ดนี้เพื่อใช้รูปนี้",
      (data) => {
        if (typeof data !== "string") return;
        onChange(data);
        setInfo(prepared ? { url: data, p: prepared } : null);
      },
    );
  }
  const shown = info && info.url === url ? info.p : null;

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
          <span className="block max-w-md text-xs text-faint">{LOGO_SIZE_ADVICE}</span>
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
      {shown && (
        <div className="mt-1 text-xs">
          <span className="block text-faint">
            รูปที่อัป {shown.w}×{shown.h} px
            {(shown.trimmed || shown.resized) &&
              ` (${[shown.trimmed && "ตัดขอบว่าง", shown.resized && "ย่อ"].filter(Boolean).join(" + ")}จาก ${shown.origW}×${shown.origH} px)`}
          </span>
          {shown.hints.map((h) => (
            <span key={h} className="block text-warn">⚠ {h}</span>
          ))}
        </div>
      )}
    </div>
  );
}

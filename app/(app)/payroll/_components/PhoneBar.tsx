"use client";

import { IconChevronDown, IconChevronLeft, IconChevronRight } from "@/lib/shared/icons";
import { TextBtn } from "@/lib/shared/ui";

/** แถบงวด/ปีค้างบนจอมือถือ ‹ งวด ▾ › (D251) — `null` = ไม่มีทางนั้น ปุ่มเทา · ไม่ส่ง `onPick` = เลื่อนอย่างเดียว */
export function PhoneBar({ what = "งวด", label, onOlder, onNewer, onPick, children }: {
  what?: "งวด" | "ปี";
  label: string;
  onOlder: (() => void) | null;
  onNewer: (() => void) | null;
  onPick?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="sticky top-(--topbar) z-30 -mx-4 mb-3 border-b border-line-soft bg-page px-4 pb-2 pt-1">
      <div className="flex items-center">
        <TextBtn tone="muted" aria-label={`${what}ก่อนหน้า`} disabled={!onOlder} onClick={() => onOlder?.()} className="grid place-items-center disabled:opacity-30"><IconChevronLeft size={20} /></TextBtn>
        {onPick ? (
          <TextBtn tone="inherit" onClick={onPick} className="flex min-w-0 flex-1 items-center justify-center gap-1.5 text-base font-semibold text-ink">
            <span>{label}</span>
            <IconChevronDown size={16} className="text-faint" />
          </TextBtn>
        ) : <span className="min-w-0 flex-1 text-center text-base font-semibold text-ink">{label}</span>}
        <TextBtn tone="muted" aria-label={`${what}ถัดไป`} disabled={!onNewer} onClick={() => onNewer?.()} className="grid place-items-center disabled:opacity-30"><IconChevronRight size={20} /></TextBtn>
      </div>
      {children}
    </div>
  );
}

"use client";

/**
 * แถบบอกสถานะของหน้าขายบาร์ — จอคอมกับมือถือใช้ประโยคเดียวกัน (D247)
 */
import { resolveLines } from "@/lib/bar/discount";
import { lineNames } from "@/lib/bar/tray";
import { lineAmount } from "@/lib/bar/totals";
import { Button } from "@/lib/shared/page";
import { IconAlert } from "@/lib/shared/icons";
import { fmt } from "@/lib/shared/ui";
import { Row } from "./PosParts";
import type { Pos } from "./usePos";

/** D163 — บิลค้างจากวันขายก่อน / ใกล้ตัดรอบ */
export function DayNoticeText({ p }: { p: Pos }) {
  const { dayNotice, df } = p;
  if (!dayNotice) return null;
  return (
    <>
      {dayNotice.stale.length > 0 && (
        <p>
          บิลค้างจากวันขายก่อน {dayNotice.stale.length} ใบ:{" "}
          {dayNotice.stale.map((s) => `${s.label} (${df.date(s.openDate)})`).join(" · ")} — ตอนรับเงินจะถามว่าลงยอดวันไหน
        </p>
      )}
      {dayNotice.soon && (
        <p>
          อีก {dayNotice.soon.minutesLeft} นาที (เวลา {dayNotice.soon.at}) จะตัดรอบเป็นวันขายถัดไป — บิลที่เปิดอยู่{" "}
          {dayNotice.soon.count} ใบ ถ้ารับเงินหลังจากนั้นยอดจะไปลงวันถัดไป
        </p>
      )}
    </>
  );
}

/** ของที่กดส่งไปแล้วแต่ยังไม่เห็นในบิลที่โหลดมา (lib/bar/sendBatch) */
export function FlyingRows({ p }: { p: Pos }) {
  if (p.flying.length === 0) return null;
  return (
    <div className="mb-3" role="status">
      {p.flying.map((b) => (
        <div key={b.id} className={b.state === "failed" ? "rounded-lg bg-warn-bg p-2" : ""}>
          {resolveLines(b.lines).map((l, i) => (
            <div key={i} className="flex items-baseline gap-2 border-b border-line/50 py-1.5 text-sm last:border-0">
              <span className="min-w-0 flex-1 break-words text-ink">{l.qty}× {l.menuName}</span>
              {b.state === "sending" && <span className="shrink-0 text-xs text-muted">กำลังส่ง…</span>}
              <span className="tnum shrink-0 text-ink">{fmt(lineAmount(l))}</span>
            </div>
          ))}
          {b.state === "failed" && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-warn">
              <span className="min-w-0 flex-1">ยังไม่รู้ว่ารายการนี้ถึงบิลไหม — ต่อเน็ตแล้วเช็กก่อน อย่าเพิ่งกดเมนูซ้ำ</span>
              <Button size="sm" onClick={() => void p.reload()}>เช็กอีกครั้ง</Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** บิลถูกปิดจากอีกเครื่องทั้งที่เครื่องนี้ยังมีของรอส่ง — บอก ไม่ปล่อยหายเงียบ */
export function StrandedNote({ p }: { p: Pos }) {
  if (p.stranded.length === 0) return null;
  return (
    <div className="mb-3 space-y-2">
      {p.stranded.map((s) => (
        <div key={s.saleNo} role="status" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          บิล {s.saleNo} ไม่ได้เปิดอยู่แล้ว แต่เครื่องนี้ยังมีของที่ไม่ได้ส่ง: <b>{lineNames(s.lines)}</b>
          {p.canWrite && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!p.trayKey} onClick={() => p.moveStranded(s.saleNo)}>ย้ายไปบิลที่เลือก</Button>
              <Button size="sm" tone="danger" onClick={() => void p.dropStranded(s.saleNo)}>ทิ้ง</Button>
              {!p.trayKey && <span className="text-xs">เลือกหรือเปิดบิลก่อน ถึงจะย้ายได้</span>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** 🚨 ของไม่พอ = เตือน ไม่บล็อก — บาร์จริงเปิดขวดใหม่แล้วคีย์ทีหลังตลอด */
export function ShortageNote({ p }: { p: Pos }) {
  const { short } = p;
  return (
    <>
      {short.short.length > 0 && (
        <div className="mt-2 flex gap-1.5 rounded bg-warn-bg px-2 py-1 text-xs text-warn">
          <IconAlert size={14} className="mt-0.5 shrink-0" />
          <span>
            ของอาจไม่พอ:{" "}
            {short.short.map((s) => `${s.name} ต้อง ${s.need} มี ${s.have} ${s.unit}`).join(" · ")}
          </span>
        </div>
      )}
      {short.unknownItems.length > 0 && (
        <div className="mt-1 text-xs text-muted">
          สูตรอ้างวัตถุดิบที่ไม่มีในทะเบียน {short.unknownItems.length} ตัว — ไม่นับเป็นของขาด
        </div>
      )}
    </>
  );
}

export function TotalRows({ p }: { p: Pos }) {
  const { totals } = p;
  return (
    <div className="space-y-2 border-t border-line pt-2 text-sm">
      <Row label="รวม" value={fmt(totals.subTotal)} />
      {totals.discount > 0 && <Row label="ส่วนลดท้ายบิล" value={`-${fmt(totals.discount)}`} />}
      {totals.rounding !== 0 && <Row label="ปัดเศษ" value={fmt(totals.rounding)} />}
      <Row label="ยอดสุทธิ" value={fmt(totals.grandTotal)} bold />
    </div>
  );
}

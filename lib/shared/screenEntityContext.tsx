"use client";

/**
 * "กิจการของจอ" ฝั่ง client (ทาง Y เฟส 2 · D189) — คู่กับ lib/shared/screenEntity.ts
 *
 * page.tsx ส่ง ScreenEntity ลงมา → โมดูลห่อด้วย <ScreenEntityProvider> → ทุกแท็บอ่านด้วย useScreenEntity()
 * แล้วส่ง `entityId` ไปกับทุก action ที่บันทึก (ไม่มีค่าปริยายใน DB แล้ว — ลืมส่ง = ล้มดัง ๆ)
 *
 * ★ ป้ายกิจการสีประจำกิจการ (สเปกส่วนที่ 2.1) — ความเสี่ยงหลักของทาง Y คือ "ลืมว่าอยู่โรงไหน"
 */
import { createContext, useContext } from "react";
import { chartColor } from "./chart";
import type { ScreenEntity } from "./screenEntity";

const Ctx = createContext<ScreenEntity | null>(null);

export function ScreenEntityProvider({ value, children }: { value: ScreenEntity; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** กิจการของจอ — ใช้ได้เฉพาะใต้ <ScreenEntityProvider> (อยู่นอก = บั๊กของโค้ด ต้องพังดัง ๆ) */
export function useScreenEntity(): ScreenEntity {
  const v = useContext(Ctx);
  if (!v) throw new Error("useScreenEntity ต้องอยู่ใต้ <ScreenEntityProvider>");
  return v;
}

/** ป้าย "กิจการ: EID01 · ชื่อ" + จุดสีประจำกิจการ — วางในหัวหน้าจอของโมดูล */
export function ScreenEntityBadge({ entity }: { entity: ScreenEntity }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-1 text-xs text-ink"
      title="กิจการที่หน้านี้บันทึกเข้า — เปลี่ยนได้ที่ตัวเลือกกิจการบนแถบบน"
    >
      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartColor(entity.colorIndex) }} />
      <span className="truncate">
        กิจการ: <b>{entity.entityId}</b> · {entity.name}
      </span>
    </span>
  );
}

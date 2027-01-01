"use client";

import { emitDataChanged } from "@/lib/shared/dataChanged";
import { useSaver as useSharedSaver } from "@/lib/shared/ui";

/**
 * UI ของโดเมนบัญชี — ตรรกะจริงอยู่ที่ `lib/shared/ui` (ชุดเดียวใช้ 3 โดเมน)
 * ไฟล์นี้เหลือแค่ re-export ให้ import เดิมของทุก Tab ใช้ได้เหมือนเดิม
 */
export {
  todayISO,
  nowMonth,
  fmt,
  fmt0,
  cleanTaxId13,
  Field,
  Help,
  Card,
  Stat,
  TextInput,
  NumInput,
  Select,
  TextArea,
  NumBox,
  Combobox,
  SaveButton,
  RowBtn,
  IconBtn,
  Badge,
  MissingHint,
  useRead,
  LoadError,
} from "@/lib/shared/ui";

/** บันทึกสำเร็จ = บอกทั้งแอปว่าข้อมูลเปลี่ยน (เลขแดงบนแถบล่าง · แท็บที่เปิดค้าง) — D251 */
export function useSaver() {
  const s = useSharedSaver();
  const run: typeof s.run = (fn, okText, onOk) => s.run(fn, okText, (data) => { onOk?.(data); emitDataChanged("accounting"); });
  return { ...s, run };
}

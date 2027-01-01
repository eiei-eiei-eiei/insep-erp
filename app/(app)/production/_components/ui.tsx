"use client";

/**
 * UI ของโดเมนผลิต — ตรรกะจริงอยู่ที่ `lib/shared/ui` (ชุดเดียวใช้ 3 โดเมน)
 */
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { SaveButton as SharedSaveButton, useSaver as useSharedSaver } from "@/lib/shared/ui";

export {
  todayISO,
  nowMonth,
  fmt,
  fmt0,
  Field,
  Help,
  Card,
  Stat,
  TextInput,
  NumInput,
  Select,
  NumBox,
  Combobox,
  RowBtn,
  IconBtn,
  Badge,
  MissingHint,
  useRead,
  LoadError,
} from "@/lib/shared/ui";

/** บันทึกสำเร็จ = บอกทั้งแอปว่าข้อมูลเปลี่ยน (เลขแดงบนแถบล่าง · แท็บที่เปิดค้างอ่านใหม่ · D251) */
export function useSaver() {
  const s = useSharedSaver();
  const run: typeof s.run = (fn, okText, onOk) => s.run(fn, okText, (data) => { onOk?.(data); emitDataChanged("production"); });
  return { ...s, run };
}

/** ผลิตใช้ข้อความ "กำลังบันทึก…" ตามเดิม (บัญชี/ขายใช้ "กำลังทำงาน…") */
export function SaveButton(props: React.ComponentProps<typeof SharedSaveButton>) {
  return <SharedSaveButton pendingText="กำลังบันทึก…" {...props} />;
}

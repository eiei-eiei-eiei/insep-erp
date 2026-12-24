/**
 * lib/sales/managerButtons — ปุ่มระดับหัวหน้าฝ่ายขาย (cap `sales.config`) บนจอขาย (D235)
 *
 * เจ้าของตัดสิน (2026-12-24 · "เปลี่ยนเป็นปุ่มเทา"): คนทำงานขายได้ (sales.write) แต่ไม่ใช่หัวหน้า
 * ต้อง **เห็นปุ่มเป็นสีเทา + เหตุผลบนจอ** ไม่ใช่ไม่เห็นปุ่มเลย (D83/D86 · ซ่อนแย่กว่าเทา · เหตุผลไม่อยู่ใน title=)
 *
 * ★ เทาเฉพาะกรณี "เกี่ยวแต่ไม่มีสิทธิ์" — ปุ่มที่ไม่เกี่ยวกับสถานะออเดอร์ (เช่น ฟื้นบนออเดอร์ที่ไม่ได้ยกเลิก) ยังซ่อน
 *   ผู้ดูอย่างเดียว (ไม่มี sales.write) ไม่เห็นปุ่มทำรายการใด ๆ เหมือนเดิม — `managerButtonState()` ตัดสินที่เดียว
 * 🔒 สิทธิ์จริงไม่เปลี่ยน: RPC ทุกตัวเช็ค sales.config ซ้ำ (ปุ่มเทาเป็นแค่ตัวบอก)
 */

export type ManagerButton = "voidDeposit" | "creditNote" | "payments" | "revive" | "cancel" | "voidInstallmentInvoice";

/** ชื่อปุ่มตามที่เห็นบนจอ (ใช้ประกอบประโยคเหตุผล) */
export const MANAGER_BUTTON_LABEL: Record<ManagerButton, string> = {
  voidDeposit: "ยกเลิกใบแจ้งหนี้มัดจำ",
  creditNote: "ออกใบลดหนี้",
  payments: "แก้/ยกเลิกการรับเงิน",
  revive: "ฟื้นออเดอร์",
  cancel: "ยกเลิกออเดอร์",
  voidInstallmentInvoice: "ยกเลิกใบแจ้งหนี้งวด",
};

/** ลำดับในประโยค = ลำดับปุ่มบนแถว */
const ORDER: ManagerButton[] = ["voidDeposit", "creditNote", "payments", "revive", "cancel", "voidInstallmentInvoice"];

export const MANAGER_ONLY_TAIL = "ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป";

/**
 * สถานะปุ่มระดับหัวหน้า: hidden (ไม่เกี่ยว / ผู้ดูอย่างเดียว) · grey (เกี่ยวแต่ไม่มีสิทธิ์) · enabled
 * @param relevant ปุ่มนี้เกี่ยวกับออเดอร์นี้ไหม (สถานะ/ข้อมูล — เงื่อนไขเดิมของแต่ละปุ่ม)
 */
export function managerButtonState(o: { canConfig: boolean; canWrite: boolean; relevant: boolean }): "hidden" | "grey" | "enabled" {
  if (!o.relevant) return "hidden";
  if (o.canConfig) return "enabled";
  return o.canWrite ? "grey" : "hidden";
}

/**
 * ประโยคเหตุผลบนจอของปุ่มที่เทา (1 บรรทัดต่อแถว) — ว่าง = null
 * เช่น "ยกเลิกออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป" · "ออกใบลดหนี้ · ยกเลิกออเดอร์ ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป"
 */
export function managerOnlyText(grey: readonly ManagerButton[]): string | null {
  const labels = ORDER.filter((b) => grey.includes(b)).map((b) => MANAGER_BUTTON_LABEL[b]);
  if (!labels.length) return null;
  return labels.length === 1 ? `${labels[0]}${MANAGER_ONLY_TAIL}` : `${labels.join(" · ")} ${MANAGER_ONLY_TAIL}`;
}

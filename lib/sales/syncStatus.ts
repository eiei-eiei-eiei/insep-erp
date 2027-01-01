/** ป้ายของประวัติเชื่อมระบบ — จอคอมกับมือถือใช้คำเดียวกัน (D251) */
export const SYNC_ACTION_LABEL: Record<string, string> = {
  SELL_PRODUCT: "ขาย → ผลิต (ตัดสต็อกสุรา)",
  RECEIVE_REVENUE: "ขาย → บัญชี (รายรับ)",
};

/** สถานะที่ไม่รู้จัก = ล้มเหลว (ต้องเห็น ไม่ใช่กลืนเป็นสำเร็จ) */
export function syncStatus(status: string): { label: string; tone: "ok" | "neutral" | "crit" } {
  if (status === "ok") return { label: "สำเร็จ", tone: "ok" };
  if (status === "duplicate") return { label: "ข้าม (ซ้ำ)", tone: "neutral" };
  return { label: "ล้มเหลว", tone: "crit" };
}

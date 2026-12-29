/**
 * lib/bar/cash — ช่วยคิดเงินทอนตอนรับเงินสด (D247)
 * ★ ตัวช่วยบนจอล้วน ๆ — ไม่บันทึก ไม่กระทบยอดบิล · แบงก์แตะซ้ำได้
 */
export const NOTES = [1000, 500, 100, 50, 20] as const;

export function cashChange(total: number, got: number): { change: number; short: number } {
  const d = Math.round(got * 100) - Math.round(total * 100);
  return { change: Math.max(0, d) / 100, short: Math.max(0, -d) / 100 };
}

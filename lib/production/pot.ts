/**
 * lib/production/pot — ค่าระหว่างกลั่นบนมือถือ (D251): จัดกลุ่มตามหม้อ · ช่วงถัดไป · คำเตือน
 * · ไม่มีสูตรใหม่ที่นี่: ดีกรี@20 = `lib/abv` · สรุปหม้อ = `closeBatchSummary` เท่านั้น
 */
export const END_PHASE = "จบหม้อ";
type PotRow = { pot_no: number; phase: string | null };

/** หม้อใหม่ → เก่า · ในหม้อ ค่าใหม่ → เก่า (`rows` มาตามลำดับที่จด) */
export function potGroups<R extends PotRow>(rows: readonly R[]): { pot: number; ended: boolean; rows: R[] }[] {
  const pots = [...new Set(rows.map((r) => Number(r.pot_no) || 0))].sort((a, b) => b - a);
  return pots.map((pot) => {
    const mine = rows.filter((r) => (Number(r.pot_no) || 0) === pot);
    return { pot, ended: mine.some((r) => r.phase === END_PHASE), rows: [...mine].reverse() };
  });
}

/** ช่วงที่ตั้งไว้ให้ตอนเปิดแผ่นจดค่า = ช่วงเดิมของหม้อ (แถว "เริ่มกลั่น" ระบบสร้างให้ตอนเริ่มหม้อ ⇒ ถัดไปคือ หัว) */
export function nextPhase(last: string | null | undefined): string {
  return !last || last === "เริ่มกลั่น" ? "หัว" : last === END_PHASE ? "กลาง" : last;
}

/** แถว "จบหม้อ" คือตัวเลขที่ใช้สรุปปิด batch — ขาดค่าไหนบอกก่อน (เตือน ไม่กันบันทึก) */
export function endPotWarn(phase: string, cumVol: string, abv20: number | null): string | null {
  if (phase !== END_PHASE) return null;
  const miss = [cumVol === "" && "ปริมาณสะสม", abv20 === null && "ดีกรีที่ 20°C"].filter(Boolean);
  return miss.length ? `ยังไม่มี${miss.join(" และ")} — ยอดสรุปตอนปิดจะนับหม้อนี้เป็น 0` : null;
}

/** กรอกเกินของที่เหลือ — เตือน ไม่กันบันทึก · ไม่รู้คงเหลือ (`null`) = ไม่เดา */
export function overText(value: string, remaining: number | null, unit = "ล."): string | null {
  const v = parseFloat(value);
  if (remaining === null || !(v > remaining + 1e-9)) return null;
  return `มากกว่าคงเหลือ ${(Math.round((v - remaining) * 100) / 100).toLocaleString("th-TH")} ${unit}`;
}

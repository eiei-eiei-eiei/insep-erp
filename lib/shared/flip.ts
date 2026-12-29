/**
 * D246 — เลื่อนของที่ย้ายที่ให้เห็นว่าไปไหน (วัดก่อน → เปลี่ยน → วัดหลัง → เลื่อนจากที่เดิม)
 *
 * `change` ต้องเปลี่ยน DOM เสร็จในตัว (ใช้ `flushSync`) · ของที่ตามต้องมี `data-flip="<รหัส>"`
 * ★ เครื่องที่ตั้ง "ลดการเคลื่อนไหว" = เปลี่ยนทันที ไม่เลื่อน
 */
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function flip(box: HTMLElement | null, change: () => void, skip?: Element | null) {
  if (!box || reducedMotion()) return change();
  const items = () => box.querySelectorAll<HTMLElement>("[data-flip]");
  const was = new Map<string, DOMRect>();
  for (const el of items()) was.set(el.dataset.flip!, el.getBoundingClientRect());
  change();
  for (const el of items()) {
    const a = was.get(el.dataset.flip!);
    if (!a || el === skip) continue;
    const b = el.getBoundingClientRect();
    const x = a.left - b.left;
    const y = a.top - b.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}

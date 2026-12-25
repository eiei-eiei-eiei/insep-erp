"use client";

/**
 * ตัวคั่นรอบ `{children}` ของ layout — **ห้ามลบ** แม้ดูเหมือนไม่ทำอะไร (D241)
 *
 * 🪤 `children` ของ layout ที่ Next ส่งมาอาจยังมาไม่ถึงตอน React เริ่ม hydrate · ถ้าเป็นลูก**ตรง**ของแท็ก HTML
 *    (`<main>{children}</main>`) React ต้องทำแท็กนั้นซ้ำแล้วนับตำแหน่งใน DOM พลาด ⇒ error #418
 *    และทิ้ง HTML จาก server วาดใหม่ทั้งหน้า (วัดจริง 11 ใน 57 รอบ · มีตัวคั่น 0 ใน 60)
 * ★ ให้คอมโพเนนต์เป็นคนรอแทนแท็ก HTML — ไม่มีผลกับหน้าตา ไม่มี DOM เพิ่ม
 */
export function ContentSlot({ children }: { children: React.ReactNode }) {
  return children;
}

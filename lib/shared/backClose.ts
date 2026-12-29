/**
 * D244 — ปุ่มย้อนกลับของมือถือ (Android) = ปิดของที่ซ้อนอยู่บนสุดก่อน ไม่ใช่ออกจากหน้า
 *
 * เดิม: เปิดป๊อปอัพอยู่แล้วกดย้อนกลับ → หลุดออกจากโมดูลทั้งหน้า ของที่พิมพ์ค้างหาย
 * ใช้ `CloseWatcher` ของเบราว์เซอร์ (Chrome/Edge/Samsung Internet) ซึ่งทำมาเพื่อเรื่องนี้โดยเฉพาะ
 *
 * 🚨 ห้ามเปลี่ยนไปใช้ `history.pushState` + `popstate` — `history.back()` ตอนปิดป๊อปอัพทำให้ Next
 *    ทิ้ง server action/refresh ที่กำลังวิ่งอยู่ (ตระกูล D240: เปลี่ยนหน้าเร็วแล้ว refresh หาย)
 * 🪤 เบราว์เซอร์ที่ไม่มี CloseWatcher (Safari บน iPhone) = พฤติกรรมเดิม (iPhone ไม่มีปุ่มย้อนกลับ)
 * ★ ใช้ watcher ตัวเดียวร่วมกันทั้งแอป แล้วเลือกชั้นบนสุดเอง — เบราว์เซอร์รวม watcher ที่สร้างติด ๆ กันเป็นกลุ่มเดียว
 *   ถ้าสร้างตัวละชั้น กดครั้งเดียวจะปิดหลายชั้นพร้อมกัน
 */

export type BackLayer = {
  /** 0 = หน้า (ฟอร์มที่ยังไม่บันทึก) · 1 = ป๊อปอัพ — ป๊อปอัพรับก่อนเสมอ ไม่ว่าใครลงชื่อทีหลัง */
  level: 0 | 1;
  onBack: () => void;
};
export type Watcher = { onclose: (() => void) | null; destroy: () => void };

/** ชั้นที่ต้องรับปุ่มย้อนกลับ = ระดับสูงสุด แล้วตัวที่เปิดล่าสุด */
export function topLayer(layers: readonly BackLayer[]): BackLayer | null {
  let top: BackLayer | null = null;
  for (const l of layers) if (!top || l.level >= top.level) top = l;
  return top;
}

/** `make` คืน null = อุปกรณ์นี้ไม่ต้องดัก (จอคอม · เบราว์เซอร์ไม่รองรับ) */
export function createBackStack(make: () => Watcher | null) {
  const layers: BackLayer[] = [];
  let armed: Watcher | null = null;

  function sync() {
    if (layers.length === 0) {
      armed?.destroy();
      armed = null;
      return;
    }
    if (armed) return;
    const w = make();
    if (!w) return;
    armed = w;
    w.onclose = () => {
      if (armed !== w) return;
      armed = null; // ใช้แล้วหมดอายุ ต้องสร้างใหม่ทุกครั้ง
      topLayer(layers)?.onBack();
      sync(); // ยังมีชั้นอื่น หรือชั้นนี้ไม่ยอมปิด (กำลังบันทึก) → ดักต่อ
    };
  }

  return {
    add(layer: BackLayer): () => void {
      layers.push(layer);
      sync();
      return () => {
        const i = layers.indexOf(layer);
        if (i >= 0) layers.splice(i, 1);
        sync();
      };
    },
  };
}

/**
 * ★ เฉพาะอุปกรณ์ที่ใช้นิ้ว — บนคอม CloseWatcher รับปุ่ม Esc ด้วย ซึ่ง `<Modal>` จัดการเองอยู่แล้ว
 */
const stack = createBackStack(() => {
  if (typeof window === "undefined") return null;
  const Ctor = (window as unknown as { CloseWatcher?: new () => Watcher }).CloseWatcher;
  if (!Ctor || !window.matchMedia?.("(pointer: coarse)").matches) return null;
  try {
    return new Ctor();
  } catch {
    return null; // หน้าถูกปิดอยู่/ไม่มีสิทธิ์สร้าง — กลับไปเป็นพฤติกรรมเดิม
  }
});

/** ลงชื่อว่ามีของซ้อนอยู่ · คืนฟังก์ชันถอนชื่อ */
export const addBackLayer = stack.add;

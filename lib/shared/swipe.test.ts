import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { swallowTap } from "./hold";
import { SWIPE_BTN_W, SWIPE_MAX_BTNS, sheetDragCloses, sheetDraggable, sheetSettle, swipeIntent, swipeLead, swipeOffset, swipeOpens, SWIPE_LEAD_W } from "./swipe";

/** D244 — กติกาการปัดการ์ด / ลากแผ่นล่าง */
describe("swipeIntent — ปัด หรือ เลื่อนหน้า", () => {
  it("นิ้วสั่น = ยังไม่ตัดสิน", () => expect(swipeIntent(3, 4)).toBe("wait"));
  it("ไปข้าง ๆ ชัดเจน = ปัด (ทั้งสองทาง)", () => {
    expect(swipeIntent(-20, 4)).toBe("swipe");
    expect(swipeIntent(20, 4)).toBe("swipe");
  });
  it("🚨 เลื่อนขึ้นลง (แม้เฉียง) ต้องไม่กลายเป็นปัด", () => {
    expect(swipeIntent(5, 30)).toBe("scroll");
    expect(swipeIntent(-18, -25)).toBe("scroll");
    expect(swipeIntent(-10, 9)).toBe("wait");
  });
});

describe("swipeOffset — เลยขอบแล้วหนืด", () => {
  it("ในช่วงปกติตามนิ้วเป๊ะ ทั้งตอนเริ่มจากปิดและเปิด", () => {
    expect(swipeOffset(0, -50, 152)).toBe(-50);
    expect(swipeOffset(-152, 40, 152)).toBe(-112);
  });
  it("ลากเกินไม่วิ่งตามนิ้ว", () => {
    expect(swipeOffset(0, 60, 152)).toBe(10);
    expect(swipeOffset(0, -252, 152)).toBe(-172);
  });
});

describe("ปัดขวา = เปิดงานที่ทำบ่อย (D248)", () => {
  it("รายการที่ไม่มีงานฝั่งขวา ปัดขวายังหนืดเหมือนเดิม · ที่มี = ตามนิ้วจนสุดป้าย", () => {
    expect(swipeOffset(0, 60, 152, 0)).toBe(10);
    expect(swipeOffset(0, 60, 152, 104)).toBe(60);
    expect(swipeOffset(0, 154, 152, 104)).toBe(114);
  });
  it("🚨 ปุ่มฝั่งซ้ายเปิดค้างอยู่ ปัดขวาแรง ๆ = ปิด ไม่ใช่ทะลุไปเปิดฟอร์ม", () => {
    expect(swipeOffset(-152, 300, 152, 104)).toBeLessThan(26);
    expect(swipeLead({ x: swipeOffset(-152, 260, 152, 104), v: 0.1, lead: 104 })).toBe(false);
  });
  it("เลยครึ่งป้าย หรือสะบัดขวา = เปิด · ขยับนิด/ลากกลับ/ไม่มีงาน = ไม่เปิด", () => {
    expect(swipeLead({ x: 60, v: 0, lead: 104 })).toBe(true);
    expect(swipeLead({ x: 30, v: 0.9, lead: 104 })).toBe(true);
    expect(swipeLead({ x: 30, v: 0, lead: 104 })).toBe(false);
    expect(swipeLead({ x: 10, v: 2, lead: 104 })).toBe(false);
    expect(swipeLead({ x: 90, v: -0.5, lead: 104 })).toBe(false);
    expect(swipeLead({ x: 200, v: 1, lead: 0 })).toBe(false);
    expect(SWIPE_LEAD_W).toBeGreaterThanOrEqual(76);
  });
});

describe("swipeOpens — ปล่อยแล้วเปิดหรือปิด", () => {
  const width = 152;
  it("ลากเกิน 40% = เปิด · น้อยกว่า = เด้งกลับ", () => {
    expect(swipeOpens({ x: -70, v: 0, width })).toBe(true);
    expect(swipeOpens({ x: -50, v: 0, width })).toBe(false);
  });
  it("สะบัดเร็วชนะระยะ ทั้งสองทาง", () => {
    expect(swipeOpens({ x: -20, v: -0.8, width })).toBe(true);
    expect(swipeOpens({ x: -140, v: 0.8, width })).toBe(false);
  });
  it("ปุ่มกว้างพอแตะ และเผยครบทุกปุ่มยังเห็นการ์ดที่จอ 320", () => {
    expect(SWIPE_BTN_W).toBeGreaterThanOrEqual(44);
    expect(SWIPE_BTN_W * SWIPE_MAX_BTNS).toBeLessThan(320 - 60);
  });
});

describe("แผ่นล่าง — ลากลงปิด", () => {
  it("ลากไกลพอ หรือสะบัดลง = ปิด · ลากขึ้น/นิดเดียว = ไม่ปิด", () => {
    expect(sheetDragCloses({ dy: 120, v: 0 })).toBe(true);
    expect(sheetDragCloses({ dy: 40, v: 1 })).toBe(true);
    expect(sheetDragCloses({ dy: 40, v: 0.1 })).toBe(false);
    expect(sheetDragCloses({ dy: 5, v: 2 })).toBe(false);
    expect(sheetDragCloses({ dy: 0, v: 2 })).toBe(false);
  });
  it("🚨 ฟอร์มที่กดพื้นหลังแล้วไม่ปิด / กำลังบันทึก / ต้องอ่านให้จบ → ลากแล้วต้องไม่ปิดด้วย", () => {
    expect(sheetDraggable({ dismissable: true, backdropClose: true, busy: false })).toBe(true);
    expect(sheetDraggable({ dismissable: true, backdropClose: false, busy: false })).toBe(false);
    expect(sheetDraggable({ dismissable: true, backdropClose: true, busy: true })).toBe(false);
    expect(sheetDraggable({ dismissable: false, backdropClose: true, busy: false })).toBe(false);
  });
});

/** เจ้าของเจอบนมือถือจริง 2026-12-29: ปัดแล้วกดปุ่มทันทีไม่ติด — เบราว์เซอร์กลืน click ของการแตะที่ "หยุดการไถล" */
it("🪤 ทุกที่ที่ลากด้วยนิ้ว (setPointerCapture) ต้องกันการไถลด้วย useNoFling", () => {
  const files = ["app", "lib"].flatMap((d) =>
    (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => join(d, f)));
  const draggable = files.filter((f) => /\.setPointerCapture\(/.test(readFileSync(f, "utf8")));
  expect(draggable.length).toBeGreaterThanOrEqual(2);
  for (const f of draggable) expect(readFileSync(f, "utf8"), f).toMatch(/^\s*useNoFling\(/m);
  // onTouchMove ของ React เป็น passive — ถ้าเลิกผูกเองแบบ passive: false การกันจะเงียบไปเฉย ๆ
  expect(readFileSync("lib/shared/noFling.ts", "utf8")).toMatch(/addEventListener\("touchmove", stop, \{ passive: false \}\)/);
});

/** D247 — แตะขีดบนหัวแผ่นตอนเต็มจอ แล้วแผ่นปิดเอง (ของที่พิมพ์ไว้หาย): click ที่ตามมาไปโดนพื้นหลังที่โผล่มาใต้นิ้ว */
describe("swallowTap — กลืนเฉพาะการแตะที่ตามมาจากนิ้วเดิม", () => {
  // EventTarget ของ Node ไม่รู้จัก removeEventListener(…, true) แบบเบราว์เซอร์ (ตัวฟังค้าง) — แปลงให้เป็น { capture }
  class FakeWindow extends EventTarget {
    override removeEventListener(k: string, f: EventListener, o?: boolean | EventListenerOptions) {
      super.removeEventListener(k, f, typeof o === "boolean" ? { capture: o } : o);
    }
  }
  const fire = (type: string, isPrimary = true) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { isPrimary });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  afterEach(() => vi.unstubAllGlobals());
  it("หลังปล่อยนิ้ว click ของนิ้วเดิมถูกกลืน · แตะครั้งใหม่ต้องติดทันที", () => {
    vi.stubGlobal("window", new FakeWindow());
    swallowTap();
    fire("pointerup");
    expect([fire("mousedown"), fire("click")]).toEqual([true, true]);
    fire("pointerdown");
    expect([fire("mousedown"), fire("click")]).toEqual([false, false]);
  });
  it("นิ้วที่สองแตะระหว่างที่นิ้วแรกยังค้าง = ยังกลืนอยู่", () => {
    vi.stubGlobal("window", new FakeWindow());
    const stop = swallowTap();
    fire("pointerdown", false);
    expect(fire("click")).toBe(true);
    stop();
    expect(fire("click")).toBe(false);
  });
  it("หัวป๊อปอัพเรียกตั้งแต่เริ่มแตะ (ตอนปล่อยนิ้วช้าไป — แผ่นเปลี่ยนขนาดแล้ว)", () => {
    const s = readFileSync("lib/shared/modal.tsx", "utf8");
    const f = s.slice(s.indexOf("function dragStart"), s.indexOf("function dragMove"));
    expect(f).toMatch(/^\s*swallowTap\(\);/m);
  });
});

/** D246 — ลากหัวแผ่นขึ้น = เต็มจอ */
describe("sheetSettle — ปล่อยนิ้วแล้วแผ่นหยุดที่ไหน", () => {
  const at = { auto: 400, full: 800, v: 0, wasFull: false, closable: true };
  it("ลากขึ้นพอประมาณ = เต็มจอ · ขยับนิดเดียว = กลับที่เดิม", () => {
    expect(sheetSettle({ ...at, h: 520 })).toBe("full");
    expect(sheetSettle({ ...at, h: 440 })).toBe("auto");
  });
  it("สะบัดขึ้นสั้น ๆ ก็เต็มจอ", () => expect(sheetSettle({ ...at, h: 430, v: -0.8 })).toBe("full"));
  it("ลากลงต่ำกว่าเนื้อหา = ปิด (กติกาเดิมของ D244)", () => {
    expect(sheetSettle({ ...at, h: 200 })).toBe("close");
    expect(sheetSettle({ ...at, h: 390 })).toBe("auto");
  });
  it("🚨 ป๊อปอัพที่ปิดด้วยการลากไม่ได้ ลากลงแค่ไหนก็ไม่ปิด", () => {
    expect(sheetSettle({ ...at, h: 50, v: 3, closable: false })).toBe("auto");
  });
  it("🚨 จากเต็มจอสะบัดลง = กลับมาพอดีเนื้อหา ไม่ใช่ปิด", () => {
    expect(sheetSettle({ ...at, h: 700, v: 1.2, wasFull: true })).toBe("auto");
    expect(sheetSettle({ ...at, h: 760, wasFull: true })).toBe("full");
    expect(sheetSettle({ ...at, h: 640, wasFull: true })).toBe("auto");
  });
});

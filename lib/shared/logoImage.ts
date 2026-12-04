/**
 * เตรียมรูปโลโก้ก่อนอัปโหลด (D208) — ตัดขอบว่าง + ย่อ + คำเตือนขนาด/รูปทรง
 *
 * ทำในเบราว์เซอร์ (canvas) ก่อนส่ง ⇒ ภาพถ่าย 4,000 px / 3 MB ไม่ต้องไปย่อเองแล้วอัปใหม่ · server ยังตรวจไบต์/ขนาดซ้ำ
 * ส่วนบนของไฟล์เป็นกติกาล้วน (เทสได้) · `prepareLogoFile` ล่างสุดใช้ canvas (เบราว์เซอร์เท่านั้น)
 *
 * ★ ขอบว่าง: ไฟล์โลโก้ส่วนใหญ่มีที่ว่างรอบ ๆ 20-40% ⇒ บนเอกสาร/แถบเมนูโลโก้จริงเล็กกว่ากรอบมาก
 *   รูปมีพื้นโปร่ง = ตัดเฉพาะส่วนโปร่ง (สีขาวอาจเป็นตัวโลโก้ เช่นตัวหนังสือขาวบนพื้นโปร่ง)
 *   รูปทึบทั้งภาพ = ตัดขอบสีขาว/เกือบขาว
 */

/** เพดานหลังย่อ — แนะนำบนจอ "สูง 300-600 · กว้างไม่เกิน 1,200" (เอกสาร 18-28 มม. ที่ 300 dpi ≈ 210-330 px) */
export const LOGO_TARGET = { maxW: 1200, maxH: 600, minH: 200, maxRatio: 4 } as const;

export const LOGO_SIZE_ADVICE =
  "แนะนำ PNG พื้นโปร่ง · สูง 300-600 px · กว้างไม่เกิน 1,200 px · ยาวไม่เกิน 4:1 — รูปใหญ่กว่านี้ระบบย่อและตัดขอบว่างให้เอง";

export type Box = { x: number; y: number; w: number; h: number };

/** มีพิกเซลโปร่ง (alpha < 250) อยู่บ้างไหม */
export function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) return true;
  return false;
}

/**
 * กรอบของ "ตัวโลโก้" (ไม่รวมขอบว่าง) + เผื่อขอบ `pad` px · ไม่เจออะไรเลย = ทั้งภาพ
 * @param transparentBg true = พื้นหลังคือพิกเซลโปร่ง · false = พื้นหลังคือสีขาว/เกือบขาว
 */
export function trimBox(rgba: Uint8ClampedArray, w: number, h: number, transparentBg: boolean, pad = 2): Box {
  const isBg = (i: number) =>
    transparentBg ? rgba[i + 3] < 16 : rgba[i + 3] < 16 || (rgba[i] >= 245 && rgba[i + 1] >= 245 && rgba[i + 2] >= 245);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (isBg((y * w + x) * 4)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h };
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** ขนาดหลังย่อให้อยู่ในเพดาน (ไม่ขยายรูปเล็ก — ขยายแล้วแตกเหมือนเดิม) */
export function fitWithin(w: number, h: number, maxW: number = LOGO_TARGET.maxW, maxH: number = LOGO_TARGET.maxH): { w: number; h: number } {
  const s = Math.min(1, maxW / w, maxH / h);
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/**
 * คำเตือนหลังเตรียมรูป (เหลือง · ไม่บล็อก) — ประโยคตัดสินที่นี่ที่เดียว (D84/D91)
 * @param w,h ขนาดหลังตัดขอบ/ย่อ (= ขนาดที่จะอัปจริง)
 */
export function logoShapeHints(w: number, h: number, transparent: boolean): string[] {
  const out: string[] = [];
  if (h < LOGO_TARGET.minH) out.push(`รูปสูงแค่ ${h} px — บนเอกสารที่พิมพ์อาจแตก/เบลอ แนะนำสูง 300 px ขึ้นไป`);
  if (w / h > LOGO_TARGET.maxRatio) out.push(`รูปยาว ${(w / h).toFixed(1)}:1 — ตัวหนังสือในโลโก้จะเล็กมาก แนะนำไม่ยาวเกิน 4:1`);
  if (h / w > 1.3) out.push("โลโก้แนวตั้งจะดูเล็กบนหัวเอกสาร (หัวกระดาษเตี้ย) — แนะนำแบบแนวนอนหรือสี่เหลี่ยม");
  if (!transparent) out.push("พื้นรูปไม่โปร่ง — บนแถบเมนูโหมดมืดจะเห็นเป็นกล่องพื้นขาว แนะนำ PNG พื้นโปร่ง");
  return out;
}

export type PreparedLogo = {
  file: File;
  /** ขนาดที่จะอัปจริง */
  w: number;
  h: number;
  origW: number;
  origH: number;
  trimmed: boolean;
  resized: boolean;
  hints: string[];
};

/**
 * ตัดขอบว่าง + ย่อ ในเบราว์เซอร์ · ถอดรหัสรูปไม่ได้ (ไม่ใช่รูป) = คืน null ให้ server ตอบข้อความที่ถูกต้องเอง
 * ★ มีพื้นโปร่ง = PNG (ใหญ่เกิน 1 MB ⇒ WebP ซึ่งเก็บพื้นโปร่งได้) · ทึบ = JPEG 0.9
 */
export async function prepareLogoFile(file: File, maxBytes: number): Promise<PreparedLogo | null> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return null;
  }
  const origW = bmp.width, origH = bmp.height;
  const src = document.createElement("canvas");
  src.width = origW;
  src.height = origH;
  const sctx = src.getContext("2d", { willReadFrequently: true });
  if (!sctx) return null;
  sctx.drawImage(bmp, 0, 0);
  bmp.close();
  const data = sctx.getImageData(0, 0, origW, origH).data;
  const transparent = hasTransparency(data);
  const box = trimBox(data, origW, origH, transparent);
  const out = fitWithin(box.w, box.h);
  const trimmed = box.w < origW || box.h < origH;
  const resized = out.w < box.w || out.h < box.h;

  const dst = document.createElement("canvas");
  dst.width = out.w;
  dst.height = out.h;
  const dctx = dst.getContext("2d");
  if (!dctx) return null;
  dctx.imageSmoothingQuality = "high";
  dctx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, out.w, out.h);

  const toBlob = (type: string, q?: number) => new Promise<Blob | null>((r) => dst.toBlob(r, type, q));
  let blob = transparent ? await toBlob("image/png") : await toBlob("image/jpeg", 0.9);
  if (blob && blob.size > maxBytes) blob = await toBlob("image/webp", 0.9);
  if (!blob) return null;
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  const base = file.name.replace(/\.[^.]+$/, "") || "logo";
  return {
    file: new File([blob], `${base}.${ext}`, { type: blob.type }),
    w: out.w,
    h: out.h,
    origW,
    origH,
    trimmed,
    resized,
    hints: logoShapeHints(out.w, out.h, transparent),
  };
}

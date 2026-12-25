/**
 * สถานะของการ์ดตอนถูกเปิดซ้ำ (D239) — ใช้ทั้งในการ์ด (เบราว์เซอร์) และ server · ไม่มี I/O
 *
 * แชทเก่าที่เปิดกลับมา Claude ส่งข้อมูลชุดเดิมให้การ์ด แต่ไม่บอกว่าผู้ใช้เคยกดบันทึกแล้ว
 * ⇒ การ์ดถาม server หนึ่งครั้ง (card_open) ก่อนวาดฟอร์ม · บันทึกแล้ว = เหลือบรรทัดเดียว
 * 🚨 เช็กไม่ได้ ≠ ยังไม่บันทึก (D89) — ห้ามขึ้นว่าบันทึกแล้ว และห้ามมีปุ่มบันทึกจนกว่าจะเช็กได้
 * ★ ค่าที่จำไว้ในเครื่องเป็นแค่ทางลัด: จำเฉพาะ "บันทึกแล้ว/ยกเลิกแล้ว" ไม่จำ "ยังไม่บันทึก"
 */
import { isContactCard, type CardData } from "./cardView";
import { isPosCard } from "./pos";
import { isBarCard } from "./bar";

export const CARD_KINDS = ["bill", "contact", "pos", "bar_receive", "bar_prep", "bar_count", "bar_bill"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export type CardState = "none" | "saved" | "void";
export type CardStatus = { state: CardState; ref: string | null };

/** คำถามที่การ์ดส่งไปถาม server */
export type CardAsk = { tenant_slug: string; kind: CardKind; entity_id?: string; key: string; args: Record<string, unknown> };

/** การ์ดใบนี้ต้องถามอะไร · "legacy" = การ์ดบิลรุ่นก่อนมีรหัส เช็กไม่ได้ · null = ไม่ใช่การ์ดของเรา */
export function cardAsk(sc: unknown): CardAsk | "legacy" | null {
  if (isBarCard(sc)) {
    const base = { tenant_slug: sc.tenant_slug, entity_id: sc.entity_id, kind: sc.card };
    if (sc.card === "bar_bill") return { ...base, key: sc.sale_no, args: {} };
    // กรองของที่แช่ไว้ = ล็อตเดิมเปลี่ยนสถานะ (ไม่ใช้รหัสการ์ด) ⇒ ดูจากล็อต
    return { ...base, key: sc.key, args: sc.card === "bar_prep" && sc.args.mode === "finish" ? { batch_id: sc.batch_id } : {} };
  }
  if (isPosCard(sc)) {
    return { tenant_slug: sc.tenant_slug, entity_id: sc.entity_id, kind: "pos", key: sc.previewed_at, args: { customer_id: sc.customer.id, total: sc.totals.grand_total } };
  }
  if (isContactCard(sc)) {
    const args = { ...sc.input, ...(sc.link ? { link_tx_id: sc.link.tx_id } : {}) };
    // ไม่มีรหัส: คู่ค้ากันซ้ำด้วยทะเบียนอยู่แล้ว · เปิดการ์ดมาก็มีในทะเบียนอยู่ก่อน = มีชื่ออยู่ไม่ได้แปลว่าการ์ดนี้กดแล้ว
    return { tenant_slug: sc.tenant_slug, kind: "contact", key: "", args: { ...args, had_existing: Boolean(sc.existing) } };
  }
  const b = sc as CardData | undefined;
  if (!b || typeof b !== "object" || b.v !== 1 || !b.draft) return null;
  if (!b.key) return "legacy";
  return { tenant_slug: b.tenant_slug, entity_id: b.draft.entity_id, kind: "bill", key: b.key, args: b.draft as unknown as Record<string, unknown> };
}

/** ชื่อช่องที่จำในเครื่อง — ต่างลูกค้า/ต่างการ์ด ต้องไม่ชนกัน */
export function cardMemoryKey(a: CardAsk): string {
  return `insep-card:${a.tenant_slug}:${a.entity_id && a.kind !== "bill" ? a.entity_id : ""}:${a.kind}:${a.key || JSON.stringify(a.args)}${a.kind === "pos" ? `:${JSON.stringify(a.args)}` : ""}`;
}

/** อ่านค่าที่จำไว้ — ผิดรูปหรือเป็น "ยังไม่บันทึก" = เหมือนไม่เคยจำ (ต้องถาม server) */
export function readMemory(raw: string | null): CardStatus | null {
  try {
    const x = JSON.parse(raw ?? "") as { state?: unknown; ref?: unknown };
    if (x.state !== "saved" && x.state !== "void") return null;
    return { state: x.state, ref: typeof x.ref === "string" && x.ref ? x.ref : null };
  } catch {
    return null;
  }
}

/** ผลจาก server → สถานะ · ไม่ใช่รูปแบบที่รู้จัก = null (ถือว่าเช็กไม่ได้ ห้ามเดาว่ายังไม่บันทึก) */
export function readStatus(sc: unknown): CardStatus | null {
  const x = sc as { state?: unknown; ref?: unknown } | undefined;
  if (!x || (x.state !== "none" && x.state !== "saved" && x.state !== "void")) return null;
  return { state: x.state, ref: typeof x.ref === "string" && x.ref ? x.ref : null };
}

export type CardLine = { text: string; tone: "ok" | "warn" | "mute"; button: string | null };

const VOID_WORD: Record<CardKind, string> = {
  bill: "บิลนี้บันทึกแล้ว แต่ถูกยกเลิกภายหลัง",
  contact: "คู่ค้านี้ถูกลบแล้ว",
  pos: "ขายแล้ว แต่ออเดอร์ถูกยกเลิกภายหลัง",
  bar_receive: "บันทึกแล้ว แต่ถูกยกเลิกภายหลัง",
  bar_prep: "บันทึกแล้ว แต่ล็อตนี้ถูกยกเลิกภายหลัง",
  bar_count: "บันทึกแล้ว แต่ถูกยกเลิกภายหลัง",
  bar_bill: "บิลนี้ถูกยกเลิกแล้ว",
};

/** บรรทัดเดียวที่แสดงแทนการ์ด — ทุกแบบไม่มีปุ่มบันทึก */
export function statusLine(kind: CardKind, s: { state: "saved" | "void"; ref: string | null }, fromMemory: boolean): CardLine {
  const ref = s.ref ? ` · ${s.ref}` : "";
  // จำจากเครื่อง = จริง ณ ตอนที่จำ (บิลอาจถูกยกเลิกทีหลัง) ⇒ ให้กดเช็กล่าสุดเองได้
  const button = fromMemory ? "เช็กล่าสุด" : null;
  return s.state === "void"
    ? { text: VOID_WORD[kind] + ref, tone: "warn", button }
    : { text: (kind === "contact" ? "อยู่ในทะเบียนแล้ว" : "บันทึกแล้ว") + ref, tone: "ok", button };
}
export const CHECKING_LINE: CardLine = { text: "กำลังเช็กสถานะการ์ด…", tone: "mute", button: null };
export const UNKNOWN_LINE: CardLine = { text: "ยังเช็กสถานะไม่ได้", tone: "warn", button: "ลองใหม่" };
export const LEGACY_LINE: CardLine = { text: "การ์ดเก่า · เช็กในแอปว่าบันทึกแล้วหรือยัง ถ้ายังให้ Claude เปิดการ์ดใหม่", tone: "mute", button: null };

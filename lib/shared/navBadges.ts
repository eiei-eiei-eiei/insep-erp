/**
 * D251 — เลขแดงบนแถบล่าง = "งานที่ต้องลงมือทำ" ของแต่ละหน้า (ตรรกะล้วน ไม่มี React/DOM)
 *
 * กติกา (ผู้ใช้เลือก 2026-12-30):
 *   · ขึ้นเฉพาะงานที่ต้องทำต่อ (เกินกำหนด · รอออกเอกสาร · รอส่งของ) ไม่ใช่จำนวนของทั้งหมด
 *   · ทำเสร็จ = เลขหาย
 * 🚨 อ่านไม่ได้ ≠ 0 (D89) — หน้าที่อ่านไม่ได้ส่ง `null` แล้วแถบไม่ขึ้นอะไรเลย · 0 = ไม่มีงาน ก็ไม่ขึ้น
 *    (แถบเล็กเกินกว่าจะบอกว่า "อ่านไม่ได้" — หน้าจริงของงานนั้นมีแถบแดงบอกอยู่แล้ว)
 * ★ key = `NavPage.id` ใน navBar.ts · ตัวอ่านของแต่ละแอปอยู่ `lib/<แอป>/navBadges.ts`
 */
import type { Role } from "./roles";
import type { createClient } from "@/lib/supabase/server";

export type NavBadges = Record<string, number | null>;
export type BadgeDb = Awaited<ReturnType<typeof createClient>>;
/** อ่านด้วยสิทธิ์ผู้ใช้ (RLS) ในกิจการที่แอปนั้นเลือกอยู่ */
export type BadgeReader = (db: BadgeDb, entityId: string, role: Role) => Promise<NavBadges>;

/** งานหนึ่งอ่านไม่ได้ = งานนั้นไม่ขึ้นเลข งานอื่นยังขึ้นปกติ */
export async function readBadges(jobs: Record<string, () => Promise<number>>, onFail: (page: string, e: unknown) => void): Promise<NavBadges> {
  const out: NavBadges = {};
  await Promise.all(Object.entries(jobs).map(async ([page, read]) => {
    out[page] = await read().catch((e) => { onFail(page, e); return null; });
  }));
  return out;
}

/** ตัวหนังสือในจุดแดง · ไม่ต้องขึ้น = null */
export function badgeText(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  return n > 99 ? "99+" : String(Math.floor(n));
}
/** เลขของปุ่ม "เพิ่มเติม" = ผลรวมของหน้าที่อยู่ในนั้น (หน้าที่ถูกย้ายออกจากแถบต้องไม่เงียบไปด้วย) */
export function moreBadge(inMore: readonly { id: string }[], badges: NavBadges): number {
  return inMore.reduce((n, p) => n + (badges[p.id] ?? 0), 0);
}

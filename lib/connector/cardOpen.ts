import "server-only";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { mapDbError } from "@/lib/shared/dbError";
import { CARD_KINDS, type CardKind, type CardStatus } from "./cardStatus";
import { entityDbFor, type Ctx } from "./entityDb";

/**
 * card_open — การ์ดถามครั้งเดียวก่อนวาด (D239)
 * · บันทึกแล้ว / ยกเลิกแล้ว ⇒ คืนแค่ { state, ref } ไม่อ่านลิสต์อะไรเลย
 * · ยังไม่บันทึก ⇒ การ์ดบิลได้ลิสต์หมวด/บัญชี/งานกลับไปในคำตอบเดียวกัน (การ์ดอื่นมีข้อมูลครบอยู่แล้ว)
 * 🚨 อ่านไม่ได้ = isError เสมอ ห้ามตอบ "none" (การ์ดจะเปิดปุ่มบันทึก)
 * 🚨 ไม่ใช่ด่านกันบันทึกซ้ำ — ด่านจริงอยู่ที่ตัวบันทึกแต่ละตัว/unique index ใน DB
 */
const text = (s: string, isError = false) => ({ content: [{ type: "text" as const, text: s }], ...(isError ? { isError: true } : {}) });
const SAVED = "บันทึกแล้ว";

/** บิลที่การ์ดใบนี้บันทึกไว้ (transactions.idempotency_key · RLS ของผู้ใช้) */
export const billCardKey = (key: string) => `claude-card:${key}`;
export async function billByCardKey(db: SupabaseClient, key: string): Promise<CardStatus | string> {
  const r = await db.from("transactions").select("tx_id, status").eq("idempotency_key", billCardKey(key)).maybeSingle();
  if (r.error) return "เช็กสถานะบิลไม่สำเร็จ: " + mapDbError(r.error);
  return !r.data ? { state: "none", ref: null } : { state: r.data.status === "ยกเลิก" ? "void" : "saved", ref: String(r.data.tx_id) };
}

/**
 * ออเดอร์หน้าร้านที่ขายจากการ์ดใบนี้ — ลูกค้า + ยอดเดียวกัน สร้างหลังเปิดการ์ด (D177)
 * ★ นับออเดอร์ที่ถูกยกเลิกด้วย: ขายแล้วยกเลิก = การ์ดเดิมต้องขายซ้ำไม่ได้ (จะขายอีกให้เปิดการ์ดใหม่)
 */
export async function posByCard(db: SupabaseClient, a: { since: string; customerId: string; total: number }): Promise<(CardStatus & { status?: string }) | string> {
  const since = new Date(a.since);
  if (Number.isNaN(since.getTime())) return "previewed_at ไม่ถูกต้อง — ให้ Claude เปิดการ์ดใหม่";
  const r = await db.from("sales_orders").select("qu_no, order_no, status")
    .eq("customer_id", a.customerId).eq("grand_total", a.total).eq("remarks", "ขายหน้าร้าน")
    .gte("created_at", since.toISOString()).order("created_at").order("qu_no").limit(20);
  if (r.error) return "ตรวจการขายซ้ำไม่สำเร็จ: " + mapDbError(r.error);
  const rows = r.data ?? [];
  const hit = rows.find((x) => x.status !== "ยกเลิก") ?? rows[0];
  if (!hit) return { state: "none", ref: null };
  return { state: hit.status === "ยกเลิก" ? "void" : "saved", ref: String(hit.order_no || hit.qu_no), status: String(hit.status) };
}

const BAR_STATE: Record<string, CardStatus["state"]> = { เปิดอยู่: "none", กำลังแช่: "none", ปกติ: "saved", เสร็จแล้ว: "saved", ยกเลิก: "void" };

async function barStatus(ctx: Ctx, kind: CardKind, entityId: string, key: string, args: Record<string, unknown>): Promise<CardStatus | string> {
  const e = await entityDbFor(ctx, entityId);
  if (typeof e === "string") return e;
  const batch = kind === "bar_prep" ? String(args.batch_id ?? "") : "";
  if (kind === "bar_bill" || batch) {
    const r = batch
      ? await e.db.from("bar_prep_batch").select("status").eq("entity_id", e.entity.id).eq("batch_id", batch).maybeSingle()
      : await e.db.from("bar_sale").select("status").eq("entity_id", e.entity.id).eq("sale_no", key).maybeSingle();
    if (r.error) return "เช็กสถานะไม่สำเร็จ: " + mapDbError(r.error);
    const ref = batch || key;
    if (!r.data) return `ไม่พบ ${ref} ในกิจการ ${e.entity.id}`;
    const state = BAR_STATE[String(r.data.status)];
    return state ? { state, ref: state === "none" ? null : ref } : `ไม่รู้จักสถานะ ${r.data.status}`;
  }
  const r = await e.db.rpc("fn_bar_card_status", { p_entity: e.entity.id, p_kind: kind, p_key: key });
  if (r.error) return "เช็กสถานะไม่สำเร็จ: " + mapDbError(r.error);
  return r.data as CardStatus;
}

export type CardOpeners = {
  /** การ์ดบิลที่ยังไม่บันทึก → ข้อมูลเต็ม (ลิสต์ตัวเลือก + ตรวจใหม่) */
  bill: (draft: Record<string, unknown>) => Promise<Record<string, unknown> | string>;
  /** การ์ดคู่ค้า: อยู่ในทะเบียนแล้วหรือยัง */
  contact: (args: Record<string, unknown>) => Promise<CardStatus | string>;
};

export function registerCardOpen(server: McpServer, ctx: Ctx, uri: string, open: CardOpeners): void {
  const { me } = ctx;
  const allowed: Record<CardKind, boolean> = {
    bill: me.access.accounting, contact: me.access.accounting, pos: me.access.salesWrite,
    bar_receive: me.access.barWrite, bar_prep: me.access.barWrite, bar_count: me.access.barWrite, bar_bill: me.access.barWrite,
  };
  registerAppTool(
    server, "card_open",
    {
      title: "เช็กสถานะการ์ด (การ์ด)",
      description: "Tell a reopened card whether it was already saved (called by the card before it draws).",
      inputSchema: {
        tenant_slug: z.string(), kind: z.enum(CARD_KINDS), entity_id: z.string().optional(),
        key: z.string().max(80), args: z.record(z.string(), z.unknown()).default({}),
      },
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: uri, visibility: ["app"] } },
    },
    async (a) => {
      if (a.tenant_slug.trim().toLowerCase() !== me.tenantSlug.toLowerCase()) return text(`การ์ดนี้เป็นของ "${a.tenant_slug}" แต่เชื่อมต่ออยู่กับ ${me.tenantSlug}`, true);
      if (!allowed[a.kind]) return text("ไม่มีสิทธิ์ใช้การ์ดนี้", true);
      try {
        const s = await status(a);
        if (typeof s === "string") return text(s, true);
        const out: Record<string, unknown> = { state: s.state, ref: s.ref };
        if (s.state === "none" && a.kind === "bill") {
          const card = await open.bill(a.args);
          if (typeof card === "string") return text(card, true);
          out.card = card;
        }
        return { ...text(s.state === "none" ? "ยังไม่บันทึก" : `${SAVED} ${s.ref ?? ""}`), structuredContent: out };
      } catch (err) {
        return text((err as Error).message, true);
      }
    },
  );

  async function status(a: { kind: CardKind; entity_id?: string; key: string; args: Record<string, unknown> }): Promise<CardStatus | string> {
    if (a.kind === "contact") return open.contact(a.args);
    if (a.key.trim().length < (a.kind === "bar_bill" ? 1 : 8)) return "การ์ดนี้ไม่มีรหัส — ให้ Claude เปิดการ์ดใหม่";
    if (a.kind === "bill") return billByCardKey(ctx.db, a.key);
    if (a.kind === "pos") {
      const e = await entityDbFor(ctx, a.entity_id, "sales");
      if (typeof e === "string") return e;
      return posByCard(e.db, { since: a.key, customerId: String(a.args.customer_id ?? ""), total: Number(a.args.total) });
    }
    return barStatus(ctx, a.kind, a.entity_id ?? "", a.key, a.args);
  }
}

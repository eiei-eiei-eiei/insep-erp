import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendLineToTenant, lineTargetsOfTenant } from "@/lib/line";
import { lineTargetKey } from "@/lib/shared/lineTarget";
import { hasModule } from "@/lib/shared/workspaces";
import { bangkokDateISO } from "@/lib/shared/datetime";
import {
  STOCK_CHECK_ACTION,
  STOCK_DRIFT_ACTION,
  stockCheckKey,
  stockDriftKey,
  stockDriftMessage,
  summarizeByEntity,
  type CheckPayload,
  type DriftBlock,
  type DriftRow,
} from "@/lib/production/stockCheck";

/**
 * cron — ตรวจ + ซ่อมสต็อกสินค้าผลิต สัปดาห์ละครั้ง (D225 · อา. 03:00 น. ไทย · `vercel.json`)
 *
 * ── ทำไมต้องมี ──────────────────────────────────────────────────────────────
 * `stock_product` เป็นยอดสะสมที่ trigger บน `log_product` บวก/ลบให้ — ถ้ามีทางไหนเขียนผ่านตัวนับไม่ได้
 * (ปิด trigger ตอน restore · แก้ใน SQL editor · บั๊กในอนาคต) ยอดจะเพี้ยนเงียบ ๆ และฝ่ายขายตัดของจากยอดนี้
 * ระบบเดิมมี `weeklyRecomputeStock` · ที่นี่เคยเขียนไว้ว่าจะใช้ pg_cron แต่ไม่เคยติดตั้ง (D99)
 *
 * ── หลัก: สต็อกเพี้ยน = มีบั๊ก ห้ามกลบ (เจ้าของตัดสิน Q1/Q2) ─────────────────────
 * ตรวจก่อน (`fn_stock_drift` อ่านอย่างเดียว) → ไม่เพี้ยน = ไม่เขียน stock_product เลย
 * เพี้ยน → **จดหลักฐานก่อน** (STOCK_DRIFT) → `recompute_stock_product(p_tenant)` ตัวเดิม → ตรวจซ้ำ → LINE ต่อกิจการ
 * 🪤 ลำดับ "จดก่อน ซ่อมทีหลัง" ตรงข้าม tax-reminder โดยตั้งใจ: ที่นั่นการจด = ตัวปิดเสียง ·
 *    ที่นี่การจด = หลักฐาน — ซ่อมก่อนแล้วจดพลาด เบาะแสว่าเพี้ยนตรงไหนหายไปพร้อมค่าเดิม
 *
 * ── ความปลอดภัย (แบบเดียวกับ tax-reminder) ───────────────────────────────────
 * 🚨 service role (ข้าม RLS) ⇒ `CRON_SECRET` ไม่ตั้ง = 503 ปิดตาย · middleware ปล่อย `/api/cron/*` ⇒ ที่นี่คือด่านเดียว
 * 🚨 tenant ทุกตัวมาจากแถวในตาราง `tenants` เท่านั้น — ไม่มีพารามิเตอร์ใดจากคำขอไหลเข้า tenant/กิจการ
 * 🚨 เรียก recompute **ต้องส่ง p_tenant เสมอ** — ไม่ส่ง = ซ่อมทั้งฐานทุกลูกค้าในคำสั่งเดียว
 *
 * ── กันโดนตัดกลางทาง (Vercel Hobby สูงสุด 300 วิ) ─────────────────────────────
 * ทีละ tenant · จดผลทันทีต่อ tenant · เกินงบ 240 วิ หยุดเริ่มเจ้าใหม่ · เรียงเจ้าที่ตรวจจบล่าสุดเก่าสุดก่อน ·
 * เรียกซ้ำวันเดียวกันได้ (เจ้าที่จองแล้วข้าม) · recompute เป็น transaction เดียวฝั่ง DB (ไม่มีสต็อกครึ่ง ๆ)
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const BUDGET_MS = 240_000;

type Report = {
  tenant: string;
  result: "ok" | "drift" | "skipped" | "error" | "not_started";
  drift?: number;
  fixed?: boolean;
  line_sent?: boolean | null;
  note?: string;
};

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "ยังไม่ได้ตั้ง CRON_SECRET — งานตรวจสต็อกอัตโนมัติถูกปิดไว้" },
      { status: 503 },
    );
  }
  if ((req.headers.get("authorization") ?? "") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const today = bangkokDateISO();
  const admin = createAdminClient();
  const report: Report[] = [];

  const { data: tenants, error } = await admin
    .from("tenants")
    .select("id, slug, is_active, is_platform, modules_enabled");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  // เรียงเจ้าที่ตรวจจบล่าสุดเก่าสุดก่อน (ไม่เคยตรวจ = ก่อนสุด) — รอบที่ไม่ครบจะได้ไม่ทิ้งเจ้าเดิมซ้ำทุกสัปดาห์
  // อ่านไม่ได้ = ใช้ลำดับเดิม (ลำดับเป็นแค่การจัดคิว ไม่ใช่ความถูกต้อง) แต่บอกในรายงาน
  const lastDone = new Map<string, string>();
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const lastRes = await admin
    .from("integration_log")
    .select("tenant_id, created_at")
    .eq("action", STOCK_CHECK_ACTION)
    .eq("status", "ok")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (lastRes.error) {
    report.push({ tenant: "-", result: "error", note: `อ่านรอบตรวจก่อนหน้าไม่ได้ (ใช้ลำดับเดิม) — ${lastRes.error.message}` });
  }
  for (const r of lastRes.data ?? []) {
    if (!lastDone.has(r.tenant_id as string)) lastDone.set(r.tenant_id as string, r.created_at as string);
  }
  const queue = (tenants ?? [])
    .filter((t) => !t.is_platform && hasModule(t.modules_enabled as string[] | null, "production"))
    .sort((a, b) => (lastDone.get(a.id as string) ?? "").localeCompare(lastDone.get(b.id as string) ?? ""));

  for (const t of queue) {
    const slug = t.slug as string;
    if (Date.now() - started > BUDGET_MS) {
      report.push({ tenant: slug, result: "not_started", note: "เกินงบเวลา — เรียก route นี้ซ้ำวันนี้เพื่อทำต่อ" });
      continue;
    }
    try {
      report.push(await checkTenant(t.id as string, slug, t.is_active !== false));
    } catch (e) {
      report.push({ tenant: slug, result: "error", note: e instanceof Error ? e.message : String(e) });
    }
  }

  return NextResponse.json({ ok: true, date: today, dry, elapsed_ms: Date.now() - started, tenants: report });

  // ── ต่อ tenant ────────────────────────────────────────────────────────────
  async function checkTenant(tenantId: string, slug: string, active: boolean): Promise<Report> {
    const readDrift = async (): Promise<{ rows: DriftRow[] } | { error: string }> => {
      const r = await admin.rpc("fn_stock_drift", { p_tenant: tenantId });
      if (r.error) return { error: r.error.message };
      return { rows: ((r.data ?? []) as DriftRow[]).map((x) => ({ ...x, stored: Number(x.stored), expected: Number(x.expected) })) };
    };

    if (dry) {
      const d = await readDrift();
      if ("error" in d) return { tenant: slug, result: "error", note: `ตรวจไม่สำเร็จ — ${d.error}` };
      return { tenant: slug, result: d.rows.length ? "drift" : "ok", drift: d.rows.length, note: "dry-run: ไม่จด ไม่ซ่อม ไม่ส่ง LINE" };
    }

    // 0) จองรอบ — ชน unique = มีรอบอื่นจองวันนี้แล้ว (ยิงซ้อน/ทำไปแล้ว) → ข้าม
    const claim = await admin
      .from("integration_log")
      .insert({
        tenant_id: tenantId,
        action: STOCK_CHECK_ACTION,
        idempotency_key: stockCheckKey(today),
        status: "ok",
        message: "กำลังตรวจ",
        payload: { state: "checking" } satisfies CheckPayload,
      })
      .select("id")
      .single();
    if (claim.error) {
      if (claim.error.code === "23505") return { tenant: slug, result: "skipped", note: "วันนี้ตรวจไปแล้ว/มีรอบอื่นกำลังตรวจ" };
      return { tenant: slug, result: "error", note: `จองรอบไม่สำเร็จ — ${claim.error.message}` };
    }
    const checkId = claim.data.id as number;
    const save = async (payload: CheckPayload, message: string) => {
      const r = await admin.from("integration_log").update({ payload, message }).eq("id", checkId);
      if (r.error) throw new Error(`จดผลรอบตรวจไม่สำเร็จ — ${r.error.message}`);
    };
    // ล้ม = ปล่อยคีย์ (แถว failed ไม่ติด unique) ให้เรียกซ้ำวันเดียวกันได้ · ข้อความขึ้นบนจอแท็บสต็อก
    const fail = async (message: string): Promise<Report> => {
      await admin.from("integration_log").update({ status: "failed", message }).eq("id", checkId);
      return { tenant: slug, result: "error", note: message };
    };

    // 1) ตรวจ — อ่านไม่ได้ ≠ ไม่เพี้ยน (D89)
    const before = await readDrift();
    if ("error" in before) return fail(`ตรวจไม่สำเร็จ — ${before.error}`);
    if (before.rows.length === 0) {
      await save({ state: "done", entities: {}, remaining: 0, line_sent: null }, "ตรงทุกรายการ");
      return { tenant: slug, result: "ok", drift: 0 };
    }

    // 2) หลักฐานก่อนซ่อม — จดไม่ได้ = ไม่ซ่อม (ซ่อมแล้วค่าเดิมหายไปพร้อมเบาะแส)
    const evidence = await admin
      .from("integration_log")
      .insert({
        tenant_id: tenantId,
        action: STOCK_DRIFT_ACTION,
        idempotency_key: stockDriftKey(checkId),
        status: "ok",
        message: `สต็อกไม่ตรง ${before.rows.length} รายการ (ก่อนซ่อม)`,
        payload: { date: today, before: before.rows },
      })
      .select("id")
      .single();
    if (evidence.error) return fail(`จดหลักฐานไม่สำเร็จ — ไม่ได้ซ่อม (${evidence.error.message})`);
    await save(
      { state: "fixing", entities: summarizeByEntity(before.rows, before.rows) },
      `เจอไม่ตรง ${before.rows.length} รายการ — กำลังคำนวณใหม่`,
    );

    // 3) ซ่อมด้วยตัวเดิม (0074 · service role ผ่านด่าน D99) — ต้องส่ง p_tenant เสมอ
    const fix = await admin.rpc("recompute_stock_product", { p_tenant: tenantId });
    if (fix.error) return fail(`คำนวณสต็อกใหม่ไม่สำเร็จ — ${fix.error.message}`);

    // 4) ตรวจซ้ำ — ต้องว่าง · ไม่ว่าง = สูตรแฝดเพี้ยน (ตัวตรวจกับ recompute คิดไม่ตรงกัน)
    const after = await readDrift();
    if ("error" in after) return fail(`ซ่อมแล้วแต่ตรวจซ้ำไม่สำเร็จ — ${after.error}`);
    const entities = summarizeByEntity(before.rows, after.rows);
    await admin
      .from("integration_log")
      .update({ payload: { date: today, before: before.rows, after: after.rows } })
      .eq("id", evidence.data.id);

    // 5) LINE ต่อปลายทาง (D193) — tenant ถูกระงับ: ตรวจ+ซ่อม แต่ไม่ส่ง (ผู้คุมตัดสิน Q5)
    const lineSent = active ? await notify(tenantId, before.rows, entities) : null;
    await save(
      { state: "done", entities, remaining: after.rows.length, line_sent: lineSent },
      after.rows.length === 0
        ? `เจอไม่ตรง ${before.rows.length} รายการ — คำนวณใหม่แล้ว`
        : `เจอไม่ตรง ${before.rows.length} รายการ — คำนวณใหม่แล้วยังเหลือ ${after.rows.length}`,
    );
    return { tenant: slug, result: "drift", drift: before.rows.length, fixed: after.rows.length === 0, line_sent: lineSent };
  }

  /** ส่งต่อปลายทาง LINE — กิจการที่ใช้กลุ่มเดียวกันรวมข้อความเดียว · คืน true เมื่อส่งได้ครบทุกปลายทาง */
  async function notify(tenantId: string, rows: DriftRow[], entities: CheckPayload["entities"] & object): Promise<boolean> {
    const [entRes, prodRes] = await Promise.all([
      admin.from("entities").select("entity_id, name").eq("tenant_id", tenantId).order("entity_id"),
      admin
        .from("products")
        .select("entity_id, product_id, name")
        .eq("tenant_id", tenantId)
        .in("product_id", [...new Set(rows.map((r) => r.product_id))]),
    ]);
    // ชื่ออ่านไม่ได้ = ยังส่งได้ด้วยรหัส (ข้อความเตือนสำคัญกว่าชื่อสวย)
    const allEntities = (entRes.data ?? []) as { entity_id: string; name: string | null }[];
    const entName = new Map(allEntities.map((e) => [e.entity_id, (e.name ?? "").trim() || e.entity_id]));
    const prodName = new Map(
      ((prodRes.data ?? []) as { entity_id: string; product_id: string; name: string | null }[]).map((p) => [
        `${p.entity_id}|${p.product_id}`,
        p.name ? `${p.name} (${p.product_id})` : p.product_id,
      ]),
    );
    const multi = allEntities.length > 1;

    const targetOf = await lineTargetsOfTenant(tenantId);
    const byDest = new Map<string, string[]>(); // 🚨 คีย์มีโทเคน — ใช้จัดกลุ่มเท่านั้น ห้ามใส่รายงาน/log
    let all = true;
    for (const e of Object.keys(entities)) {
      const t = targetOf?.(e) ?? null;
      if (!t) {
        all = false; // กิจการนี้ไม่มีปลายทาง LINE — ส่งไม่ครบ แต่กิจการอื่นยังต้องได้ข้อความ
        continue;
      }
      const k = lineTargetKey(t);
      byDest.set(k, [...(byDest.get(k) ?? []), e]);
    }

    for (const ents of byDest.values()) {
      const blocks: DriftBlock[] = ents.map((e) => ({
        entityName: multi ? entName.get(e) ?? e : null,
        fixed: entities[e]?.fixed ?? false,
        rows: rows
          .filter((r) => r.entity_id === e)
          .map((r) => ({ name: prodName.get(`${r.entity_id}|${r.product_id}`) ?? r.product_id, stored: r.stored, expected: r.expected })),
      }));
      const sent = await sendLineToTenant(tenantId, ents[0], stockDriftMessage(blocks, today), { withHeader: false });
      all &&= sent;
    }
    return all;
  }
}

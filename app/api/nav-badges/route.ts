import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { currentRole } from "@/lib/shared/guard";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { workspacesFor, type ModuleKey } from "@/lib/shared/workspaces";
import { mustRead } from "@/lib/shared/dbError";
import { toModuleKey } from "@/lib/shared/moduleEntity";
import type { BadgeReader } from "@/lib/shared/navBadges";
import { accountingBadges } from "@/lib/accounting/navBadges";
import { salesBadges } from "@/lib/sales/navBadges";
import { productionBadges } from "@/lib/production/navBadges";
import { payrollBadges } from "@/lib/payroll/navBadges";

/**
 * D251 — เลขแดงบนแถบล่างของแอปหนึ่ง (`?app=accounting`)
 *
 * ★ เป็น GET ไม่ใช่ server action ด้วยเหตุผลเดียวกับ `/api/app-numbers` (action เข้าคิวทีละตัว ขวางปุ่มบันทึก)
 * ★ อ่านด้วยสิทธิ์ของผู้ใช้ (RLS) และกิจการของแอปนั้น (D240)
 */
const READ: Partial<Record<ModuleKey, BadgeReader>> = {
  accounting: accountingBadges,
  sales: salesBadges,
  production: productionBadges,
  payroll: payrollBadges,
};

export async function GET(req: NextRequest) {
  const key = toModuleKey(req.nextUrl.searchParams.get("app"));
  const read = key && READ[key];
  const headers = { "cache-control": "no-store" };
  if (!key || !read) return NextResponse.json({}, { headers });
  const [role, plan] = await Promise.all([currentRole(), getTenantPlan()]);
  if (!workspacesFor(role, plan.modules).some((w) => w.key === key)) return NextResponse.json({}, { headers });
  try {
    const db = await createClient({ module: key });
    const entityId = mustRead(await db.rpc("my_current_entity"), "กิจการของแอป") as string | null;
    return NextResponse.json(entityId ? await read(db, entityId, role) : {}, { headers });
  } catch (e) {
    console.error(`[nav-badges] ${key}:`, e);
    return NextResponse.json({ error: "อ่านไม่สำเร็จ" }, { status: 500, headers });
  }
}

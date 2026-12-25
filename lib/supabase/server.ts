import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { withAuthTimeout } from "./authFetch";
import { ENTITY_COOKIE } from "@/lib/shared/entityWorkspace";
import { APP_MODULE_HEADER, MODULE_ENTITY_COOKIE, entityRequestHeaders, toModuleKey } from "@/lib/shared/moduleEntity";
import type { ModuleKey } from "@/lib/shared/workspaces";

type CookieToSet = { name: string; value: string; options: CookieOptions };

/**
 * Supabase client สำหรับ Server Component / Server Action / Route Handler.
 * อ่าน/เขียน session ผ่าน cookies ของ Next.js
 *
 * D240 — กิจการของคำขอ = กิจการของ **แอปที่ URL นี้อยู่** (middleware แปะ x-insep-module)
 * @param opts.module ระบุแอปเอง · `null` = ไม่ผูกแอป (ถามกิจการกลาง — ใช้ใน layout/หน้าแรก)
 */
export async function createClient(opts: { module?: ModuleKey | null } = {}) {
  const cookieStore = await cookies();
  const appModule = opts.module !== undefined ? opts.module : toModuleKey((await headers()).get(APP_MODULE_HEADER));

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!.trim().replace(/\/+$/, ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    {
      // D135: ขอต่ออายุเซสชันค้างได้ตลอดกาล → หน้า "กำลังโหลด…" ไม่มีวันจบ · มีเพดานแล้วได้ user = null → เด้ง login
      // D187/D240 — "กิจการที่เลือกอยู่" จาก cookie + แอปที่เปิด → header → my_current_entity() ใน DB (0142)
      //   ★ จุดเดียวที่สร้าง client ของแอป (ไม่มี browser client) ⇒ ทุก query/RPC ได้ header นี้
      //   🔒 ไม่ใช่ด่าน — DB ตรวจ tenant + สิทธิ์เองทุกครั้ง · ไม่มี cookie = ไม่แนบ (DB ใช้กิจการล่าสุด/หลัก)
      global: {
        fetch: withAuthTimeout(),
        headers: entityRequestHeaders(
          cookieStore.get(ENTITY_COOKIE)?.value,
          cookieStore.get(MODULE_ENTITY_COOKIE)?.value,
          appModule,
        ),
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // เรียกจาก Server Component (set cookie ไม่ได้) — ปล่อยผ่าน
            // middleware จะ refresh session ให้เอง
          }
        },
      },
    },
  );
}

/**
 * ห่อการเรียกฟังก์ชันใน RLS policy ด้วย `(select …)` — แหล่งเดียว (D199 · migration 0126)
 *
 * ทำไม: Postgres เรียกฟังก์ชันที่อยู่ตรง ๆ ใน `using`/`with check` **ทุกแถว** · ห่อด้วย `(select f())`
 *   = กลายเป็น InitPlan คิดครั้งเดียวต่อคิวรี (แนวทางของ Supabase "RLS performance")
 *   ฟังก์ชันในลิสต์นี้เป็น STABLE ทุกตัว + ไม่ขึ้นกับแถว ⇒ ผลลัพธ์เหมือนเดิมทุกกรณี **สิทธิ์ไม่เปลี่ยน**
 *
 * ใช้โดย:
 *   · `scripts/gen-0126.ts` — แปลง policy ที่ยกจาก DB + พิสูจน์ว่าต่างแค่การห่อ
 *   · `lib/shared/rlsWrap.test.ts` (ไฟล์ migration ใหม่ห้ามมี policy ที่เรียกตรง) + `tests/tenant/rls-wrap.test.ts`
 *     + `npm run db:audit-grants` (อ่าน pg_policies จริงผ่าน `fn_audit_rls_policies()`)
 *
 * 🪤 ห่อได้เฉพาะการเรียกที่ **ไม่ขึ้นกับแถว** — `has_cap(app_setting_cap(kind))` ขึ้นกับคอลัมน์ `kind`
 *    ห่อไม่ได้ (คิดครั้งเดียว = ใช้ค่าของแถวแรกกับทุกแถว = สิทธิ์ผิด) ⇒ has_cap นับเฉพาะอาร์กิวเมนต์ค่าคงที่
 */

/** ฟังก์ชันตัวตนที่ไม่รับอาร์กิวเมนต์ — ห่อได้เสมอ */
export const WRAP_NOARG_FNS = ["my_tenant", "my_current_entity", "my_entities", "my_role", "auth.uid"] as const;

/**
 * อาร์กิวเมนต์ค่าคงที่ของ has_cap ที่รู้จัก:
 *   `'x'::text` (ที่ DB deparse) · `'x'` (ในไฟล์ SQL) · `''x''` (ในสตริงของ format()) · `%L` (format())
 */
const HAS_CAP_CONST_ARG = String.raw`(?:'[^']*'(?:::text)?|''[^']*''(?:::text)?|%L)`;

/** การเรียกที่ห่อได้ — 1 match = 1 การเรียก (ไม่สนว่าห่อแล้วหรือยัง) */
const CALL_SRC =
  String.raw`(?<![\w.])(?:auth\.uid|(?:public\.)?(?:my_tenant|my_current_entity|my_entities|my_role))\(\s*\)` +
  "|" +
  String.raw`(?<![\w.])(?:public\.)?has_cap\(\s*${HAS_CAP_CONST_ARG}\s*\)`;

const callRe = () => new RegExp(CALL_SRC, "gi");

/** ข้อความก่อนหน้าการเรียกเป็น `(select ` / `( SELECT ` = ห่อแล้ว */
const WRAPPED_BEFORE = /\(\s*select\s+$/i;

/** การเรียกที่ยัง **ไม่ห่อ** ในนิพจน์ (คืนข้อความของการเรียก ตามลำดับที่เจอ) */
export function bareCalls(expr: string | null | undefined): string[] {
  if (!expr) return [];
  const out: string[] = [];
  for (const m of expr.matchAll(callRe())) {
    if (!WRAPPED_BEFORE.test(expr.slice(0, m.index))) out.push(m[0]);
  }
  return out;
}

/**
 * ฟังก์ชันที่คืน array + ชนิดของมัน — ใช้ตอนอยู่ใน `= ANY (…)` / `ALL (…)`
 *
 * 🪤 D199 (ล้มตอน --apply ครั้งแรก): `entity_id = ANY ((select my_entities()))` Postgres อ่านเป็น
 *    `ANY (subquery)` (เทียบทีละแถวของ subquery) ไม่ใช่ `ANY (array)` ⇒ "operator does not exist: text = text[]"
 *    ทางแก้: `ANY ((select my_entities())::text[])` — cast ชนิดเดิม Postgres ตัดทิ้ง (no-op) แต่บังคับให้เป็นรูป array
 *    และยังได้ InitPlan (ตรวจด้วย explain verbose แล้ว)
 */
const ARRAY_RESULT: Record<string, string> = { my_entities: "text[]" };
const ANY_BEFORE = /\b(?:any|all|some)\s*\(\s*$/i;
const CLOSE_AFTER = /^\s*\)/;

/** ห่อทุกการเรียกที่ยังไม่ห่อด้วย `(select …)` — ของที่ห่อแล้วไม่แตะ */
export function wrapExpr(expr: string): string {
  let out = "";
  let last = 0;
  for (const m of expr.matchAll(callRe())) {
    const i = m.index!;
    const before = expr.slice(0, i);
    if (WRAPPED_BEFORE.test(before)) continue;
    let w = `(select ${m[0]})`;
    if (ANY_BEFORE.test(before) && CLOSE_AFTER.test(expr.slice(i + m[0].length))) {
      const fn = m[0].replace(/^public\./i, "").replace(/\(.*$/s, "").toLowerCase();
      const t = ARRAY_RESULT[fn];
      if (!t) throw new Error(`ห่อ ${m[0]} ใน ANY/ALL (…) ไม่ได้ — ไม่รู้ชนิด array ของมัน (เติมใน ARRAY_RESULT)`);
      w += `::${t}`;
    }
    out += before.slice(last) + w;
    last = i + m[0].length;
  }
  return out + expr.slice(last);
}

/**
 * ถอดการห่อออกทั้งหมด — ใช้พิสูจน์ว่า "ต่างแค่การห่อ":
 *   unwrapExpr(ใหม่) === unwrapExpr(เดิม)
 * รับทั้งรูปที่เราเขียน `(select f())` และรูปที่ DB deparse `( SELECT f() AS f)`
 */
export function unwrapExpr(expr: string | null | undefined): string | null {
  if (expr == null) return null;
  // cast ชนิดเดิมของฟังก์ชัน array (`(select my_entities())::text[]`) ถอดด้วย — DB ตัดทิ้งเองอยู่แล้ว
  const re = new RegExp(String.raw`\(\s*select\s+(${CALL_SRC})(?:\s+as\s+\w+)?\s*\)(::[a-z_]+\[\])?`, "gi");
  return expr.replace(re, (all: string, call: string, cast: string | undefined) => {
    if (!cast) return call;
    const fn = call.replace(/^public\./i, "").replace(/\(.*$/s, "").toLowerCase();
    return ARRAY_RESULT[fn] && `::${ARRAY_RESULT[fn]}` === cast.toLowerCase() ? call : all;
  });
}

/** แถวจาก `fn_audit_rls_policies()` / pg_policies */
export type PolicyRow = {
  schemaname: string;
  tablename: string;
  policyname: string;
  permissive: string;
  roles: string[];
  cmd: string;
  qual: string | null;
  with_check: string | null;
};

/** policy ใน schema public ที่ยังมีการเรียกไม่ห่อ — ว่าง = ผ่าน */
export function auditPolicies(rows: PolicyRow[]): string[] {
  const problems: string[] = [];
  for (const r of rows) {
    if (r.schemaname !== "public") continue; // storage.objects: postgres ไม่ใช่เจ้าของ แก้ด้วย migration ไม่ได้ (D199)
    const bare = [...bareCalls(r.qual), ...bareCalls(r.with_check)];
    if (bare.length) problems.push(`${r.tablename}.${r.policyname}: เรียกตรงไม่ห่อ (select …) — ${[...new Set(bare)].join(", ")}`);
  }
  return problems;
}

/** quote ชื่อแบบ Postgres `%I` (ชื่อพิมพ์เล็กล้วนไม่ต้อง quote) */
export function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/**
 * D209 — อ่านบิล VAT = 0 + บรรทัดรายการ แล้วคัดกลุ่ม (ใช้ร่วม audit-d209-invat.ts และ fix-d209-invat.ts)
 * ★ สองสคริปต์ต้องเห็นชุดเดียวกันเป๊ะ — ชุดที่แก้ = ชุดที่ผู้ใช้ดูใน audit
 * 🔒 อ่านอย่างเดียว (select)
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { billPlan, lineMismatch, type BillPlan } from "./d209-invat";

export type Tx = {
  tenant_id: string; tx_id: string; source: string | null; status: string; type: string; entity_id: string;
  transaction_date: string; contact_name: string | null; description: string | null;
  vat_amount: number; net_amount: number; amount_after_discount: number; base_amount: number;
};
export type Item = { tenant_id: string; tx_id: string; item_id: string; item_name: string; quantity: number; in_vat: number; ex_vat: number; total_price: number };
/** บิลที่มีบรรทัด in ≠ ex + กลุ่มของบิล + บรรทัดที่ไม่เท่ากัน */
export type Hit = { tx: Tx; plan: BillPlan; bad: Item[] };

export async function collectD209(db: SupabaseClient, ref: string): Promise<{ txCount: number; itemCount: number; hits: Hit[] }> {
  const txs: Tx[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await db.from("transactions")
      .select("tenant_id, tx_id, source, status, type, entity_id, transaction_date, contact_name, description, vat_amount, net_amount, amount_after_discount, base_amount")
      .eq("vat_amount", 0).order("tenant_id").order("tx_id").range(from, from + 999);
    // 🚨 อ่านไม่ได้ ≠ ไม่มีข้อมูล (D89) — โยนออก ไม่สรุปตัวเลขครึ่ง ๆ
    if (r.error) throw new Error(`อ่าน transactions ไม่ได้ (${ref}): ${r.error.message}`);
    txs.push(...(r.data as Tx[]));
    if ((r.data ?? []).length < 1000) break;
  }

  // 🪤 tx_id ซ้ำข้ามลูกค้าได้ — จับคู่ด้วย tenant_id + tx_id เสมอ (บทเรียน D188)
  const k = (tenant: string, tx: string) => `${tenant}|${tx}`;
  const items = new Map<string, Item[]>();
  const byTenant = new Map<string, string[]>();
  for (const x of txs) byTenant.set(x.tenant_id, [...(byTenant.get(x.tenant_id) ?? []), x.tx_id]);
  let itemCount = 0;
  for (const [tenant, ids] of byTenant) {
    for (let i = 0; i < ids.length; i += 100) {
      const r = await db.from("transaction_items").select("tenant_id, tx_id, item_id, item_name, quantity, in_vat, ex_vat, total_price")
        .eq("tenant_id", tenant).in("tx_id", ids.slice(i, i + 100)).order("item_id");
      if (r.error) throw new Error(`อ่าน transaction_items ไม่ได้ (${ref}): ${r.error.message}`);
      // 🪤 PostgREST ตัดที่ 1000 แถวเงียบ ๆ — ครบ 1000 พอดี = อาจขาด ห้ามสรุปต่อ
      if ((r.data ?? []).length >= 1000) throw new Error(`บรรทัดรายการชุดหนึ่งครบ 1000 แถว (${ref}) — อาจถูกตัด ต้องลดขนาดชุด`);
      for (const it of r.data as Item[]) {
        itemCount++;
        const key = k(it.tenant_id, it.tx_id);
        items.set(key, [...(items.get(key) ?? []), { ...it, in_vat: Number(it.in_vat), ex_vat: Number(it.ex_vat), quantity: Number(it.quantity), total_price: Number(it.total_price) }]);
      }
    }
  }

  const hits: Hit[] = [];
  for (const tx of txs) {
    const its = items.get(k(tx.tenant_id, tx.tx_id)) ?? [];
    const bad = its.filter((x) => lineMismatch(x.in_vat, x.ex_vat));
    if (bad.length) hits.push({ tx, plan: billPlan(tx.source, its), bad });
  }
  return { txCount: txs.length, itemCount, hits };
}

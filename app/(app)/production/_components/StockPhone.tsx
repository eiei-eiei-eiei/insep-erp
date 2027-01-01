"use client";

/** สต็อกขวดบนมือถือ (D251) — แตะสินค้า = แผ่นบรรจุ/จ่ายตัวเดียวกับแท็บบรรจุ/จ่าย (บันทึกทางเดียวกัน) */
import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { PRODUCT_TYPES, type Product, type StockRow } from "./types";
import { useProductLog } from "./ProductTab";
import { PackSheet } from "./ProductPhone";
import type { Stock } from "./StockTab";
import { bottleName, PACK_IN } from "@/lib/production/packing";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Stats } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";

const num = (v: number) => v.toLocaleString("th-TH");

export function StockPhone({ active, stock, products, canWrite, f }: { active: boolean; stock: StockRow[]; products: Product[]; canWrite: boolean; f: Stock }) {
  const d = useDateFmt();
  const log = useProductLog(products, canWrite);
  const router = useRouter();
  const { productId, setProductId } = log;
  useEffect(() => { if (!active) setProductId(""); }, [active, setProductId]);
  const chosen = stock.find((s) => s.product_id === productId);

  return (
    <PullRefresh onRefresh={async () => startTransition(() => router.refresh())}>
      <Stats items={[{ label: "สุราบรรจุขวดทั้งหมด", value: `${num(stock.reduce((n, s) => n + Number(s.balance), 0))} ขวด` }, { label: "สินค้า", value: `${stock.length} รายการ` }]} />
      <p className={`my-3 px-1 text-sm ${f.toneClass}`}>{f.auto.text}</p>
      {stock.length === 0 && <p className="py-8 text-center text-sm text-muted">ยังไม่มีข้อมูลสต็อก</p>}
      <div className="space-y-2">
        {stock.map((s) => {
          const n = Number(s.balance), name = s.products ? bottleName(s.products) : s.product_id;
          return (
            <ListCard key={s.product_id} title={name}
              sub={[s.product_id, s.last_updated ? `อัปเดต ${d.dateTime(s.last_updated)}` : "ยังไม่เคยบรรจุ"].join(" · ")}
              amount={<span className={n < 0 ? "text-crit" : undefined}>{num(n)} ขวด</span>}
              onOpen={canWrite ? () => { log.setTransType(PACK_IN); setProductId(s.product_id); } : undefined} openLabel={`บรรจุ/จ่าย ${name}`} />
          );
        })}
      </div>
      <div className="mt-5 border-t border-line-soft pt-4">
        <Button className="min-h-[48px] w-full" disabled={f.pending || !canWrite} onClick={f.recompute}>{f.pending ? "กำลังคำนวณ…" : "คำนวณสต็อกใหม่จากรายการทั้งหมด"}</Button>
        {f.why && <p className="mt-2 text-sm text-warn">{f.why}</p>}
      </div>
      {active && canWrite && chosen && <PackSheet types={PRODUCT_TYPES} balance={Number(chosen.balance)} f={log}
        product={{ product_id: chosen.product_id, name: chosen.products?.name ?? chosen.product_id, degree: chosen.products?.degree ?? null, bottle_size_l: chosen.products?.bottle_size_l ?? null }} />}
    </PullRefresh>
  );
}

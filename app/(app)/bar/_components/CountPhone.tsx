"use client";

/**
 * หน้านับสต็อกบนมือถือ (D248 · รอบ 3) — เลือกว่าจะนับชุดไหน แล้วเปิดหน้านับเต็มจอ (`CountSheet`)
 *
 * ร้านมีวัตถุดิบเป็นร้อยตัว: ไม่ต้องไล่ทั้งตาราง · ระบบหยิบให้คืนละไม่กี่ตัว หรือเดินนับทีละจุดเก็บ
 */
import { useState } from "react";
import { comparePlaces, groupByPlace, NO_PLACE } from "@/lib/bar/places";
import { ItemNames } from "./CountParts";
import { Empty, Help, LoadError, TextBtn } from "@/lib/shared/ui";
import { IconChevronRight } from "@/lib/shared/icons";
import { Button, SkeletonText } from "@/lib/shared/page";
import { CountSheet, type CountSet } from "./CountSheet";
import type { Count } from "./useCount";

export function CountPhone({ c, onSetPlaces }: { c: Count; onSetPlaces: () => void }) {
  const [set, setSet] = useState<CountSet | null>(null);
  const { items, byId, done, plan } = c;
  const pending = Object.keys(c.book).filter((id) => byId.has(id));
  const groups = groupByPlace(items);
  const placed = groups.some((g) => g.place !== null);
  // เรียงตามจุดเก็บ ⇒ เดินนับรอบเดียวไม่ย้อน
  const walk = (ids: string[]) => ids.filter((id) => byId.has(id))
    .sort((a, b) => comparePlaces(byId.get(a)!.place ?? null, byId.get(b)!.place ?? null));
  const picks = plan.data?.picks ?? [];
  const hot = walk(picks.map((p) => p.itemId));
  const open = (title: string, ids: string[], why?: CountSet["why"]) => setSet({ title, ids, why, start: "count" });

  if (items.length === 0) return <Empty>— ยังไม่มีวัตถุดิบ —</Empty>;
  return (
    <div className="space-y-3">
      {c.noStore && (
        <p className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          เครื่องนี้เก็บที่นับค้างไว้ไม่ได้ (โหมดส่วนตัว/พื้นที่เต็ม) — นับแล้วบันทึกก่อนปิดแอป
        </p>
      )}
      {pending.length > 0 && (
        <div className="rounded-xl border border-warn-line bg-card p-4">
          <div className="font-semibold text-ink">นับค้างไว้ {pending.length} ตัว</div>
          <p className="text-sm text-muted">ยังไม่บันทึก — กลับมาทำต่อได้</p>
          <Button tone="primary" className="mt-3 w-full" onClick={() => setSet({ title: "ที่นับค้างไว้", ids: walk(pending), start: "review" })}>
            ตรวจและบันทึก
          </Button>
        </div>
      )}

      <LoadError err={plan.err} onRetry={plan.reload} what="รายการที่ควรนับคืนนี้" />
      {plan.loading && !plan.data ? (
        <div className="rounded-xl border border-line bg-card p-4"><SkeletonText lines={2} what="รายการที่ควรนับคืนนี้" /></div>
      ) : hot.length > 0 && (
        <SetCard
          title="ควรนับคืนนี้"
          ids={hot}
          done={done}
          onOpen={() => open("ควรนับคืนนี้", hot, new Map(picks.map((p) => [p.itemId, p.why])))}
          strong
        >
          <ItemNames items={hot.map((id) => byId.get(id)!)} />
        </SetCard>
      )}

      <div className="flex items-center gap-1 pt-1 text-sm text-muted">
        หรือนับตามจุดเก็บ
        <Help>แบ่งกันนับคนละจุดได้ — แต่ละเครื่องบันทึกเฉพาะตัวที่ตัวเองนับ ไม่ทับกัน</Help>
      </div>
      {placed ? groups.map((g) => (
        <SetCard key={g.label} title={g.label} ids={g.items.map((i) => i.itemId)} done={done} onOpen={() => open(g.label, g.items.map((i) => i.itemId))} />
      )) : (
        <div className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">
          {NO_PLACE} — ตั้งครั้งแรกโดยเลือกหลายตัวแล้วย้ายทีเดียว
          <Button className="mt-2 w-full" onClick={onSetPlaces}>ตั้งจุดเก็บ</Button>
        </div>
      )}
      <SetCard title="ทั้งร้าน" ids={groups.flatMap((g) => g.items.map((i) => i.itemId))} done={done} onOpen={() => open("ทั้งร้าน", groups.flatMap((g) => g.items.map((i) => i.itemId)))} />

      {set && <CountSheet key={set.title} c={c} set={set} onClose={() => setSet(null)} />}
    </div>
  );
}

function SetCard({ title, ids, done, onOpen, strong, children }: {
  title: string;
  ids: readonly string[];
  done: ReadonlySet<string>;
  onOpen: () => void;
  strong?: boolean;
  children?: React.ReactNode;
}) {
  const n = ids.filter((id) => done.has(id)).length;
  return (
    <TextBtn
      tone="inherit"
      onClick={onOpen}
      aria-label={`นับ ${title} — นับแล้ว ${n} จาก ${ids.length} ตัว`}
      className={`block w-full rounded-xl border p-4 text-left active:bg-raised ${strong ? "border-brand bg-brand-soft" : "border-line bg-card"}`}
    >
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{title}</span>
        <span className="tnum shrink-0 text-sm text-muted">{n === ids.length ? "ครบแล้ว " : ""}{n}/{ids.length} ตัว</span>
        <IconChevronRight size={18} className="shrink-0 text-faint" />
      </span>
      {children}
      <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-line-soft">
        <span className="block h-full rounded-full bg-brand" style={{ width: `${ids.length ? (n / ids.length) * 100 : 0}%` }} />
      </span>
    </TextBtn>
  );
}

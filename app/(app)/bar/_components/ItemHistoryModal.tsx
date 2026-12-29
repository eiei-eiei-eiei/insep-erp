"use client";

import { useState } from "react";
import type { BarItem } from "@/lib/bar/types";
import { stockText, numText } from "@/lib/bar/units";
import { receiveHistory, changeText, type ReceiveRecord } from "@/lib/bar/receiveHistory";
import { Empty, Help, LoadError, Modal, ModalCancel, fmt, useRead } from "@/lib/shared/ui";
import { itemMovesAction, itemReceivesAction } from "../actions";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonTable } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { LoadMore, useLoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";

type MoveRow = {
  id: number;
  moved_at: string;
  delta: number;
  qty_after: number;
  reason: string;
  ref_no: string | null;
  note: string | null;
  /** D248 — แถวที่มาจากการนับ: เวลาที่นับจริง */
  counted_at?: string | null;
};

type HistoryView = "price" | "moves";
const VIEW_LABEL: Record<HistoryView, string> = { price: "ราคารับของ", moves: "ความเคลื่อนไหวสต็อก" };

/** ดึงผลจาก action แบบ `{ ok, data }` ให้เข้า `useRead` — ล้ม = throw ให้ `<LoadError>` ขึ้น (D89) */
async function readOrThrow<T>(p: Promise<{ ok: boolean; error?: string; data?: unknown }>): Promise<{ rows: T[]; hasMore: boolean }> {
  const r = await p;
  if (!r.ok) throw new Error(r.error ?? "โหลดไม่สำเร็จ");
  const d = r.data as { rows?: T[]; hasMore?: boolean } | undefined;
  return { rows: d?.rows ?? [], hasMore: Boolean(d?.hasMore) };
}

/**
 * ป๊อปอัพประวัติของวัตถุดิบบาร์ (D126) — เดิมเป็นกล่องต่อท้ายตาราง ต้องเลื่อนลงล่างสุดถึงจะเจอ
 *
 * · **ราคารับของ** (`bar_receive`) — เฉพาะคนที่เห็นต้นทุน · server ตรวจ `bar.config` ซ้ำ
 * · **ความเคลื่อนไหวสต็อก** (`bar_move`) — ทุกคนที่เข้าแท็บคลังได้ (เหมือนเดิม)
 * 🚨 พนักงานบาร์ไม่ได้แม้แต่ปุ่มสลับ และไม่มีการยิง action ราคาเลยสักครั้ง (`skip`)
 */
export function ItemHistoryModal({
  item, canSeeCost, onReceive, onClose,
}: {
  item: BarItem | null;
  canSeeCost: boolean;
  /** มือถือ: ปุ่มลัดไปฟอร์มรับของเข้า */
  onReceive?: () => void;
  onClose: () => void;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const [view, setView] = useState<HistoryView>(canSeeCost ? "price" : "moves");
  const itemId = item?.itemId ?? "";
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 100 (เปลี่ยนวัตถุดิบ = กลับไปเริ่ม)
  const STEP = LIST_STEP.barItemHistory;
  const pageR = useLoadMore(STEP, itemId);
  const pageM = useLoadMore(STEP, itemId);
  const receives = useRead(
    () => readOrThrow<ReceiveRecord>(itemReceivesAction(entityId, itemId, pageR.limit)),
    [itemId, pageR.limit],
    { skip: !canSeeCost || !itemId },
  );
  const moves = useRead(() => readOrThrow<MoveRow>(itemMovesAction(entityId, itemId, pageM.limit)), [itemId, pageM.limit], { skip: !itemId });

  const unit = item?.unit ?? "";
  const unitWord = unit || "หน่วย";
  const priced = receiveHistory(receives.data?.rows ?? []);
  const moveRows = moves.data?.rows ?? [];

  return (
    <Modal
      title={
        <>
          ประวัติ — {item?.name ?? "—"}
          {item && <div className="text-sm font-normal text-muted">คงเหลือ {stockText(item)}</div>}
        </>
      }
      onClose={onClose}
      size="lg"
      footer={
        <>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
          {onReceive && item?.active !== false && <Button tone="primary" onClick={onReceive}>รับของเข้า</Button>}
        </>
      }
    >
      <div>

        {canSeeCost && (
          <div className="mb-3 inline-flex overflow-hidden rounded-md border border-line">
            {(Object.keys(VIEW_LABEL) as HistoryView[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                aria-pressed={view === k}
                className={`px-3 py-1 text-sm ${view === k ? "bg-brand font-medium text-on-brand" : "bg-raised text-muted hover:text-ink"}`}
              >
                {VIEW_LABEL[k]}
              </button>
            ))}
          </div>
        )}

        {view === "price" && canSeeCost ? (
          <>
            <LoadError err={receives.err} onRetry={receives.reload} what="ประวัติราคา" />
            {receives.loading ? (
              <SkeletonTable rows={4} cols={4} what="ประวัติ" />
            ) : priced.length === 0 ? (
              <Empty>— ยังไม่เคยรับของตัวนี้เข้า —</Empty>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="tbl tbl-cards">
                    <thead>
                      <tr>
                        <th>วันที่</th>
                        <th className="text-right">จำนวน</th>
                        <th className="text-right">ราคารวม</th>
                        <th className="text-right">ราคา/หน่วยซื้อ</th>
                        <th className="text-right">
                          <span className="inline-flex items-center gap-1.5">
                            ราคา/{unitWord}
                            <Help>
                              ▲▼ เทียบราคาต่อ {unitWord} กับครั้งก่อนหน้าที่กรอกราคา (ข้ามครั้งที่ไม่ได้กรอก) · ราคาต่อหน่วยซื้อคิดจากขนาดของล็อตนั้นเอง
                            </Help>
                          </span>
                        </th>
                        <th>ร้าน / หมายเหตุ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {priced.map((r) => {
                        const ch = changeText(r.change);
                        const hasPack = r.qtyPack !== null && r.packSize !== null && r.packSize !== 1;
                        const tone =
                          r.change === null || ch === "เท่าเดิม" ? "text-faint" : r.change > 0 ? "text-crit" : "text-ok";
                        return (
                          <tr key={r.id}>
                            <td className="c-t text-sm">{df.date(r.docDate)}</td>
                            <td className="c-k md:text-right text-sm" data-l="จำนวน">
                              {hasPack ? (
                                <>
                                  {numText(r.qtyPack ?? 0)} × {numText(r.packSize ?? 0)} {unit}
                                  <div className="text-xs text-faint">
                                    = {numText(r.qty)} {unit}
                                  </div>
                                </>
                              ) : (
                                `${numText(r.qty)} ${unit}`
                              )}
                            </td>
                            <td className="c-a text-right">
                              {r.perUnit === null ? (
                                <span className="text-xs text-faint">ไม่ได้กรอกราคา</span>
                              ) : (
                                fmt(r.costTotal)
                              )}
                            </td>
                            <td className="c-k md:text-right" data-l="ราคา/หน่วยซื้อ">{hasPack && r.perPack !== null ? fmt(r.perPack) : "—"}</td>
                            <td className="c-k md:text-right" data-l={`ราคา/${unitWord}`}>
                              {r.perUnit === null ? "—" : numText(r.perUnit, 4)}
                              {ch && <div className={`text-xs ${tone}`}>{ch}</div>}
                            </td>
                            <td className="c-s text-sm text-muted">{[r.source, r.note].filter(Boolean).join(" · ")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <LoadMore shown={priced.length} hasMore={Boolean(receives.data?.hasMore)} step={STEP} onMore={pageR.more} pending={receives.refreshing} unit="ครั้ง" />
              </>
            )}
          </>
        ) : (
          <>
            <LoadError err={moves.err} onRetry={moves.reload} what="ประวัติ" />
            {moves.loading ? (
              <SkeletonTable rows={4} cols={4} what="ประวัติ" />
            ) : moveRows.length === 0 ? (
              <Empty>— ยังไม่มีความเคลื่อนไหว —</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards">
                  <thead>
                    <tr>
                      <th>เมื่อไร</th>
                      <th>เหตุผล</th>
                      <th className="text-right">เปลี่ยน</th>
                      <th className="text-right">คงเหลือ</th>
                      <th>อ้างอิง</th>
                    </tr>
                  </thead>
                  <tbody>
                    {moveRows.map((m) => (
                      <tr key={m.id}>
                        <td className="c-s text-sm">{df.dateTime(m.moved_at)}</td>
                        <td className="c-t text-sm">{Number(m.delta) === 0 && m.counted_at ? "นับแล้วตรง" : m.reason}</td>
                        <td className={`c-a text-right ${Number(m.delta) < 0 ? "text-crit" : Number(m.delta) > 0 ? "text-ok" : "text-faint"}`}>
                          {Number(m.delta) > 0 ? "+" : ""}
                          {numText(Number(m.delta))}
                        </td>
                        <td className="c-k md:text-right" data-l="คงเหลือ">{numText(Number(m.qty_after))}</td>
                        <td className="c-s text-sm text-muted">{m.ref_no ?? m.note ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <LoadMore shown={moveRows.length} hasMore={Boolean(moves.data?.hasMore)} step={STEP} onMore={pageM.more} pending={moves.refreshing} />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { SyncRow } from "./types";
import { Card, LoadError } from "./ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { getSyncHistoryAction } from "../actions";
import { IconRefresh } from "@/lib/shared/icons";
import { SkeletonTable, Button } from "@/lib/shared/page";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { usePhone } from "@/lib/shared/usePhone";
import { SYNC_ACTION_LABEL, syncStatus } from "@/lib/sales/syncStatus";
import { SyncPhone } from "./SyncPhone";

export function SyncHistoryTab({ active }: { active: boolean }) {
  const d = useDateFmt();
  const phone = usePhone();
  const [rows, setRows] = useState<SyncRow[]>([]);
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 200 · รีเฟรช = คงจำนวนที่โหลดไว้
  const [limit, setLimit] = useState<number>(LIST_STEP.syncHistory);
  const [hasMore, setHasMore] = useState(false);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);
  const firstLoad = useRef(true);

  function refresh(lim = limit): Promise<void> {
    if (firstLoad.current) setLoading(true);
    setErr(false);
    setMore(true);
    return getSyncHistoryAction(lim)
      .then((d) => {
        setRows(d.rows);
        setHasMore(d.hasMore);
        setLimit(lim);
        setMore(false);
        setLoading(false);
        firstLoad.current = false;
      })
      .catch(() => {
        // 🚨 D89 — ต้องจบสถานะโหลดเสมอ ไม่งั้นค้างที่ "กำลังโหลด…" ตลอดกาล
        setErr(true);
        setLoading(false);
        setMore(false);
        firstLoad.current = false;
      });
  }
  useEffect(() => {
    if (active) void refresh();
    // กลับเข้าแท็บ = โหลดซ้ำด้วยจำนวนเดิม (refresh อ่าน limit ล่าสุดเอง)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const loadMore = <LoadMore shown={rows.length} hasMore={hasMore} step={LIST_STEP.syncHistory} onMore={() => refresh(limit + LIST_STEP.syncHistory)} pending={more} />;

  if (phone) {
    if (loading) return <SkeletonTable rows={5} cols={2} what="ประวัติ" />;
    if (err) return <LoadError err onRetry={refresh} what="ประวัติเชื่อมระบบ" />;
    return <SyncPhone rows={rows} hasMore={hasMore} active={active} more={loadMore} onRefresh={() => refresh()} />;
  }

  return (
    <Card
      title="ประวัติเชื่อมระบบ (แทนหน้าคิว sync เดิม)"
      help="การรับเงิน/จัดส่ง = ลงบัญชี/ตัดสต็อกทันทีใน DB เดียวกัน (ไม่มีคิวให้ยิงเองอีก) — หน้านี้ไว้ตรวจย้อนหลัง"
    >
      <div className="mb-3 flex items-center gap-2">
        <Button tone="secondary" onClick={() => refresh()}><IconRefresh size={15} className="mr-1 inline align-[-2px]" />รีเฟรช
        </Button>
      </div>
      {loading ? (
        <SkeletonTable rows={5} cols={5} what="ประวัติ" />
      ) : err ? (
        <LoadError err onRetry={refresh} what="ประวัติเชื่อมระบบ" />
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards md:min-w-[640px]">
            <thead>
              <tr>
                <th>เวลา</th>
                <th>ประเภท</th>
                <th>อ้างอิง (key)</th>
                <th className="text-center">สถานะ</th>
                <th>รายละเอียด</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="c-s whitespace-nowrap text-faint">{d.dateTime(r.createdAt)}</td>
                  <td className="c-t">{SYNC_ACTION_LABEL[r.action] ?? r.action}</td>
                  <td className="font-mono text-xs text-muted md:whitespace-nowrap">{r.key}</td>
                  <td className="c-a text-center">
                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${r.status === "ok" ? "bg-ok-bg text-ok" : r.status === "duplicate" ? "bg-line text-faint" : "bg-crit-bg text-crit"}`}>
                      {syncStatus(r.status).label}
                    </span>
                  </td>
                  <td className="text-muted">{r.message}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-faint">
                    ยังไม่มีประวัติเชื่อมระบบ
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {loadMore}
        </div>
      )}
    </Card>
  );
}

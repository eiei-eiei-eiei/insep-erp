"use client";

/**
 * แบ่งงวดบนมือถือ (D251) — เห็นทุกกลุ่มเป็นการ์ด (จอคอมต้องเลือกจากช่องค้นก่อน) · แตะ = แผ่นดูทีละงวด
 * ★ วางอย่างเดียว: การอ่านและการยกเลิกอยู่ใน `InstallmentsTab`
 */
import { useState } from "react";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonCard, SkeletonText } from "@/lib/shared/page";
import { BIG, Group as Box, InfoLine, Row } from "@/lib/shared/phoneBits";
import { Modal, SearchInput } from "@/lib/shared/ui";
import type { Group, GroupList } from "./InstallmentsTab";
import { StickyBar, SumLine } from "./phoneParts";
import { LoadError, fmt } from "./ui";

export function InstallmentsPhone(p: {
  active: boolean; canWrite: boolean; pending: boolean;
  list: GroupList | null; listErr: boolean; refresh: () => void;
  poId: string; onOpen: (id: string) => void;
  group: Group; loading: boolean; groupErr: boolean; retry: () => void; onVoid: () => void;
}) {
  const d = useDateFmt();
  const [q, setQ] = useState("");
  const word = q.trim().toLowerCase();
  const rows = (p.list ?? []).filter((g) => !word || `${g.contactName} ${g.description} ${g.poGroupId}`.toLowerCase().includes(word));
  const g = p.group;
  return (
    <div>
      <StickyBar><SearchInput value={q} onChange={setQ} placeholder="ค้นคู่ค้า · รายละเอียด · เลขกลุ่ม" aria-label="ค้นกลุ่มงวด" /></StickyBar>
      <LoadError err={p.listErr} onRetry={p.refresh} what="รายชื่อกลุ่มงวด" />
      {!p.list ? (p.listErr ? <p className="py-6 text-center text-muted">โหลดไม่สำเร็จ</p> : <SkeletonCard rows={4} cols={2} />) : rows.length === 0 ? (
        <p className="py-8 text-center text-muted">{word ? "ไม่พบกลุ่มงวดที่ค้น" : <>ยังไม่มีบิลที่แบ่งงวด<br /><span className="text-sm">สร้างได้ที่หน้าบันทึก → แบ่งจ่ายหลายงวด</span></>}</p>
      ) : (
        <Box label={`${rows.length} กลุ่ม`}>
          {rows.map((x) => (
            <ListCard key={x.poGroupId} flat title={x.contactName || "ไม่ระบุคู่ค้า"} amount={fmt(x.total)}
              sub={<><div>{x.description}</div><div className="text-faint">{d.date(x.date)} · {x.count} งวด · {x.type}</div></>}
              onOpen={() => p.onOpen(x.poGroupId)} openLabel={`ดูกลุ่มงวด ${x.poGroupId}`} />
          ))}
        </Box>
      )}
      {p.active && p.poId && (
        <Modal title={g?.header.contactName || "กลุ่มงวด"} busy={p.pending} onClose={() => p.onOpen("")}
          footer={p.canWrite && g ? <Button tone="danger" className={BIG} disabled={p.pending} onClick={p.onVoid}>ยกเลิกทั้งกลุ่ม</Button> : undefined}>
          <LoadError err={p.groupErr} onRetry={p.retry} what="กลุ่มงวด" />
          {p.loading ? <SkeletonText lines={4} what="กลุ่มงวด" /> : g ? (
            <>
              {g.installments.map((it) => (
                <Row key={it.txId} title={<>งวดที่ {it.installmentNo} · {it.paid ? <span className="text-ok">จ่ายแล้ว</span> : <span className="text-warn">ค้าง</span>}</>} amount={fmt(it.net)}
                  sub={[it.dueDate && `ครบกำหนด ${d.date(it.dueDate)}`, `ฐาน ${fmt(it.base)}`, it.accountType].filter(Boolean).join(" · ")} />
              ))}
              <div className="border-t border-line"><SumLine k="ยอดรวม (ฐาน)" v={fmt(g.totalBase)} bold /></div>
              <InfoLine label="ประเภท">{g.header.type}</InfoLine>
              <InfoLine label="หมวดหมู่">{g.header.category}</InfoLine>
              <InfoLine label="รายละเอียด">{g.header.description}</InfoLine>
              <InfoLine label="เลขกลุ่ม">{g.poGroupId}</InfoLine>
              <p className="mt-2 text-sm text-muted">ชำระแต่ละงวดได้ที่หน้าลูกหนี้-เจ้าหนี้</p>
            </>
          ) : !p.groupErr && <p className="text-sm text-muted">ไม่พบกลุ่มงวด</p>}
        </Modal>
      )}
    </div>
  );
}

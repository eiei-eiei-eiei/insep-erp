"use client";

import { LoadError, useConfirm } from "@/lib/shared/ui";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useEffect, useState } from "react";
import { getInstallmentGroupAction, listInstallmentGroupsAction, voidTransactionAction } from "../actions";
import { Card, Combobox, Field, fmt, useSaver } from "./ui";
import { IconRefresh } from "@/lib/shared/icons";
import { SkeletonCard, SkeletonTable, Button } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { InstallmentsPhone } from "./InstallmentsPhone";

export type Group = Awaited<ReturnType<typeof getInstallmentGroupAction>>;
export type GroupList = Awaited<ReturnType<typeof listInstallmentGroupsAction>>;

/** `canWrite` = สิทธิ์บันทึกบัญชี — ผู้ดูอย่างเดียวไม่เห็นปุ่มยกเลิกทั้งกลุ่ม (D244) */
export function InstallmentsTab({ canWrite, active }: { canWrite: boolean; active: boolean }) {
  const d = useDateFmt();
  const [poId, setPoId] = useState("");
  const [list, setList] = useState<GroupList | null>(null); // null = ยังอ่านไม่เสร็จ
  const phone = usePhone();
  const [group, setGroup] = useState<Group>(null);
  const [loading, setLoading] = useState(false);
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();

  // D245 — อ่านไม่ได้ต้องฟ้อง: เดิมรายชื่อว่างเฉย ๆ / ช่องกลุ่มค้างที่ "กำลังโหลด" ตลอดไป
  const [listErr, setListErr] = useState(false);
  const [groupErr, setGroupErr] = useState(false);
  function refreshList() { setListErr(false); listInstallmentGroupsAction().then(setList).catch(() => setListErr(true)); }
  useEffect(() => { refreshList(); }, []);

  async function load(id: string) {
    setGroupErr(false);
    if (!id) { setGroup(null); return; }
    setLoading(true);
    try { setGroup(await getInstallmentGroupAction(id.trim())); }
    catch { setGroup(null); setGroupErr(true); }
    finally { setLoading(false); }
  }
  async function doVoid() {
    if (!group) return;
    if (!(await ask({ title: "ยกเลิกทั้งกลุ่มงวดนี้?", confirmText: "ยกเลิกทั้งกลุ่ม", cancelText: "กลับ", danger: true }))) return;
    run(() => voidTransactionAction(group.poGroupId), "ยกเลิกกลุ่มงวดเรียบร้อย", () => { setGroup(null); setPoId(""); refreshList(); });
  }

  const open = (id: string) => { setPoId(id); setGroup(null); void load(id); };
  const dialog = <>{confirmNode}</>; // สองหน้าตาใช้กล่องยืนยันเดียวกัน
  if (phone) return (
    <>
      {dialog}
      <InstallmentsPhone active={active} canWrite={canWrite} pending={pending} list={list} listErr={listErr} refresh={refreshList} poId={poId} onOpen={open}
        group={group} loading={loading} groupErr={groupErr} retry={() => void load(poId)} onVoid={doVoid} />
    </>
  );
  return (
    <>
    {/* ก่อนรู้ว่าเป็นมือถือ (server วาดจอคอมมา) มือถือเห็นโครงร่าง ไม่ใช่ฟอร์มจอคอมแวบหนึ่ง */}
    <div className="md:hidden"><SkeletonCard rows={4} cols={2} /></div>
    <div className="max-md:hidden"><div className="space-y-4">
      {dialog}
      <Card title="ดูกลุ่มแบ่งจ่ายงวด" help="สร้างกลุ่มงวดใหม่ได้ที่แท็บ “บันทึก” → ติ๊ก “แบ่งจ่ายหลายงวด” · ชำระแต่ละงวดที่แท็บ “ลูกหนี้-เจ้าหนี้” · กดปุ่มรีโหลด ถ้าเพิ่งสร้างใหม่">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[280px] flex-1">
            <Field label="เลือกกลุ่มงวด">
              <Combobox
                value={poId}
                onChange={(v) => { setPoId(v); load(v); }}
                placeholder={`พิมพ์ค้นกลุ่มงวด (${(list ?? []).length})…`}
                options={(list ?? []).map((g) => ({
                  value: g.poGroupId,
                  label: `${d.date(g.date)} · ${g.contactName || "ไม่ระบุ"} · ${g.count} งวด · ${fmt(g.total)} ${g.description ? `· ${g.description}` : ""}`,
                }))}
              />
            </Field>
          </div>
          <Button tone="secondary" onClick={refreshList} className="mb-0.5"><IconRefresh size={16} /></Button>
        </div>
      </Card>

      <LoadError err={listErr} onRetry={refreshList} what="รายชื่อกลุ่มงวด" />
      <LoadError err={groupErr} onRetry={() => void load(poId)} what="กลุ่มงวด" />
      {loading && <SkeletonTable rows={3} cols={5} what="กลุ่มงวด" />}
      {group === null && !loading && !groupErr && poId && <p className="text-sm text-faint">— ไม่พบกลุ่มงวด —</p>}
      {group && (
        <Card title={`กลุ่มงวด ${group.poGroupId} — ${group.header.contactName}`}>
          <div className="mb-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-3">
            <span>ประเภท: <b>{group.header.type}</b></span>
            <span>หมวดหมู่: <b>{group.header.category}</b></span>
            <span>ยอดรวม: <b>{fmt(group.totalBase)}</b></span>
            <span className="md:col-span-3">รายละเอียด: {group.header.description}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead><tr className="text-left text-faint"><th>งวด</th><th>ครบกำหนด</th><th className="num">ยอด(ฐาน)</th><th className="num">สุทธิ</th><th>สถานะ</th><th>บัญชีที่จ่าย</th></tr></thead>
              <tbody>
                {group.installments.map((it) => (
                  <tr key={it.txId}>
                    <td className="c-t"><span className="md:hidden">งวดที่ </span>{it.installmentNo}</td><td className="c-k whitespace-nowrap" data-l="ครบกำหนด">{d.date(it.dueDate)}</td>
                    <td className="c-k num" data-l="ยอด (ฐาน)">{fmt(it.base)}</td><td className="c-a num">{fmt(it.net)}</td>
                    <td className="c-k" data-l="สถานะ">{it.paid ? <span className="text-ok">จ่ายแล้ว</span> : <span className="text-warn">ค้าง</span>}</td>
                    <td className="c-s"><span className="md:hidden">บัญชีที่จ่าย </span>{it.accountType || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canWrite && <div className="mt-3"><Button tone="danger" onClick={doVoid} disabled={pending}>ยกเลิกทั้งกลุ่ม</Button></div>}
        </Card>
      )}
    </div></div>
    </>
  );
}

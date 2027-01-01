"use client";

/**
 * พนักงาน บนมือถือ (D251 · รอบ 5) — แตะ = แผ่นดูข้อมูล · ปัดขวา/ปุ่มในแผ่น = ฟอร์มแก้
 * ข้อมูล/การบันทึก/ฟอร์มอยู่ `EmployeesTab` — ไฟล์นี้แค่วาง
 */
import type { EmployeeRow } from "../data";
import { allowanceYearsMissing } from "@/lib/payroll/allowance";
import { EMPLOYEE_LEAD, employeeRowActions } from "@/lib/payroll/rowActions";
import { WAGE_LABEL, wageUnit } from "@/lib/payroll/workDays";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconEdit, IconPlus } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { BIG, Group, InfoLine } from "@/lib/shared/phoneBits";
import { Empty, Modal, SearchInput, TextBtn, fmt } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";

export function EmployeesPhone({ rows, total, q, onQuery, today, onNew, onOpen, onEdit }: {
  rows: EmployeeRow[];
  /** ทั้งหมดก่อนค้น — 0 = ยังไม่มีพนักงานเลย (ไม่ใช่ค้นไม่เจอ) */
  total: number;
  q: string;
  onQuery: (q: string) => void;
  today: string;
  onNew: () => void;
  onOpen: (e: EmployeeRow) => void;
  onEdit: (e: EmployeeRow) => void;
}) {
  useTopbar();
  const groups = [
    { label: "ทำงานอยู่", list: rows.filter((e) => e.active) },
    { label: "พ้นสภาพ", list: rows.filter((e) => !e.active) },
  ].filter((g) => g.list.length > 0);
  return (
    <div>
      <div className="sticky top-(--topbar) z-30 -mx-4 mb-1 border-b border-line-soft bg-page px-4 py-2">
        <SearchInput value={q} onChange={onQuery} placeholder="ค้นชื่อพนักงาน…" aria-label="ค้นพนักงาน" />
      </div>
      <div className="flex items-center gap-1 py-1">
        <TextBtn onClick={onNew} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> เพิ่มพนักงาน</TextBtn>
        <span className="ml-auto text-sm text-muted">{rows.length} คน</span>
      </div>
      {groups.map((g, gi) => (
        <Group key={g.label} label={`${g.label} ${g.list.length}`}>
          {g.list.map((e, i) => {
            const missing = e.active ? allowanceYearsMissing(e, today) : [];
            return (
              <ListCard
                key={e.empId}
                flat
                hint={gi === 0 && i === 0}
                title={e.name}
                menuTitle={e.name}
                amount={e.baseWage.toLocaleString()}
                meta={wageUnit(e.wageType)}
                sub={[e.groupCode, WAGE_LABEL[e.wageType]].filter(Boolean).join(" · ")}
                faded={!e.active}
                onOpen={() => onOpen(e)}
                openLabel={`ดูข้อมูล ${e.name}`}
                actions={employeeRowActions().map((a) => ({ ...a, icon: <IconEdit size={16} />, onClick: () => onEdit(e) }))}
                lead={EMPLOYEE_LEAD}
              >
                {missing.length > 0 && <p className="mt-1 text-xs text-warn">ยังไม่กรอกลดหย่อน {missing.join(", ")}</p>}
              </ListCard>
            );
          })}
        </Group>
      ))}
      {rows.length === 0 && <Empty>{total === 0 ? "— ยังไม่มีพนักงาน —" : "— ไม่พบพนักงาน —"}</Empty>}
      <p className="px-1 text-xs text-muted">ลบพนักงานไม่ได้ เพราะมีประวัติเงินเดือนผูกอยู่ · คนที่ออกแล้วตั้งเป็นพ้นสภาพ งวดใหม่จะไม่ดึงมา</p>
    </div>
  );
}

/** สุทธิของงวดล่าสุดที่ลงบัญชีแล้ว (ค่าที่แช่ไว้) — `net` undefined = งวดนั้นไม่มียอดของคนนี้ */
export type LastNet = { state: "none" | "loading" | "fail" } | { state: "ok"; label: string; net?: number };
const LAST_TEXT: Record<Exclude<LastNet["state"], "ok">, string> = { none: "ยังไม่มีงวดที่ลงบัญชี", loading: "กำลังโหลด…", fail: "อ่านไม่สำเร็จ" };

export function EmployeeSheet({ e, whtLabel, today, last, onEdit, onClose }: {
  e: EmployeeRow;
  whtLabel: string;
  today: string;
  last: LastNet;
  onEdit: () => void;
  onClose: () => void;
}) {
  const df = useDateFmt();
  const missing = e.active ? allowanceYearsMissing(e, today) : [];
  const years = Object.keys(e.taxAllowances ?? {}).sort();
  return (
    <Modal title={e.name} onClose={onClose} footer={<Button tone="primary" className={BIG} onClick={onEdit}><IconEdit size={18} /> แก้ข้อมูล</Button>}>
      {!e.active && <p className="mb-3 rounded-lg bg-raised px-3 py-2 text-sm text-muted">พ้นสภาพ{e.endDate ? ` ${df.date(e.endDate)}` : ""} — งวดใหม่จะไม่ดึงมา</p>}
      <InfoLine label="ค่าจ้าง"><b className="tnum">{e.baseWage.toLocaleString()}</b> {wageUnit(e.wageType)}</InfoLine>
      <InfoLine label="วิธีคิด">{WAGE_LABEL[e.wageType]}</InfoLine>
      <InfoLine label="กลุ่ม">{e.groupCode || "ไม่ระบุ (ได้เฉพาะรายการที่ให้ทุกคน)"}</InfoLine>
      <InfoLine label="สุทธิงวดล่าสุด">
        {last.state !== "ok" ? <span className={last.state === "fail" ? "text-warn" : undefined}>{LAST_TEXT[last.state]}</span>
          : last.net === undefined ? `${last.label}: ไม่มียอดของคนนี้` : <><b className="tnum">{fmt(last.net)}</b> ({last.label})</>}
      </InfoLine>
      <InfoLine label="ภาษี">{whtLabel}{e.whtMode === "fixed" && ` ${fmt(e.whtFixed ?? 0)} ต่องวด`}</InfoLine>
      {e.whtMode === "auto" && (
        <InfoLine label="ลดหย่อน">
          {years.length > 0 ? `กรอกแล้ว ${years.join(", ")}` : missing.length === 0 ? "ยังไม่กรอก" : ""}
          {missing.length > 0 && <span className="block text-warn">ยังไม่กรอก {missing.join(", ")}</span>}
        </InfoLine>
      )}
      <InfoLine label="ประกันสังคม">{e.ssoExempt ? "ยกเว้น" : e.ssoNo || "ยังไม่กรอกเลข"}</InfoLine>
      <InfoLine label="เลขบัตรประชาชน">{e.nationalId || "ยังไม่กรอก"}</InfoLine>
      <InfoLine label="บัญชีธนาคาร">{[e.bankName, e.bankAcct].filter(Boolean).join(" ") || "ยังไม่กรอก"}</InfoLine>
      <InfoLine label="เริ่มงาน">{e.startDate ? df.date(e.startDate) : "ไม่ระบุ"}</InfoLine>
      {e.active && e.endDate && <InfoLine label="พ้นสภาพ">{df.date(e.endDate)}</InfoLine>}
      <InfoLine label="รหัส">{e.empId}</InfoLine>
    </Modal>
  );
}

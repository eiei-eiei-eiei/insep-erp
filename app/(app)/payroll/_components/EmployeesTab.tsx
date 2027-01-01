"use client";

import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Field, NumBox, SaveButton, Select, TextInput, TextBtn, useSaver, Empty, Modal, ModalCancel, SearchInput } from "@/lib/shared/ui";
import { WAGE_LABEL, wageSwitchWarning, wageUnit } from "@/lib/payroll/workDays";
import { allowanceYearsMissing } from "@/lib/payroll/allowance";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { saveEmployeeAction } from "../actions";
import { TaxAllowanceEditor } from "./TaxAllowanceEditor";
import type { EmployeeRow, PeriodRow } from "../data";
import type { PayrollConfig } from "./PayrollApp";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { useConfirm } from "@/lib/shared/ui";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { frozenNets, type PrevNets } from "@/lib/payroll/periodSteps";
import { getPeriodDetailAction } from "../read-actions";
import { EmployeeSheet, EmployeesPhone, type LastNet } from "./EmployeesPhone";

const WHT_LABEL: Record<string, string> = {
  none: "ไม่หัก",
  fixed: "หักยอดคงที่",
  auto: "คำนวณอัตโนมัติ",
};

function blank(): Partial<EmployeeRow> {
  return { name: "", wageType: "monthly", baseWage: 0, whtMode: "none", active: true, ssoExempt: false };
}

export function EmployeesTab({ config, initial, periods, active }: { config: PayrollConfig; initial: EmployeeRow[]; periods: PeriodRow[]; active: boolean }) {
  const router = useRouter();
  const df = useDateFmt();
  const { ask, confirmNode } = useConfirm();
  const { pending, run } = useSaver();
  const { entityId } = useScreenEntity();
  const [edit, setEdit] = useState<Partial<EmployeeRow> | null>(null);
  /** ค่าตอนเปิดฟอร์ม — มือถือลากแผ่นลงปิดได้ง่าย จึงถามก่อนทิ้งของที่แก้ค้าง (D251) */
  const [opened, setOpened] = useState("");
  /** คนที่เปิดแผ่นดูอยู่ (มือถือ) */
  const [viewId, setViewId] = useState<string | null>(null);
  const [lastNets, setLastNets] = useState<PrevNets & { of: string }>({ of: "", state: "loading", nets: {} });
  const [q, setQ] = useState("");
  const phone = usePhone();
  const today = bangkokDateISO();

  // 🪤 เก็บรายชื่อเป็น state แล้วอัปเดตทันทีหลังบันทึก
  //    เดิมอ่านจาก prop ตรง ๆ + พึ่ง router.refresh() อย่างเดียว → คนที่เพิ่งเพิ่มไม่ขึ้นในลิสต์
  //    (แท็บถูก mount ค้างไว้ด้วย CSS ตามแพตเทิร์นของทุก workspace → prop มาช้ากว่าที่ผู้ใช้คาด)
  //    แพตเทิร์นเดียวกับการ์ดคู่ค้าในแท็บตั้งค่าของบัญชี
  const [rowsAll, setRowsAll] = useState<EmployeeRow[]>(initial);
  useEffect(() => { setRowsAll(initial); }, [initial]);

  const rows = rowsAll.filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase()));

  function save() {
    if (!edit) return;
    const draft = edit;
    run(() => saveEmployeeAction(entityId, draft), "บันทึกพนักงานแล้ว", (data) => {
      const empId = (data as { empId?: string } | undefined)?.empId ?? draft.empId ?? "";
      const saved = { ...draft, empId } as EmployeeRow;
      setRowsAll((prev) =>
        prev.some((e) => e.empId === empId)
          ? prev.map((e) => (e.empId === empId ? { ...e, ...saved } : e))
          : [...prev, saved],
      );
      setEdit(null);
      emitDataChanged("payroll");
      router.refresh();   // ให้ฝั่ง server ตามมาให้ตรงกัน (แท็บงวดจ่ายใช้ลิสต์เดียวกัน)
    });
  }

  const set = <K extends keyof EmployeeRow>(k: K, v: EmployeeRow[K]) =>
    setEdit((p) => (p ? { ...p, [k]: v } : p));

  function openEdit(e: Partial<EmployeeRow>) {
    setViewId(null);
    setOpened(JSON.stringify(e));
    setEdit(e);
  }
  async function closeEdit() {
    if (phone && JSON.stringify(edit) !== opened && !(await ask({ title: "ยังไม่ได้บันทึก", detail: "ปิดตอนนี้แล้วสิ่งที่แก้ไว้จะหาย", confirmText: "ทิ้งที่แก้ไว้", cancelText: "กลับไปบันทึก", danger: true }))) return;
    setEdit(null);
  }

  // แผ่นดูข้อมูลบอกสุทธิงวดล่าสุดที่ลงบัญชีแล้ว (ค่าที่แช่ไว้) — อ่านครั้งเดียวตอนเปิดแผ่นแรก
  const lastPosted = periods.find((p) => p.status !== "draft");
  const lastId = phone && viewId ? lastPosted?.periodId ?? "" : "";
  useEffect(() => {
    if (!lastId) return;
    let live = true;
    getPeriodDetailAction(entityId, lastId)
      .then((d) => { if (live) setLastNets({ of: lastId, state: "ok", nets: frozenNets(d.items) }); })
      .catch(() => { if (live) setLastNets({ of: lastId, state: "fail", nets: {} }); });
    return () => { live = false; };
  }, [entityId, lastId]);
  const view = active && phone ? rowsAll.find((e) => e.empId === viewId) : undefined;
  const lastOf = (id: string): LastNet => {
    if (!lastPosted) return { state: "none" };
    if (lastNets.of !== lastPosted.periodId || lastNets.state !== "ok") return { state: lastNets.of === lastPosted.periodId && lastNets.state === "fail" ? "fail" : "loading" };
    return { state: "ok", label: df.month(`${lastPosted.year}-${String(lastPosted.month).padStart(2, "0")}`), net: lastNets.nets[id] };
  };

  // 🚨 ตัวเลขช่องเดียวกันมีความหมายต่างกันตามวิธีคิดค่าจ้าง — สลับแล้วลืมแก้ = จ่ายผิดหลายเท่า
  const saved = edit?.empId ? rowsAll.find((e) => e.empId === edit.empId) : undefined;
  const switchWarn = wageSwitchWarning(saved?.wageType, edit?.wageType, saved?.baseWage, edit?.baseWage);

  return (
    <div className="space-y-4">
      {phone && <EmployeesPhone rows={rows} total={rowsAll.length} q={q} onQuery={setQ} today={today} onNew={() => openEdit(blank())} onOpen={(e) => setViewId(e.empId)} onEdit={openEdit} />}
      {view && <EmployeeSheet e={view} whtLabel={WHT_LABEL[view.whtMode]} today={today} last={lastOf(view.empId)} onEdit={() => openEdit(view)} onClose={() => setViewId(null)} />}
      {!phone && <><div className="md:hidden"><SkeletonCard /></div><div className="max-md:hidden"><Card title={`พนักงาน (${rowsAll.length})`}>
        <div className="mb-3 flex items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="ค้นชื่อพนักงาน…" />
          <Button
            onClick={() => openEdit(blank())}
            tone="primary"
          >
            + เพิ่มพนักงาน
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr className="text-left text-faint">
                <th>รหัส</th><th>ชื่อ-สกุล</th><th>กลุ่ม</th><th>วิธีคิดค่าจ้าง</th>
                <th className="num">ค่าจ้าง</th><th>ภาษี</th><th>สถานะ</th><th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.empId}>
                  <td>{e.empId}</td>
                  <td>{e.name}</td>
                  <td>{e.groupCode ?? "—"}</td>
                  <td>{WAGE_LABEL[e.wageType]}</td>
                  <td className="num">{e.baseWage.toLocaleString()} <span className="text-xs text-faint">{wageUnit(e.wageType)}</span></td>
                  <td>
                    {WHT_LABEL[e.whtMode]}
                    {e.active && allowanceYearsMissing(e, today).length > 0 && (
                      <div className="text-xs text-warn">ยังไม่กรอกลดหย่อน {allowanceYearsMissing(e, today).join(", ")}</div>
                    )}
                  </td>
                  <td>{e.active ? "ทำงานอยู่" : "พ้นสภาพ"}</td>
                  <td>
                    <TextBtn tone="inherit" onClick={() => openEdit(e)} className="text-muted hover:underline">แก้</TextBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <Empty />}
        </div>
        <p className="mt-2 text-xs text-faint">
          ★ ลบพนักงานไม่ได้โดยตั้งใจ — มีประวัติเงินเดือนผูกอยู่ · คนที่ออกแล้วให้ตั้งเป็น &ldquo;พ้นสภาพ&rdquo;
          (งวดใหม่จะไม่ดึงมา แต่งวดเก่ายังอยู่ครบ)
        </p>
      </Card></div></>}

      {edit && (
        <Modal
          title={edit.empId ? `แก้ไข ${edit.empId}` : "เพิ่มพนักงาน"}
          onClose={() => void closeEdit()}
          onSubmit={save}
          busy={pending}
          size="lg"
          footer={
            <>
              <ModalCancel onClick={() => void closeEdit()} />
              <SaveButton pending={pending} onClick={save}>บันทึก</SaveButton>
            </>
          }
        >
            {phone && edit.empId && <p className="mb-3 text-sm text-muted">แก้ค่าจ้างหรือภาษีแล้วมีผลกับงวดที่ยังไม่ลงบัญชี</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="ชื่อ-สกุล">
                <TextInput value={edit.name ?? ""} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label="กลุ่มพนักงาน (ใช้คุมว่าได้รายการไหนบ้าง)">
                <Select value={edit.groupCode ?? ""} onChange={(e) => set("groupCode", e.target.value || null)}>
                  <option value="">— ไม่ระบุ (ได้เฉพาะรายการที่ให้ทุกคน) —</option>
                  {config.groups.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select>
              </Field>
              <Field label="วิธีคิดค่าจ้าง">
                <Select value={edit.wageType ?? "monthly"} onChange={(e) => set("wageType", e.target.value as EmployeeRow["wageType"])}>
                  {Object.entries(WAGE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label={edit.wageType === "daily" ? "ค่าแรงต่อวัน" : "เงินเดือน"}>
                <NumBox value={edit.baseWage ?? 0} blankZero onChange={(v) => set("baseWage", v === "" ? 0 : v)} />
              </Field>
              {switchWarn && <p className="text-xs text-warn sm:col-span-2">⚠ {switchWarn}</p>}
              <Field label="เลขประจำตัวประชาชน">
                <TextInput inputMode={phone ? "numeric" : undefined} value={edit.nationalId ?? ""} onChange={(e) => set("nationalId", e.target.value)} placeholder="13 หลัก" />
              </Field>
              <Field label="เลขประกันสังคม">
                <TextInput inputMode={phone ? "numeric" : undefined} value={edit.ssoNo ?? ""} onChange={(e) => set("ssoNo", e.target.value)} />
              </Field>
              <Field label="ธนาคาร">
                <TextInput value={edit.bankName ?? ""} onChange={(e) => set("bankName", e.target.value)} />
              </Field>
              <Field label="เลขที่บัญชี">
                <TextInput inputMode={phone ? "tel" : undefined} value={edit.bankAcct ?? ""} onChange={(e) => set("bankAcct", e.target.value)} />
              </Field>
              <Field label="วันเริ่มงาน">
                <TextInput type="date" value={edit.startDate ?? ""} onChange={(e) => set("startDate", e.target.value)} />
              </Field>
              <Field label="วันพ้นสภาพ">
                <TextInput type="date" value={edit.endDate ?? ""} onChange={(e) => set("endDate", e.target.value)} />
              </Field>
              <Field label="ภาษีหัก ณ ที่จ่าย">
                <Select value={edit.whtMode ?? "none"} onChange={(e) => set("whtMode", e.target.value as EmployeeRow["whtMode"])}>
                  {Object.entries(WHT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              {edit.whtMode === "fixed" && (
                <Field label="ยอดภาษีคงที่ต่องวด">
                  <NumBox value={edit.whtFixed ?? 0} blankZero onChange={(v) => set("whtFixed", v === "" ? 0 : v)} />
                </Field>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={edit.ssoExempt ?? false} onChange={(e) => set("ssoExempt", e.target.checked)} />
                ยกเว้นประกันสังคม
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={edit.active ?? true} onChange={(e) => set("active", e.target.checked)} />
                ยังทำงานอยู่
              </label>
            </div>

            {edit.whtMode === "auto" && (
              <TaxAllowanceEditor
                value={edit.taxAllowances ?? {}}
                onChange={(v) => set("taxAllowances", v)}
                rates={config.rates}
                today={today}
              />
            )}

        </Modal>
      )}
      {/* ท้ายสุดเสมอ — ถามซ้อนบนฟอร์ม วางก่อนหน้า = ไปอยู่ใต้ฟอร์ม */}
      {confirmNode}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { IconPeople } from "@/lib/shared/icons";
import { Button, ModuleTabs, PageHeader } from "@/lib/shared/page";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import { ScreenEntityBadge, ScreenEntityProvider } from "@/lib/shared/screenEntityContext";
import { showToast } from "@/lib/shared/toast";
import { payrollElsewhereHint } from "@/lib/payroll/entityHint";
import { switchEntityAction } from "../../actions";
import { tabsFor, labelFromSlug, slugFromLabel } from "@/lib/shared/tabs";
import type { DocFiling } from "@/lib/payroll/filingTasks";
import type { FilingMethod } from "@/lib/shared/filingMethod";
import { can, type Role } from "@/lib/shared/roles";
import { useTabUrl } from "../../_components/useTabUrl";
import type { EmployeeRow, PeriodRow } from "../data";
import type { getPayrollConfig } from "../data";
import { PeriodTab } from "./PeriodTab";
import { EmployeesTab } from "./EmployeesTab";
import { ConfigTab } from "./ConfigTab";
import { ReportTab } from "./ReportTab";
import { FilingTab } from "./FilingTab";

export type PayrollConfig = Awaited<ReturnType<typeof getPayrollConfig>>;

type Tab = string;

export function PayrollApp({
  entity,
  config,
  employees,
  periods,
  filings,
  filingMethod,
  elsewhere,
  role,
}: {
  /** กิจการของจอ (ทาง Y · D192) — ทุกแท็บส่ง entity.entityId ไปกับทุก action ผ่าน useScreenEntity() */
  entity: ScreenEntity;
  /** กิจการอื่น (ในสิทธิ์ผู้ใช้) ที่มีงวด/พนักงาน — ว่างเมื่อกิจการนี้มีข้อมูลเงินเดือนอยู่แล้ว */
  elsewhere: { id: string; name: string }[];
  config: PayrollConfig;
  employees: EmployeeRow[];
  periods: PeriodRow[];
  filings: DocFiling[];
  filingMethod: FilingMethod | null;
  /** 🚨 ต้องรับมาจาก page — แท็บ "ตั้งค่าการคำนวณ" เปิดเฉพาะคนที่มี pay.config (D85) */
  role: Role;
}) {
  const sp = useSearchParams();
  const TABS = useMemo(() => tabsFor("payroll", role).map((t) => t.label), [role]);
  const [tab, setTab] = useState<Tab>(() => {
    const l = labelFromSlug("payroll", sp.get("tab"));
    return l && TABS.includes(l) ? l : TABS[0];
  });
  // 🚨 กันยัดแท็บที่ไม่มีสิทธิ์ผ่าน URL
  useTabUrl("payroll", tab, (l) => { if (TABS.includes(l)) setTab(l); }, (l) => slugFromLabel("payroll", l));

  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>([tab]));
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))); }, [tab]);
  const show = (t: Tab) => (tab === t ? "" : "hidden");

  // ยังตั้งค่าไม่ครบ = คำนวณไม่ได้เลย → บอกให้ชัดตั้งแต่บนสุด แทนที่จะปล่อยให้ error ตอนกดบันทึก
  const missing: string[] = [];
  if (config.rates.length === 0) missing.push("ชุดอัตรา (ประกันสังคม/ภาษี)");
  if (config.legs.length === 0) missing.push("ขาลงบัญชี");
  if (!config.payAccount) missing.push("บัญชีเงินหลักที่ใช้จ่ายเงินเดือน");

  // ป้าย "กิจการนี้ยังไม่มีงวด — งวดเดิมอยู่ EIDxx" (สเปกส่วนที่ 11 · aim: งวดเดิมอยู่ EID01)
  //   ปุ่มสลับใช้ทางเดียวกับตัวสลับบนแถบบน (switchEntityAction → cookie + profiles.last_entity_id)
  const router = useRouter();
  const [switching, startSwitch] = useTransition();
  const hint = payrollElsewhereHint({ id: entity.entityId, name: entity.name }, elsewhere);
  function switchTo(id: string) {
    startSwitch(async () => {
      const r = await switchEntityAction(id);
      if (!r.ok) {
        showToast({ ok: false, text: r.error });
        return;
      }
      router.refresh();
    });
  }

  return (
    // ทาง Y (D192) — งวด/พนักงาน/กติกา/ค่าตั้ง เป็นของกิจการนี้ · ทุกแท็บอ่าน entityId จาก Provider
    <ScreenEntityProvider value={entity}>
    <div>
      <PageHeader icon={<IconPeople size={24} />} title="เงินเดือน" note={<ScreenEntityBadge entity={entity} />} />

      {/* ★ D192 — กิจการนี้ยังไม่มีงวด/พนักงาน แต่กิจการอื่นมี ⇒ บอก + ปุ่มสลับ
          ไม่บล็อก — กิจการนี้อาจตั้งใจเริ่มทำเงินเดือนใหม่ */}
      {hint && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1">{hint}</span>
          {elsewhere.map((o) => (
            <Button key={o.id} size="sm" tone="primary" pending={switching} pendingText="กำลังสลับ…" onClick={() => switchTo(o.id)}>
              สลับไป {o.id}
            </Button>
          ))}
        </div>
      )}

      {missing.length > 0 && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ยังตั้งค่าไม่ครบ: {missing.join(" · ")} — ไปที่แท็บ <b>ตั้งค่าการคำนวณ</b> ก่อนเริ่มใช้งาน
        </div>
      )}

      <ModuleTabs tabs={TABS} active={tab} onPick={setTab} label="แท็บของเงินเดือน" />

      {visited.has("งวดจ่าย") && (
        <div className={show("งวดจ่าย")}>
          <PeriodTab config={config} employees={employees} periods={periods} filings={filings} active={tab === "งวดจ่าย"} onFiling={() => setTab("เอกสารยื่น")} />
        </div>
      )}
      {visited.has("รายงาน") && (
        <div className={show("รายงาน")}>
          <ReportTab active={tab === "รายงาน"} config={config} employees={employees} periods={periods} />
        </div>
      )}
      {visited.has("เอกสารยื่น") && (
        <div className={show("เอกสารยื่น")}>
          <FilingTab periods={periods} filings={filings} method={filingMethod} canConfig={can(role, "pay.config")} active={tab === "เอกสารยื่น"} onPeriod={() => setTab("งวดจ่าย")} />
        </div>
      )}
      {visited.has("พนักงาน") && (
        <div className={show("พนักงาน")}>
          <EmployeesTab config={config} initial={employees} periods={periods} active={tab === "พนักงาน"} />
        </div>
      )}
      {visited.has("ตั้งค่าการคำนวณ") && (
        <div className={show("ตั้งค่าการคำนวณ")}>
          <ConfigTab config={config} employees={employees} />
        </div>
      )}
    </div>
    </ScreenEntityProvider>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Bootstrap } from "./types";
import { nowMonth } from "./ui";
import { ScreenEntityBadge } from "@/lib/shared/screenEntityContext";
import { EntryTab } from "./EntryTab";
import { DashboardTab } from "./DashboardTab";
import { AccountsTab } from "./AccountsTab";
import { ApArTab } from "./ApArTab";
import { BillsTab, type BillAgain } from "./BillsTab";
import { HistoryTab } from "./HistoryTab";
import { PRICE_CHECK_LEGACY_SLUG } from "@/lib/accounting/priceCheck";
import { InstallmentsTab } from "./InstallmentsTab";
import { TaxDocsTab } from "./TaxDocsTab";
import { SettingsTab } from "./SettingsTab";
import { IconLedger } from "@/lib/shared/icons";
import { ModuleTabs, PageHeader } from "@/lib/shared/page";
import { tabsFor, labelFromSlug, slugFromLabel } from "@/lib/shared/tabs";
import { useTabUrl } from "../../_components/useTabUrl";
import { can, toRole, ROLE_LABEL } from "@/lib/shared/roles";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import { ALL_ENTITIES, accountingDefaultEntity, accountingEntryEntity, accountingScopeNote } from "@/lib/accounting/entityDefault";
import { SegmentedToggle } from "@/lib/shared/ui";
import type { TodoGo } from "@/lib/accounting/todoRows";

type Tab = string;

export function AccountingApp({ boot, screenEntity = null }: { boot: Bootstrap; screenEntity?: ScreenEntity | null }) {
  const sp = useSearchParams();
  const role = toRole(boot.role);
  /**
   * ★ ลำดับ/ชื่อแท็บมาจากทะเบียนกลาง lib/shared/tabs (แถบเมนูใช้ชุดเดียวกันทำดร็อปดาวน์)
   * 🚨 ต้องผ่าน tabsFor(role) — ของเดิม map จาก ACCOUNTING_TABS ตรง ๆ ทำให้ **ตัวกรองสิทธิ์
   *    ในทะเบียนไม่มีผลกับหน้านี้เลย** (พนักงานบัญชีเห็นแท็บตั้งค่าและเปิดผ่าน ?tab= ได้ · D85)
   */
  const TABS = useMemo(() => tabsFor("accounting", role).map((t) => t.label), [role]);
  // D218 — แท็บ "เช็คราคา" ยุบเข้าหน้าบันทึก (ประเภท เช็คราคา) · ลิงก์/บุ๊กมาร์กเก่ายังพามาถูกที่
  const [legacyPriceCheck] = useState(() => sp.get("tab") === PRICE_CHECK_LEGACY_SLUG);
  const [tab, setTab] = useState<Tab>(() => {
    if (legacyPriceCheck && TABS.includes("บันทึก")) return "บันทึก";
    const l = labelFromSlug("accounting", sp.get("tab"));
    return l && TABS.includes(l) ? l : TABS[0];
  });
  // 🚨 กันยัดแท็บที่ไม่มีสิทธิ์ผ่าน URL — labelFromSlug คืนชื่อแท็บที่ "มีอยู่จริง"
  //    ไม่ใช่ "ที่คนนี้เปิดได้" จึงต้องกรองซ้ำตรงนี้ (แพตเทิร์นเดียวกับ SalesApp)
  useTabUrl("accounting", tab, (l) => { if (TABS.includes(l)) setTab(l); }, (l) => slugFromLabel("accounting", l));
  /**
   * D203 — เลือกกิจการที่เดียว = แถบบน (เดิม D193 มีดร็อปดาวน์ของบัญชีอีกตัว → แถบบน EID01 แต่บิลเข้า EID02 ได้
   *   โดยจอเห็นชัดแค่ EID01) · หน้านี้เหลือแค่ "เฉพาะกิจการนี้ / ทุกกิจการ" (ดูรวม · กรองบนจอ จึงเร็ว)
   *   ดูกิจการอื่นแบบเจาะจง = สลับที่แถบบน · ไม่มีสิทธิ์กิจการใดเลย (null) = กิจการแรกในลิสต์แบบเดิม
   */
  const topEntity = screenEntity?.entityId ?? null;
  const [viewAll, setViewAll] = useState(false);
  const entityId = viewAll ? ALL_ENTITIES : accountingDefaultEntity(boot.entities, topEntity);
  // D201 — เดือนของแท็บเอกสารสรรพากรเท่านั้น (แท็บอื่นมีตัวเลือกช่วงเวลาของตัวเอง · ผู้ใช้เลือกข้อ 2ข)
  //   เก็บไว้ที่นี่เพื่อให้สลับแท็บไปมาแล้วเดือนที่เลือกไม่หาย
  const [month, setMonth] = useState(nowMonth());
  const readOnly = !can(toRole(boot.role), "acct.write");
  // "ทุกกิจการ" = ดูอย่างเดียว · ฟอร์มบันทึกตั้งต้นที่กิจการบนแถบบน (เดิม = กิจการแรก) แล้วบังคับเลือกให้ชัด
  const entryEntity = accountingEntryEntity(entityId, boot.entities, topEntity);
  const scopeNote = accountingScopeNote(entityId, screenEntity);

  // 4.4 — ลูกค้าที่มีกิจการเดียวไม่ต้องเห็นตัวเลือกกิจการ (ไม่มีอะไรให้เลือก)
  // 🚨 ตัดสินจาก "จำนวนกิจการที่มีจริง" ไม่ใช่ tenants.max_entities —
  //    กิจการของเจ้าของระบบเองมี EID01+EID02 จริง แต่ max_entities ยัง default 1
  //    ถ้าไปผูกกับ max_entities จะซ่อนตัวเลือกแล้วเข้าถึงข้อมูล EID02 ไม่ได้อีกเลย
  //    (max_entities เป็นโควตาตอน "สร้าง" กิจการ — บังคับในสคริปต์ฝั่ง service role)
  const multiEntity = boot.entities.length > 1;

  // D251 — "ทำบิลแบบนี้อีก" จากค้นบิล → หน้าบันทึกที่เติมไว้ (n = กดครั้งที่เท่าไร กดใบเดิมซ้ำก็เติมใหม่)
  const [again, setAgain] = useState<(BillAgain & { n: number }) | null>(null);
  const startAgain = (a: BillAgain) => { setAgain((p) => ({ ...a, n: (p?.n ?? 0) + 1 })); setTab("บันทึก"); };

  // D251 — แตะงานบนแดชบอร์ด (มือถือ) → หน้าที่ต้องไปทำ
  const [goTo, setGoTo] = useState<{ side: "ap" | "ar" | "adv"; n: number } | null>(null);
  const goTodo = (go: TodoGo) => {
    if (go === "wht") { setMonth(nowMonth()); setTab("เอกสารสรรพากร"); return; }
    setGoTo((p) => ({ side: go, n: (p?.n ?? 0) + 1 }));
    setTab("ลูกหนี้-เจ้าหนี้");
  };

  // เก็บแท็บที่เคยเปิดไว้ (mount ครั้งเดียว แล้วคงไว้ ซ่อนด้วย CSS) → สลับแท็บลื่น ไม่ refetch ซ้ำ
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>([tab]));
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))); }, [tab]);
  const show = (t: Tab) => (tab === t ? "" : "hidden");

  return (
    <div>
      {/* D184 — หน้าตัวอย่างหัวหน้าจอ + แถบแท็บตัวกลาง (lib/shared/page) */}
      <PageHeader icon={<IconLedger size={24} />} title="บัญชี" note={multiEntity && screenEntity && <ScreenEntityBadge entity={screenEntity} />}>
          {multiEntity && (
            <SegmentedToggle
              look="chip"
              label="ขอบเขตข้อมูลที่ดู"
              value={viewAll ? "all" : "one"}
              onChange={(v) => setViewAll(v === "all")}
              options={[
                { value: "one", label: "เฉพาะกิจการนี้" },
                { value: "all", label: "ทุกกิจการ" },
              ]}
            />
          )}
      </PageHeader>

      {/* 🪤 ห้ามเขียนชื่อบทบาทที่ทำได้ไว้ในข้อความ — D85 เพิ่มบทบาทที่บันทึกได้อีก 3 ตัว
             แล้วข้อความเดิม ("ต้องเป็น main") กลายเป็นคำโกหกทันทีโดยไม่มีอะไรฟ้อง */}
      {readOnly && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          บทบาท <b>{ROLE_LABEL[role]}</b> — ดูได้อย่างเดียว บันทึก/แก้ไขไม่ได้
        </div>
      )}
      {/* D193/D203 — ดู "ทุกกิจการ" อยู่: บอกบนจอว่าส่วนไหนยังตามแถบบน (ไม่ใช่ title= · D83) */}
      {multiEntity && scopeNote && <p className="mb-3 text-xs text-faint">{scopeNote}</p>}
      {boot.entities.length === 0 && <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">ยังไม่มีข้อมูลกิจการ (entities) — เพิ่มก่อนใช้งาน</div>}

      <ModuleTabs tabs={TABS} active={tab} onPick={setTab} label="แท็บของบัญชี" />

      {visited.has("บันทึก") && <div className={show("บันทึก")}><EntryTab boot={boot} entityId={entryEntity} ambiguous={entityId === ALL_ENTITIES} screenEntityId={topEntity} startPriceCheck={legacyPriceCheck} active={tab === "บันทึก"} readOnly={readOnly} again={again} /></div>}
      {visited.has("แดชบอร์ด") && <div className={show("แดชบอร์ด")}><DashboardTab entityId={entityId} active={tab === "แดชบอร์ด"} onGo={goTodo} /></div>}
      {visited.has("บัญชี & เงินสด") && <div className={show("บัญชี & เงินสด")}><AccountsTab boot={boot} entityId={entityId} active={tab === "บัญชี & เงินสด"} /></div>}
      {visited.has("ลูกหนี้-เจ้าหนี้") && <div className={show("ลูกหนี้-เจ้าหนี้")}><ApArTab boot={boot} entityId={entityId} active={tab === "ลูกหนี้-เจ้าหนี้"} goTo={goTo} /></div>}
      {visited.has("ค้นบิล") && <div className={show("ค้นบิล")}><BillsTab boot={boot} entityId={entityId} active={tab === "ค้นบิล"} onAgain={startAgain} /></div>}
      {visited.has("แบ่งงวด") && <div className={show("แบ่งงวด")}><InstallmentsTab canWrite={!readOnly} active={tab === "แบ่งงวด"} /></div>}
      {visited.has("ประวัติราคา") && <div className={show("ประวัติราคา")}><HistoryTab boot={boot} entityId={entityId} active={tab === "ประวัติราคา"} /></div>}
      {visited.has("เอกสารสรรพากร") && <div className={show("เอกสารสรรพากร")}><TaxDocsTab period={month} onPeriodChange={setMonth} entityId={entityId} active={tab === "เอกสารสรรพากร"} isVat={(boot.entities.find((e) => e.entity_id === entityId)?.is_vat ?? true) !== false} accounts={boot.accounts} expenseCats={boot.expenseCats} contacts={boot.contacts} canConfig={can(role, "acct.config")} canWrite={!readOnly} /></div>}
      {visited.has("ตั้งค่า") && <div className={show("ตั้งค่า")}><SettingsTab boot={boot} /></div>}
    </div>
  );
}

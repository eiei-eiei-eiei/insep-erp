"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Container, Material, PendingBatch, Product, StockRow } from "./types";
import { MaterialTab } from "./MaterialTab";
import { FermentTab } from "./FermentTab";
import { MonitorTab } from "./MonitorTab";
import { DistillTab } from "./DistillTab";
import { RedistillTab } from "./RedistillTab";
import { DiluteTab } from "./DiluteTab";
import { DrawTab } from "./DrawTab";
import { ProductTab } from "./ProductTab";
import { StockTab } from "./StockTab";
import { MasterTab } from "./MasterTab";
import { HistoryTab } from "./HistoryTab";
import { BoardTab } from "./BoardTab";
import { ExciseTab } from "./ExciseTab";
import { IconStill } from "@/lib/shared/icons";
import { ModuleTabs, PageHeader } from "@/lib/shared/page";
import { tabsFor, labelFromSlug, slugFromLabel } from "@/lib/shared/tabs";
import { can, type Role } from "@/lib/shared/roles";
import { prodReadOnlyText } from "@/lib/production/rowActions";
import { processesOf } from "@/lib/production/calc";
import { useTabUrl } from "../../_components/useTabUrl";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import type { StockCheckRead } from "@/lib/production/stockCheck";
import { ScreenEntityBadge, ScreenEntityProvider } from "@/lib/shared/screenEntityContext";

// ★ ลำดับ/ชื่อแท็บมาจากทะเบียนกลาง lib/shared/tabs — แถบเมนูด้านบนอ่านชุดเดียวกันไปทำดร็อปดาวน์
type Tab = string;

export function ProductionApp({
  entity,
  materials,
  containers,
  products,
  pending,
  stock,
  stockCheck,
  role,
}: {
  /** ทาง Y (D189) — กิจการของจอ: ทุกแท็บส่งค่านี้ไปกับทุกปุ่มบันทึก (ผ่าน useScreenEntity) */
  entity: ScreenEntity;
  materials: Material[];
  containers: Container[];
  products: Product[];
  pending: PendingBatch[];
  stock: StockRow[];
  /** D225 — รอบตรวจสต็อกอัตโนมัติล่าสุด (อ่านไม่ได้ = error ขึ้นเป็นบรรทัดเตือน ไม่ล้มทั้งหน้า) */
  stockCheck: StockCheckRead;
  /** 🚨 ของเดิมส่ง "main" ตายตัว → ตัวกรองสิทธิ์ในทะเบียนแท็บไม่มีผลเลย (D85) */
  role: Role;
}) {
  const sp = useSearchParams();
  // D244 — ดูอย่างเดียวต้องไม่เห็นฟอร์ม/ปุ่มที่กดแล้วเจอ "ไม่มีสิทธิ์" (ด่านจริงอยู่ที่ entity_guard/RLS)
  const canWrite = can(role, "prod.write");
  const readOnly = prodReadOnlyText(canWrite);
  // D78: ซ่อนแท็บของเส้นทางที่โรงนี้ไม่ได้ทำ — ตัดสินจาก **ประเภทสุราของสินค้าจริง**
  //   (ยังไม่มีสินค้า = เห็นครบ · แถบเมนูด้านบนกรองด้วยชุดเดียวกันจาก layout)
  const TABS = useMemo(
    () => tabsFor("production", role, processesOf(products.map((p) => p.liquor_type))).map((t) => t.label),
    [products, role],
  );
  const [tab, setTab] = useState<Tab>(() => {
    const l = labelFromSlug("production", sp.get("tab"));
    return l && TABS.includes(l) ? l : TABS[0];
  });
  // 🚨 กันยัดแท็บที่ไม่มีสิทธิ์ผ่าน URL
  useTabUrl("production", tab, (l) => { if (TABS.includes(l)) setTab(l); }, (l) => slugFromLabel("production", l));

  // mount แท็บครั้งเดียวแล้วคงไว้ (ซ่อนด้วย CSS) → สลับแท็บลื่น + คงสถานะ (เช่น หม้อกลั่นที่เลือก/ค่าที่กรอกค้าง)
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>([tab]));
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))); }, [tab]);
  const show = (t: Tab) => (tab === t ? "" : "hidden");

  // batch ที่เลือก = state ร่วมของทั้ง workspace → เลือกครั้งเดียวใช้ได้ทุกแท็บ (APP_REVIEW A6)
  const [batch, setBatch] = useState("");
  function openBatch(b: string, target: string) {
    setBatch(b);
    if (TABS.includes(target)) setTab(target);
  }

  return (
    <ScreenEntityProvider value={entity}>
    <div>
      <PageHeader icon={<IconStill size={24} />} title="ผลิต" note={<ScreenEntityBadge entity={entity} />} />
      <ModuleTabs tabs={TABS} active={tab} onPick={setTab} label="แท็บของผลิต" />
      {readOnly && <p className="mb-4 rounded-lg bg-raised px-3 py-2 text-sm text-muted">{readOnly}</p>}

      {visited.has("กระดาน batch") && (
        <div className={show("กระดาน batch")}><BoardTab active={tab === "กระดาน batch"} onOpen={openBatch} canWrite={canWrite} /></div>
      )}
      {visited.has("วัตถุดิบ") && <div className={show("วัตถุดิบ")}><MaterialTab active={tab === "วัตถุดิบ"} materials={materials} canWrite={canWrite} /></div>}
      {visited.has("ลงหมัก") && (
        <div className={show("ลงหมัก")}><FermentTab active={tab === "ลงหมัก"} materials={materials} containers={containers} products={products} canWrite={canWrite} /></div>
      )}
      {visited.has("ติดตามหมัก") && <div className={show("ติดตามหมัก")}><MonitorTab active={tab === "ติดตามหมัก"} pending={pending} batch={batch} onBatchChange={setBatch} onOpen={openBatch} canWrite={canWrite} /></div>}
      {visited.has("กลั่น") && <div className={show("กลั่น")}><DistillTab active={tab === "กลั่น"} pending={pending} batch={batch} onBatchChange={setBatch} canWrite={canWrite} canConfig={can(role, "prod.config")} /></div>}
      {visited.has("กลั่นซ้ำ") && (
        <div className={show("กลั่นซ้ำ")}><RedistillTab active={tab === "กลั่นซ้ำ"} products={products} materials={materials} canWrite={canWrite} /></div>
      )}
      {visited.has("ปรุง/ปรับดีกรี") && <div className={show("ปรุง/ปรับดีกรี")}><DiluteTab active={tab === "ปรุง/ปรับดีกรี"} products={products} canWrite={canWrite} /></div>}
      {visited.has("รินน้ำสุราแช่") && (
        <div className={show("รินน้ำสุราแช่")}><DrawTab active={tab === "รินน้ำสุราแช่"} products={products} pending={pending} batch={batch} onBatchChange={setBatch} canWrite={canWrite} /></div>
      )}
      {visited.has("บรรจุ/จ่าย") && <div className={show("บรรจุ/จ่าย")}><ProductTab active={tab === "บรรจุ/จ่าย"} products={products} stock={stock} canWrite={canWrite} /></div>}
      {visited.has("ประวัติ/เทียบ") && <div className={show("ประวัติ/เทียบ")}><HistoryTab active={tab === "ประวัติ/เทียบ"} products={products} /></div>}
      {visited.has("สต็อก") && <div className={show("สต็อก")}><StockTab active={tab === "สต็อก"} stock={stock} products={products} stockCheck={stockCheck} role={role} /></div>}
      {visited.has("รายงานสรรพสามิต") && <div className={show("รายงานสรรพสามิต")}><ExciseTab active={tab === "รายงานสรรพสามิต"} role={role} /></div>}
      {visited.has("จัดการข้อมูล") && (
        <div className={show("จัดการข้อมูล")}><MasterTab active={tab === "จัดการข้อมูล"} canWrite={canWrite} materials={materials} containers={containers} products={products} /></div>
      )}
    </div>
    </ScreenEntityProvider>
  );
}

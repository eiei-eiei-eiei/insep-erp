"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { SalesBoot, OrderRow } from "./types";
import { QuotationTab } from "./QuotationTab";
import { PosTab } from "./PosTab";
import { OrdersTab } from "./OrdersTab";
import { WarehouseTab } from "./WarehouseTab";
import { SyncHistoryTab } from "./SyncHistoryTab";
import { MenuTab } from "./MenuTab";
import { IconCart } from "@/lib/shared/icons";
import { ModuleTabs, PageHeader } from "@/lib/shared/page";
import { slugFromLabel, tabsFor } from "@/lib/shared/tabs";
import { can, toRole, ROLE_LABEL } from "@/lib/shared/roles";
import { useTabUrl } from "../../_components/useTabUrl";
import { ScreenEntityBadge, ScreenEntityProvider } from "@/lib/shared/screenEntityContext";
import type { ScreenEntity } from "@/lib/shared/screenEntity";

type Tab = string;

// ★ แท็บ + สิทธิ์ตาม role ย้ายไปทะเบียนกลาง lib/shared/tabs แล้ว
//   (แถบเมนูด้านบนต้องอ่านชุดเดียวกันไปทำดร็อปดาวน์ ไม่งั้นสองที่จะเพี้ยนกันวันใดวันหนึ่ง)
//   ที่นี่ slug = key เดิม (create/orders/warehouse/sync/manage) จึงไม่ต้องแปลงชื่อ

export function SalesApp({ boot, entity }: { boot: SalesBoot; entity: ScreenEntity }) {
  const role = toRole(boot.role);
  const allowedTabs = tabsFor("sales", role);
  const allowed = allowedTabs.map((t) => t.slug);
  const sp = useSearchParams();
  const urlTab = sp.get("tab");
  const [tab, setTab] = useState<Tab>(() => (urlTab && allowed.includes(urlTab) ? urlTab : allowed[0]));
  // state เก็บเป็น slug · ยังต้องกันแท็บที่ role นี้ไม่มีสิทธิ์ ไม่ให้ยัดผ่าน URL
  // 🪤 D166 — useTabUrl ส่ง **ชื่อแท็บ** กลับมา ไม่ใช่ slug → ต้องแปลงก่อน
  //    เดิมเช็ค allowed.includes(ชื่อ) = ไม่ผ่านทุกครั้ง ⇒ เลือกแท็บจากดร็อปดาวน์แถบบน/กดย้อนกลับ แล้ว URL เปลี่ยนแต่จอค้าง
  useTabUrl("sales", tab, (label) => { const s = slugFromLabel("sales", label); if (allowed.includes(s)) setTab(s); }, (k) => (allowed.includes(k) ? k : ""));
  const [editOrder, setEditOrder] = useState<OrderRow | null>(null);
  const canWrite = can(role, "sales.write");

  // mount แท็บครั้งเดียวแล้วคงไว้ (ซ่อนด้วย CSS) → สลับแท็บลื่น ไม่โหลดใหม่
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>([allowed[0]]));
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))); }, [tab]);
  const show = (t: Tab) => (tab === t ? "" : "hidden");

  function startEdit(order: OrderRow) {
    setEditOrder(order);
    setTab("create");
  }

  return (
    // ทาง Y (D190) — ทุกแท็บอ่าน useScreenEntity() แล้วส่ง entityId ไปกับทุกปุ่มบันทึก
    <ScreenEntityProvider value={entity}>
    <div>
      <PageHeader icon={<IconCart size={24} />} title="ขาย" note={<>
        <ScreenEntityBadge entity={entity} />
        <span className="text-faint">บทบาท <b>{ROLE_LABEL[role]}</b></span>
      </>} />

      {/* ★ ตัดสินจากสิทธิ์ ไม่ใช่เทียบชื่อบทบาท — เพิ่มบทบาทอ่านอย่างเดียวตัวใหม่แล้วต้องขึ้นเอง */}
      {!canWrite && (
        <div className="mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          บทบาท <b>{ROLE_LABEL[role]}</b> — ดูได้อย่างเดียว บันทึก/แก้ไขไม่ได้
        </div>
      )}

      {/* D184 — แถบแท็บตัวกลาง (เดิมขายใช้ขีดสีส้ม warn ต่างจากโมดูลอื่น → สีแบรนด์เหมือนกันทุกโมดูล) */}
      <ModuleTabs
        tabs={allowedTabs.map((t) => t.slug)}
        active={tab}
        onPick={setTab}
        label="แท็บของขาย"
        labelOf={(s) => allowedTabs.find((t) => t.slug === s)?.label ?? s}
      />

      {visited.has("create") && (
        <div className={show("create")}><QuotationTab boot={boot} canWrite={canWrite} editOrder={editOrder} onDoneEdit={() => setEditOrder(null)} onSaved={() => setTab("orders")} active={tab === "create"} /></div>
      )}
      {visited.has("pos") && <div className={show("pos")}><PosTab boot={boot} canWrite={canWrite} active={tab === "pos"} /></div>}
      {visited.has("orders") && <div className={show("orders")}><OrdersTab boot={boot} canWrite={canWrite} onEdit={startEdit} onGoWarehouse={() => { if (allowed.includes("warehouse")) setTab("warehouse"); }} active={tab === "orders"} /></div>}
      {visited.has("warehouse") && <div className={show("warehouse")}><WarehouseTab role={boot.role} company={boot.company} active={tab === "warehouse"} hasProduction={boot.hasProduction} /></div>}
      {visited.has("sync") && <div className={show("sync")}><SyncHistoryTab active={tab === "sync"} /></div>}
      {visited.has("manage") && <div className={show("manage")}><MenuTab active={tab === "manage"} canConfig={can(role, "sales.config")} hasProduction={boot.hasProduction} /></div>}
    </div>
    </ScreenEntityProvider>
  );
}

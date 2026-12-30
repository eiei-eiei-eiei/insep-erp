"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { BarBoot } from "../data";
import { reloadBarAction } from "../actions";
import { useBarData } from "./useBarData";
import { PosTab } from "./PosTab";
import { StockTab } from "./StockTab";
import { MenuTab } from "./MenuTab";
import { LabTab } from "./LabTab";
import { HistoryTab } from "./HistoryTab";
import { CustomerTab } from "./CustomerTab";
import { DashboardTab } from "./DashboardTab";
import { BarSettingsTab } from "./BarSettingsTab";
import { slugFromLabel, tabsFor } from "@/lib/shared/tabs";
import { toRole, ROLE_LABEL } from "@/lib/shared/roles";
import { IconGlass } from "@/lib/shared/icons";
import { ModuleTabs, PageHeader } from "@/lib/shared/page";
import { useTabUrl } from "../../_components/useTabUrl";
import { switchEntityAction } from "../../actions";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import { ScreenEntityBadge, ScreenEntityProvider } from "@/lib/shared/screenEntityContext";
import { barElsewhereHint } from "@/lib/bar/entityHint";
import { Button } from "@/lib/shared/page";
import { showToast } from "@/lib/shared/toast";
import { PullRefresh } from "@/lib/shared/pullRefresh";

/**
 * เปลือกของโมดูลบาร์ (D96)
 *
 * 🚨 **ต้องเรียก `tabsFor()` ไม่ใช่ map จาก `BAR_TABS` ตรง ๆ**
 *    บั๊ก D85: 3 ใน 4 App ลืมเรียกตัวกรอง → พนักงานเห็นแท็บตั้งค่าที่ไม่ควรเห็น
 *    (`lib/shared/tabs.test.ts` อ่านซอร์สของทุก App มาตรวจข้อนี้)
 */
export function BarApp({ entity, boot }: { entity: ScreenEntity; boot: BarBoot }) {
  /**
   * 🐛 **เจอตอนเทสในเบราว์เซอร์ 2026-09-12** — เดิมแต่ละแท็บถือ `useState(boot)` ของตัวเอง
   *    และแท็บ **mount ค้างไว้** (ซ่อนด้วย CSS เพื่อให้สลับลื่น) ⇒ แท็บที่ไม่ได้กดปุ่มเอง
   *    จะไม่มีวันรู้ว่าข้อมูลเปลี่ยน
   *    อาการจริง: ขาย Negroni ในแท็บ **ขาย** → สต็อกใน DB ลดถูกต้อง (2,100 → 2,070)
   *    แต่แท็บ **สต็อก** ยังโชว์ 2,100 ทั้งคืน
   *    🚨 นี่คือ "หน้าจอโกหก" — เจ้าของบาร์จะสรุปว่าระบบไม่ตัดสต็อก หรือสั่งของเกินเพราะดูเลขผิด
   *    (ตอนเทส ผมเองยังเกือบสรุปว่าเป็นบั๊กของ RPC ทั้งที่ DB ถูกมาตลอด)
   *
   * ⇒ **ความจริงมีชุดเดียว อยู่ที่นี่** · ทุกแท็บรับ `boot` กับ `onReload` เป็น prop
   *   🪤 อย่า "แก้" ด้วยการให้แต่ละแท็บ reload ตัวเองตอนถูกเปิด — จะยิง RPC ซ้ำทุกครั้งที่สลับแท็บ
   *      และยังแก้ไม่ตรงจุด (ปัญหาคือมีสำเนาหลายชุด ไม่ใช่จังหวะโหลด)
   */
  // ★ D191: โหลดใหม่ "ของกิจการของจอ" เสมอ (ไม่ใช่กิจการที่เลือกตอนนี้) — แท็บค้างจะไม่ได้ข้อมูลอีกกิจการมาโชว์ใต้ป้ายเก่า
  const { data, rev, stale, reload, asked } = useBarData(boot, () => reloadBarAction(entity.entityId));

  // ป้าย "บาร์อยู่กิจการอื่น — สลับไป?" (สเปกส่วนที่ 11) — ปุ่มสลับใช้ทางเดียวกับตัวสลับบนแถบบน
  const router = useRouter();
  const [switching, startSwitch] = useTransition();
  const elsewhere = barElsewhereHint({ id: entity.entityId, name: entity.name }, data.barElsewhere);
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

  const role = toRole(boot.role);
  const allowedTabs = tabsFor("bar", role);
  const allowed = allowedTabs.map((t) => t.slug);
  const sp = useSearchParams();
  const urlTab = sp.get("tab");
  const [tab, setTab] = useState<string>(() =>
    urlTab && allowed.includes(urlTab) ? urlTab : (allowed[0] ?? "pos"),
  );
  // 🪤 D166 — useTabUrl ส่ง **ชื่อแท็บ** ("ประวัติบิล") กลับมา ไม่ใช่ slug ("history")
  //    บาร์เก็บแท็บเป็น slug (แอปอื่นเก็บเป็นชื่อ) → ต้องแปลงก่อน · เดิมเช็ค allowed.includes(ชื่อ) = ไม่ผ่านทุกครั้ง
  //    ⇒ ตั้งแต่ D96 เลือกแท็บบาร์จากดร็อปดาวน์แถบบน / กดย้อนกลับ แล้ว URL เปลี่ยนแต่จอค้างแท็บเดิม
  useTabUrl(
    "bar",
    tab,
    (label) => {
      const slug = slugFromLabel("bar", label);
      if (allowed.includes(slug)) setTab(slug);
    },
    (k) => (allowed.includes(k) ? k : ""),
  );

  const [visited, setVisited] = useState<Set<string>>(() => new Set<string>([tab]));
  useEffect(() => setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))), [tab]);
  const show = (t: string) => (tab === t ? "" : "hidden");

  return (
    // ทาง Y (D191) — ทุกแท็บส่ง boot.entityId (= กิจการของจอ) ไปกับทุก action
    <ScreenEntityProvider value={entity}>
    <PullRefresh onRefresh={reload}>
      {/* 🐛 D96 — เดิมเป็นอิโมจิ 🍸 ทั้งที่ D43 เลิกใช้อิโมจิทั้งแอปไปแล้ว
          (อิโมจิเปลี่ยนหน้าตาตาม OS · ปรับสีตาม token ไม่ได้ · ดู "ทำเล่น" ตอนเดโมขาย) */}
      <PageHeader icon={<IconGlass size={24} />} title="บาร์" note={<>
        <ScreenEntityBadge entity={entity} />
        <span className="text-faint">บทบาท <b>{ROLE_LABEL[role]}</b></span>
      </>} />

      {/* ★ D191 — กิจการนี้ไม่มีบาร์ แต่กิจการอื่นมี (เช่น DB เจ้าของ: บาร์อยู่ EID02) ⇒ บอก + ปุ่มสลับ
          ไม่บล็อก — กิจการนี้อาจตั้งใจเริ่มบาร์ใหม่ */}
      {elsewhere && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1">{elsewhere}</span>
          {data.barElsewhere.map((o) => (
            <Button key={o.id} size="sm" tone="primary" pending={switching} pendingText="กำลังสลับ…" onClick={() => switchTo(o.id)}>
              สลับไป {o.id}
            </Button>
          ))}
        </div>
      )}

      {/* D184 — แถบแท็บตัวกลาง (เดิมเป็นปุ่มเม็ดยาสีแบรนด์ ต่างจากทุกโมดูล) · แท็บเดียว = ไม่ต้องมีแถบ (เหมือนเดิม) */}
      {allowedTabs.length > 1 && (
        <ModuleTabs
          tabs={allowedTabs.map((t) => t.slug)}
          active={tab}
          onPick={setTab}
          label="แท็บของบาร์"
          labelOf={(s) => allowedTabs.find((t) => t.slug === s)?.label ?? s}
        />
      )}

      {/* D247 — บันทึกแล้ว/กลับเข้าแอปแล้วแต่โหลดของใหม่ไม่ได้: ยังใช้ต่อได้ แต่ต้องรู้ว่าเลขบนจออาจเก่า */}
      {stale && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1 wrap-anywhere">ข้อมูลบนจออาจไม่ล่าสุด — โหลดใหม่ไม่สำเร็จ: {stale}</span>
          <Button size="sm" tone="secondary" onClick={() => void reload()}>ลองใหม่</Button>
        </div>
      )}

      {allowed.includes("pos") && visited.has("pos") && (
        <div className={show("pos")}>
          <PosTab boot={data} onReload={reload} rev={rev} asked={asked} />
        </div>
      )}
      {allowed.includes("stock") && visited.has("stock") && (
        <div className={show("stock")}>
          <StockTab boot={data} onReload={reload} />
        </div>
      )}
      {allowed.includes("menu") && visited.has("menu") && (
        <div className={show("menu")}>
          <MenuTab boot={data} onReload={reload} />
        </div>
      )}
      {allowed.includes("lab") && visited.has("lab") && (
        <div className={show("lab")}>
          <LabTab boot={data} onReload={reload} />
        </div>
      )}
      {allowed.includes("history") && visited.has("history") && (
        <div className={show("history")}>
          <HistoryTab boot={data} onReload={reload} active={tab === "history"} />
        </div>
      )}
      {allowed.includes("customer") && visited.has("customer") && (
        <div className={show("customer")}>
          <CustomerTab boot={data} onReload={reload} />
        </div>
      )}
      {allowed.includes("dashboard") && visited.has("dashboard") && (
        <div className={show("dashboard")}>
          <DashboardTab boot={data} onReload={reload} active={tab === "dashboard"} />
        </div>
      )}
      {allowed.includes("settings") && visited.has("settings") && (
        <div className={show("settings")}>
          <BarSettingsTab boot={data} onReload={reload} />
        </div>
      )}
    </PullRefresh>
    </ScreenEntityProvider>
  );
}

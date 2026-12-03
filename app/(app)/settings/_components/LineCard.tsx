"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveLineAction, clearLineAction } from "../actions";
import { Field, SaveButton, TextInput, useSaver } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { ScreenEntityBadge } from "@/lib/shared/screenEntityContext";
import type { ScreenEntity } from "@/lib/shared/screenEntity";

/**
 * แจ้งเตือน LINE (0033)
 *
 * ★ D193 (ทาง Y เฟส 6 · Q10): การ์ดเดียวกันใช้ 2 ระดับ — `entity = null` กลุ่มกลาง · มีค่า = กลุ่มแยกของกิจการที่เลือกบนแถบบน
 *   (ไม่ตั้ง ⇒ ใช้กลุ่มกลาง) · สถานะ "ส่งจริงไปไหน" มาจาก lineStatusText ฝั่ง server (ไม่ตัดสินในคอมโพเนนต์ · D84)
 *
 * ★ ของเดิมค่าอยู่ใน env ของ Vercel = ทุกกิจการใน deployment เดียวกันยิงเข้ากลุ่มเดียวกัน
 *   → ย้ายมาเก็บต่อกิจการใน app_settings · อ่านได้เฉพาะ main (policy app_settings_sel)
 *
 * ★ โทเคนไม่เคยถูกส่งเต็มมาที่หน้าจอ — เห็นแค่ 4 ตัวท้ายไว้ยืนยันด้วยตาว่าใส่ตัวไหนไว้
 *   จะเปลี่ยนต้องพิมพ์ใหม่ทั้งตัว (ปล่อยว่าง = ใช้ของเดิมต่อ)
 */
export function LineCard({
  current,
  events,
  entity = null,
}: {
  current: { hasToken: boolean; tokenTail: string; groupId: string; status: string };
  /** D133 — สิ่งที่ส่งเข้ากลุ่ม ตามโมดูลที่ซื้อ (`lineEventsFor`) */
  events: string[];
  /** D193 — null = กลุ่มกลาง · มีค่า = กลุ่มแยกของกิจการนี้ (กิจการที่เลือกบนแถบบน) */
  entity?: ScreenEntity | null;
}) {
  const router = useRouter();
  const { pending, run } = useSaver();
  const [groupId, setGroupId] = useState(current.groupId);
  const [token, setToken] = useState("");
  const [editingToken, setEditingToken] = useState(!current.hasToken);
  // D173 — พิมพ์โทเคนใหม่ค้างไว้ หรือแก้ Group ID แล้วยังไม่บันทึก · บันทึกแล้วล้างโทเคน + props ใหม่ ⇒ หายเอง
  // 🚨 ไม่เอาค่าโทเคนไปแสดงที่ไหนเพิ่ม (ค่าลับ) — ใช้แค่ว่า "มีที่พิมพ์ค้าง" หรือไม่
  useUnsaved(token.trim() !== "" || groupId.trim() !== current.groupId.trim(), entity ? `การแจ้งเตือน LINE ของ ${entity.name}` : "การแจ้งเตือน LINE");

  function save() {
    run(
      () => saveLineAction({ entityId: entity?.entityId ?? null, token: editingToken ? token.trim() : null, groupId: groupId.trim() }),
      "บันทึกการแจ้งเตือน LINE แล้ว",
      () => {
        setToken("");
        setEditingToken(false);
        router.refresh();
      },
    );
  }

  function clear() {
    run(() => clearLineAction(entity?.entityId ?? null), entity ? "ลบกลุ่มแยกแล้ว — กิจการนี้กลับไปใช้กลุ่มกลาง" : "ปิดแจ้งเตือน LINE แล้ว", () => {
      setGroupId("");
      setToken("");
      setEditingToken(true);
      router.refresh();
    });
  }

  // กลาง: "ตั้งแล้ว" = ครบทั้ง 2 ค่า · กิจการ: มีค่าแยกอย่างน้อย 1 ค่า (อีกค่าใช้ของกลางได้)
  const configured = entity ? current.hasToken || !!current.groupId : current.hasToken && !!current.groupId;

  return (
    <SettingsCard
      title={entity ? `แจ้งเตือน LINE — กลุ่มแยกของ ${entity.name}` : "แจ้งเตือน LINE — กลุ่มกลาง"}
      help={events.length > 0 ? `ระบบจะส่งข้อความเข้ากลุ่ม LINE ที่ตั้งไว้เมื่อ: ${events.join(" · ")}` : "ระบบจะส่งข้อความเข้ากลุ่ม LINE ที่ตั้งไว้"}
    >
      {entity && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-faint">
          <ScreenEntityBadge entity={entity} />
          <span>ข้อความของกิจการนี้ (ออเดอร์ · ส่งของ · เตือนกำหนดยื่น · ยอดบาร์) ไปกลุ่มนี้ — ไม่ตั้ง = ไปกลุ่มกลาง · ตั้งแค่ Group ID ได้ (ใช้โทเคนกลาง เมื่อบอทตัวเดียวอยู่หลายกลุ่ม)</span>
        </div>
      )}
      <p className={`mb-3 text-xs ${configured || entity ? "text-muted" : "text-faint"}`}>
        ตอนนี้: <b>{current.status}</b>
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Channel access token">
          {editingToken ? (
            <TextInput
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={entity ? "ว่าง = ใช้โทเคนของกลุ่มกลาง" : "วางโทเคนจาก LINE Developers Console"}
            />
          ) : (
            <div className="flex items-center gap-2">
              <span className="rounded bg-raised px-3 py-2 text-sm text-muted">
                {/* D193 — การ์ดกิจการที่ไม่ได้ตั้งโทเคนแยก (บันทึกแค่ Group ID) ห้ามขึ้น "ตั้งค่าแล้ว" — ใช้โทเคนกลางอยู่
                    (เจอตอนเทสเบราว์เซอร์: หลังบันทึก ช่องโทเคนปิดแล้วขึ้น "ตั้งค่าแล้ว · ลงท้ายด้วย …" ทั้งที่ไม่มีโทเคนของกิจการ) */}
                {current.hasToken
                  ? `ตั้งค่าแล้ว · ลงท้ายด้วย ${current.tokenTail || "…"}`
                  : entity
                    ? "ไม่ได้ตั้งแยก — ใช้โทเคนของกลุ่มกลาง"
                    : "ยังไม่ได้ตั้ง"}
              </span>
              <button
                type="button"
                onClick={() => setEditingToken(true)}
                className="rounded border border-line px-3 py-2 text-sm text-muted transition hover:bg-raised"
              >
                {current.hasToken ? "เปลี่ยนโทเคน" : "ตั้งโทเคน"}
              </button>
            </div>
          )}
        </Field>

        <Field label="Group ID (ปลายทางที่จะส่งเข้า)">
          <TextInput
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
            placeholder="เช่น Cxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
          />
        </Field>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <SaveButton pending={pending} onClick={save}>
          {entity ? `บันทึกกลุ่มของ ${entity.name}` : "บันทึกกลุ่มกลาง"}
        </SaveButton>
        {configured && (
          <button
            type="button"
            onClick={clear}
            disabled={pending}
            className="rounded-lg border border-crit-line px-4 py-2 text-sm text-crit transition hover:bg-crit-bg disabled:opacity-50"
          >
            {entity ? "ลบกลุ่มแยก (กลับไปใช้กลุ่มกลาง)" : "ปิดแจ้งเตือน"}
          </button>
        )}
      </div>

      <p className="mt-3 text-xs text-faint">
        {entity
          ? "สลับกิจการบนแถบบนเพื่อตั้งกลุ่มของกิจการอื่น — "
          : "ค่าชุดนี้ใช้กับทุกกิจการของคุณที่ไม่ได้ตั้งกลุ่มแยก — "}
        ลูกค้ารายอื่นที่ใช้ระบบเดียวกันมีกลุ่มของตัวเองแยกกัน และพนักงานที่ไม่ใช่เจ้าของกิจการอ่านโทเคนนี้ไม่ได้
      </p>
    </SettingsCard>
  );
}

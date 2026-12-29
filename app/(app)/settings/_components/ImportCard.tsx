"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { importFromEntityAction } from "../actions";
import { Field, Select, useConfirm } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { SettingsCard } from "@/lib/shared/settings";
import { showToast } from "@/lib/shared/toast";
import { ScreenEntityBadge } from "@/lib/shared/screenEntityContext";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import {
  IMPORT_ACTION_LABEL, IMPORT_KINDS, importSummary, importTableLabel,
  type ImportKind, type ImportResult,
} from "@/lib/shared/entityImport";

type Outcome = { kind: ImportKind; result?: ImportResult; error?: string };

/**
 * นำเข้าจากอีกกิจการ (ทาง Y เฟส 7 · D194) — ขั้นตอนเดียวกันทุกหมวด (สเปก 8.1):
 *   เลือกกิจการต้นทาง → ติ๊กหมวด → **ดูตัวอย่าง** (ทุกแถว: นำเข้า / ข้ามเพราะ…) → ยืนยัน → รายงาน
 *
 * ★ ปลายทาง = กิจการบนแถบบน (ป้ายกิจการบนการ์ด) — เลือกบนจอไม่ได้โดยตั้งใจ
 * ★ ปุ่มยืนยันใช้ได้หลังดูตัวอย่างชุดล่าสุดเท่านั้น (เปลี่ยนต้นทาง/หมวด = ตัวอย่างเดิมทิ้ง) · ปุ่มเทาบอกเหตุผลบนจอ (D83)
 * ★ หมวดที่พรีวิวล้ม (เช่น กติกาเงินเดือนปลายทางมีอยู่แล้ว) ไม่ถูกนำเข้า — หมวดอื่นที่ผ่านยังนำเข้าได้
 */
export function ImportCard({
  entity,
  sources,
  kinds,
}: {
  entity: ScreenEntity;
  sources: { entity_id: string; name: string }[];
  kinds: ImportKind[];
}) {
  const router = useRouter();
  const { confirmNode, ask } = useConfirm();
  const [pending, start] = useTransition();
  const [from, setFrom] = useState(sources[0]?.entity_id ?? "");
  const [picked, setPicked] = useState<ImportKind[]>(kinds);
  const [preview, setPreview] = useState<Outcome[] | null>(null);
  const [done, setDone] = useState<Outcome[] | null>(null);

  const fromName = sources.find((s) => s.entity_id === from)?.name ?? from;
  const ready = (preview ?? []).filter((o) => o.result && (o.result.counts.new ?? 0) > 0);
  // ปุ่มเทาต้องบอกเหตุผลบนจอ (D83)
  const blockReason = !preview
    ? "กด ดูตัวอย่าง ก่อน"
    : ready.length === 0
      ? "ตัวอย่างไม่มีอะไรให้นำเข้า"
      : "";

  function reset() {
    setPreview(null);
    setDone(null);
  }

  async function runAll(apply: boolean, list: ImportKind[]): Promise<Outcome[]> {
    const out: Outcome[] = [];
    for (const kind of list) {
      const r = await importFromEntityAction({ entityId: entity.entityId, kind, from, apply });
      out.push(r.ok ? { kind, result: r.data as ImportResult } : { kind, error: r.error ?? "ไม่สำเร็จ" });
    }
    return out;
  }

  function doPreview() {
    if (!from || picked.length === 0) return;
    setDone(null);
    start(async () => setPreview(await runAll(false, picked)));
  }

  async function doApply() {
    const list = ready.map((o) => o.kind);
    const ok = await ask({
      title: `นำเข้าจาก ${from} เข้า ${entity.entityId}?`,
      detail: `${list.map((k) => IMPORT_KINDS[k].label).join(" · ")} — คัดลอกครั้งเดียว ไม่ลิงก์กัน · ของที่ชื่อซ้ำจะถูกข้าม ไม่เขียนทับ`,
      confirmText: "นำเข้า",
    });
    if (!ok) return;
    start(async () => {
      const res = await runAll(true, list);
      setDone(res);
      setPreview(null);
      const bad = res.filter((o) => o.error);
      showToast(
        bad.length === 0
          ? { ok: true, text: "นำเข้าเรียบร้อย" }
          : { ok: false, warn: bad.length < res.length, text: `นำเข้าไม่สำเร็จ ${bad.length} หมวด — ดูรายละเอียดในการ์ด` },
      );
      router.refresh();
    });
  }

  return (
    <SettingsCard
      title="นำเข้าจากอีกกิจการ"
      help="คัดลอกของตั้งต้น (ไม่ใช่ธุรกรรม) จากกิจการหนึ่งมาไว้ในกิจการที่เลือกบนแถบบน ครั้งเดียว ไม่ลิงก์กัน — แก้ที่ต้นทางทีหลังไม่ตามมา"
    >
      {confirmNode}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>ปลายทาง (นำเข้าเข้ากิจการ):</span>
        <ScreenEntityBadge entity={entity} />
        <span className="text-xs text-faint">(สลับกิจการบนแถบบนเพื่อเปลี่ยนปลายทาง)</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="คัดลอกจากกิจการ">
          <Select value={from} onChange={(e) => { setFrom(e.target.value); reset(); }}>
            {sources.map((s) => (
              <option key={s.entity_id} value={s.entity_id}>{s.entity_id} — {s.name}</option>
            ))}
          </Select>
        </Field>
      </div>

      {kinds.length === 0 ? (
        <p className="mt-3 text-sm text-muted">ยังไม่มีหมวดที่นำเข้าได้สำหรับโมดูลที่ใช้อยู่ (รองรับ: บาร์ · เงินเดือน)</p>
      ) : (
        <div className="mt-4 space-y-3">
          {kinds.map((k) => {
            const def = IMPORT_KINDS[k];
            const on = picked.includes(k);
            return (
              <div key={k} className="rounded-lg border border-line p-3">
                <label className="flex items-center gap-2 font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => { setPicked(on ? picked.filter((x) => x !== k) : [...picked, k]); reset(); }}
                  />
                  {def.label}
                </label>
                <p className="mt-1 text-xs text-muted">{def.rule}</p>
                <p className="mt-1 text-xs text-faint">
                  คัดลอก: {def.tables.filter((t) => t.table !== "bar_prep_input").map((t) => t.label).join(" · ")}
                </p>
                <p className="mt-1 text-xs text-warn">ไม่คัดลอก (ต้องตั้ง/ทำเองในกิจการนี้): {def.notCopied.join(" · ")}</p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={doPreview} pending={pending && !preview} disabled={pending || !from || picked.length === 0}>
          ดูตัวอย่าง
        </Button>
        <Button tone="primary" onClick={doApply} disabled={pending || blockReason !== ""} pending={pending && !!preview}>
          ยืนยันนำเข้า
        </Button>
        {blockReason && <span className="text-xs text-faint">{blockReason}</span>}
        {picked.length === 0 && <span className="text-xs text-faint">ติ๊กอย่างน้อย 1 หมวด</span>}
      </div>

      {(done ?? preview) && (
        <div className="mt-4 space-y-4">
          <p className="text-sm font-medium text-ink">
            {done ? "ผลการนำเข้า" : "ตัวอย่าง (ยังไม่ได้บันทึกอะไร)"} — จาก {from} · {fromName} → {entity.entityId} · {entity.name}
          </p>
          {(done ?? preview)!.map((o) => (
            <OutcomeView key={o.kind} o={o} />
          ))}
        </div>
      )}
    </SettingsCard>
  );
}

function OutcomeView({ o }: { o: Outcome }) {
  const def = IMPORT_KINDS[o.kind];
  if (o.error) {
    return (
      <div className="rounded-lg border border-crit-line bg-crit-bg p-3 text-sm text-crit">
        <b>{def.label}</b>: {o.error}
      </div>
    );
  }
  const r = o.result!;
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="text-sm text-ink">
        <b>{def.label}</b> — {importSummary(r)}
      </p>
      {r.rows.length > 0 && <div className="mt-2 max-h-80 overflow-auto">
        <table className="tbl tbl-cards">
          <thead>
            <tr className="text-left text-faint">
              <th>ประเภท</th>
              <th>ชื่อ</th>
              <th>ผล</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i}>
                <td className="c-s text-muted md:whitespace-nowrap">{importTableLabel(o.kind, row.table)}</td>
                <td className="c-t">{row.name}</td>
                <td className={`c-a ${row.action === "new" ? "text-ok" : "text-faint"}`}>
                  {IMPORT_ACTION_LABEL[row.action] ?? row.action}
                  {row.note ? <span className="block text-xs font-normal text-warn">{row.note}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </div>
  );
}

"use client";

import { LoadMore, useRecentList } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Combobox, useConfirm } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useEffect, useState } from "react";
import { getNextBatchNumberAction, saveFermentAction, getRecentFermentsAction, deleteFermentBatchAction } from "../actions";
import { Card, Field, MissingHint, NumInput, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import type { Container, Material, Product } from "./types";
import { IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { deleteOnlyActions } from "@/lib/production/rowActions";
import { LogBtns } from "./RowKit";

import { Button } from "@/lib/shared/page";
type MatRow = { material_id: string; amount: string };
type RecentFerment = Awaited<ReturnType<typeof getRecentFermentsAction>>[number];

export function FermentTab({
  materials,
  containers,
  products,
  canWrite,
}: {
  materials: Material[];
  containers: Container[];
  products: Product[];
  canWrite: boolean;
}) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const phone = usePhone();
  const [date, setDate] = useState(todayISO());
  const [productName, setProductName] = useState("");
  const [batch, setBatch] = useState("");
  /** อ่านเลข batch เดิมไม่สำเร็จ — ห้ามเดาเลขให้ (D89) */
  const [batchErr, setBatchErr] = useState(false);
  const [containerId, setContainerId] = useState("");
  const [volPerTank, setVolPerTank] = useState(""); // ปริมาณต่อถัง (ล.) — เติมจากความจุภาชนะ แก้ได้
  const [containerQty, setContainerQty] = useState("");
  const [rows, setRows] = useState<MatRow[]>([{ material_id: "", amount: "" }]);
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecentList((n) => getRecentFermentsAction(n) as Promise<RecentFerment[]>, LIST_STEP.prodRecent);
  const recent = recentList.rows;

  // ชื่อสุราไม่ซ้ำ
  const productNames = Array.from(new Set(products.map((p) => p.name)));

  function loadRecent() { void recentList.load(); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);

  // ★ วัตถุดิบหลัก (แถวแรก) = ปริมาณต่อถัง × จำนวนถัง (เหมือนแอปเดิม calculateMainMaterial) — แก้ทับเองได้
  function recalcMain(vol: string, qty: string) {
    const v = parseFloat(vol) || 0, q = parseFloat(qty) || 0;
    if (v > 0 && q > 0) setRows((prev) => prev.map((r, i) => (i === 0 ? { ...r, amount: (v * q).toFixed(2) } : r)));
  }
  async function del(r: RecentFerment) {
    if (!(await ask({ title: `ลบ batch หมัก "${r.batch}" (${r.productName})?`, detail: `ระบบจะคืนวัตถุดิบที่เบิก + ลบค่าติดตามหมัก · ถ้ากลั่นหรือรินสุราแช่ไปแล้วจะลบไม่ได้`, confirmText: "ลบ batch", danger: true }))) return;
    run(() => deleteFermentBatchAction(entityId, r.batch), `ลบ batch ${r.batch} + คืนวัตถุดิบเรียบร้อย`, loadRecent);
  }

  // เลข batch อัตโนมัติจากวันที่ (ปรับได้)
  useEffect(() => {
    let active = true;
    setBatchErr(false);
    getNextBatchNumberAction(entityId, date)
      .then((b) => {
        if (active) setBatch(b);
      })
      .catch(() => {
        // 🚨 D89 — อ่านเลข batch เดิมไม่ได้แล้วปล่อยผ่าน = เลขวนกลับไป 1 แล้วชน batch เดิม
        //    (กติกาเหล็ก "1 batch = 1 แถว log_distill") → ล้างช่องแล้วบอกให้ผู้ใช้ตรวจเอง
        if (!active) return;
        setBatch("");
        setBatchErr(true);
      });
    return () => {
      active = false;
    };
  }, [date, entityId]);

  const validRows = rows.filter((r) => r.material_id && r.amount);
  // D237 — ช่องวัตถุดิบล้างได้ด้วย × แล้ว: แถวที่มีจำนวนแต่ไม่มีวัตถุดิบเคยถูกข้ามเงียบ ๆ ตอนบันทึก (เบิกขาด) ⇒ ต้องเลือกหรือลบแถวก่อน
  const noMaterial = rows.some((r) => !r.material_id && r.amount);
  // หลังบันทึก rows + containerQty ถูกล้าง (onOk ใน submit) → กลับเป็น false เอง
  useUnsaved(rows.some((r) => r.material_id || r.amount) || containerQty !== "", "ลงหมัก");

  function submit() {
    if (!productName || !batch || validRows.length === 0 || noMaterial) return;
    run(
      () =>
        saveFermentAction({ entityId,
          date,
          productName,
          batch,
          containerId: containerId || null,
          containerQty: containerQty ? parseFloat(containerQty) : null,
          materials: validRows.map((r) => ({
            material_id: r.material_id,
            amount: parseFloat(r.amount),
          })),
        }),
      `ลงหมัก batch ${batch} เรียบร้อย (เบิกวัตถุดิบอัตโนมัติแล้ว)`,
      () => {
        setRows([{ material_id: "", amount: "" }]);
        setContainerQty("");
        setVolPerTank("");
        // D245 — อ่านเลขถัดไปไม่ได้: ห้ามค้างเลขที่เพิ่งบันทึกไป
        setBatchErr(false);
        getNextBatchNumberAction(entityId, date).then(setBatch).catch(() => { setBatch(""); setBatchErr(true); });
        loadRecent();
      },
    );
  }

  const actionsOf = (r: RecentFerment) => deleteOnlyActions(canWrite, "ลบ batch").map((a) => ({ ...a, disabled: pending, icon: <IconTrash size={16} />, onClick: () => void del(r) }));

  return (
    <div className="space-y-5">
      {confirmNode}
    {canWrite && <Card title="ลงหมัก (เบิกวัตถุดิบให้อัตโนมัติ)">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="วันที่ลงหมัก">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="ชื่อสุรา">
          <Combobox
            options={productNames.map((n) => ({ value: n, label: n }))}
            value={productName}
            onChange={setProductName}
            placeholder="-- เลือกชื่อสุรา --"
          />
        </Field>
        <Field label="รหัส Batch (อัตโนมัติ ปรับได้)">
          <TextInput value={batch} onChange={(e) => setBatch(e.target.value)} />
          {batchErr && (
            <p className="mt-1 text-xs text-crit">
              อ่านเลข batch เดิมไม่สำเร็จ — ระบบไม่เดาเลขให้ <b>ตรวจเลขล่าสุดแล้วกรอกเอง</b> (เลขซ้ำจะทำให้ฟอร์ม ภส. หักส่าซ้ำ)
            </p>
          )}
        </Field>
        <Field label="ภาชนะ">
          <Select value={containerId} onChange={(e) => {
            setContainerId(e.target.value);
            const c = containers.find((x) => x.container_id === e.target.value);
            if (c?.capacity_l) { const v = String(c.capacity_l); setVolPerTank(v); recalcMain(v, containerQty); }
          }}>
            <option value="">-- เลือกภาชนะ --</option>
            {containers.map((c) => (
              <option key={c.container_id} value={c.container_id}>
                {c.container_type} {c.capacity_l ? `(${c.capacity_l}ล.)` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="ปริมาณต่อถัง (ล.) — แก้ไขได้" help="ปริมาณต่อถัง × จำนวนภาชนะ = วัตถุดิบหลัก (แถวแรก) อัตโนมัติ — แก้ทับเองได้ · เลือกภาชนะแล้วเติมความจุให้">
          <NumInput value={volPerTank} onChange={(e) => { setVolPerTank(e.target.value); recalcMain(e.target.value, containerQty); }} />
        </Field>
        <Field label="จำนวนภาชนะ">
          <NumInput value={containerQty} onChange={(e) => { setContainerQty(e.target.value); recalcMain(volPerTank, e.target.value); }} />
        </Field>
      </div>

      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium text-muted">
            วัตถุดิบที่ใช้ <span className="text-xs text-faint">(แถวแรก = วัตถุดิบหลัก = ฐานคิดส่า)</span>
          </span>
          <Button tone="secondary"
            type="button"
            onClick={() => setRows([...rows, { material_id: "", amount: "" }])}>
            + เพิ่มวัตถุดิบ
          </Button>
        </div>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex gap-2">
              <div className="flex-1">
                <Combobox
                  options={materials.map((m) => ({ value: m.material_id, label: `${m.name} ${m.unit ? `(${m.unit})` : ""}`.trim() }))}
                  value={r.material_id}
                  onChange={(v) => {
                    const next = [...rows];
                    next[i] = { ...next[i], material_id: v };
                    setRows(next);
                  }}
                  placeholder={i === 0 ? "-- วัตถุดิบหลัก --" : "-- วัตถุดิบ --"}
                />
              </div>
              <div className="w-32">
                <NumInput
                  placeholder="จำนวน"
                  value={r.amount}
                  onChange={(e) => {
                    const next = [...rows];
                    next[i] = { ...next[i], amount: e.target.value };
                    setRows(next);
                  }}
                />
              </div>
              {rows.length > 1 && (
                <Button tone="danger"
                  type="button"
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  ลบ
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4">
        <SaveButton
          pending={pending}
          onClick={submit}
          disabled={!productName || !batch || validRows.length === 0 || noMaterial}
        >
          ลงหมัก
        </SaveButton>
        <MissingHint
          checks={[
            { label: "ชื่อสุรา", ok: !!productName },
            { label: "รหัส Batch", ok: !!batch },
            { label: "วัตถุดิบอย่างน้อย 1 รายการ (ใส่จำนวนด้วย)", ok: validRows.length > 0 },
            { label: "วัตถุดิบของแถวที่ใส่จำนวนไว้ (หรือลบแถวนั้น)", ok: !noMaterial },
          ]}
        />
      </div>
    </Card>}

    <Card title="batch หมักล่าสุด">
      {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มี batch —</p> : (<>
        {phone && <div className="space-y-2">
          {recent.map((r, i) => (
            <ListCard key={r.batch} hint={i === 0}
              title={r.batch}
              amount={r.tanks ? `${r.tanks} ถัง` : undefined}
              meta={r.volPerTank ? <span className="text-xs text-muted">ถังละ {r.volPerTank} ล.</span> : undefined}
              sub={[r.productName, d.date(String(r.fermentDate))].filter(Boolean).join(" · ")}
              menuTitle={`batch ${r.batch} · ${r.productName}`}
              actions={actionsOf(r)}
            />
          ))}
        </div>}
        {!phone && <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>วันที่</th><th>Batch</th><th>ชื่อสุรา</th><th className="num">ถัง</th><th className="num">ต่อถัง (ล.)</th><th></th></tr></thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.batch}>
                  <td className="whitespace-nowrap">{d.date(String(r.fermentDate))}</td>
                  <td className="font-medium text-ink">{r.batch}</td>
                  <td>{r.productName}</td>
                  <td className="num">{r.tanks || "—"}</td>
                  <td className="num">{r.volPerTank ?? "—"}</td>
                  <td><LogBtns actions={actionsOf(r)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        <LoadMore shown={recent.length} hasMore={recentList.hasMore} step={recentList.step} onMore={() => void recentList.more()} pending={recentList.pending} />
        {canWrite && <p className="mt-1 text-xs text-faint">ลบ batch = คืนวัตถุดิบที่เบิก + ลบค่าติดตามหมัก · batch ที่กลั่นแล้วหรือรินสุราแช่แล้วลบไม่ได้ (กันข้อมูล ภส. หาย)</p>}
      </>)}
    </Card>
    </div>
  );
}

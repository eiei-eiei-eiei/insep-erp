"use client";

import { LoadMore } from "@/lib/shared/loadMoreButton";
import { Combobox, useConfirm, useRead } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useEffect, useMemo, useState } from "react";
import {
  getNextBatchNumberAction, saveFermentAction, getRecentFermentsAction, deleteFermentBatchAction,
  getLastFermentRowsAction, getMaterialOnHandAction,
} from "../actions";
import { Card, Field, MissingHint, NumInput, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import type { Container, Material, Product } from "./types";
import { IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { useDataVersion } from "@/lib/shared/dataChanged";
import { deleteOnlyActions } from "@/lib/production/rowActions";
import { isBlank, recipeFrom, rowsKey, type MatRow } from "@/lib/production/recipe";
import { LogBtns } from "./RowKit";
import { FermentPhone } from "./FermentPhone";
import { Faces } from "./ProdBits";
import { useRecent } from "./useRecent";

import { Button } from "@/lib/shared/page";
export type RecentFerment = Awaited<ReturnType<typeof getRecentFermentsAction>>[number];

type Props = {
  active: boolean;
  materials: Material[];
  containers: Container[];
  products: Product[];
  canWrite: boolean;
};

export function FermentTab(p: Props) {
  const f = useFerment(p);
  return <>{f.confirmNode}<Faces phone={<FermentPhone {...p} f={f} />} desk={<FermentDesk {...p} f={f} />} /></>;
}

/** ค่าในฟอร์ม + ตรวจ + บันทึก (จอคอมกับมือถือใช้ตัวเดียวกัน · D251) */
function useFerment({ active: shown, materials, products, canWrite }: Props) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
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
  /** สูตรที่ระบบเติมไว้ล่าสุด (มือถือ) — ใช้รู้ว่าผู้ใช้แก้แล้วหรือยัง (แก้แล้วห้ามทับ) */
  const [filled, setFilled] = useState<{ product: string; key: string } | null>(null);
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecent((n) => getRecentFermentsAction(n) as Promise<RecentFerment[]>);

  // ชื่อสุราไม่ซ้ำ
  const productNames = Array.from(new Set(products.map((p) => p.name)));

  function loadRecent() { void recentList.load(); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);

  // ★ วัตถุดิบหลัก (แถวแรก) = ปริมาณต่อถัง × จำนวนถัง (เหมือนแอปเดิม calculateMainMaterial) — แก้ทับเองได้
  function recalcMain(vol: string, qty: string) {
    const v = parseFloat(vol) || 0, q = parseFloat(qty) || 0;
    if (v > 0 && q > 0) {
      const next = rows.map((r, i) => (i === 0 ? { ...r, amount: (v * q).toFixed(2) } : r));
      setRows(next);
      // ระบบคิดให้เอง ไม่นับว่าผู้ใช้แก้สูตร (เปลี่ยนสุราแล้วยังเติมสูตรใหม่ให้ได้)
      setFilled((f) => (f && f.key === rowsKey(rows) ? { ...f, key: rowsKey(next) } : f));
    }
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
  // หลังบันทึก rows + containerQty ถูกล้าง (onOk ใน submit) → กลับเป็น false เอง · สูตรที่ระบบเติมให้เฉย ๆ ไม่นับว่ากรอกค้าง (มือถือ)
  useUnsaved((rows.some((r) => r.material_id || r.amount) && rowsKey(rows) !== filled?.key) || containerQty !== "", "ลงหมัก");
  const checks = [
    { label: "ชื่อสุรา", ok: !!productName },
    { label: "รหัส Batch", ok: !!batch },
    { label: "วัตถุดิบอย่างน้อย 1 รายการ (ใส่จำนวนด้วย)", ok: validRows.length > 0 },
    { label: "วัตถุดิบของแถวที่ใส่จำนวนไว้ (หรือลบแถวนั้น)", ok: !noMaterial },
  ];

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
        // มือถือเติมสูตรให้ทันทีที่มีชื่อสุรา — คงชื่อไว้ = ฟอร์มเต็มพร้อมกดซ้ำทั้งที่เพิ่งบันทึก
        if (phone) setProductName("");
        setFilled(null);
        // D245 — อ่านเลขถัดไปไม่ได้: ห้ามค้างเลขที่เพิ่งบันทึกไป
        setBatchErr(false);
        getNextBatchNumberAction(entityId, date).then(setBatch).catch(() => { setBatch(""); setBatchErr(true); });
        loadRecent();
      },
    );
  }

  const actionsOf = (r: RecentFerment) => deleteOnlyActions(canWrite, "ลบ batch").map((a) => ({ ...a, disabled: pending, icon: <IconTrash size={16} />, onClick: () => void del(r) }));

  // ── D251 มือถือ: เติมสูตรจาก batch ล่าสุดของสุราเดียวกัน (จอคอมไม่อ่าน ไม่เติม) ──
  const v = useDataVersion("production");
  const onPhone = phone && shown && canWrite;
  const last = useRead(() => getLastFermentRowsAction(productName), [productName, v], { skip: !onPhone || !productName });
  const onHand = useRead(getMaterialOnHandAction, [v], { skip: !onPhone });
  const recipe = useMemo(
    () => (productName && last.data?.productName === productName ? recipeFrom(last.data.rows, new Set(materials.map((m) => m.material_id))) : null),
    [last.data, productName, materials],
  );
  function fillRecipe() {
    if (!recipe) return;
    const vq = (parseFloat(volPerTank) || 0) * (parseFloat(containerQty) || 0);
    const next = recipe.rows.map((r, i) => (i === 0 && vq > 0 ? { ...r, amount: vq.toFixed(2) } : r));
    setRows(next);
    setFilled({ product: productName, key: rowsKey(next) });
  }
  useEffect(() => {
    if (!onPhone || !productName || last.data?.productName !== productName || filled?.product === productName) return;
    if (!isBlank(rows) && rowsKey(rows) !== filled?.key) return;
    if (recipe) fillRecipe();
    // สุราใหม่ที่ไม่เคยหมัก: สูตรของสุราก่อนหน้าที่ระบบเติมไว้ต้องไม่ค้าง
    else if (filled) { setRows([{ material_id: "", amount: "" }]); setFilled(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last.data, productName, onPhone]);

  return {
    date, setDate, productName, setProductName, productNames, batch, setBatch, batchErr, containerId, setContainerId, volPerTank, setVolPerTank,
    containerQty, setContainerQty, rows, setRows, recalcMain, validRows, noMaterial, pending, submit, recentList, actionsOf, confirmNode,
    checks, last, recipe, fillRecipe, onHand: onHand.data,
    /** full = ตามสูตรพอดี · edited = ตั้งต้นจากสูตรแล้วผู้ใช้แก้ · no = ยังไม่ได้เติม */
    fill: !recipe || filled?.product !== productName ? "no" as const : rowsKey(rows) === filled.key ? "full" as const : "edited" as const,
  };
}
export type Ferment = ReturnType<typeof useFerment>;

function FermentDesk({ materials, containers, canWrite, f }: Props & { f: Ferment }) {
  const d = useDateFmt();
  const phone = usePhone();
  const {
    date, setDate, productName, setProductName, productNames, batch, setBatch, batchErr, containerId, setContainerId, volPerTank, setVolPerTank,
    containerQty, setContainerQty, rows, setRows, recalcMain, validRows, noMaterial, pending, submit, recentList, actionsOf, checks,
  } = f;
  const recent = recentList.rows;
  return (
    <div className="space-y-5">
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
        <MissingHint checks={checks} />
      </div>
    </Card>}

    <Card title="batch หมักล่าสุด">
      {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มี batch —</p> : (<>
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

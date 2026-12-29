"use client";

import { menuWarning } from "@/lib/bar/recipe";
import { customerChipLabel, CUSTOMER_CHIP_HINT } from "@/lib/bar/menuFilter";
import { customerLabel } from "@/lib/bar/customerName";
import { TextBtn, Card, Select, Combobox, MissingHint, Badge, Empty, fmt, SearchInput } from "@/lib/shared/ui";
import { IconClose, IconMoney, IconPlus } from "@/lib/shared/icons";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { BilledLineRow, EditBillCustomer } from "./BilledLines";
import { NewTabButton, RecipeCard, TrayRow } from "./PosParts";
import { ClosedInfo, PosDialogs } from "./PosDialogs";
import { DayNoticeText, FlyingRows, ShortageNote, StrandedNote, TotalRows } from "./PosNotes";
import { PosPhone } from "./PosPhone";
import { usePos, type Pos, type PosProps } from "./usePos";

/**
 * ขายหน้าบาร์ (D96 · เขียนใหม่ทั้งหน้าในภาค 2)
 *
 * ── โฟลว์ ────────────────────────────────────────────────────────────────
 *   เปิดบิล → กดเมนู (ลงถาด **ยังไม่แตะ DB**) → ส่งเข้าบิล (**ตัดสต็อกตรงนี้**)
 *   → เก็บเงิน (จอเต็ม: ส่วนลด → วิธีจ่าย → QR/พิมพ์ → ยืนยัน) → ปิดบิล
 *
 * ── 🐛 สามอย่างที่ผู้ใช้เจอตอนใช้จริงแล้วทำให้ต้องรื้อหน้านี้ใหม่ ────────────
 * **B-1 ตะกร้ากับส่วนลดเคยเป็นของกลางทั้งหน้า** (`useState` ตัวเดียว) แต่สลับบิลได้
 *   ⇒ กดเมนูค้างในโต๊ะ 3 แล้วสลับไปโต๊ะ 5 ของตามไปด้วย
 *   ⇒ **ลดให้โต๊ะ 3 ไป 50 แล้วไปปิดโต๊ะ 5 → โต๊ะ 5 ได้ลด 50 โดยไม่มีอะไรบนจอบอก**
 *   → ตอนนี้เป็น `Record<saleNo, …>` ทั้งคู่ · สลับบิลแล้วค่าอยู่กับบิลเดิมเสมอ
 *
 * **B-2 "บันทึกแล้วเพิ่มเข้าบิล" ไม่เข้าบิล** — บันทึกเมนูสำเร็จจริง แต่โค้ดเดิมไปหา
 *   เมนูใหม่จาก `data.menus` ซึ่งเป็น prop ที่ยังเป็นค่ารอบก่อน (setState ยังไม่ re-render)
 *   → หาไม่เจอ → `return` เงียบ ๆ ไม่มี error
 *   🚨 → `addToCart()` รับ **ตัวเมนู** ไม่ใช่ id · ไม่ต้องพึ่งลิสต์ที่อาจยังไม่อัปเดต
 *
 * **โฟลว์บนจอ** — เดิมเป็น `1fr / 360px` ⇒ จอแคบยุบเป็นคอลัมน์เดียว ตะกร้าไปอยู่
 *   **ใต้ตารางเมนูทั้งตาราง** = กดเมนูแล้วไม่มีอะไรขยับในสายตาเลย · จอกว้างก็ยัด
 *   ทุกอย่างลงคอลัมน์ 360px ทั้งที่ฝั่งซ้ายว่างครึ่งจอ
 *   → ตะกร้าเป็น **แถบติดขอบล่าง** บนจอแคบ (เห็นยอดตลอด) และคอลัมน์กว้างขึ้นบนจอกว้าง
 *
 * 🚨 ปุ่มเขียน "ยืนยันรับเงินแล้ว" ไม่ใช่ "ตรวจสอบการชำระเงิน"
 *    PromptPay ไม่มี callback — **ระบบไม่มีทางรู้ว่าจ่ายแล้วจริง** ห้ามทำท่าว่ารู้
 */
export function PosTab(props: PosProps) {
  const p = usePos(props);
  if (!p.data.entityId) return null;
  return (
    <>
      {/* D247 — มือถือเป็นคนละหน้าตา (PosPhone) · server ไม่รู้ว่าจอไหน จึงวาดจอคอมมาก่อน ⇒ ซ่อนไว้บนจอแคบ ไม่ให้กะพริบ */}
      {p.phone ? <PosPhone p={p} /> : (
        <>
          <div className="md:hidden"><SkeletonCard rows={5} cols={2} /></div>
          <div className="max-md:hidden"><PosDesk p={p} /></div>
        </>
      )}
      <PosDialogs p={p} />
      {/* อยู่ท้ายสุด — คำถามยืนยันต้องทับแผ่นบิล/ป๊อปอัพที่เปิดอยู่ */}
      {p.confirmNode}
    </>
  );
}

/** จอคอม/แท็บเล็ต: เมนูซ้าย · ถาด + ยอดขวา (หรือแถบล่างบนแท็บเล็ต) */
function PosDesk({ p }: { p: Pos }) {
  const {
    data, busy, canWrite, dayNotice, booth, setBooth, boothChannel, setBoothChannel,
    boothCustomer, setBoothCustomer, sale, saleNo, setSaleNo, custOf, customerId, pendingOf, cat, setCat, q,
    setQ, chipOn, setChipOn, custExtra, shown, cardMenu, setCardMenu, trayKey: key, tray, rawTray, trayQty,
    trayKeys, pendingByMenu, lastAdded, sheet, setSheet, addToCart, dropLine, dropped, undoDrop, bump, setQty,
    patchLine, flying, billLines, canSend, sendTray, editBill, setEditBill, openTab, voidTab, saveBill,
    saveLine, voidLine, totals, startPay, justClosed, setAddCust, setNewMenu,
  } = p;

  return (
    <>
      {/* pb เผื่อแถบตะกร้าที่ลอยอยู่ขอบล่าง — ไม่งั้นเนื้อหาท้ายหน้าถูกบัง */}
      <div className="grid grid-cols-1 gap-4 pb-44 lg:grid-cols-[minmax(0,1fr)_380px] lg:pb-0 2xl:grid-cols-[minmax(0,1fr)_420px]">
        {/* ───────── ซ้าย: บิล + เมนู ───────── */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* โหมดบูธ — จำต่อเครื่อง ไม่ใช่ต่อ tenant
                (เครื่องที่บาร์กับเครื่องที่บูธเป็นคนละโหมดในวันเดียวกันได้) */}
            <label className="flex items-center gap-2 rounded-lg bg-raised px-3 py-1.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={booth}
                onChange={(e) => setBooth(e.target.checked)}
              />
              โหมดบูธ (ขายเร็ว ไม่เปิดบิลค้าง)
            </label>
            {booth && (
              <>
                <div className="w-40">
                  <Select value={boothChannel} onChange={(e) => setBoothChannel(e.target.value)}>
                    <option>บาร์</option>
                    {data.settings.channels.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  <div className="w-44">
                    <Combobox
                      value={boothCustomer}
                      onChange={setBoothCustomer}
                      options={[
                        { value: "", label: "— ไม่ระบุลูกค้า —" },
                        ...data.customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
                      ]}
                    />
                  </div>
                  {/* ★ เพิ่มลูกค้าได้จากตรงนี้เลย ไม่ต้องสลับไปแท็บลูกค้ากลางงาน */}
                  <TextBtn tone="inherit"
                    type="button"
                    disabled={!canWrite || busy}
                    title="เพิ่มลูกค้าใหม่"
                    onClick={() => setAddCust({ pick: (id) => setBoothCustomer(id) })}
                    className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-card text-ink disabled:opacity-50"
                  >
                    <IconPlus size={15} />
                  </TextBtn>
                </div>
              </>
            )}
          </div>

          {!booth && dayNotice && (
            <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
              <DayNoticeText p={p} />
            </div>
          )}

          {!booth && (
            <Card title="บิลที่เปิดอยู่">
              <div className="flex flex-wrap gap-2">
                {data.openSales.map((s) => {
                  const live = s.lines.filter((l) => !l.voidedAt).length;
                  const waiting = pendingOf(s.saleNo);
                  return (
                    <div
                      key={s.saleNo}
                      className={`flex items-center gap-1 rounded-lg px-1 ${
                        saleNo === s.saleNo ? "bg-brand text-on-brand" : "bg-raised text-muted"
                      }`}
                    >
                      <TextBtn tone="inherit"
                        type="button"
                        onClick={() => setSaleNo(s.saleNo)}
                        className="px-2 py-2 text-left text-sm hover:text-ink"
                      >
                        <span className="block">
                          {s.tabName || s.saleNo}
                          <span className="ml-2 opacity-70">{live} รายการ</span>
                          {/* ★ ของค้างในถาดของ *บิลอื่น* ต้องมองเห็นจากตรงนี้
                              ไม่งั้นจะลืมทิ้งไว้แล้วปิดร้านไปเลย */}
                          {waiting > 0 && <span className="ml-1 text-warn">· รอส่ง {waiting}</span>}
                        </span>
                        {/* 🔴 เดิมป้ายบิลบอกแต่ชื่อโต๊ะ **ไม่มีที่ไหนบอกว่าบิลนี้ผูกลูกค้าคนไหน**
                            ต้องกดเข้าบิลแล้วมองหาชิป "เฉพาะของ …" ถึงจะรู้ว่าเลือกผิดคน
                            ⇒ ใบเสร็จออกผิดชื่อโดยไม่มีอะไรบนจอฟ้องเลยสักจุด */}
                        {custOf(s.customerId) && (
                          <span className="block text-xs opacity-80">{custOf(s.customerId)}</span>
                        )}
                      </TextBtn>
                      {canWrite && (
                        <TextBtn tone="inherit"
                          type="button"
                          title="ปิดบิลนี้ทิ้ง"
                          disabled={busy}
                          onClick={() => void voidTab(s)}
                          className="grid h-7 w-7 place-items-center rounded hover:bg-crit-bg hover:text-crit disabled:opacity-40"
                        >
                          <IconClose size={14} />
                        </TextBtn>
                      )}
                    </div>
                  );
                })}
                <NewTabButton
                  disabled={!canWrite || busy}
                  channels={data.settings.channels}
                  customers={data.customers}
                  onAddCustomer={(pick) => setAddCust({ pick })}
                  onOpen={(name, channel, cust) => void openTab(name, channel, cust)}
                />
              </div>
              {data.openSales.length === 0 && <Empty>— ยังไม่มีบิลที่เปิดอยู่ —</Empty>}
            </Card>
          )}

          <Card title="เมนู">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <TextBtn tone="inherit"
                type="button"
                onClick={() => setCat("")}
                className={`rounded-lg px-2.5 py-1 text-sm ${cat === "" ? "bg-brand text-on-brand" : "bg-raised text-muted"}`}
              >
                ทั้งหมด
              </TextBtn>
              {data.categories.map((c) => (
                <TextBtn tone="inherit"
                  key={c.categoryId}
                  type="button"
                  onClick={() => setCat(c.categoryId)}
                  className={`rounded-lg px-2.5 py-1 text-sm ${cat === c.categoryId ? "bg-brand text-on-brand" : "bg-raised text-muted"}`}
                >
                  {c.name}
                </TextBtn>
              ))}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchInput
                value={q}
                onChange={setQ}
                placeholder="ค้นชื่อ · โน้ต · แก้ว · วิธีชง"
                className="max-w-xs"
              />
              {/* ★ ชิปกรองโผล่เฉพาะเมื่อบิลนี้มีลูกค้า — และเป็น "มุมมอง" ไม่ใช่สิทธิ์
                  ปิดชิปแล้วต้องเห็นเมนูครบเหมือนเดิม (golden B9 ล็อกไว้) */}
              {customerId && (
                <label className="flex items-center gap-1.5 text-sm text-muted">
                  <input type="checkbox" checked={chipOn} onChange={(e) => setChipOn(e.target.checked)} />
                  {customerChipLabel(customerLabel(data.customers.find((c) => c.customerId === customerId)))}
                </label>
              )}
              {/* D111 — บอกว่าชิปนับจากอะไร และเป็นแค่การกรอง (ผู้ใช้เคยเข้าใจว่าติ๊กแล้วเมนูใหม่จะเป็นของคนนั้น) */}
              {customerId && chipOn && (
                <div className="basis-full text-xs text-muted">
                  {!custExtra ? "กำลังโหลดของโปรด/ประวัติการสั่ง…" : "error" in custExtra ? (
                    <span className="text-warn">{custExtra.error}</span>
                  ) : (
                    CUSTOMER_CHIP_HINT
                  )}
                </div>
              )}
              {canWrite && (
                <Button tone="secondary"
                  type="button"
                  onClick={() => setNewMenu(true)}
                  className="ml-auto">
                  <IconPlus size={15} /> เมนูใหม่
                </Button>
              )}
            </div>

            {/* 🚨 ปุ่มที่กดไม่ได้ต้องบอกว่าขาดอะไร (D83) — เดิมการ์ดเมนูเทาหมดเฉย ๆ
                ผู้ใช้ใหม่จะนึกว่าเมนูเสีย ไม่ใช่ว่า "ยังไม่ได้เปิดบิล" */}
            {!key && (
              <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
                เลือกบิลที่เปิดอยู่ หรือกด <b>＋ เปิดบิลใหม่</b> ก่อน ถึงจะกดสั่งเมนูได้
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-4">
              {shown.map((m) => {
                const warn = menuWarning(m);
                const pending = pendingByMenu.get(m.menuId) ?? 0;
                return (
                  <div
                    key={m.menuId}
                    className={`relative rounded-lg border p-2 ${pending > 0 ? "border-brand bg-brand-soft" : "border-line"}`}
                  >
                    {pending > 0 && (
                      <span
                        aria-label={`รอส่ง ${pending}`}
                        className="absolute -right-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-on-brand shadow"
                      >
                        {pending}
                      </span>
                    )}
                    <TextBtn tone="inherit"
                      type="button"
                      disabled={!key || !canWrite}
                      onClick={() => addToCart(m)}
                      className="w-full text-left disabled:opacity-50"
                    >
                      <div className="font-medium text-ink">{m.name}</div>
                      <div className="text-sm text-muted">{fmt(m.price)}</div>
                    </TextBtn>
                    <div className="mt-1 flex items-center gap-1">
                      {warn && <Badge tone="warn">ยังไม่ตัดสต็อก</Badge>}
                      <TextBtn tone="inherit"
                        type="button"
                        onClick={() => setCardMenu(cardMenu === m.menuId ? null : m.menuId)}
                        className="ml-auto text-xs text-muted underline"
                      >
                        สูตร
                      </TextBtn>
                    </div>
                    {cardMenu === m.menuId && <RecipeCard boot={data} menuId={m.menuId} />}
                  </div>
                );
              })}
            </div>
            {shown.length === 0 && <Empty>— ไม่พบเมนู —</Empty>}
          </Card>
        </div>

        {/* ───────── ขวา (จอกว้าง) / แถบล่าง (จอแคบ): ถาด + ยอด ───────── */}
        <div className="fixed inset-x-0 bottom-(--tabbar) z-30 lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-4 lg:z-auto lg:self-start">
          {/* แถบยุบ — จอแคบเท่านั้น · เห็นยอดตลอดโดยไม่ต้องเลื่อนหา */}
          {!sheet && (
            <TextBtn tone="inherit"
              type="button"
              onClick={() => setSheet(true)}
              // 🐛 รอบแรกใช้ bg-brand-soft (สีโปร่ง) → การ์ดเมนูข้างหลังทะลุแถบ · พื้นต้องทึบเสมอ กะพริบด้วยกรอบแทน
              className={`flex w-full items-center gap-3 border-t bg-card px-4 py-3 text-left shadow-lg lg:hidden ${
                lastAdded ? "border-brand ring-2 ring-inset ring-brand" : "border-line"
              }`}
            >
              {/* ระหว่างกะพริบ ชื่อเมนูที่เพิ่งแตะแทนที่ชื่อบิล (ไม่งั้นข้อความ 3 ก้อนบีบกันจนตัดบรรทัดทุกก้อน) */}
              <span className={`min-w-0 flex-1 truncate text-sm ${lastAdded ? "font-medium text-brand" : "text-muted"}`}>
                {lastAdded
                  ? `+ ${lastAdded.name}`
                  : booth
                    ? "ขายเร็ว"
                    : sale
                      ? sale.tabName || sale.saleNo
                      : "ยังไม่ได้เลือกบิล"}
              </span>
              <span className="shrink-0 text-sm text-ink">
                {trayQty > 0
                  ? `${booth ? "" : "รอส่ง "}${trayQty} รายการ`
                  : "ยังไม่ได้เลือกอะไร"}
              </span>
              <span className="shrink-0 text-lg font-bold text-ink">{fmt(totals.grandTotal)}</span>
            </TextBtn>
          )}

          <div
            className={`${sheet ? "" : "hidden"} max-h-[78vh] overflow-y-auto border-t border-line bg-card shadow-lg lg:block lg:max-h-none lg:overflow-visible lg:border-0 lg:bg-transparent lg:shadow-none`}
          >
            <div className="p-3 lg:p-0">
              <TextBtn tone="inherit"
                type="button"
                onClick={() => setSheet(false)}
                className="mb-2 flex w-full items-center gap-2 text-sm text-muted lg:hidden"
              >
                <IconClose size={15} /> ย่อลง
              </TextBtn>

              <Card title={booth ? "ขายเร็ว (บูธ)" : sale ? `บิล ${sale.tabName || sale.saleNo}` : "ยังไม่ได้เลือกบิล"}>

                {!key && !justClosed && <Empty>— เปิดบิลใหม่หรือเลือกบิลที่เปิดอยู่ก่อน —</Empty>}

                {/* D112 — แก้ลูกค้า/ชื่อบิล ของบิลที่ยังเปิด (เดิมเปลี่ยนไม่ได้เลย) */}
                {sale && !booth && canWrite && !editBill && (
                  <TextBtn tone="inherit"
                    type="button"
                    onClick={() => setEditBill(true)}
                    className="mb-2 text-xs text-muted underline"
                  >
                    แก้ชื่อบิล / ลูกค้า
                    {sale.customerId ? ` (ตอนนี้: ${customerLabel(data.customers.find((c) => c.customerId === sale.customerId))})` : " (ยังไม่ระบุลูกค้า)"}
                  </TextBtn>
                )}
                {sale && !booth && editBill && (
                  <EditBillCustomer
                    key={sale.saleNo}
                    saleNo={sale.saleNo}
                    tabName={sale.tabName}
                    customerId={sale.customerId}
                    customers={data.customers}
                    busy={busy}
                    onCancel={() => setEditBill(false)}
                    onSave={(customerId, tabName) => saveBill(sale, customerId, tabName)}
                  />
                )}

                <ClosedInfo p={p} />

                {/* ── ในบิลแล้ว — ตัดสต็อกไปแล้ว แก้ได้แค่ยกเลิกรายการ ── */}
                {sale && sale.lines.filter((l) => !l.voidedAt).length > 0 && (
                  <div className="mb-3">
                    <div className="mb-1 text-sm font-medium text-muted">ในบิลแล้ว</div>
                    {sale.lines
                      .filter((l) => !l.voidedAt)
                      .map((l) => (
                        // D112 — แก้ส่วนลด/แถมได้หลังส่งเข้าบิล · key ผูกยอด → บันทึกแล้วโหลดใหม่ ช่องรีเซ็ตเป็นค่าจริงเอง
                        <BilledLineRow
                          key={`${l.lineNo}:${l.amount}:${l.isComp}:${l.lineDiscountPct ?? ""}`}
                          line={l}
                          canWrite={canWrite}
                          busy={busy}
                          onSave={(patch) => saveLine(sale, l, patch)}
                          onVoid={() => void voidLine(sale, l)}
                        />
                      ))}
                  </div>
                )}
                <FlyingRows p={p} />
                <StrandedNote p={p} />

                {dropped && dropped.key === key && (
                  <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-raised px-3 py-1 text-sm text-muted">
                    <span className="min-w-0 break-words">เอา {dropped.line.menuName} ออกแล้ว</span>
                    <TextBtn tone="brand" type="button" onClick={undoDrop} className="shrink-0 text-sm font-semibold">เลิกทำ</TextBtn>
                  </div>
                )}

                {/* ── รอส่งเข้าบิล — ยังไม่แตะ DB แก้อะไรก็ได้ฟรี ── */}
                {key && tray.length > 0 && (
                  <div className="mb-3 rounded-lg bg-raised p-2">
                    {/* 🐛 D96 — โหมดบูธ **ไม่มีบิลให้ส่งเข้า** (ขายจบในจังหวะเดียว)
                        เขียนว่า "รอส่งเข้าบิล" = ประโยคขัดกับสิ่งที่หน้าจอทำ (ตระกูล D91/0059) */}
                    <div className="mb-1 text-sm font-medium text-muted">
                      {booth ? "รายการที่จะขาย" : "รอส่งเข้าบิล"} · {trayQty} รายการ
                    </div>
                    {tray.map((l, i) => (
                      <TrayRow
                        key={trayKeys[i]}
                        line={l}
                        canWrite={canWrite}
                        hint={i === 0}
                        pct={rawTray[i]?.lineDiscountPct ?? null}
                        onBump={(by) => bump(i, by)}
                        onQty={(v) => setQty(i, v)}
                        onPatch={(p) => patchLine(i, p)}
                        onDrop={() => dropLine(i)}
                      />
                    ))}

                    {!booth && (
                      <TextBtn tone="inherit"
                        type="button"
                        disabled={busy || !canSend}
                        onClick={() => void sendTray()}
                        className="mt-2 w-full rounded-lg bg-brand px-3 py-2 text-sm font-medium text-on-brand disabled:opacity-50"
                      >
                        ส่งเข้าบิล — ตัดสต็อก {trayQty} รายการ
                      </TextBtn>
                    )}

                    <ShortageNote p={p} />
                  </div>
                )}

                {key && (
                  <>
                    <TotalRows p={p} />

                    {/* 🚨 ปุ่มหลักมีได้อันเดียวต่อกลุ่ม (DESIGN_SYSTEM) — เรื่องจ่ายเงินย้ายไปจอของมันเอง
                        เดิมมี เช็คบิล / แสดง QR / ปิดบิล กองเป็นสี่เหลี่ยมเทาเหมือนกันหมด 3 อัน */}
                    <TextBtn tone="inherit"
                      type="button"
                      disabled={busy || !canWrite || (booth ? tray.length === 0 : !sale)}
                      onClick={startPay}
                      className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-on-brand disabled:opacity-50"
                    >
                      <IconMoney size={17} /> เก็บเงิน {fmt(totals.grandTotal)}
                    </TextBtn>
                    <MissingHint
                      checks={
                        booth
                          ? [{ ok: tray.length > 0, label: "รายการที่จะขาย" }]
                          : [
                              { ok: Boolean(sale), label: "บิล" },
                              {
                                ok: billLines.length + flying.length > 0,
                                label: "รายการที่ส่งเข้าบิลแล้ว",
                              },
                            ]
                      }
                    />
                  </>
                )}
              </Card>
            </div>
          </div>
        </div>
      </div>

    </>
  );
}
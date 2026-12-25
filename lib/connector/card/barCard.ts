/**
 * การ์ดบาร์ (D236) — รับของ · ของทำเอง · นับสต็อก · เช็คบิล — ฝังใน bundle เดียวกับการ์ดบิล
 *
 * 🚨 การ์ดไม่คิดเลขเอง: แก้อะไร = แก้ `args` แล้วเรียก `bar_card_recalc` ให้ server ตรวจใหม่ทั้งใบ
 *    ระหว่างที่ยังไม่ได้ผลตรวจ ปุ่มหลักกดไม่ได้ (สิ่งที่บันทึก = สิ่งที่เห็น)
 * ★ พิมพ์แล้วไม่หลุดโฟกัส: วาดใหม่แล้วคืนโฟกัส + ข้อความดิบในช่อง (เช่น "1." ที่ยังพิมพ์ไม่จบ)
 */
import type { App } from "@modelcontextprotocol/ext-apps/app-with-deps";
import {
  barPrimary, PACK_UNIT,
  type BarBillCard, type BarCard, type BarCountCard, type BarPrepCard, type BarReceiveCard, type PrepInputArg, type ReceiveLineArg,
} from "../bar";

type Host = {
  app: App;
  root: HTMLElement;
  esc: (s: unknown) => string;
  baht: (n: number | null | undefined) => string;
  fmtDate: (iso: string) => string;
  textOf: (r: { content?: { type: string; text?: string }[] }) => string;
  /** บันทึกสำเร็จ — ให้จำไว้ในเครื่อง (D239) */
  saved: (ref: string | null) => void;
};
type Unit = { value: string; label: string };

export function createBarCard({ app, root, esc, baht, fmtDate, textOf, saved }: Host) {
  let d: BarCard | null = null;
  let done: string | null = null;
  let fail = "";
  /** กำลังส่ง (บันทึก/ลบ) */
  let busy = false;
  /** แก้แล้ว ยังไม่ได้ผลตรวจ */
  let dirty = false;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let editRow: number | null = null;
  let askVoid: number | null = null;
  /** การ์ดทำของ: รายการที่ใช้ถูกแตกเป็นรายตัวแล้ว (ดู prepInputs) */
  let prepExpanded = false;

  const num = (n: number | null | undefined) => (n === null || n === undefined ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));
  const parse = (v: string) => {
    const s = v.replace(/,/g, "").trim();
    return s === "" || !Number.isFinite(Number(s)) ? undefined : Number(s);
  };
  const off = () => (busy ? " disabled" : "");
  const chip = (label: string, on: boolean, act: string, val: string) =>
    `<button class="chip${on ? " on" : ""}" data-act="${act}" data-val="${esc(val)}"${off()}>${esc(label)}</button>`;
  const numInput = (key: string, value: number | null | undefined, label: string) =>
    `<input data-f="${key}" inputmode="decimal" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${value ?? ""}"${off()}>`;
  const textInput = (key: string, value: string, label: string) =>
    `<input data-f="${key}" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(value)}"${off()}>`;
  /** ช่องที่กรอกแล้วต้องยังรู้ว่าเป็นช่องอะไร — placeholder หายเมื่อมีค่า */
  const lab = (label: string, field: string) => `<label class="bl"><span class="mu">${esc(label)}</span>${field}</label>`;
  const unitSelect = (key: string, units: Unit[], value: string) => {
    const known = units.some((u) => u.value === value);
    return `<select data-f="${key}" aria-label="หน่วย"${off()}>${known ? "" : `<option value="${esc(value)}" selected>${esc(value || "หน่วย")}</option>`}${units
      .map((u) => `<option value="${esc(u.value)}"${u.value === value ? " selected" : ""}>${esc(u.label)}</option>`).join("")}</select>`;
  };
  const unitLabel = (units: Unit[], v: string) => units.find((u) => u.value === v)?.label ?? (v === PACK_UNIT ? "หน่วยซื้อ" : v);
  const notes = (list: string[]) => list.map((n) => `<div class="hint">⚠ ${esc(n)}</div>`).join("");
  const dateRow = (label: string, date: string) =>
    done ? `<div class="mu">${label} ${esc(fmtDate(date))}</div>` : `<label class="row brow"><span class="mu">${label}</span><input type="date" data-f="date" value="${esc(date)}"${off()}></label>`;

  // ── รับของเข้า ──
  function receiveHtml(c: BarReceiveCard): string {
    const rows = c.rows.map((r, i) => {
      const skip = r.action === "skip";
      const view = `<div class="li"><span class="bn"><b>${esc(skip ? "ไม่รับเข้าบาร์" : r.item_name || "ยังไม่ได้เลือก")}</b>${r.action === "new" ? ` <b class="newb">ใหม่</b>` : ""}<br><span class="mu">${esc(r.bill_text)}</span></span><span class="num br">${
        skip ? "" : `${esc(num(r.qty))} ${esc(unitLabel(r.units, r.unit))}${r.base_text ? `<br><span class="mu">= ${esc(r.base_text)}${r.cost_total === null ? "" : ` · ${baht(r.cost_total)} บาท`}</span>` : ""}`
      }${done ? "" : `<br><button class="link" data-act="edit" data-val="${i}"${off()}>${editRow === i ? "ปิด" : "แก้"}</button>`}</span></div>`;
      const err = r.error ? `<div class="bad">${esc(r.error)}</div>` : "";
      return `<div class="bw${skip ? " bskip" : ""}">${view}${err}${skip ? "" : notes(r.notes)}${editRow === i && !done ? receiveEdit(c, i) : ""}</div>`;
    }).join("");
    return `<div class="hd1"><b>รับของเข้าบาร์</b><span class="mu">${esc(c.source)}</span></div>${dateRow("วันที่รับ", c.date)}${rows}
      <div class="tot"><div class="tl big"><span>รับเข้า ${c.count} รายการ</span><span class="num">${baht(c.total)} บาท</span></div><div class="hint">เข้าสต็อกบาร์และทุนวัตถุดิบเท่านั้น ไม่ได้ลงบัญชี</div></div>`;
  }
  function receiveEdit(c: BarReceiveCard, i: number): string {
    const l = c.args.lines[i];
    const r = c.rows[i];
    const kind = `<div class="chips">${chip("ของที่มีอยู่", l.action === "receive", "kind", "receive")}${chip("ของใหม่", l.action === "new", "kind", "new")}${chip("ไม่รับเข้าบาร์", l.action === "skip", "kind", "skip")}</div>`;
    if (l.action === "skip") return `<div class="bed">${kind}</div>`;
    const who = l.action === "receive"
      ? `<select data-f="item" aria-label="วัตถุดิบ"${off()}><option value="">เลือกวัตถุดิบ…</option>${c.options.map((o) => `<option value="${esc(o.id)}"${o.id === r.item_id ? " selected" : ""}>${esc(o.name)}</option>`).join("")}</select>`
      : `${lab("ชื่อวัตถุดิบ", textInput("n_name", l.new_item?.name ?? "", "ชื่อวัตถุดิบ"))}<div class="b2">${lab("หน่วยที่สูตรใช้", textInput("n_unit", l.new_item?.unit ?? "", "ml · g · ชิ้น"))}${lab("ชื่อหน่วยซื้อ", textInput("n_label", l.new_item?.pack_label ?? "", "เช่น ขวด"))}</div>
         ${lab(`1 ${l.new_item?.pack_label || "หน่วยซื้อ"} = กี่ ${l.new_item?.unit || "หน่วยสูตร"}`, numInput("n_size", l.new_item?.pack_size, "เช่น 700"))}`;
    return `<div class="bed">${kind}${who}<div class="b2">${lab("จำนวนที่ซื้อ", numInput("qty", l.qty, "จำนวน"))}${lab("หน่วย", unitSelect("unit", r.units, l.unit ?? ""))}</div>${lab("จ่ายจริงทั้งแถว รวม VAT หลังหักส่วนลด (บาท)", numInput("cost", l.cost_total, "ว่าง = ไม่รู้ราคา"))}</div>`;
  }

  // ── ของทำเอง ──
  function prepHtml(c: BarPrepCard): string {
    const finish = c.args.mode === "finish";
    const lock = finish || Boolean(done);
    const rows = c.rows.map((r) =>
      `<div class="li"><span class="bn">${esc(r.item_name)}${r.from_recipe ? `<br><span class="mu">ตามสูตร</span>` : ""}${r.short && !done ? `<br><span class="mu">เหลือ ${esc(r.stock_text)}</span>` : ""}</span><span class="bq">${
        lock ? `${esc(num(r.qty))} ${esc(r.unit)}` : `${numInput(`use:${r.item_id}`, r.qty, `ใช้ ${r.item_name}`)}<span class="mu">${esc(r.unit)}</span>`
      }</span></div>`).join("");
    const yUnit = c.args.yield_unit || c.unit;
    const got = c.args.mode === "soak" ? `<div class="hint">ยังไม่เข้าสต็อกจนกว่าจะกรองเสร็จแล้วบอกปริมาณที่ได้</div>`
      : `<div class="tl big"><span>ได้จริง</span><span class="bq">${done ? `${esc(num(c.yield_qty))} ${esc(c.unit)}` : `${numInput("yield", c.args.yield_qty, "ได้จริง")}<span class="mu">${esc(yUnit)}</span>`}</span></div>${c.std_yield > 0 ? `<div class="hint">สูตรคาดว่าได้ ${esc(num(c.std_yield))} ${esc(c.unit)}</div>` : ""}`;
    return `<div class="hd1"><b>${c.args.mode === "soak" ? "เริ่มแช่" : finish ? "กรอง/เสร็จแล้ว" : "ทำ"} ${esc(c.item_name)}</b></div>${dateRow("วันที่", c.date)}
      <div class="row lab">วัตถุดิบที่ใช้</div>${rows}<div class="tot">${got}${c.cost === null ? "" : `<div class="tl"><span class="mu">ทุนวัตถุดิบโดยประมาณ</span><span class="num mu">${baht(c.cost)} บาท</span></div>`}</div>`;
  }
  /**
   * แก้จำนวนในการ์ด = ส่งครบทุกตัวเป็นรายตัว (ไม่ให้ตัวอื่นขยับตามสัดส่วนโดยไม่ตั้งใจ)
   * 🪤 ตัวที่บอกว่า 0 (ไม่ได้ใช้) ไม่มีแถวบนการ์ด — ต้องเก็บไว้ ไม่งั้นสูตรเติมกลับมาเอง
   */
  function prepInputs(c: BarPrepCard): PrepInputArg[] {
    if (prepExpanded) return [...(c.args.inputs ?? [])];
    prepExpanded = true;
    return [...c.rows.map((r) => ({ item: r.item_id, qty: r.qty, unit: r.unit })), ...(c.args.inputs ?? []).filter((x) => x.qty === 0)];
  }

  // ── นับสต็อก ──
  function countHtml(c: BarCountCard): string {
    const rows = c.rows.map((r, i) => {
      const parts = c.args.lines[i].parts;
      const edit = editRow === i && !done
        ? `<div class="bed">${parts.map((p, j) => `<div class="b2">${numInput(`part:${j}`, p.qty, "นับได้")}${unitSelect(`punit:${j}`, r.units, p.unit)}</div>`).join("")}<div class="chips"><button class="link" data-act="part"${off()}>+ อีกหน่วย</button><button class="link" data-act="drop" data-val="${i}"${off()}>เอารายการนี้ออก</button></div></div>` : "";
      const diff = r.after === null ? "" : r.diff === 0 ? `<span class="mu">ตรง</span>` : `<b>${r.diff > 0 ? "+" : "−"}${esc(num(Math.abs(r.diff)))}</b>`;
      return `<div class="bw"><div class="li"><span class="bn"><b>${esc(r.item_name)}</b><br><span class="mu">นับได้ ${esc(r.said)}</span></span><span class="num br">${esc(num(r.before))} → ${esc(num(r.after))} ${esc(r.unit)}<br>${diff}${
        done ? "" : ` <button class="link" data-act="edit" data-val="${i}"${off()}>${editRow === i ? "ปิด" : "แก้"}</button>`}</span></div>${r.error ? `<div class="bad">${esc(r.error)}</div>` : ""}${notes(r.notes)}${edit}</div>`;
    }).join("");
    return `<div class="hd1"><b>นับสต็อกบาร์</b><span class="mu">ในระบบ → นับได้</span></div>${rows}<div class="tot"><div class="tl"><span>ต้องแก้ ${c.changed} รายการ</span><span class="mu">ตรงกัน ${c.same}</span></div></div>`;
  }

  // ── เช็คบิล ──
  function billHtml(c: BarBillCard): string {
    const rows = c.lines.map((l) => {
      const del = done ? "" : askVoid === l.line_no
        ? `<div class="chips"><button class="sec" data-act="void" data-val="${l.line_no}"${off()}>ลบ ${esc(l.name)} จริง</button><button class="link" data-act="novoid">ไม่ลบ</button></div>`
        : `<button class="link" data-act="askvoid" data-val="${l.line_no}"${off()}>ลบ</button>`;
      return `<div class="li"><span class="bn">${esc(l.name)} × ${esc(num(l.qty))}${l.free ? ` <b class="newb">แถม</b>` : ""}${l.discount > 0 ? `<br><span class="mu">ลด ${baht(l.discount)}</span>` : ""}</span><span class="num br">${baht(l.amount)}${del ? `<br>${del}` : ""}</span></div>`;
    }).join("");
    const mode = c.args.discount_mode ?? "baht";
    const edit = done ? "" : `<div class="row lab">ส่วนลดท้ายบิล</div><div class="b2">${numInput("disc", c.args.discount_value, "ส่วนลด")}<div class="chips">${chip("บาท", mode === "baht", "dmode", "baht")}${chip("%", mode === "pct", "dmode", "pct")}</div></div>
      <div class="row lab">รับเงินเป็น</div><div class="chips">${c.methods.map((m) => chip(m, m === c.method, "method", m)).join("")}</div>`;
    const cross = c.cross_day && !done
      ? `<div class="warn">บิลนี้เปิดไว้ตั้งแต่วันขาย ${esc(fmtDate(c.cross_day.open_date))} — ลงยอดวันไหน</div><div class="chips row">${[c.cross_day.open_date, c.cross_day.now_date].map((x) => chip(fmtDate(x), c.business_date === x, "bday", x)).join("")}</div>` : "";
    return `<div class="hd1"><b>บิล ${esc(c.tab_name || c.sale_no)}</b><span class="mu">${c.tab_name ? esc(c.sale_no) : ""}</span></div>${rows || `<div class="hint">บิลนี้ยังไม่มีรายการ</div>`}${edit}${cross}
      <div class="tot"><div class="tl"><span>รวม</span><span class="num">${baht(c.sub_total)}</span></div>${c.discount ? `<div class="tl"><span>ส่วนลด</span><span class="num">−${baht(c.discount)}</span></div>` : ""}${c.rounding ? `<div class="tl"><span>ปัดเศษ</span><span class="num">${baht(c.rounding)}</span></div>` : ""}
      <div class="tl big"><span>ต้องรับเงิน</span><span class="num">${baht(c.grand_total)} บาท</span></div></div>`;
  }

  function body(c: BarCard): string {
    switch (c.card) {
      case "bar_receive": return receiveHtml(c);
      case "bar_prep": return prepHtml(c);
      case "bar_count": return countHtml(c);
      case "bar_bill": return billHtml(c);
    }
  }
  function footHtml(c: BarCard): string {
    if (done) return `<div class="done">${esc(done)}</div>`;
    const p = barPrimary(c);
    const label = busy ? "กำลังส่ง…" : dirty ? "กำลังตรวจ…" : p.label;
    const dup = "duplicates" in c ? c.duplicates : [];
    return `${dup.map((x) => `<div class="warn">${esc(x)}</div>`).join("")}${c.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}${fail ? `<div class="bad">${esc(fail)}</div>` : ""}
      <div class="acts"><button class="pri" data-act="save"${busy || dirty || !p.enabled ? " disabled" : ""}>${esc(label)}</button></div>`;
  }

  function render() {
    if (!d) return;
    const el = document.activeElement as HTMLInputElement | null;
    const key = el && root.contains(el) ? el.dataset.f : undefined;
    const isText = el instanceof HTMLInputElement && el.type === "text";
    const keep = key ? { raw: el!.value, at: isText ? el!.selectionStart : null } : null;
    root.innerHTML = `<div class="card"><div class="ent">${esc(d.entity_name)}</div>${body(d)}<div id="bfoot">${footHtml(d)}</div></div>`;
    if (!key || !keep) return;
    const next = [...root.querySelectorAll<HTMLInputElement>("[data-f]")].find((x) => x.dataset.f === key);
    if (!next) return;
    next.focus();
    if (isText) {
      next.value = keep.raw;
      if (keep.at !== null) next.setSelectionRange(keep.at, keep.at);
    }
  }
  const paintFoot = () => {
    const f = root.querySelector("#bfoot");
    if (f && d) f.innerHTML = footHtml(d);
  };

  const cardArgs = (c: BarCard) => ({ tenant_slug: c.tenant_slug, entity_id: c.entity_id, kind: c.card, key: "key" in c ? c.key : "", args: c.args as unknown as Record<string, unknown> });

  async function recalc() {
    if (!d) return;
    const mine = ++seq;
    dirty = true;
    paintFoot();
    let err = "";
    try {
      const r = await app.callServerTool({ name: "bar_card_recalc", arguments: cardArgs(d) });
      if (mine !== seq) return; // มีการแก้ใหม่กว่านี้แล้ว
      if (r.isError || !r.structuredContent) err = textOf(r) || "ตรวจไม่สำเร็จ";
      else d = r.structuredContent as unknown as BarCard;
    } catch {
      if (mine !== seq) return;
      err = "ตรวจไม่สำเร็จ — เช็คอินเทอร์เน็ตแล้วแก้ช่องใดช่องหนึ่งอีกครั้ง";
    }
    fail = err;
    // ★ ตรวจไม่ผ่าน = ปุ่มยังล็อก (ตัวเลขบนการ์ดยังเป็นของก่อนแก้)
    dirty = Boolean(err);
    render();
    if (err) {
      const f = root.querySelector(".pri");
      if (f) f.textContent = "ยังตรวจไม่ผ่าน";
    }
  }
  function edited(now: boolean) {
    seq++; // ผลตรวจที่ค้างอยู่เป็นของเก่าทันที
    dirty = true;
    fail = "";
    clearTimeout(timer);
    if (now) { render(); void recalc(); return; }
    paintFoot();
    timer = setTimeout(() => void recalc(), 600);
  }

  async function save() {
    if (!d) return;
    const c = d;
    const p = barPrimary(c);
    if (!p.enabled || dirty) return;
    busy = true;
    fail = "";
    render();
    try {
      const r = await app.callServerTool({
        name: "bar_card_save",
        arguments: {
          ...cardArgs(c),
          confirm_duplicate: p.confirm,
          ...(c.card === "bar_bill" ? { expected_total: c.grand_total } : {}),
          ...(c.card === "bar_count" ? { expected_before: Object.fromEntries(c.rows.filter((x) => x.item_id).map((x) => [x.item_id!, x.before])) } : {}),
        },
      });
      const sc = r.structuredContent as { saved?: boolean; ref?: string | null; message?: string; why?: string; card?: BarCard } | undefined;
      if (!r.isError && sc?.saved) {
        done = sc.message ?? "บันทึกแล้ว";
        // ไม่มีเลขกลับมา (รับของ) = ไม่จำ — เปิดซ้ำครั้งแรกถาม server เอาเลขมาก่อน · นับสต็อกไม่มีเลขอยู่แล้ว
        if (sc.ref || c.card === "bar_count") saved(sc.ref ?? null);
        app.updateModelContext({ content: [{ type: "text", text: `ผู้ใช้กดในการ์ดบาร์แล้ว (${c.entity_name}): ${done}` }] }).catch(() => undefined);
      } else {
        fail = sc?.why ? `ยังไม่ได้บันทึก: ${sc.why}` : textOf(r) || "บันทึกไม่สำเร็จ";
        if (sc?.card) d = sc.card;
      }
    } catch {
      fail = c.card === "bar_bill" || (c.card === "bar_prep" && c.args.mode === "finish")
        ? "ไม่ได้รับคำตอบจากระบบ — กดอีกครั้งได้ ถ้าสำเร็จไปแล้วระบบจะบอกและไม่ทำซ้ำ"
        : "ไม่ได้รับคำตอบจากระบบ — กดอีกครั้งได้ การ์ดใบนี้บันทึกได้ครั้งเดียว ไม่ซ้ำ";
    }
    busy = false;
    render();
  }

  async function voidLine(line: number) {
    if (!d || d.card !== "bar_bill") return;
    busy = true;
    fail = "";
    render();
    let err = "";
    try {
      const r = await app.callServerTool({ name: "bar_void_line", arguments: { tenant_slug: d.tenant_slug, entity_id: d.entity_id, sale_no: d.sale_no, line_no: line } });
      if (r.isError) err = textOf(r) || "ลบไม่สำเร็จ";
    } catch {
      err = "ไม่ได้รับคำตอบจากระบบ — ดูรายการล่าสุดก่อนกดอีกครั้ง";
    }
    busy = false;
    askVoid = null;
    await recalc();
    if (err) { fail = fail || err; paintFoot(); }
  }

  const line = (): ReceiveLineArg | null => (d?.card === "bar_receive" && editRow !== null ? d.args.lines[editRow] ?? null : null);

  function click(b: HTMLElement) {
    if (!d || busy || done) return;
    const { act, val = "" } = b.dataset;
    if (act === "save") return void save();
    if (act === "edit") { const i = Number(val); editRow = editRow === i ? null : i; return render(); }
    if (act === "kind") {
      const l = line();
      if (!l) return;
      l.action = val as ReceiveLineArg["action"];
      if (l.action === "new" && !l.new_item) l.new_item = { name: l.bill_text, unit: "" };
      return edited(true);
    }
    if (d.card === "bar_count") {
      if (act === "part" && editRow !== null) { d.args.lines[editRow].parts.push({ qty: 0, unit: d.rows[editRow].unit }); return edited(true); }
      if (act === "drop") {
        // เอาออกทั้งฝั่ง args และแถวที่โชว์ (ดัชนีต้องตรงกันระหว่างรอผลตรวจ)
        const i = Number(val);
        d.args.lines.splice(i, 1);
        d.rows.splice(i, 1);
        editRow = null;
        return edited(true);
      }
    }
    if (d.card === "bar_bill") {
      if (act === "askvoid") { askVoid = Number(val); return render(); }
      if (act === "novoid") { askVoid = null; return render(); }
      if (act === "void") return void voidLine(Number(val));
      if (act === "dmode") { d.args.discount_mode = val as "baht" | "pct"; return edited(true); }
      if (act === "method") { d.args.method = val; return edited(true); }
      if (act === "bday") { d.args.business_date = val; return edited(true); }
    }
  }

  function input(el: HTMLInputElement | HTMLSelectElement) {
    const f = el.dataset.f;
    if (!d || busy || done || !f) return;
    const v = el.value;
    const instant = el instanceof HTMLSelectElement || el.type === "date";
    if (f === "date" && (d.card === "bar_receive" || d.card === "bar_prep")) d.args.date = v || undefined;
    else if (d.card === "bar_receive") {
      const l = line();
      if (!l) return;
      const n = () => (l.new_item ??= { name: "", unit: "" });
      if (f === "item") l.item = v;
      else if (f === "qty") l.qty = parse(v);
      else if (f === "unit") l.unit = v;
      else if (f === "cost") l.cost_total = parse(v) ?? null;
      else if (f === "n_name") n().name = v;
      else if (f === "n_unit") n().unit = v;
      else if (f === "n_size") n().pack_size = parse(v) ?? null;
      else if (f === "n_label") n().pack_label = v || null;
    } else if (d.card === "bar_prep") {
      if (f === "yield") d.args.yield_qty = parse(v) || undefined;
      else if (f.startsWith("use:")) {
        const id = f.slice(4);
        const list = prepInputs(d);
        const at = list.findIndex((x) => x.item === id);
        // ช่องว่าง = ยังพิมพ์ไม่เสร็จ ไม่ใช่ 0 — รอให้มีตัวเลข
        const q = parse(v);
        if (q === undefined || at < 0) { seq++; dirty = true; clearTimeout(timer); return paintFoot(); }
        list[at] = { ...list[at], qty: Math.max(0, q) };
        d.args.inputs = list;
      }
    } else if (d.card === "bar_count" && editRow !== null) {
      const parts = d.args.lines[editRow].parts;
      const j = Number(f.split(":")[1]);
      if (f.startsWith("punit:")) parts[j].unit = v;
      else {
        const q = parse(v);
        if (q === undefined) { seq++; dirty = true; clearTimeout(timer); return paintFoot(); }
        parts[j].qty = Math.max(0, q);
      }
    } else if (d.card === "bar_bill" && f === "disc") d.args.discount_value = Math.max(0, parse(v) ?? 0);
    edited(instant);
  }

  return {
    active: () => d !== null,
    hide() { d = null; clearTimeout(timer); },
    show(c: BarCard) {
      d = c;
      done = null;
      fail = "";
      busy = false;
      dirty = false;
      editRow = null;
      askVoid = null;
      prepExpanded = false;
      // แถวที่ยังผิดเปิดให้แก้เลย
      if (c.card === "bar_receive" || c.card === "bar_count") { const i = c.rows.findIndex((r) => r.error); if (i >= 0) editRow = i; }
      render();
    },
    click,
    input,
  };
}

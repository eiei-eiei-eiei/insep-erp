import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { RD_ONLINE_UNTIL } from "@/lib/shared/filingMethod";
import { FILED_DOCS, certProgress, filingDue, filingMethodHint, draftNotice, filedBeforeUnpost, filedOnError, filedPeriodOf, filingOf, isFiledDoc, type DocFiling } from "./filingTasks";

const P = (month: number, status: "draft" | "partial" | "posted") => ({ year: 2026, month, status });
const m = (p: { month: number }) => `ด.${p.month}`;

describe("เอกสารยื่นเป็นงานของงวด (D251)", () => {
  it("งวดร่างต้องบอกว่าไม่ถูกนับ · ลงบัญชีครบ/บางส่วน = นับแล้ว ไม่ต้องเตือน (D81)", () => {
    expect(draftNotice([P(12, "draft"), P(11, "posted")], m)).toMatch(/ด\.12 ยังไม่ลงบัญชี/);
    expect(draftNotice([P(12, "draft"), P(11, "posted")], m)).not.toMatch(/ด\.11/);
    expect(draftNotice([P(12, "partial"), P(11, "posted")], m)).toBeNull();
    expect(draftNotice([], m)).toBeNull();
  });
  it("50 ทวิ นับคน ไม่ใช่นับแถวงวด · ใบของคนที่ไม่มีงวดในปีไม่นับ", () => {
    expect(certProgress(["A", "A", "B"], [{ empId: "A" }, { empId: "Z" }])).toEqual({ done: 1, total: 2 });
    expect(certProgress([], [{ empId: "A" }])).toEqual({ done: 0, total: 0 });
  });
  it("🚨 กำหนดยื่นเป็นหลักเฉย ๆ ห้ามฟันธงว่าค้างยื่น (เดือนเก่ายื่นแล้วแต่ไม่เคยจด)", () => {
    for (const method of [null, "paper", "efiling"] as const) for (const k of ["pnd1", "sso110", "pnd1k", "wht50"] as const)
      for (const payMonth of ["2026-12", "2027-01"]) expect(filingDue(k, { method, payMonth, day: (x) => x })).not.toMatch(/ยื่นแล้ว|ค้างยื่น|เลยกำหนด/);
  });
  it("ภ.ง.ด.1 ตามวิธียื่นของกิจการ: กระดาษ/ยังไม่ตั้ง = วันที่ 7 · ออนไลน์ = วันที่ 15 เฉพาะงวดที่ยังมีสิทธิ", () => {
    const due = (method: "paper" | "efiling" | null, payMonth: string) => filingDue("pnd1", { method, payMonth, day: (x) => `<${x}>` });
    expect([due("paper", "2026-12"), due(null, "2026-12")].every((t) => /กระดาษ ภายในวันที่ 7 /.test(t))).toBe(true);
    expect(due("efiling", "2026-12")).toBe("กำหนดยื่นออนไลน์ ภายในวันที่ 15 ของเดือนถัดจากเดือนที่จ่าย");
    // 🚨 จ่าย ม.ค. 2027 ครบกำหนด 7 ก.พ. = พ้นสิทธิ +8 วันแล้ว ⇒ ห้ามบอกวันที่ 15 เป็นกำหนด
    expect(due("efiling", "2027-01")).toMatch(/^กำหนดยื่น ภายในวันที่ 7 /);
    expect(due("efiling", "2027-01")).toContain(`<${RD_ONLINE_UNTIL}>`);
  });
  it("สปส. ออนไลน์ = 15 + 7 วันทำการ · ภ.ง.ด.1ก ไม่ฟันธงวันของออนไลน์ · ไม่ได้ตั้งวิธียื่นต้องบอกที่ตั้ง", () => {
    const due = (k: "sso110" | "pnd1k", method: "paper" | "efiling") => filingDue(k, { method, payMonth: "2026-12", day: (x) => x });
    expect(due("sso110", "efiling")).toMatch(/วันที่ 15 .*7 วันทำการ/); expect(due("sso110", "paper")).not.toMatch(/วันทำการ/);
    expect(due("pnd1k", "efiling")).toMatch(/ภายในเดือน ก\.พ\..*เมื่อมีประกาศต่ออายุ/); expect(due("pnd1k", "paper")).not.toMatch(/ออนไลน์/);
    expect([filingMethodHint("paper"), filingMethodHint("efiling")]).toEqual([null, null]); expect(filingMethodHint(null)).toMatch(/ตั้งค่า → กิจการ/);
  });
});

describe("ปุ่ม \"ยื่นแล้ว\" ของเอกสารเงินเดือน (D251 · 0146)", () => {
  const F: DocFiling[] = [{ kind: "pnd1", period: "2026-11", filedOn: "2026-12-07" }, { kind: "pnd1k", period: "2026", filedOn: null }];
  it("50 ทวิ ไม่ใช่แบบที่ยื่น · รายเดือนเก็บ yyyy-MM · ภ.ง.ด.1ก เก็บปี ค.ศ.", () => {
    expect((["pnd1", "sso110", "pnd1k", "wht50"] as const).filter(isFiledDoc)).toEqual([...FILED_DOCS]);
    expect(FILED_DOCS.map((k) => filedPeriodOf(k, "PR-2026-11", 2026))).toEqual(["2026-11", "2026-11", "2026"]);
  });
  it("คนละแบบ/คนละงวดไม่ปนกัน", () => {
    expect(filingOf(F, "pnd1", "2026-11")?.filedOn).toBe("2026-12-07");
    expect([filingOf(F, "sso110", "2026-11"), filingOf(F, "pnd1", "2026-10"), filingOf(F, "pnd1k", "2025")]).toEqual([null, null, null]);
  });
  it("วันที่ยื่น: ว่าง/ล่วงหน้า = ไม่ได้ · วันนี้และย้อนหลัง = ได้", () => {
    expect(["", "2026-12-31", "2026-12-30", "2026-01-07"].map((d) => filedOnError(d, "2026-12-30") === null)).toEqual([false, false, true, true]);
  });
  it("ถอนการลงบัญชีของงวดที่ยื่นแล้ว = เตือนชื่อแบบ (รวมแบบทั้งปี) · งวดอื่นเงียบ", () => {
    expect(filedBeforeUnpost(F, "PR-2026-11")).toMatch(/ยื่น ภ\.ง\.ด\.1 · ภ\.ง\.ด\.1ก แล้ว/);
    expect(filedBeforeUnpost(F, "PR-2026-10")).toMatch(/ยื่น ภ\.ง\.ด\.1ก แล้ว/);
    expect(filedBeforeUnpost(F, "PR-2025-10")).toBe("");
  });
  it("🚨 DB รับชนิดเดียวกับจอ · เห็น/เขียนด้วยสิทธิ์เงินเดือน · ฝั่งบัญชีแตะแถวของเงินเดือนไม่ได้", () => {
    const dir = "supabase/migrations";
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().reverse();
    const last = (needle: string) => { const s = files.map((f) => readFileSync(`${dir}/${f}`, "utf8").replace(/\r\n/g, "\n").replace(/--.*$/gm, "")).find((x) => x.includes(needle))!; return s.slice(s.indexOf(needle)); };
    const body = (name: string) => { const s = last(`create or replace function ${name}(`); return s.slice(0, s.search(/\nend \$(fn)?\$;/)); };
    const kinds = FILED_DOCS.map((k) => `'${k}'`).join(",");
    expect(last("add constraint tax_filings_kind_check")).toContain(`'vat','pnd3','pnd53',${kinds}`);
    expect(last("alter policy tax_filing_sel")).toMatch(/kind in \('vat','pnd3','pnd53'\) and \(select has_cap\('acct\.read'\)\)[\s\S]{0,60}kind in \('pnd1','sso110','pnd1k'\) and \(select has_cap\('pay\.read'\)\)/);
    expect(body("fn_file_payroll_doc")).toContain("entity_guard(p_entity, 'pay.write')");
    expect(body("fn_unfile_payroll_doc")).toContain("entity_guard(p_entity, 'pay.config')");
    for (const f of ["fn_file_payroll_doc", "fn_unfile_payroll_doc"]) expect(body(f), f).toContain(`p_kind not in (${kinds})`);
    for (const f of ["fn_file_tax", "fn_unfile_tax"]) expect(body(f), f).toContain("p_kind not in ('vat','pnd3','pnd53')");
  });
});

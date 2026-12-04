import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { tabUrlToWrite, SUB_PARAMS } from "./tabUrlSync";

/**
 * D211 — URL ของแท็บต้องตามจอเสมอ · ตัดสินจาก URL จริงตอนนี้ ไม่ใช่ค่าที่ hook จำไว้เอง
 *
 * บั๊กเดิม (ทำซ้ำได้บนจอ · siamdist 2026-12-05):
 *   กดแท็บค้นบิล (hook จำ "bills") → ดร็อปดาวน์แถบบน → เอกสารสรรพากร (URL tax-docs)
 *   → กดแท็บค้นบิลอีกครั้ง: "bills" === ค่าที่จำ ⇒ ไม่เขียน URL ⇒ จอค้นบิล / URL tax-docs
 *   → ดร็อปดาวน์ → เอกสารสรรพากร = URL เดิม ⇒ ไม่สลับแท็บ ไม่โหลดคิว 50ทวิ ใหม่
 */
describe("tabUrlToWrite — เขียน ?tab= เมื่อ URL จริงไม่ตรงกับจอ", () => {
  it("🐞 เคสบั๊ก: เคยเขียน bills มาก่อน แต่ URL ตอนนี้คือ tax-docs → ต้องเขียน bills", () => {
    expect(tabUrlToWrite("bills", "?tab=tax-docs", "/accounting")).toBe("/accounting?tab=bills");
  });

  it("URL ตรงกับแท็บแล้ว → ไม่เขียน (ไม่ยิง replaceState ซ้ำ)", () => {
    expect(tabUrlToWrite("bills", "?tab=bills", "/accounting")).toBeNull();
    expect(tabUrlToWrite("bills", "tab=bills", "/accounting")).toBeNull();
  });

  it("ไม่มี ?tab= เลย (กดลิงก์โมดูลบนแถบบน) → เขียนแท็บที่จอแสดงอยู่", () => {
    expect(tabUrlToWrite("entry", "", "/accounting")).toBe("/accounting?tab=entry");
  });

  it("แท็บไม่รู้จัก (slug ว่าง) → ไม่เขียน", () => {
    expect(tabUrlToWrite("", "?tab=bills", "/accounting")).toBeNull();
  });

  it("D195: สลับแท็บแล้วหัวข้อย่อยของแท็บเดิมหาย · query อื่นคงไว้", () => {
    expect(SUB_PARAMS).toEqual(["sec", "view"]);
    expect(tabUrlToWrite("employees", "?tab=rates&sec=money&view=x&foo=1", "/payroll"))
      .toBe("/payroll?tab=employees&foo=1");
  });

  it("แท็บเดิม + มีหัวข้อย่อย → ไม่แตะ (หัวข้อย่อยยังเป็นของแท็บนี้)", () => {
    expect(tabUrlToWrite("stock", "?tab=stock&view=money", "/bar")).toBeNull();
  });
});

describe("useTabUrl ใช้ URL จริง ไม่ใช่ค่าที่จำไว้ (อ่านซอร์ส — ตรวจโค้ดจริง ไม่ใช่คอมเมนต์)", () => {
  const raw = readFileSync("app/(app)/_components/useTabUrl.ts", "utf8");
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("state → URL ตัดสินด้วย tabUrlToWrite(…, window.location.search, …)", () => {
    expect(src).toMatch(/tabUrlToWrite\(toSlug\(tab\),\s*window\.location\.search,\s*pathname\)/);
  });

  it("ไม่มี ref จำ slug ที่เขียนเอง (ต้นเหตุบั๊ก) · ไม่เทียบกับ urlSlug ของรอบ render", () => {
    expect(src).not.toMatch(/useRef/);
    expect(src).not.toMatch(/written/);
    expect(src).not.toMatch(/slug === urlSlug/);
  });
});

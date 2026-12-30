import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NEXT_ACTION_NOT_FOUND_HEADER } from "next/dist/client/components/app-router-headers";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it, vi } from "vitest";
import { CHUNK_TEXT, NO_REPLY_TEXT, thrownText } from "./dbError";
import { ACTION_GONE_HEADER, isOldTabError, OLD_TAB_TAG, OLD_TAB_TEXT, watchOldTab } from "./oldTab";
import { stackToasts, type ToastItem } from "./toast";

/** ข้อความจริงที่เจ้าของเห็นบนมือถือ 2026-12-30 */
const REAL = 'Server Action "40c0bec713cf39641ebff7c46829374bfdf44c2f50" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action';

describe("D250 — แท็บเปิดค้างข้ามการขึ้นเวอร์ชันใหม่", () => {
  it("🪤 ชื่อหัวคำตอบ + ชนิด error ตรงกับของ Next ตัวที่ใช้อยู่ (อัป Next แล้วเปลี่ยน = เทสนี้แดง)", () => {
    expect(ACTION_GONE_HEADER).toBe(NEXT_ACTION_NOT_FOUND_HEADER);
    expect(isOldTabError(new UnrecognizedActionError("อะไรก็ได้"))).toBe(true);
    expect(isOldTabError(new Error(REAL))).toBe(true);
  });

  it("เน็ตหลุด/ระบบปฏิเสธ ไม่ใช่แท็บเก่า", () => {
    for (const e of [new Error("Failed to fetch"), new Error("ยอดไม่พอ"), "was not found on the server", null]) expect(isOldTabError(e)).toBe(false);
  });

  it("จอได้ประโยคไทยที่บอกทางออก แทนข้อความของผู้เรียก (ลองใหม่/ตรวจเน็ต = พาไปผิดทาง)", () => {
    expect(thrownText(new Error(REAL), NO_REPLY_TEXT)).toBe(OLD_TAB_TEXT);
    expect(OLD_TAB_TEXT).toContain("โหลดหน้าใหม่");
    expect(thrownText(new Error("Loading chunk 512 failed.\n(error: https://x/_next/static/chunks/512.js)"), "x")).toBe(CHUNK_TEXT);
    expect(thrownText(new Error("Failed to fetch dynamically imported module: https://x"), "x")).toBe(CHUNK_TEXT);
  });

  it("ตัวเฝ้า: เห็นหัวคำตอบแล้วแจ้ง · คืน promise ตัวเดิม · error/คำตอบปกติไม่แจ้ง · เลิกเฝ้าแล้วคืนของเดิม", async () => {
    const gone = Promise.resolve(new Response("", { status: 404, headers: { [ACTION_GONE_HEADER]: "1" } }));
    const fine = Promise.resolve(new Response("ok"));
    const lost = Promise.reject(new TypeError("Failed to fetch"));
    const real = vi.fn((u: unknown) => (u === "gone" ? gone : u === "lost" ? lost : fine)) as unknown as typeof fetch;
    const w = { fetch: real };
    const notify = vi.fn();
    const stop = watchOldTab(notify, w);
    expect(w.fetch("ok", { method: "POST" })).toBe(fine);
    expect(real).toHaveBeenCalledWith("ok", { method: "POST" });
    await expect(w.fetch("lost")).rejects.toThrow("Failed to fetch");
    expect(notify).not.toHaveBeenCalled();
    await w.fetch("gone");
    expect(notify).toHaveBeenCalledTimes(1);
    stop();
    expect(w.fetch).toBe(real);
  });

  it("ป้ายมีเวอร์ชันใหม่ = ป้ายเดียว อยู่ท้ายสุดเสมอ (มือถือโชว์เฉพาะป้ายท้ายสุด)", () => {
    const old = (id: number): ToastItem => ({ id, ok: false, warn: true, text: OLD_TAB_TEXT, tag: OLD_TAB_TAG });
    const bad = (id: number): ToastItem => ({ id, ok: false, text: `พลาด ${id}` });
    let s = stackToasts([], old(1));
    for (const n of [2, 3, 4, 5]) s = stackToasts(s, bad(n));
    expect(s.map((t) => t.id)).toEqual([4, 5, 1]);
    expect(stackToasts(s, old(6)).map((t) => t.id)).toEqual([4, 5, 6]);
    expect(stackToasts([bad(1)], { ...bad(1), id: 9 }).map((t) => t.id)).toEqual([9]);
  });
});

describe("D250 — กดบันทึกแล้วไม่ได้คำตอบ ฟอร์มที่กรอกไว้ต้องไม่หาย", () => {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".tsx") ? [join(d, e.name)] : []));

  it("🚨 ทุก startTransition(async …) ต้องรับ error ของคำสั่งแรก — ปล่อยหลุด = ทั้งหน้ากลายเป็น 'เปิดหน้านี้ไม่สำเร็จ'", () => {
    let seen = 0;
    const bad: string[] = [];
    for (const f of [...walk("app"), ...walk("lib")]) {
      const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
      for (const m of code.matchAll(/startTransition\(async \(\) => \{([\s\S]*?\bawait\b[^\n]*)/g)) {
        seen++;
        if (!/\btry \{/.test(m[1]) && !/\.catch\(/.test(m[1])) bad.push(f);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3);
    expect(bad).toEqual([]);
  });
});

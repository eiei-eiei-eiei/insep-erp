import { expect, it } from "vitest";
import { syncStatus } from "./syncStatus";

it("D251 ป้ายประวัติเชื่อมระบบ: สถานะที่ไม่รู้จัก = ล้มเหลว ห้ามขึ้นว่าสำเร็จ", () => {
  expect(["ok", "duplicate", "error", "failed", ""].map((s) => syncStatus(s).tone)).toEqual(["ok", "neutral", "crit", "crit", "crit"]);
  expect(syncStatus("ok").label).toBe("สำเร็จ");
});

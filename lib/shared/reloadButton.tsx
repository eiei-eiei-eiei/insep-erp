"use client";

import { IconRefresh } from "./icons";
import { RELOAD_LABEL } from "./oldTab";
import { Button } from "./page";

/** โหลดหน้าใหม่ทั้งหน้า (D250) — มีของพิมพ์ค้าง เบราว์เซอร์ถามก่อนเองผ่าน `useUnsaved` */
export function ReloadButton({ size }: { size?: "sm" }) {
  return (
    <Button size={size} tone="primary" onClick={() => window.location.reload()}>
      <IconRefresh size={15} className="mr-1 inline align-[-2px]" />{RELOAD_LABEL}
    </Button>
  );
}

"use client";

/**
 * ป๊อปอัพและแผง "ปิดบิลแล้ว" ของหน้าขายบาร์ ต่อเข้ากับ `usePos` (D247) — จอคอมกับมือถือใช้ชุดเดียวกัน
 */
import { promptPayPayload } from "@/lib/bar/promptpay";
import { issueBlockReason, sellerMissingFields } from "@/lib/bar/taxInvoice";
import { showToast } from "@/lib/shared/toast";
import { CustomerModal } from "./CustomerModal";
import { ClosedPanel, NewMenuModal, PayScreen } from "./PosParts";
import { TaxInvoiceDialog } from "./TaxInvoiceDialog";
import { printTaxInvoice80, printTaxInvoiceA4 } from "./taxInvoicePrint";
import type { Pos } from "./usePos";

type Closed = NonNullable<Pos["justClosed"]>;

/** ยอดและตัวพิมพ์ใบกำกับเต็มรูปของบิลที่เพิ่งปิด */
function closedBill(p: Pos, justClosed: Closed) {
  const { data, df } = p;
  const bill = p.billOf(justClosed.sale, justClosed.discount);
  const total = bill.totals.grandTotal;
  type Rec = NonNullable<Closed["taxInv"]>;
  const a4 = (rec: Rec) => {
    const err = printTaxInvoiceA4(rec, { seller: data.seller, ...bill, dateFormat: df.docFmt });
    if (err) showToast({ ok: false, text: err });
  };
  const slip = async (rec: Rec) => {
    const err = await printTaxInvoice80(rec, {
      seller: data.seller, ...bill, dateFormat: df.docFmt,
      layout: data.layout, footer: data.settings.footer, channel: justClosed.sale.channel,
    });
    if (err) showToast({ ok: false, text: err });
  };
  return { total, a4, slip };
}

/** ป๊อปอัพออกใบกำกับเต็มรูป — อยู่ระดับเดียวกับป๊อปอัพอื่น ไม่ใช่ในเนื้อแผ่น "รับเงินแล้ว" ของมือถือ */
function ClosedTaxDialog({ p }: { p: Pos }) {
  const { justClosed, data } = p;
  if (!justClosed || !p.taxIssuing) return null;
  const { total, a4, slip } = closedBill(p, justClosed);
  return (
    <TaxInvoiceDialog
      entityId={p.entityId}
      sale={{
        saleNo: justClosed.sale.saleNo,
        label: justClosed.sale.tabName || justClosed.sale.saleNo,
        businessDate: justClosed.businessDate,
        grandTotal: total,
      }}
      customer={data.customers.find((c) => c.customerId === justClosed.sale.customerId) ?? null}
      onClose={() => p.setTaxIssuing(false)}
      onIssued={() => p.reload()}
      onPrintA4={a4}
      onPrint80={slip}
      onIssuedRecord={(rec) => p.setJustClosed((j) => (j ? { ...j, taxInv: rec } : j))}
    />
  );
}

/** บิลที่เพิ่งปิด: พิมพ์ซ้ำ · ใบเสร็จ · ใบกำกับภาษีเต็มรูป */
export function ClosedInfo({ p }: { p: Pos }) {
  const { justClosed, data, df } = p;
  if (!justClosed) return null;
  const { total, a4, slip } = closedBill(p, justClosed);
  return (
    <ClosedPanel
      info={justClosed}
      booth={p.booth}
      isVat={Boolean(data.seller?.isVat)}
      busy={p.busy}
      canWrite={p.canWrite}
      taxWhy={issueBlockReason({
        isVat: Boolean(data.seller?.isVat),
        sellerMissing: sellerMissingFields(data.seller),
        fmtDate: df.date,
        status: "ปกติ",
        // ★ บิลเพิ่งปิด — วันขายยังไม่ลงบัญชีแทบทุกกรณี · ถ้าลงแล้วจริง RPC บอกเหตุผลเอง
        dayPosted: false,
        hasLive: Boolean(justClosed.taxInv),
        canWrite: p.canWrite,
        businessDate: justClosed.businessDate,
        grandTotal: total,
      })}
      onTaxIssue={() => p.setTaxIssuing(true)}
      onTaxA4={() => { if (justClosed.taxInv) a4(justClosed.taxInv); }}
      onTax80={() => { if (justClosed.taxInv) void slip(justClosed.taxInv); }}
      onPrint={() =>
        p.printDoc(justClosed.sale, {
          paid: true,
          // ★ ออกเลขไปแล้ว = ใบนั้นคือใบเสร็จ/ใบกำกับอย่างย่อ ไม่ใช่ใบแจ้งรายการ
          receipt: Boolean(justClosed.rcptNo),
          rcptNo: justClosed.rcptNo,
          discount: justClosed.discount,
          method: justClosed.method,
          replacedBy: justClosed.taxInv?.taxNo ?? null,
        })
      }
      onIssue={() => void p.issueReceipt()}
      onClose={p.phone ? undefined : () => {
        p.setJustClosed(null);
        p.setTaxIssuing(false);
      }}
    />
  );
}

/** เก็บเงิน · เพิ่มลูกค้า · เมนูใหม่ · ใบกำกับเต็มรูป */
export function PosDialogs({ p }: { p: Pos }) {
  const { data, sale, booth } = p;
  return (
    <>
      <ClosedTaxDialog p={p} />
      {p.paying && p.trayKey && (
        <PayScreen
          boot={data}
          booth={booth}
          sale={sale}
          waiting={p.tray.length}
          syncing={p.flying.length > 0}
          stuck={p.stuck}
          onSync={() => void p.reload()}
          totals={p.totals}
          disc={p.disc}
          discountBahtValue={p.discount}
          onDiscount={p.setDiscount}
          ppError={p.ppError}
          ppPayload={promptPayPayload({ target: p.ppTarget, amount: p.totals.grandTotal })}
          busy={p.busy}
          onPrintBill={(method) => sale && p.printDoc(sale, { method })}
          onClose={() => p.setPaying(false)}
          dayChoice={p.dayChoice}
          onConfirm={p.confirmPay}
        />
      )}
      {p.addCust && (
        <CustomerModal boot={data} customerId={null} busy={p.busy} onClose={() => p.setAddCust(null)} onSave={p.saveCustomer} />
      )}
      {p.newMenu && (
        <NewMenuModal boot={data} customerId={p.customerId} busy={p.busy} onClose={() => p.setNewMenu(false)} onSave={p.saveMenu} />
      )}
    </>
  );
}

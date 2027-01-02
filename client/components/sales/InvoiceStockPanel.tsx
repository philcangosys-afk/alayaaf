import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { loadInvoiceStockMovements, type InvoiceStockMovement } from "@/lib/salesPayments";

const MOVEMENT_LABELS: Record<string, string> = {
  issue: "صرف مخزون",
  receipt: "استلام مخزون",
  transfer_in: "تحويل وارد",
  transfer_out: "تحويل صادر",
  adjustment_in: "تسوية بالزيادة",
  adjustment_out: "تسوية بالنقص",
  opening: "رصيد افتتاحي",
};

// الكمية في الحركة موجبة دائمًا؛ اتجاهها من نوعها (الخارج يُعرض بالسالب)
const OUTGOING = new Set(["issue", "transfer_out", "adjustment_out"]);

/** SL-01: حركات المخزون الخاصة بالفاتورة (إشعارات التسليم ومرتجعات نقاط البيع). للعرض فقط */
export default function InvoiceStockPanel({ invoiceId }: { invoiceId: string }) {
  const { t, formatDate, formatNumber } = useI18n();
  const [rows, setRows] = useState<InvoiceStockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadInvoiceStockMovements(invoiceId).then((result) => {
      if (!active) return;
      setRows(result.rows);
      setError(result.error);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [invoiceId]);

  if (error) return <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-start text-sm font-semibold text-red-700">{t(error)}</div>;
  if (loading)
    return (
      <div className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("جاري التحميل...")}
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-muted-foreground">
        {t("لا توجد حركات مخزنية لهذه الفاتورة")}
      </div>
    );

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 text-start">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-slate-50 text-[12px] text-slate-600">
          <tr>
            {["رقم الحركة", "التاريخ", "نوع الحركة", "الصنف", "المستودع", "الكمية", "المستند"].map((head) => (
              <th key={head} className="whitespace-nowrap px-3 py-2.5 text-start font-bold">
                {t(head)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, index) => (
            <tr key={`${row.number}-${index}`}>
              <td className="whitespace-nowrap px-3 py-2.5 font-bold text-primary">{row.number || "—"}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.date ? formatDate(row.date) : "—"}</td>
              <td className="whitespace-nowrap px-3 py-2.5">{t(MOVEMENT_LABELS[row.type] ?? row.type)}</td>
              <td className="px-3 py-2.5">
                {row.sku ? <span className="text-slate-500">{row.sku} — </span> : null}
                {row.product}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.warehouse || "—"}</td>
              <td className={cn("whitespace-nowrap px-3 py-2.5 font-semibold", OUTGOING.has(row.type) ? "text-red-600" : "text-emerald-700")}>
                <span dir="ltr">{formatNumber(OUTGOING.has(row.type) ? -row.quantity : row.quantity, { maximumFractionDigits: 4 })}</span>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.document || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { useI18n } from "@/i18n";

/**
 * EXP-01 — زرّا «تصدير إكسل» و«تصدير PDF» لقوائم العملاء والموردين والموظفين.
 * إكسل ملف منسّق بالترويسة والشعارين والألوان، وPDF نافذة طباعة بالتصميم نفسه (يُحفظ منها «حفظ بتنسيق PDF»)،
 * وكلاهما بلغة الواجهة وأرقام إنجليزية، للصفوف الظاهرة حسب البحث والفلاتر.
 */
export default function ExportButtons({
  onExcel,
  onPdf,
  disabled = false,
  bold = false,
}: {
  onExcel: () => void | Promise<void>;
  onPdf: () => void;
  disabled?: boolean;
  /** خط عريض كزر الاستيراد المجاور في الصفحة (العملاء والموردون)؛ الموظفون بخط متوسط كزرهم */
  bold?: boolean;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const runExcel = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onExcel();
    } finally {
      setBusy(false);
    }
  };
  const weight = bold ? "font-semibold" : "font-medium";
  return (
    <div className="inline-flex items-center gap-2" data-testid="export-buttons">
      <button
        type="button"
        onClick={() => void runExcel()}
        disabled={disabled || busy}
        title={t("تنزيل القائمة الظاهرة ملف إكسل منسّقًا")}
        className={`inline-flex items-center gap-2 rounded-lg border border-emerald-600 bg-white px-4 py-2 text-sm ${weight} text-emerald-700 shadow-sm transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
        {t("تصدير إكسل")}
      </button>
      <button
        type="button"
        onClick={onPdf}
        disabled={disabled}
        title={t("يفتح نافذة الطباعة؛ اختر «حفظ بتنسيق PDF»")}
        className={`inline-flex items-center gap-2 rounded-lg border border-rose-600 bg-white px-4 py-2 text-sm ${weight} text-rose-700 shadow-sm transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50`}
      >
        <FileText className="h-4 w-4" />
        {t("تصدير PDF")}
      </button>
    </div>
  );
}

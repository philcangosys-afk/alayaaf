import { AlertTriangle, Sparkles } from "lucide-react";
import { useI18n } from "@/i18n";
import { aiWarningText, type PurchaseInvoiceAiDraft, type SalesInvoiceAiDraft } from "@/lib/aiAgent";

/** شريط أعلى نموذج الفاتورة حين يفتحه المساعد الذكي بمسودة: ما يجب مراجعته قبل الحفظ */
export default function AiDraftBanner({
  draft,
  partyLinked = false,
}: {
  draft: SalesInvoiceAiDraft | PurchaseInvoiceAiDraft;
  /** هل الطرف مختار في النموذج الآن؟ إن لم يكن تظهر بياناته من المستند ليختاره المستخدم أو يضيفه */
  partyLinked?: boolean;
}) {
  const { t, direction, formatNumber } = useI18n();
  const formatAmount = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const party = draft.kind === "sales_invoice" ? draft.customer : draft.vendor;
  const warnings = draft.warnings.map((code) => aiWarningText(code, t, formatAmount));

  return (
    <div dir={direction} className="rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-sm text-violet-950 space-y-2" data-testid="ai-draft-banner">
      <div className="flex items-center gap-2 font-bold">
        <Sparkles className="h-4 w-4 text-violet-600" />
        {t("مسودة من المساعد الذكي")}
      </div>
      <p className="leading-6">
        {draft.kind === "sales_invoice"
          ? t("راجع العميل والبنود والإجمالي ثم احفظ بنفسك. الحفظ يرسل الفاتورة إلى هيئة الزكاة والضريبة ولا يمكن التراجع عنه.")
          : t("راجع المورد والبنود والحسابات والإجمالي ثم احفظ بنفسك.")}
        {" "}
        <span className="font-semibold">
          {t("الإجمالي في المسودة")}: {formatAmount(draft.totals.total)} {t("ريال")}
        </span>
      </p>
      {draft.kind === "purchase_invoice" && draft.payment === "cash" && (
        <p className="font-semibold">{t("مصروف نقدي: بعد حفظ الفاتورة سجّل سدادها نقدًا من زر «سداد» في قائمة الفواتير.")}</p>
      )}
      {(party.isNew || !partyLinked) && (
        <div className="rounded-lg border border-violet-200 bg-white/70 p-2 text-xs leading-6" data-testid="ai-draft-party">
          <span className="font-semibold">{draft.kind === "sales_invoice" ? t("بيانات العميل من المستند") : t("بيانات المورد من المستند")}:</span>{" "}
          {party.name}
          {party.vatNumber ? <> — {t("الرقم الضريبي")}: <bdi dir="ltr">{party.vatNumber}</bdi></> : null}
          {draft.kind === "sales_invoice" && draft.customer.commercialRegistration ? <> — {t("السجل التجاري")}: <bdi dir="ltr">{draft.customer.commercialRegistration}</bdi></> : null}
          {draft.kind === "sales_invoice" && draft.customer.address ? ` — ${t("العنوان")}: ${draft.customer.address}` : ""}
          {!partyLinked && (
            <div className="font-semibold text-amber-800">
              {draft.kind === "sales_invoice"
                ? t("اختر العميل من القائمة، أو أضفه من «إنشاء عميل جديد» إن لم يكن مسجلًا.")
                : t("اختر المورد من القائمة، أو أضفه من «إنشاء مورد جديد» إن لم يكن مسجلًا.")}
            </div>
          )}
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-1 text-xs text-amber-900">
          {warnings.map((warning, index) => (
            <li key={index} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

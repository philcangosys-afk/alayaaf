/**
 * ZS-01 — حالة الربط مع هيئة الزكاة والضريبة والجمارك (للعرض فقط).
 * يوضح البيئة المفعّلة، ويفصل المستندات المرسلة لبيئة الإنتاج الحقيقية عن إرسالات المحاكاة التجريبية.
 * لا يرسل شيئًا ولا يغيّر الفواتير ولا الإعدادات: يقرأ من دالة zatca_link_status فقط (بلا مفاتيح ولا شهادات ولا أسرار).
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, FlaskConical, Info, Loader2, RefreshCw, ShieldCheck, ShieldOff } from "lucide-react";
import Layout from "@/components/Layout";
import { useI18n } from "@/i18n";
import { supabase } from "@/lib/supabaseClient";

type Setup = {
  mode: "simulation" | "production"; status: string; deviceSerial: string; commonName: string; branchName: string; vatNumber: string;
  productionStatus: string | null; productionEnabled: boolean; productionIssuedAt: string | null; productionConfirmedAt: string | null;
  complianceIssuedAt: string | null; certificateExpiresAt: string | null; certificateRevokedAt: string | null;
  createdAt: string | null; updatedAt: string | null; lastError: string | null;
};
type Doc = {
  mode: "simulation" | "production"; table: string; id: string; number: string; customer: string | null; documentType: string;
  invoiceType: string; status: string; httpStatus: number | null; firstAt: string | null; lastAt: string | null;
  icv: number | null; attempts: number | null; lastError: string | null; hasProduction: boolean;
};
type LinkStatus = {
  setups: Setup[];
  summary: {
    production: { documents: number; accepted: number; rejected: number; pending: number; lastAt: string | null };
    simulation: { documents: number; onlySimulation: number; lastAt: string | null };
    notSent: { invoices: number; notes: number };
  };
  documents: Doc[];
  limit: number;
};

const STATUS_LABEL: Record<string, string> = {
  cleared: "مصادق من ZATCA",
  reported: "مُبلّغ لـ ZATCA",
  rejected: "مرفوض من ZATCA",
  ambiguous: "يتطلب مراجعة — لا تعد الإرسال",
  submitted: "قيد الإرسال",
  failed: "تعذر الإرسال",
};
const DOC_TYPE_LABEL: Record<string, string> = { invoice: "فاتورة", creditNote: "إشعار دائن", debitNote: "إشعار مدين" };
const INVOICE_TYPE_LABEL: Record<string, string> = { standard: "ضريبية", simplified: "مبسطة" };
const statusClass = (status: string) =>
  status === "cleared" || status === "reported" ? "bg-emerald-100 text-emerald-700"
    : status === "rejected" ? "bg-red-100 text-red-700"
      : "bg-amber-100 text-amber-800";

export default function ZatcaLinkStatus() {
  const { t, direction, formatNumber } = useI18n();
  const [data, setData] = useState<LinkStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"production" | "simulation">("production");

  // تاريخ ووقت بأرقام إنجليزية دائمًا (توقيت الرياض)
  const when = (value: string | null | undefined) => {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(date).replace(",", "");
  };
  const day = (value: string | null | undefined) => (value ? when(value).slice(0, 10) : "—");

  const load = async () => {
    setLoading(true);
    setError("");
    const { data: result, error: loadError } = await supabase.rpc("zatca_link_status", { p_limit: 300 });
    setLoading(false);
    if (loadError) {
      const message = loadError.message ?? "";
      setError(/zatca_link_status/.test(message) && /Could not find|does not exist/i.test(message)
        ? t("صفحة حالة الربط لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف ZS-01")
        : message.includes("ZATCA_STATUS_PERMISSION_REQUIRED") ? t("لا تملك صلاحية عرض حالة الربط مع الهيئة") : message);
      return;
    }
    setData(result as LinkStatus);
  };

  useEffect(() => { void load(); }, []);

  const production = useMemo(() => data?.setups.find((setup) => setup.mode === "production") ?? null, [data]);
  const simulation = useMemo(() => data?.setups.find((setup) => setup.mode === "simulation") ?? null, [data]);
  const now = new Date().toISOString();
  const certificateExpired = Boolean(production?.certificateExpiresAt && production.certificateExpiresAt < now);
  const productionActive = Boolean(production?.productionEnabled && !production.certificateRevokedAt && !certificateExpired);
  const rows = (data?.documents ?? []).filter((doc) => doc.mode === tab);

  return (
    <Layout>
      <div className="space-y-5" dir={direction} data-testid="zatca-status-page">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="text-2xl font-semibold text-foreground">{t("حالة الربط مع الهيئة")}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {t("للعرض فقط: البيئة المفعّلة، والمستندات المرسلة للإنتاج الحقيقي مفصولة عن إرسالات المحاكاة التجريبية. لا يرسل شيئًا ولا يغيّر الفواتير.")}
            </p>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{t("تحديث")}
          </button>
        </div>

        {error && <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}
        {loading && !data && <div className="py-16 text-center text-muted-foreground"><Loader2 className="mx-auto h-6 w-6 animate-spin" /></div>}

        {data && (
          <>
            {/* البيئة الحقيقية */}
            <div className={`rounded-xl border p-4 ${productionActive ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`} data-testid="zatca-production-card">
              <div className="flex items-start gap-3">
                {productionActive ? <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" /> : <ShieldOff className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />}
                <div className="space-y-1 text-sm">
                  <p className={`text-base font-bold ${productionActive ? "text-emerald-800" : "text-amber-900"}`}>
                    {productionActive ? t("الربط مع بيئة الإنتاج الحقيقية مفعّل") : t("الربط مع بيئة الإنتاج الحقيقية غير مفعّل")}
                  </p>
                  {!production && <p className="text-amber-900">{t("لا توجد تهيئة للإنتاج الحقيقي؛ الفواتير لا تُرسل للهيئة.")}</p>}
                  {production && (
                    <div className="grid gap-x-6 gap-y-1 text-xs text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
                      <span>{t("الجهاز")}: <bdi dir="ltr">{production.deviceSerial || "—"}</bdi></span>
                      <span>{t("الفرع")}: <bdi>{production.branchName || "—"}</bdi></span>
                      <span>{t("الرقم الضريبي")}: <span dir="ltr">{production.vatNumber || "—"}</span></span>
                      <span>{t("اعتماد الإنتاج")}: <span dir="ltr">{day(production.productionIssuedAt)}</span></span>
                      <span>{t("تفعيل الإرسال")}: <span dir="ltr">{production.productionEnabled ? day(production.productionConfirmedAt) : t("غير مفعّل")}</span></span>
                      <span className={certificateExpired ? "font-semibold text-red-700" : ""}>{t("انتهاء الشهادة")}: <span dir="ltr">{day(production.certificateExpiresAt)}</span>{certificateExpired ? ` (${t("منتهية")})` : ""}</span>
                      {production.certificateRevokedAt && <span className="font-semibold text-red-700">{t("الشهادة ملغاة")}: <span dir="ltr">{day(production.certificateRevokedAt)}</span></span>}
                      <span>{t("آخر إرسال للإنتاج")}: <span dir="ltr">{when(data.summary.production.lastAt)}</span></span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* المحاكاة */}
            <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm" data-testid="zatca-simulation-card">
              <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
              <div>
                <p className="font-bold text-sky-900">{t("المحاكاة (تجريبية)")}</p>
                <p className="text-xs leading-5 text-sky-900">
                  {t("إرسالات المحاكاة اختبارات فقط على بيئة الهيئة التجريبية، ولا تُعدّ فواتير مرسلة للهيئة ولا تُحسب في الإقرار.")}
                  {simulation ? ` ${t("آخر اختبار")}: \u200E${when(data.summary.simulation.lastAt)}` : ` ${t("لا توجد تهيئة محاكاة.")}`}
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { label: "معتمدة أو مُبلّغ عنها في الإنتاج", value: data.summary.production.accepted, tone: "text-emerald-700" },
                { label: "مرفوضة في الإنتاج", value: data.summary.production.rejected, tone: "text-red-700" },
                { label: "تحتاج مراجعة أو قيد الإرسال", value: data.summary.production.pending, tone: "text-amber-700" },
                { label: "مرحّلة لم تُرسل للإنتاج", value: data.summary.notSent.invoices + data.summary.notSent.notes, tone: "text-slate-800" },
                { label: "أُرسلت للمحاكاة فقط (تجريبية)", value: data.summary.simulation.onlySimulation, tone: "text-sky-700" },
              ].map((card) => (
                <div key={card.label} className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">{t(card.label)}</p>
                  <p className={`mt-2 text-lg font-bold ${card.tone}`}>{formatNumber(card.value)}</p>
                </div>
              ))}
            </div>

            <div className="erp-card">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {(["production", "simulation"] as const).map((mode) => (
                  <button key={mode} type="button" onClick={() => setTab(mode)} data-testid={`zatca-tab-${mode}`}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ${tab === mode ? (mode === "production" ? "bg-emerald-600 text-white" : "bg-sky-600 text-white") : "border border-border bg-card text-foreground hover:bg-muted"}`}>
                    {mode === "production" ? <CheckCircle2 className="h-4 w-4" /> : <FlaskConical className="h-4 w-4" />}
                    {t(mode === "production" ? "الإنتاج الحقيقي" : "المحاكاة (تجريبية)")}
                    <span className="rounded-full bg-white/20 px-2 text-xs">{formatNumber(mode === "production" ? data.summary.production.documents : data.summary.simulation.documents)}</span>
                  </button>
                ))}
              </div>
              {tab === "simulation" && (
                <p className="mb-3 flex items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900"><Info className="mt-0.5 h-4 w-4 shrink-0" />{t("هذه الحالات من بيئة المحاكاة ولا تعني أن المستند أُرسل للهيئة. المستند الذي أُرسل للإنتاج أيضًا عليه علامة «أُرسل للإنتاج».")}</p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm" data-testid="zatca-docs-table">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                      {["المستند", "النوع", "العميل", "الحالة", "رمز الرد", "أول إرسال", "آخر تحديث", "المحاولات", "آخر خطأ"].map((label) => <th key={label} className="px-3 py-2 text-start font-semibold">{t(label)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr><td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">{t(tab === "production" ? "لا توجد مستندات مرسلة للإنتاج" : "لا توجد إرسالات محاكاة")}</td></tr>
                    ) : rows.map((doc) => (
                      <tr key={`${doc.mode}-${doc.table}-${doc.id}`} className="border-b border-border/60" data-testid="zatca-doc-row">
                        <td className="px-3 py-2 font-mono text-xs" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>
                          {doc.number}
                          {tab === "simulation" && doc.hasProduction && <span className="ms-2 rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-700">{t("أُرسل للإنتاج")}</span>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{t(DOC_TYPE_LABEL[doc.documentType] ?? doc.documentType)} · {t(INVOICE_TYPE_LABEL[doc.invoiceType] ?? doc.invoiceType)}</td>
                        <td className="px-3 py-2"><bdi>{doc.customer || "—"}</bdi></td>
                        <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(doc.status)}`}>{t(STATUS_LABEL[doc.status] ?? doc.status)}</span></td>
                        <td className="px-3 py-2" dir="ltr">{doc.httpStatus ?? "—"}</td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{when(doc.firstAt)}</td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{when(doc.lastAt)}</td>
                        <td className="px-3 py-2">{formatNumber(doc.attempts ?? 0)}</td>
                        <td className="max-w-xs px-3 py-2 text-xs text-muted-foreground"><span className="line-clamp-2" dir="auto" title={doc.lastError ?? ""}>{doc.lastError || "—"}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length >= data.limit && <p className="mt-2 text-xs text-muted-foreground">{`${t("يُعرض آخر")} ${formatNumber(data.limit)} ${t("مستند")}`}</p>}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}

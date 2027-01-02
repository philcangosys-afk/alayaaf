import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, Edit, Loader2, Plus, RefreshCw, Store } from "lucide-react";
import { useI18n } from "@/i18n";
import { cn, riyadhDateString } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import DecimalInput from "@/components/sales/DecimalInput";
import { listMyTreasuryAccounts, treasuryErrorText, type UsableTreasury } from "@/lib/treasury";
import {
  addInvoicePayment,
  cancelInvoicePayment,
  editInvoicePayment,
  loadInvoicePayments,
  PAYMENT_METHODS,
  type InvoicePaymentRow,
  type PaymentOutcome,
} from "@/lib/salesPayments";

/** بيانات الفاتورة التي تحتاجها نافذة الدفعات */
export type PaymentsInvoice = {
  id: string;
  customer: string;
  date: string;
  total: number;
  paid: number;
  remaining: number;
  status: string;
  posted: boolean;
};

type FormState =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; payment: InvoicePaymentRow }
  | { kind: "cancel"; payment: InvoicePaymentRow };

const STATUS_PILL: Record<string, string> = {
  "مدفوعة بالكامل": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "مدفوعة جزئياً": "bg-amber-50 text-amber-700 border-amber-200",
};

const depositKindOf = (method: string) => (method === "نقدي" ? "cash" : method === "شيك" ? null : "bank");

const INPUT =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-start outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500";
const LABEL = "block text-start text-[12px] font-semibold text-muted-foreground";

/**
 * SL-01: دفعات فاتورة المبيعات — كل الدفعات بتاريخها ومبلغها وطريقتها وخزينتها، وإجمالي المدفوع والمتبقي،
 * وإضافة دفعة، وتعديل دفعة (قيد عكسي لها + دفعة بديلة)، وإلغاء دفعة بقيد عكسي.
 * الدفعات تُرحَّل عند تسجيلها فلا توجد دفعة مسودة؛ الإلغاء يبقي السند والقيدين في السجل.
 */
export default function InvoicePaymentsPanel({
  invoice,
  onChanged,
  autoOpenAdd = false,
}: {
  invoice: PaymentsInvoice;
  onChanged: (outcome: PaymentOutcome) => void;
  /** يفتح نموذج «إضافة دفعة» مباشرة إن كان على الفاتورة متبقٍ */
  autoOpenAdd?: boolean;
}) {
  const { t, locale, formatNumber, formatDate } = useI18n();
  const money = (value: number) =>
    `${formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t("ريال")}`;
  const today = riyadhDateString();

  const [summary, setSummary] = useState({ paid: invoice.paid, remaining: invoice.remaining, status: invoice.status });
  useEffect(() => {
    setSummary({ paid: invoice.paid, remaining: invoice.remaining, status: invoice.status });
  }, [invoice.id, invoice.paid, invoice.remaining, invoice.status]);

  const [rows, setRows] = useState<InvoicePaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    void loadInvoicePayments(invoice.id).then((result) => {
      if (!active) return;
      setRows(result.rows);
      setLoadError(result.error);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [invoice.id, reload]);

  // الخزائن والبنوك المتاحة للمستخدم (كما في شاشة السداد). null: الدالة غير موجودة، فيُرحَّل للحساب الافتراضي
  const [treasuries, setTreasuries] = useState<UsableTreasury[] | null>(null);
  const [treasuryLoading, setTreasuryLoading] = useState(true);
  const [treasuryError, setTreasuryError] = useState("");
  const [treasuryReload, setTreasuryReload] = useState(0);
  useEffect(() => {
    let active = true;
    setTreasuryLoading(true);
    setTreasuryError("");
    void listMyTreasuryAccounts({ strict: true })
      .then((accounts) => {
        if (!active) return;
        setTreasuries(accounts);
        setTreasuryLoading(false);
      })
      .catch((error) => {
        if (!active) return;
        setTreasuries(null);
        setTreasuryError(String(error instanceof Error ? error.message : error) || "TREASURY_LIST_FAILED");
        setTreasuryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [treasuryReload]);

  const [form, setForm] = useState<FormState>({ kind: "none" });
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<string>("تحويل بنكي");
  const [depositCode, setDepositCode] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const depositKind = depositKindOf(method);
  const depositOptions = useMemo(
    () => (treasuries ?? []).filter((account) => account.kind === depositKind),
    [treasuries, depositKind],
  );
  // الخزينة الافتراضية لطريقة الدفع: المختارة إن كانت من نوعها، ثم 1111/1113، ثم أول المتاح
  useEffect(() => {
    if (!treasuries || !depositKind) return;
    if (depositOptions.some((account) => account.code === depositCode)) return;
    const legacy = depositKind === "cash" ? "1111" : "1113";
    setDepositCode(depositOptions.find((account) => account.code === legacy)?.code ?? depositOptions[0]?.code ?? "");
  }, [treasuries, depositKind, depositOptions, depositCode]);

  const openAdd = useCallback(() => {
    setForm({ kind: "add" });
    setDate(today);
    setAmount(Math.round(summary.remaining * 100) / 100);
    setMethod("تحويل بنكي");
    setReference("");
    setReason("");
  }, [today, summary.remaining]);

  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoOpenAdd || autoOpened.current || loading || loadError) return;
    autoOpened.current = true;
    if (invoice.posted && summary.remaining > 0.005) openAdd();
  }, [autoOpenAdd, loading, loadError, invoice.posted, summary.remaining, openAdd]);

  const openEdit = (payment: InvoicePaymentRow) => {
    setForm({ kind: "edit", payment });
    setDate(payment.date || today);
    setAmount(payment.amount);
    setMethod(PAYMENT_METHODS.includes(payment.method as (typeof PAYMENT_METHODS)[number]) ? payment.method : "تحويل بنكي");
    setDepositCode(payment.depositCode);
    setReference(payment.reference);
    setReason("");
  };

  const openCancel = (payment: InvoicePaymentRow) => {
    setForm({ kind: "cancel", payment });
    setDate(today < payment.date ? payment.date : today);
    setReason("");
  };

  const afterChange = (outcome: PaymentOutcome, title: string, description?: string) => {
    setSummary({ paid: outcome.paid, remaining: outcome.remaining, status: outcome.status || summary.status });
    onChanged(outcome);
    setForm({ kind: "none" });
    setReload((value) => value + 1);
    toast({ title, description });
  };

  const fail = (title: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error ?? "");
    toast({ title, description: t(message || "يرجى المحاولة لاحقاً"), variant: "destructive" });
  };

  // أقصى مبلغ: المتبقي، وفي التعديل المتبقي + مبلغ الدفعة الأصلية (لأنها تُعكس أولًا)
  const maxAmount =
    Math.round((summary.remaining + (form.kind === "edit" ? form.payment.amount : 0)) * 100) / 100;

  const submitPayment = async () => {
    if (inFlight.current || (form.kind !== "add" && form.kind !== "edit")) return;
    const value = Math.round(amount * 100) / 100;
    if (!(value > 0) || Math.abs(value - amount) > 1e-9 || value > maxAmount + 1e-9) {
      toast({ title: t("مبلغ الدفعة غير صحيح"), description: t("يجب أن يكون المبلغ أكبر من صفر بهللتين على الأكثر، ولا يتجاوز المتبقي"), variant: "destructive" });
      return;
    }
    if (!date || date > today || date < invoice.date.slice(0, 10)) {
      toast({ title: t("تاريخ الدفعة غير صحيح"), description: t("التاريخ بين تاريخ الفاتورة واليوم"), variant: "destructive" });
      return;
    }
    if (treasuryLoading || treasuryError) return;
    if (treasuries && depositKind && !depositCode) {
      toast({ title: t("اختر الخزينة أو البنك"), variant: "destructive" });
      return;
    }
    if (form.kind === "edit" && !reason.trim()) {
      toast({ title: t("اكتب سبب التعديل"), variant: "destructive" });
      return;
    }
    const input = { amount: value, method, depositCode: treasuries && depositKind ? depositCode : null, reference, date };
    inFlight.current = true;
    setSaving(true);
    try {
      if (form.kind === "add") {
        const outcome = await addInvoicePayment(invoice.id, input);
        afterChange(outcome, t("تم تسجيل الدفعة"), outcome.number ? `${t("رقم السند")}: ${outcome.number}` : undefined);
      } else {
        const outcome = await editInvoicePayment(form.payment.id, { ...input, reason });
        afterChange(
          outcome,
          t("تم تعديل الدفعة"),
          `${form.payment.number} ${t("أُلغي بقيد عكسي")}${outcome.number ? ` — ${t("الدفعة الجديدة")}: ${outcome.number}` : ""}`,
        );
      }
    } catch (error) {
      fail(form.kind === "add" ? t("تعذر تسجيل الدفعة") : t("تعذر تعديل الدفعة"), error);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const submitCancel = async () => {
    if (inFlight.current || form.kind !== "cancel") return;
    if (!reason.trim()) {
      toast({ title: t("اكتب سبب الإلغاء"), variant: "destructive" });
      return;
    }
    if (!date || date > today || date < form.payment.date) {
      toast({ title: t("تاريخ الإلغاء غير صحيح"), description: t("التاريخ بين تاريخ الدفعة واليوم"), variant: "destructive" });
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const outcome = await cancelInvoicePayment(form.payment.id, date, reason);
      afterChange(outcome, t("تم إلغاء الدفعة بقيد عكسي"), form.payment.number);
    } catch (error) {
      fail(t("تعذر إلغاء الدفعة"), error);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const treasuryLabel = (row: InvoicePaymentRow) => {
    const option = (treasuries ?? []).find((account) => account.code === row.depositCode);
    const name = option ? (locale === "en" && option.nameEn ? option.nameEn : option.name) : row.depositName;
    return row.depositCode ? `${row.depositCode}${name ? ` - ${name}` : ""}` : "—";
  };

  const canAdd = invoice.posted && summary.remaining > 0.005;

  return (
    <div className="space-y-4 text-start">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: t("الإجمالي"), value: money(invoice.total), tone: "text-slate-900" },
          { label: t("المدفوع"), value: money(summary.paid), tone: "text-emerald-700" },
          { label: t("المتبقي"), value: money(summary.remaining), tone: summary.remaining > 0.005 ? "text-red-600" : "text-slate-900" },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
            <div className="text-[11px] font-semibold text-muted-foreground">{card.label}</div>
            <div className={cn("mt-1 text-[15px] font-extrabold", card.tone)}>{card.value}</div>
          </div>
        ))}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3">
          <div className="text-[11px] font-semibold text-muted-foreground">{t("حالة الدفع")}</div>
          <span className={cn("mt-1.5 inline-flex rounded-full border px-3 py-0.5 text-[11px] font-bold", STATUS_PILL[summary.status] ?? "bg-sky-50 text-sky-700 border-sky-200")}>
            {t(summary.status || "مفتوحة")}
          </span>
        </div>
      </div>

      {!invoice.posted ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          {t("الفاتورة غير مرحّلة محاسبيًا؛ رحّلها أولًا ثم سجّل الدفعات")}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-foreground">
          {t("الدفعات المسجلة")} <span className="text-muted-foreground">({rows.length})</span>
        </h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("تحديث")}
          </button>
          <button
            type="button"
            disabled={!canAdd || Boolean(loadError)}
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("إضافة دفعة")}
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{t(loadError)}</div>
      ) : loading ? (
        <div className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("جاري التحميل...")}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-muted-foreground">
          {t("لا توجد دفعات على هذه الفاتورة")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-50 text-[12px] text-slate-600">
              <tr>
                {["رقم السند", "التاريخ", "المبلغ", "طريقة الدفع", "الخزينة", "المرجع", "الحالة", ""].map((head, index) => (
                  <th key={`${head}-${index}`} className="whitespace-nowrap px-3 py-2.5 text-start font-bold">
                    {head ? t(head) : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const reversed = row.status === "reversed";
                return (
                  <tr key={row.id} className={cn(reversed && "bg-rose-50/40")}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold text-primary">{row.number}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.date ? formatDate(row.date) : "—"}</td>
                    <td className={cn("whitespace-nowrap px-3 py-2.5 font-semibold", reversed ? "text-slate-400 line-through" : "text-emerald-700")}>
                      {money(row.amount)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">{t(row.method || "—")}</td>
                    <td className="min-w-[120px] px-3 py-2.5 text-slate-600">{treasuryLabel(row)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{row.reference || "—"}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          "inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold",
                          reversed ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700",
                        )}
                      >
                        {t(reversed ? "ملغاة بقيد عكسي" : "مرحّلة")}
                      </span>
                      {row.posLinked ? (
                        <span className="ms-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          <Store className="h-3 w-3" />
                          {t("نقطة بيع")}
                        </span>
                      ) : null}
                      {reversed ? (
                        <div className="mt-1 max-w-[230px] text-[11px] leading-5 text-rose-700">
                          {row.reversedOn ? `${t("بتاريخ")} ${formatDate(row.reversedOn)}` : ""}
                          {row.reversalReason
                            ? ` — ${row.reversalReason.startsWith("تعديل: ") ? `${t("تعديل")}: ${row.reversalReason.slice(7)}` : row.reversalReason}`
                            : ""}
                          {row.replacedByNumber ? (
                            <div className="text-slate-600">
                              {t("استُبدلت بالدفعة")} <span className="whitespace-nowrap font-semibold">{row.replacedByNumber}</span>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {!reversed && !row.posLinked ? (
                        <div className="flex flex-col items-stretch gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                          >
                            <Edit className="h-3.5 w-3.5" />
                            {t("تعديل")}
                          </button>
                          <button
                            type="button"
                            onClick={() => openCancel(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            {t("إلغاء الدفعة")}
                          </button>
                        </div>
                      ) : row.posLinked && !reversed ? (
                        <span className="block max-w-[140px] whitespace-normal text-[11px] leading-5 text-muted-foreground">{t("تُلغى بمرتجع من نقاط البيع")}</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {form.kind === "add" || form.kind === "edit" ? (
        <div className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/30 p-4">
          <div className="text-sm font-bold text-indigo-900">
            {form.kind === "add" ? t("إضافة دفعة") : `${t("تعديل الدفعة")} ${form.payment.number}`}
          </div>
          {form.kind === "edit" ? (
            <p className="text-[12px] leading-6 text-slate-600">
              {t("التعديل يلغي الدفعة الحالية بقيد عكسي بتاريخها، ويسجّل دفعة جديدة بالبيانات أدناه؛ تبقى الدفعتان والقيود في السجل.")}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <label className={LABEL}>{t("تاريخ الدفعة")}</label>
              <input type="date" value={date} min={invoice.date.slice(0, 10)} max={today} onChange={(event) => setDate(event.target.value)} className={INPUT} />
            </div>
            <div className="space-y-1">
              <label className={LABEL}>
                {t("المبلغ")} <span className="font-normal">({t("الحد الأقصى")} {money(maxAmount)})</span>
              </label>
              <DecimalInput value={amount} onValueChange={setAmount} maxDecimals={2} minDecimals={2} className={INPUT} />
            </div>
            <div className="space-y-1">
              <label className={LABEL}>{t("طريقة الدفع")}</label>
              <select value={method} onChange={(event) => setMethod(event.target.value)} className={INPUT}>
                {PAYMENT_METHODS.map((option) => (
                  <option key={option} value={option}>
                    {t(option)}
                  </option>
                ))}
              </select>
            </div>
            {treasuryError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 md:col-span-3">
                {t(treasuryErrorText(treasuryError))}{" "}
                <button type="button" onClick={() => setTreasuryReload((value) => value + 1)} className="font-semibold underline">
                  {t("إعادة المحاولة")}
                </button>
              </div>
            ) : treasuries ? (
              <div className="space-y-1">
                <label className={LABEL}>{t("الخزينة أو البنك")}</label>
                {depositKind ? (
                  <select value={depositCode} onChange={(event) => setDepositCode(event.target.value)} className={INPUT}>
                    {depositOptions.length === 0 ? <option value="">{t("لا توجد خزينة متاحة لك من هذا النوع")}</option> : null}
                    {depositOptions.map((account) => (
                      <option key={account.code} value={account.code}>
                        {`${account.code} - ${locale === "en" && account.nameEn ? account.nameEn : account.name}${account.bankName ? ` (${account.bankName})` : ""}`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    {t("شيكات تحت التحصيل")} (1112)
                  </div>
                )}
              </div>
            ) : null}
            <div className={cn("space-y-1", treasuries ? "md:col-span-2" : "md:col-span-3")}>
              <label className={LABEL}>{t("المرجع")}</label>
              <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder={t("رقم التحويل أو الشيك — اختياري")} className={INPUT} />
            </div>
            {form.kind === "edit" ? (
              <div className="space-y-1 md:col-span-3">
                <label className={LABEL}>{t("سبب التعديل")} *</label>
                <input value={reason} onChange={(event) => setReason(event.target.value)} className={INPUT} />
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void submitPayment()}
              disabled={saving || treasuryLoading || Boolean(treasuryError)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {form.kind === "add" ? t("حفظ الدفعة") : t("حفظ التعديل")}
            </button>
            <button type="button" onClick={() => setForm({ kind: "none" })} disabled={saving} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              {t("إلغاء")}
            </button>
          </div>
        </div>
      ) : null}

      {form.kind === "cancel" ? (
        <div className="space-y-4 rounded-xl border border-red-200 bg-red-50/40 p-4">
          <div className="text-sm font-bold text-red-800">
            {t("إلغاء الدفعة")} {form.payment.number} — {money(form.payment.amount)}
          </div>
          <p className="text-[12px] leading-6 text-slate-700">
            {t("يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين ذمم العملاء / دائن الخزينة أو البنك)، ويعود المبلغ متبقيًا على الفاتورة ورصيد العميل، ويبقى السند في السجل ملغى.")}
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <label className={LABEL}>{t("تاريخ الإلغاء")}</label>
              <input type="date" value={date} min={form.payment.date} max={today} onChange={(event) => setDate(event.target.value)} className={INPUT} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <label className={LABEL}>{t("سبب الإلغاء")} *</label>
              <input value={reason} onChange={(event) => setReason(event.target.value)} className={INPUT} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void submitCancel()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("تأكيد الإلغاء")}
            </button>
            <button type="button" onClick={() => setForm({ kind: "none" })} disabled={saving} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              {t("رجوع")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

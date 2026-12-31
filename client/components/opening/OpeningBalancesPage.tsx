/**
 * شاشة الأرصدة الافتتاحية للعملاء (AR-01) والموردين (AP-01): كل فاتورة غير مسددة من النظام السابق مربوطة بالطرف
 * وبالفاتورة الأصلية وتاريخ استحقاقها، بقيد مقابل تسوية الأرصدة الافتتاحية، بلا مبيعات ولا مشتريات ولا ضريبة.
 * التسوية سند من هذه الشاشة: قبض من العميل أو صرف للمورد. يظهر كل ذلك في كشف الحساب وأعمار الديون.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Ban, Eye, HandCoins, Info, Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import Layout from "@/components/Layout";
import ExportButtons from "@/components/ExportButtons";
import { DataImportButton } from "@/components/DataImportDialog";
import { TreasuryModal, Field, inputClass, normalizeAmountInput } from "@/components/treasury/TreasuryDialogs";
import { useI18n } from "@/i18n";
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { riyadhDateString } from "@/lib/utils";
import { normalizePartyName } from "@/lib/partyErrors";
import { listMyTreasuryAccounts, type UsableTreasury } from "@/lib/treasury";
import { COMPANY_REPORT_BRAND, exportReportExcel, printReport, type ReportCell, type ReportColumn } from "@/lib/reportExport";
import {
  PAYMENT_METHODS, cancelOpening, cancelSettlement, createOpening, loadOpening, loadOpeningSettings, openingErrorText, settleOpening,
  type OpeningBalance, type OpeningSettlement as OpeningReceipt, type OpeningSettings, type PartyKind,
} from "@/lib/partyOpening";
import { partyOpeningImportSpec } from "@/lib/imports/partyOpening";

type Customer = { id: string; number: string; name: string; status: string };

/** نصوص كل نوع (تُترجم بـ t عند العرض) */
const TEXT = {
  customer: {
    title: "أرصدة العملاء الافتتاحية", route: "/crm/opening-balances", party: "العميل", allParties: "عرض كل العملاء",
    notInstalled: "أرصدة العملاء الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AR-01",
    description: "مديونيات العملاء من النظام السابق، كل فاتورة غير مسددة برقمها وتاريخ استحقاقها. تظهر في كشف حساب العميل وأعمار الديون، بلا مبيعات ولا ضريبة قيمة مضافة جديدة.",
    search: "ابحث بالعميل أو رقم الرصيد أو الفاتورة الأصلية", pickerSearch: "ابحث باسم العميل أو رقمه", change: "تغيير العميل", choose: "اختر العميل",
    addTitle: "إضافة رصيد افتتاحي لعميل",
    addSubtitle: "فاتورة غير مسددة من النظام السابق: قيد مدين الذمم / دائن تسوية الأرصدة الافتتاحية، بلا مبيعات ولا ضريبة",
    amountHint: "المتبقي على الفاتورة شاملًا الضريبة كما في كشف العميل القديم",
    settle: "تحصيل", settleTitle: "تحصيل الرصيد الافتتاحي", settleSubtitle: "سند قبض: مدين الخزينة أو البنك / دائن ذمم العملاء",
    settleSave: "حفظ سند القبض", settled: "تم تسجيل سند القبض", settlementName: "سند القبض", settlements: "سندات القبض",
    noSettlements: "لا توجد سندات قبض على هذا الرصيد", settlementDate: "تاريخ القبض", account: "حساب الإيداع", chooseAccount: "اختر حساب الإيداع",
    settleFuture: "تاريخ القبض لا يكون في المستقبل", settleBefore: "تاريخ القبض لا يكون قبل تاريخ قيد الرصيد",
    cancelSettlement: "إلغاء سند القبض", settlementCancelled: "تم إلغاء سند القبض",
    cancelSettlementNote: "يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين الذمم / دائن الخزينة أو البنك)، ويعود المبلغ متبقيًا على الرصيد",
    cancelBalanceNote: "يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين تسوية الأرصدة الافتتاحية / دائن الذمم)، ويبقى الرصيد في السجل ملغى",
    statement: "كشف حساب العميل", statementView: "customer_statement", statementParam: "customer",
    balanceLabel: "قيد الرصيد", settlementLabel: "سند القبض", paid: "المحصّل",
  },
  vendor: {
    title: "أرصدة الموردين الافتتاحية", route: "/crm/vendor-opening-balances", party: "المورد", allParties: "عرض كل الموردين",
    notInstalled: "أرصدة الموردين الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AP-01",
    description: "مستحقات الموردين من النظام السابق، كل فاتورة مورد غير مسددة برقمها وتاريخ استحقاقها. تظهر في كشف حساب المورد وأعمار ديون الموردين، بلا مشتريات ولا ضريبة قيمة مضافة جديدة.",
    search: "ابحث بالمورد أو رقم الرصيد أو فاتورة المورد", pickerSearch: "ابحث باسم المورد أو رقمه", change: "تغيير المورد", choose: "اختر المورد",
    addTitle: "إضافة رصيد افتتاحي لمورد",
    addSubtitle: "فاتورة مورد غير مسددة من النظام السابق: قيد مدين تسوية الأرصدة الافتتاحية / دائن ذمم الموردين، بلا مشتريات ولا ضريبة",
    amountHint: "المتبقي للمورد على الفاتورة شاملًا الضريبة كما في كشف المورد القديم",
    settle: "سداد", settleTitle: "سداد الرصيد الافتتاحي", settleSubtitle: "سند صرف: مدين ذمم الموردين / دائن الخزينة أو البنك",
    settleSave: "حفظ سند الصرف", settled: "تم تسجيل سند الصرف", settlementName: "سند الصرف", settlements: "سندات الصرف",
    noSettlements: "لا توجد سندات صرف على هذا الرصيد", settlementDate: "تاريخ السداد", account: "حساب الصرف", chooseAccount: "اختر حساب الصرف",
    settleFuture: "تاريخ السداد لا يكون في المستقبل", settleBefore: "تاريخ السداد لا يكون قبل تاريخ قيد الرصيد",
    cancelSettlement: "إلغاء سند الصرف", settlementCancelled: "تم إلغاء سند الصرف",
    cancelSettlementNote: "يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين الخزينة أو البنك / دائن ذمم الموردين)، ويعود المبلغ متبقيًا على الرصيد",
    cancelBalanceNote: "يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين ذمم الموردين / دائن تسوية الأرصدة الافتتاحية)، ويبقى الرصيد في السجل ملغى",
    statement: "كشف حساب المورد", statementView: "vendor_statement", statementParam: "vendor",
    balanceLabel: "قيد الرصيد", settlementLabel: "سند الصرف", paid: "المدفوع",
  },
} as const;
type KindText = { [K in keyof (typeof TEXT)["customer"]]: string };
type StatusFilter = "all" | "open" | "paid" | "cancelled";

// تاريخ القيد الافتراضي مشترك بين العملاء والموردين (تاريخ بدء التشغيل نفسه غالبًا)
const ENTRY_DATE_KEY = "ar01.defaultEntryDate";
const isAmount = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function ErrorBox({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (message) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [message]);
  if (!message) return null;
  return <div ref={ref} role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{message}</span></div>;
}

function FooterButtons({ busy, onCancel, onSave, saveLabel, danger, disabled }: { busy: boolean; onCancel: () => void; onSave: () => void; saveLabel: string; danger?: boolean; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50">{t("إغلاق")}</button>
      <button type="button" onClick={onSave} disabled={busy || disabled} data-testid="opening-dialog-save"
        className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-indigo-600 hover:bg-indigo-700"}`}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {saveLabel}
      </button>
    </>
  );
}

/** اختيار العميل بالبحث في الاسم أو الرقم */
function CustomerPicker({ customers, value, onChange, text }: { customers: Customer[]; value: string; onChange: (id: string) => void; text: KindText }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const selected = customers.find((customer) => customer.id === value);
  const matches = useMemo(() => {
    const key = normalizePartyName(query);
    if (!key) return [];
    return customers.filter((customer) => normalizePartyName(customer.name).includes(key) || customer.number.toLowerCase().includes(key)).slice(0, 30);
  }, [customers, query]);
  if (selected) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm" data-testid="opening-customer-selected">
        <span className="text-start"><bdi className="font-semibold text-slate-800">{selected.name}</bdi> <span className="text-xs text-slate-500" dir="ltr">{selected.number}</span></span>
        <button type="button" onClick={() => { onChange(""); setQuery(""); }} className="rounded p-1 text-slate-500 hover:bg-white" title={t(text.change)} aria-label={t(text.change)}><X className="h-4 w-4" /></button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t(text.pickerSearch)} className={`${inputClass} ps-9`} data-testid="opening-customer-search" autoFocus />
      </div>
      {query.trim() && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white text-sm shadow-sm">
          {matches.length === 0 ? <li className="px-3 py-2 text-xs text-slate-500">{t(text === TEXT.vendor ? "لا يوجد مورد مطابق" : "لا يوجد عميل مطابق")}</li> : matches.map((customer) => (
            <li key={customer.id}>
              <button type="button" onClick={() => onChange(customer.id)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-indigo-50">
                <bdi className="font-medium text-slate-800">{customer.name}</bdi>
                <span className="text-xs text-slate-500" dir="ltr">{customer.number}{customer.status && customer.status !== "نشط" ? ` · ${t(customer.status)}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function OpeningBalancesPage({ kind }: { kind: PartyKind }) {
  const text: KindText = TEXT[kind];
  const { t, direction, formatNumber, locale } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = riyadhDateString();
  const [settings, setSettings] = useState<OpeningSettings | null>(null);
  const [installed, setInstalled] = useState(true);
  const [balances, setBalances] = useState<OpeningBalance[]>([]);
  const [receipts, setReceipts] = useState<OpeningReceipt[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const filterParam = kind === "customer" ? "customer" : "vendor";
  const customerFilter = searchParams.get(filterParam) ?? "";
  const [defaultEntryDate, setDefaultEntryDate] = useState(() => {
    try {
      const saved = localStorage.getItem(ENTRY_DATE_KEY) ?? "";
      return isDay(saved) && saved <= riyadhDateString() ? saved : riyadhDateString();
    } catch {
      return riyadhDateString();
    }
  });
  const [adding, setAdding] = useState(false);
  const [receiving, setReceiving] = useState<OpeningBalance | null>(null);
  const [viewing, setViewing] = useState<OpeningBalance | null>(null);
  const [cancelling, setCancelling] = useState<OpeningBalance | null>(null);
  const [cancellingReceipt, setCancellingReceipt] = useState<OpeningReceipt | null>(null);
  const requestId = useRef(0);

  const money = (value: number) => formatNumber(Math.abs(value) < 0.005 ? 0 : value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const accountLabel = (account: { code: string; name: string; nameEn: string } | null | undefined) =>
    account ? `${account.code} ${locale === "en" && account.nameEn ? account.nameEn : account.name}` : "—";

  const rememberEntryDate = (value: string) => {
    setDefaultEntryDate(value);
    try { localStorage.setItem(ENTRY_DATE_KEY, value); } catch { /* التخزين غير متاح: تبقى القيمة لهذه الجلسة */ }
  };

  const load = async () => {
    const current = ++requestId.current;
    setLoading(true);
    setLoadError("");
    try {
      const partyTable = kind === "customer" ? "customers" : "vendors";
      const numberColumn = kind === "customer" ? "customer_number" : "vendor_number";
      const [config, opening, customerRows] = await Promise.all([
        loadOpeningSettings(kind),
        loadOpening(kind),
        selectAllRows((from, to) => supabase.from(partyTable).select(`id, ${numberColumn}, name, status`).order(numberColumn).order("id").range(from, to)),
      ]);
      if (current !== requestId.current) return;
      setSettings(config);
      setInstalled(Boolean(config) && opening.installed);
      setBalances(opening.balances);
      setReceipts(opening.settlements);
      setCustomers((customerRows.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ""), number: String(row[numberColumn] ?? ""), name: String(row.name ?? ""), status: String(row.status ?? ""),
      })));
    } catch (error) {
      if (current !== requestId.current) return;
      setLoadError(t(openingErrorText(error instanceof Error ? error.message : String(error))));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const customerById = useMemo(() => new Map(customers.map((customer) => [customer.id, customer])), [customers]);
  const statusOf = (balance: OpeningBalance): Exclude<StatusFilter, "all"> | "partial" =>
    balance.status === "cancelled" ? "cancelled" : balance.remaining <= 0.005 ? "paid" : balance.paid > 0 ? "partial" : "open";
  const statusLabel = (balance: OpeningBalance) => {
    const status = statusOf(balance);
    return status === "cancelled" ? "ملغى" : status === "paid" ? "محصّل بالكامل" : status === "partial" ? "محصّل جزئيًا" : "مفتوح";
  };
  const statusClass = (balance: OpeningBalance) => {
    const status = statusOf(balance);
    return status === "cancelled" ? "bg-slate-100 text-slate-500" : status === "paid" ? "bg-emerald-100 text-emerald-700" : status === "partial" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800";
  };

  const visible = useMemo(() => {
    const key = normalizePartyName(search);
    return balances
      .filter((balance) => !customerFilter || balance.partyId === customerFilter)
      .filter((balance) => {
        const status = statusOf(balance);
        if (statusFilter === "open") return status === "open" || status === "partial";
        if (statusFilter === "paid") return status === "paid";
        if (statusFilter === "cancelled") return status === "cancelled";
        return true;
      })
      .filter((balance) => !key || [balance.partyName, balance.number, balance.reference, customerById.get(balance.partyId)?.number ?? ""]
        .some((value) => normalizePartyName(value).includes(key)))
      .sort((first, second) => second.entryDate.localeCompare(first.entryDate) || second.number.localeCompare(first.number));
  }, [balances, search, statusFilter, customerFilter, customerById]);

  const totals = useMemo(() => {
    const posted = balances.filter((balance) => balance.status === "posted" && (!customerFilter || balance.partyId === customerFilter));
    const sum = (items: OpeningBalance[], pick: (item: OpeningBalance) => number) => items.reduce((total, item) => total + pick(item), 0);
    const overdue = posted.filter((balance) => balance.remaining > 0.005 && balance.dueDate < today);
    return {
      count: posted.length,
      amount: sum(posted, (item) => item.amount),
      paid: sum(posted, (item) => item.paid),
      remaining: sum(posted, (item) => item.remaining),
      overdue: sum(overdue, (item) => item.remaining),
      overdueCount: overdue.length,
    };
  }, [balances, customerFilter, today]);

  const canManage = Boolean(settings?.canManage) && installed;
  const canReceive = Boolean(settings?.canSettle) && installed;
  const filteredCustomer = customerFilter ? customerById.get(customerFilter) : undefined;
  const importSpec = useMemo(() => partyOpeningImportSpec(kind, t, defaultEntryDate), [kind, t, defaultEntryDate]);

  const exportColumns: ReportColumn[] = [
    { key: "number", label: t("الرقم") },
    { key: "customer", label: t(text.party) },
    { key: "reference", label: t("الفاتورة الأصلية") },
    { key: "invoiceDate", label: t("تاريخ الفاتورة") },
    { key: "dueDate", label: t("تاريخ الاستحقاق") },
    { key: "entryDate", label: t("تاريخ القيد") },
    { key: "amount", label: t("المبلغ"), money: true },
    { key: "paid", label: t(text.paid), money: true },
    { key: "remaining", label: t("المتبقي"), money: true },
    { key: "status", label: t("الحالة") },
  ];
  const exportRows: Record<string, ReportCell>[] = visible.map((balance) => ({
    number: balance.number,
    customer: `${customerById.get(balance.partyId)?.number ?? ""} ${balance.partyName}`.trim(),
    reference: balance.reference || "—",
    invoiceDate: balance.invoiceDate,
    dueDate: balance.dueDate,
    entryDate: balance.entryDate,
    amount: money(balance.amount),
    paid: money(balance.paid),
    remaining: money(balance.remaining),
    status: t(statusLabel(balance)),
  }));
  const exportOptions = {
    title: t(text.title),
    subtitle: `${filteredCustomer ? `${filteredCustomer.number} — ${filteredCustomer.name} — ` : ""}${t("حتى تاريخ")} \u200E${today}`,
    columns: exportColumns,
    rows: exportRows,
    summary: [
      { label: t("إجمالي الأرصدة"), value: money(totals.amount) },
      { label: t(text.paid), value: money(totals.paid) },
      { label: t("المتبقي"), value: money(totals.remaining) },
    ],
    fileName: t(text.title),
    landscape: true,
    brand: COMPANY_REPORT_BRAND,
  };

  const done = (message: string) => {
    setNotice(message);
    setAdding(false);
    setReceiving(null);
    setCancelling(null);
    setCancellingReceipt(null);
    void load();
  };

  return (
    <Layout
      subMenu={{
        title: t("العملاء والموردين"),
        items: [
          { label: t("العملاء"), href: "/crm/customers" },
          { label: t("أرصدة العملاء الافتتاحية"), href: "/crm/opening-balances" },
          { label: t("الموردين"), href: "/crm/vendors" },
          { label: t("أرصدة الموردين الافتتاحية"), href: "/crm/vendor-opening-balances" },
          { label: t("التقارير"), href: "/crm/reports" },
        ],
      }}
    >
      <div className="space-y-5" dir={direction} data-testid={`${kind}-opening-page`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="text-2xl font-semibold text-foreground">{t(text.title)}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {t(text.description)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50" title={t("تحديث")}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{t("تحديث")}
            </button>
            <ExportButtons onExcel={() => exportReportExcel(exportOptions)} onPdf={() => { printReport(exportOptions); }} disabled={loading || visible.length === 0} bold />
            {canManage && (
              <span data-readonly-exempt>
                <DataImportButton spec={importSpec} onDone={() => void load()}
                  settings={(
                    <label className="block max-w-xs space-y-1 text-start">
                      <span className="block text-xs font-semibold text-slate-600">{t("تاريخ القيد للصفوف بلا تاريخ قيد")}</span>
                      <input type="date" value={defaultEntryDate} max={today} onChange={(event) => { if (isDay(event.target.value)) rememberEntryDate(event.target.value); }} className={inputClass} data-testid="opening-import-entry-date" />
                    </label>
                  )} />
              </span>
            )}
            {canManage && (
              <button type="button" data-readonly-exempt onClick={() => { setNotice(""); setAdding(true); }} data-testid="opening-add"
                className="inline-flex items-center gap-2 rounded-lg bg-success px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-success/90">
                <Plus className="h-4 w-4" />{t("إضافة رصيد افتتاحي")}
              </button>
            )}
          </div>
        </div>

        {!loading && !installed && !loadError && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t(text.notInstalled)}</span>
          </div>
        )}
        {loadError && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{loadError}</span>
          </div>
        )}
        {notice && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status" data-testid="opening-notice">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} className="rounded p-0.5 hover:bg-white" aria-label={t("إغلاق")}><X className="h-4 w-4" /></button>
          </div>
        )}

        {installed && settings && (
          <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-6 text-sky-900" data-testid="opening-accounts-info">
            <Info className="mt-1 h-4 w-4 shrink-0" />
            <div>
              <p>
                <span className="font-semibold">{t("قيد الرصيد")}:</span> {t("مدين")} <bdi>{accountLabel(kind === "customer" ? settings.partyAccount : settings.counter)}</bdi> / {t("دائن")} <bdi>{accountLabel(kind === "customer" ? settings.counter : settings.partyAccount)}</bdi>
                <span className="mx-2 text-sky-300">|</span>
                {kind === "customer"
                  ? <><span className="font-semibold">{t("سند القبض")}:</span> {t("مدين الخزينة أو البنك")} / {t("دائن")} <bdi>{accountLabel(settings.partyAccount)}</bdi></>
                  : <><span className="font-semibold">{t("سند الصرف")}:</span> {t("مدين")} <bdi>{accountLabel(settings.partyAccount)}</bdi> / {t("دائن الخزينة أو البنك")}</>}
              </p>
              {!settings.canManage && <p className="text-sky-800">{t("الإدخال والاستيراد والإلغاء لمن يملك صلاحية إدارة المحاسبة.")}</p>}
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: "عدد الأرصدة", value: formatNumber(totals.count) },
            { label: "إجمالي الأرصدة", value: money(totals.amount) },
            { label: text.paid, value: money(totals.paid) },
            { label: "المتبقي", value: money(totals.remaining) },
            { label: "منه متأخر عن الاستحقاق", value: `${money(totals.overdue)} (${formatNumber(totals.overdueCount)})` },
          ].map((card) => (
            <div key={card.label} className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{t(card.label)}</p>
              <p className="mt-2 text-sm font-semibold text-foreground" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>{card.value}</p>
            </div>
          ))}
        </div>

        <div className="erp-card">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t(text.search)}
                className="w-full rounded-lg border border-border bg-background px-9 py-2 text-sm" data-testid="opening-search" />
            </div>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm" data-testid="opening-status-filter">
              <option value="all">{t("كل الحالات")}</option>
              <option value="open">{t("غير محصّل بالكامل")}</option>
              <option value="paid">{t("محصّل بالكامل")}</option>
              <option value="cancelled">{t("ملغى")}</option>
            </select>
            {customerFilter && (
              <span className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs text-indigo-800">
                {t(text.party)}: <bdi className="font-semibold">{filteredCustomer?.name ?? customerFilter}</bdi>
                <button type="button" onClick={() => { searchParams.delete(filterParam); setSearchParams(searchParams, { replace: true }); }} className="rounded-full p-0.5 hover:bg-white" title={t(text.allParties)} aria-label={t(text.allParties)}><X className="h-3 w-3" /></button>
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm" data-testid="opening-table">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  {["الرقم", text.party, "الفاتورة الأصلية", "تاريخ الفاتورة", "تاريخ الاستحقاق", "تاريخ القيد", "المبلغ", text.paid, "المتبقي", "الحالة", "الإجراءات"].map((label) => (
                    <th key={label} className="px-3 py-2 text-start font-semibold">{t(label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={11} className="px-3 py-10 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                ) : visible.length === 0 ? (
                  <tr><td colSpan={11} className="px-3 py-10 text-center text-sm text-muted-foreground">{t(balances.length ? "لا توجد أرصدة مطابقة" : "لا توجد أرصدة افتتاحية بعد")}</td></tr>
                ) : visible.map((balance) => {
                  const overdue = balance.status === "posted" && balance.remaining > 0.005 && balance.dueDate < today;
                  return (
                    <tr key={balance.id} className="border-b border-border/60 hover:bg-muted/20" data-testid="opening-row">
                      <td className="px-3 py-2 font-mono text-xs" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>{balance.number}</td>
                      <td className="px-3 py-2">
                        <bdi className="font-medium text-foreground">{balance.partyName}</bdi>
                        <span className="block text-[11px] text-muted-foreground" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>{customerById.get(balance.partyId)?.number ?? ""}</span>
                      </td>
                      <td className="px-3 py-2"><bdi>{balance.reference || "—"}</bdi></td>
                      <td className="px-3 py-2 whitespace-nowrap">{balance.invoiceDate}</td>
                      <td className={`px-3 py-2 whitespace-nowrap ${overdue ? "font-semibold text-red-600" : ""}`}>{balance.dueDate}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{balance.entryDate}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{money(balance.amount)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{money(balance.paid)}</td>
                      <td className="px-3 py-2 whitespace-nowrap font-semibold">{money(balance.remaining)}</td>
                      <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(balance)}`}>{t(statusLabel(balance))}</span></td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1" data-readonly-exempt>
                          {canReceive && balance.status === "posted" && balance.remaining > 0.005 && (
                            <button type="button" onClick={() => { setNotice(""); setReceiving(balance); }} data-testid="opening-receive"
                              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                              <HandCoins className="h-3.5 w-3.5" />{t(text.settle)}
                            </button>
                          )}
                          <button type="button" onClick={() => setViewing(balance)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800" title={t("التفاصيل والسندات")} aria-label={t("التفاصيل والسندات")} data-testid="opening-view">
                            <Eye className="h-4 w-4" />
                          </button>
                          {canManage && balance.status === "posted" && balance.paid <= 0.005 && (
                            <button type="button" onClick={() => { setNotice(""); setCancelling(balance); }} className="rounded p-1.5 text-red-500 hover:bg-red-50 hover:text-red-700" title={t("إلغاء الرصيد")} aria-label={t("إلغاء الرصيد")} data-testid="opening-cancel">
                              <Ban className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {adding && (
        <div data-readonly-exempt>
          <AddOpeningDialog kind={kind} text={text} customers={customers} defaultEntryDate={defaultEntryDate} initialCustomerId={customerFilter}
            onEntryDate={rememberEntryDate} onClose={() => setAdding(false)} onSaved={done} />
        </div>
      )}
      {receiving && (
        <div data-readonly-exempt>
          <ReceiveDialog kind={kind} text={text} balance={receiving} onClose={() => setReceiving(null)} onSaved={done} />
        </div>
      )}
      {cancelling && (
        <div data-readonly-exempt>
          <CancelDialog title={`${t("إلغاء الرصيد الافتتاحي")} ${cancelling.number}`}
            subtitle={t(text.cancelBalanceNote)}
            minDate={cancelling.entryDate}
            run={async (reason, date) => {
              const failure = await cancelOpening(kind, cancelling.id, reason, date);
              return failure ? t(openingErrorText(failure)) : null;
            }}
            onClose={() => setCancelling(null)}
            onSaved={() => done(`${t("تم إلغاء الرصيد الافتتاحي")} ${cancelling.number}`)} />
        </div>
      )}
      {cancellingReceipt && (
        <div data-readonly-exempt>
          <CancelDialog title={`${t(text.cancelSettlement)} ${cancellingReceipt.number}`}
            subtitle={t(text.cancelSettlementNote)}
            minDate={cancellingReceipt.date}
            run={async (reason, date) => {
              const failure = await cancelSettlement(kind, cancellingReceipt.id, reason, date);
              return failure ? t(openingErrorText(failure)) : null;
            }}
            onClose={() => setCancellingReceipt(null)}
            onSaved={() => { setViewing(null); done(`${t(text.settlementCancelled)} ${cancellingReceipt.number}`); }} />
        </div>
      )}
      {viewing && !cancellingReceipt && (
        <div data-readonly-exempt>
          <DetailsDialog kind={kind} text={text} balance={balances.find((item) => item.id === viewing.id) ?? viewing} receipts={receipts.filter((receipt) => receipt.balanceId === viewing.id)}
            customerNumber={customerById.get(viewing.partyId)?.number ?? ""} canManage={canManage}
            onCancelReceipt={(receipt) => { setNotice(""); setCancellingReceipt(receipt); }} onClose={() => setViewing(null)} money={money} />
        </div>
      )}
    </Layout>
  );
}

/* ───────────────────────────── إضافة رصيد ───────────────────────────── */

function AddOpeningDialog({ kind, text, customers, defaultEntryDate, initialCustomerId, onEntryDate, onClose, onSaved }: {
  kind: PartyKind;
  text: KindText;
  customers: Customer[];
  defaultEntryDate: string;
  initialCustomerId: string;
  onEntryDate: (value: string) => void;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t } = useI18n();
  const today = riyadhDateString();
  const [customerId, setCustomerId] = useState(customers.some((customer) => customer.id === initialCustomerId) ? initialCustomerId : "");
  const [reference, setReference] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [entryDate, setEntryDate] = useState(defaultEntryDate);
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // معرّف الطلب ثابت للنافذة: إعادة الحفظ بعد انقطاع لا تنشئ قيدًا ثانيًا
  const requestIdRef = useRef(crypto.randomUUID());
  const inFlight = useRef(false);

  const save = async () => {
    setError("");
    if (!customerId) { setError(t(text.choose)); return; }
    if (!isDay(invoiceDate)) { setError(t("تاريخ الفاتورة مطلوب")); return; }
    if (!isDay(dueDate)) { setError(t("تاريخ الاستحقاق مطلوب")); return; }
    if (!isDay(entryDate)) { setError(t("اختر تاريخ القيد")); return; }
    if (entryDate > today) { setError(t("تاريخ القيد لا يكون في المستقبل")); return; }
    if (invoiceDate > entryDate) { setError(t("تاريخ الفاتورة الأصلية لا يكون بعد تاريخ القيد")); return; }
    if (dueDate < invoiceDate) { setError(t("تاريخ الاستحقاق لا يكون قبل تاريخ الفاتورة")); return; }
    if (!isAmount(amount)) { setError(t("المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await createOpening(kind, {
        requestId: requestIdRef.current, partyId: customerId, reference, invoiceDate, dueDate, entryDate, amount: Number(amount), notes,
      });
      onEntryDate(entryDate);
      onSaved(`${t("تم تسجيل الرصيد الافتتاحي")} ${result.number}`);
    } catch (saveError) {
      setError(t(openingErrorText(saveError instanceof Error ? saveError.message : String(saveError))));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <TreasuryModal title={t(text.addTitle)} subtitle={t(text.addSubtitle)}
      onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("حفظ وترحيل القيد")} />}>
      <ErrorBox message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label={t(text.party)} required><CustomerPicker customers={customers} value={customerId} onChange={setCustomerId} text={text} /></Field></div>
        <Field label={t("رقم الفاتورة الأصلية")} hint={t("من النظام السابق؛ لا يتكرر للعميل نفسه")}>
          <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={60} className={inputClass} data-testid="opening-reference" />
        </Field>
        <Field label={t("المبلغ المستحق")} required hint={t(text.amountHint)}>
          <input value={amount} onChange={(event) => setAmount(normalizeAmountInput(event.target.value))} inputMode="decimal" dir="ltr" className={inputClass} data-testid="opening-amount" />
        </Field>
        <Field label={t("تاريخ الفاتورة")} required>
          <input type="date" value={invoiceDate} max={entryDate || today} onChange={(event) => setInvoiceDate(event.target.value)} className={inputClass} data-testid="opening-invoice-date" />
        </Field>
        <Field label={t("تاريخ الاستحقاق")} required hint={t("منه تُحسب أعمار الديون")}>
          <input type="date" value={dueDate} min={invoiceDate || undefined} onChange={(event) => setDueDate(event.target.value)} className={inputClass} data-testid="opening-due-date" />
        </Field>
        <Field label={t("تاريخ القيد")} required hint={t("تاريخ ترحيل الرصيد في الدفاتر (في فترة مفتوحة)؛ يُحفظ للإدخال التالي")}>
          <input type="date" value={entryDate} max={today} onChange={(event) => setEntryDate(event.target.value)} className={inputClass} data-testid="opening-entry-date" />
        </Field>
        <Field label={t("ملاحظات")}>
          <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={300} className={inputClass} />
        </Field>
      </div>
    </TreasuryModal>
  );
}

/* ───────────────────────────── سند قبض ───────────────────────────── */

function ReceiveDialog({ kind, text, balance, onClose, onSaved }: { kind: PartyKind; text: KindText; balance: OpeningBalance; onClose: () => void; onSaved: (message: string) => void }) {
  const { t, formatNumber, locale } = useI18n();
  const today = riyadhDateString();
  const [amount, setAmount] = useState(balance.remaining.toFixed(2));
  const [method, setMethod] = useState<string>("نقدي");
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [accounts, setAccounts] = useState<UsableTreasury[] | null>(null);
  const [accountsError, setAccountsError] = useState("");
  const [depositCode, setDepositCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestIdRef = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  // القبض من العميل: الشيك إلى «شيكات تحت التحصيل» بلا اختيار حساب. الصرف للمورد: النقد من خزينة، وغيره (والشيك) من بنك
  const accountKind = method === "نقدي" ? "cash" : method === "شيك" && kind === "customer" ? null : "bank";
  const options = (accounts ?? []).filter((account) => account.kind === accountKind);
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  useEffect(() => {
    let active = true;
    void listMyTreasuryAccounts({ strict: true })
      .then((list) => { if (active) setAccounts(list ?? []); })
      .catch((loadError) => { if (active) setAccountsError(t(openingErrorText(loadError instanceof Error ? loadError.message : String(loadError)))); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!accounts || !accountKind) return;
    if (options.some((account) => account.code === depositCode)) return;
    const legacy = accountKind === "cash" ? "1111" : "1113";
    setDepositCode(options.find((account) => account.code === legacy)?.code ?? options[0]?.code ?? "");
  }, [method, accounts]);

  const save = async () => {
    setError("");
    if (!isAmount(amount)) { setError(t("المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر")); return; }
    if (Number(amount) > balance.remaining + 0.0001) { setError(t("المبلغ أكبر من المتبقي على الرصيد")); return; }
    if (!isDay(date) || date > today) { setError(t(text.settleFuture)); return; }
    if (date < balance.entryDate) { setError(t(text.settleBefore)); return; }
    if (accountKind && !depositCode) { setError(t(text.chooseAccount)); return; }
    if (kind === "vendor" && method === "شيك" && !reference.trim()) { setError(t("اكتب رقم الشيك في المرجع")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await settleOpening(kind, {
        balanceId: balance.id, amount: Number(amount), method, accountCode: accountKind ? depositCode : null,
        date, reference, notes, requestId: requestIdRef.current,
      });
      onSaved(`${t(text.settled)} ${result.number}`);
    } catch (saveError) {
      setError(t(openingErrorText(saveError instanceof Error ? saveError.message : String(saveError))));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <TreasuryModal title={`${t(text.settleTitle)} ${balance.number}`} subtitle={t(text.settleSubtitle)} onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t(text.settleSave)} disabled={!accounts && !accountsError} />}>
      <ErrorBox message={error || accountsError} />
      <div className="mb-4 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
        <div><span className="block text-slate-500">{t(text.party)}</span><bdi className="font-semibold text-slate-800">{balance.partyName}</bdi></div>
        <div><span className="block text-slate-500">{t("الفاتورة الأصلية")}</span><bdi className="font-semibold text-slate-800">{balance.reference || "—"}</bdi></div>
        <div><span className="block text-slate-500">{t("تاريخ الاستحقاق")}</span><span className="font-semibold text-slate-800">{balance.dueDate}</span></div>
        <div><span className="block text-slate-500">{t("المتبقي")}</span><span className="font-semibold text-slate-800" data-testid="receive-remaining">{money(balance.remaining)}</span></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("المبلغ")} required>
          <input value={amount} onChange={(event) => setAmount(normalizeAmountInput(event.target.value))} inputMode="decimal" dir="ltr" className={inputClass} data-testid="receive-amount" />
        </Field>
        <Field label={t("طريقة الدفع")} required>
          <select value={method} onChange={(event) => setMethod(event.target.value)} className={inputClass} data-testid="receive-method">
            {PAYMENT_METHODS[kind].map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
        </Field>
        <Field label={t(text.account)} required={Boolean(accountKind)} hint={accountKind ? (kind === "vendor" && method === "شيك" ? t("الشيك يُسجَّل بتاريخ صرفه من البنك") : undefined) : t("الشيك يُودع في «شيكات تحت التحصيل» (1112)")}>
          {accountKind ? (
            <select value={depositCode} onChange={(event) => setDepositCode(event.target.value)} disabled={!accounts} className={inputClass} data-testid="receive-deposit">
              {!accounts ? <option value="">{t("جارٍ التحميل...")}</option> : options.length === 0 ? <option value="">{t(accountKind === "cash" ? "لا توجد خزينة متاحة لك" : "لا يوجد حساب بنكي متاح لك")}</option> : null}
              {options.map((account) => (
                <option key={account.code} value={account.code}>{account.code} — {locale === "en" && account.nameEn ? account.nameEn : account.name}</option>
              ))}
            </select>
          ) : <input value="1112" disabled className={inputClass} dir="ltr" />}
        </Field>
        <Field label={t(text.settlementDate)} required>
          <input type="date" value={date} min={balance.entryDate} max={today} onChange={(event) => setDate(event.target.value)} className={inputClass} data-testid="receive-date" />
        </Field>
        <Field label={t("المرجع")} required={kind === "vendor" && method === "شيك"} hint={t(kind === "vendor" && method === "شيك" ? "رقم الشيك" : "رقم الحوالة أو الشيك أو الإيصال")}>
          <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={100} className={inputClass} data-testid="receive-reference" />
        </Field>
        <Field label={t("ملاحظات")}>
          <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={300} className={inputClass} />
        </Field>
      </div>
    </TreasuryModal>
  );
}

/* ───────────────────────────── إلغاء ───────────────────────────── */

function CancelDialog({ title, subtitle, minDate, run, onClose, onSaved }: {
  title: string;
  subtitle: string;
  minDate: string;
  run: (reason: string, date: string) => Promise<string | null>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const today = riyadhDateString();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const save = async () => {
    setError("");
    if (!reason.trim()) { setError(t("اكتب سبب الإلغاء")); return; }
    if (!isDay(date) || date > today || date < minDate) { setError(t("تاريخ الإلغاء لا يكون قبل تاريخ المستند ولا في المستقبل")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const failure = await run(reason.trim(), date);
    inFlight.current = false;
    setBusy(false);
    if (failure) { setError(failure); return; }
    onSaved();
  };
  return (
    <TreasuryModal title={title} subtitle={subtitle} onClose={onClose}
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("تأكيد الإلغاء")} danger />}>
      <ErrorBox message={error} />
      <div className="grid gap-4">
        <Field label={t("سبب الإلغاء")} required><textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} rows={3} className={inputClass} data-testid="cancel-reason" /></Field>
        <Field label={t("تاريخ الإلغاء")} required><input type="date" value={date} min={minDate} max={today} onChange={(event) => setDate(event.target.value)} className={inputClass} /></Field>
      </div>
    </TreasuryModal>
  );
}

/* ───────────────────────────── التفاصيل والسندات ───────────────────────────── */

function DetailsDialog({ kind, text, balance, receipts, customerNumber, canManage, onCancelReceipt, onClose, money }: {
  kind: PartyKind;
  text: KindText;
  balance: OpeningBalance;
  receipts: OpeningReceipt[];
  customerNumber: string;
  canManage: boolean;
  onCancelReceipt: (receipt: OpeningReceipt) => void;
  onClose: () => void;
  money: (value: number) => string;
}) {
  const { t } = useI18n();
  const item = (label: string, value: ReactNode) => (
    <div><span className="block text-[11px] text-slate-500">{t(label)}</span><span className="text-sm font-semibold text-slate-800">{value}</span></div>
  );
  return (
    <TreasuryModal title={`${t("الرصيد الافتتاحي")} ${balance.number}`} subtitle={balance.partyName} onClose={onClose} size="lg"
      footer={(
        <>
          <Link to={`/crm/reports?view=${text.statementView}&${text.statementParam}=${encodeURIComponent(balance.partyId)}`} className="me-auto text-sm font-semibold text-indigo-700 hover:underline" data-kind={kind}>{t(text.statement)}</Link>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">{t("إغلاق")}</button>
        </>
      )}>
      <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
        {item(text.party, <><bdi>{balance.partyName}</bdi> <span className="text-xs font-normal text-slate-500" dir="ltr">{customerNumber}</span></>)}
        {item("الفاتورة الأصلية", <bdi>{balance.reference || "—"}</bdi>)}
        {item("تاريخ الفاتورة", balance.invoiceDate)}
        {item("تاريخ الاستحقاق", balance.dueDate)}
        {item("تاريخ القيد", balance.entryDate)}
        {item("المبلغ", money(balance.amount))}
        {item(text.paid, money(balance.paid))}
        {item("المتبقي", money(balance.remaining))}
        {balance.status === "cancelled" ? item("ملغى", <><span dir="ltr">{balance.cancelDate}</span> — <bdi>{balance.cancelReason}</bdi></>) : null}
        {balance.notes ? <div className="sm:col-span-3">{item("ملاحظات", <bdi>{balance.notes}</bdi>)}</div> : null}
      </div>
      <h3 className="mb-2 mt-4 text-sm font-bold text-slate-800">{t(text.settlements)}</h3>
      {receipts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">{t(text.noSettlements)}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-xs" data-testid="opening-receipts-table">
            <thead className="bg-slate-50 text-slate-500">
              <tr>{["الرقم", "التاريخ", "طريقة الدفع", text.account, "المرجع", "المبلغ", "الحالة", ""].map((label, index) => <th key={index} className="px-2 py-2 text-start font-semibold">{label ? t(label) : ""}</th>)}</tr>
            </thead>
            <tbody>
              {receipts.map((receipt) => (
                <tr key={receipt.id} className="border-t border-slate-100">
                  <td className="px-2 py-2 font-mono" dir="ltr">{receipt.number}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{receipt.date}</td>
                  <td className="px-2 py-2">{t(receipt.method)}</td>
                  <td className="px-2 py-2"><span dir="ltr">{receipt.accountCode}</span> <bdi>{receipt.accountName}</bdi></td>
                  <td className="px-2 py-2"><bdi>{receipt.reference || "—"}</bdi></td>
                  <td className="px-2 py-2 whitespace-nowrap font-semibold">{money(receipt.amount)}</td>
                  <td className="px-2 py-2">
                    {receipt.status === "cancelled"
                      ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-500" title={receipt.cancelReason}>{t("ملغى")} <span dir="ltr">{receipt.cancelDate}</span></span>
                      : <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-700">{t("مرحّل")}</span>}
                  </td>
                  <td className="px-2 py-2">
                    {canManage && receipt.status === "posted" && (
                      <button type="button" onClick={() => onCancelReceipt(receipt)} className="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50" data-testid="receipt-cancel">{t("إلغاء السند")}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TreasuryModal>
  );
}

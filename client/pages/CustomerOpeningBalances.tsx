/**
 * AR-01 — أرصدة العملاء الافتتاحية: مديونية كل عميل من النظام السابق مربوطة باسمه وبالفاتورة الأصلية وتاريخ استحقاقها.
 * الإدخال (يدويًا أو من إكسل) قيد: مدين الذمم (112) / دائن تسوية الأرصدة الافتتاحية (323)، بلا مبيعات ولا ضريبة،
 * والتحصيل سند قبض من هذه الشاشة: مدين الخزينة أو البنك / دائن الذمم. يظهر كل ذلك في كشف حساب العميل وأعمار الديون.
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
  PAYMENT_METHODS, createCustomerOpening, loadCustomerOpening, loadOpeningSettings, openingErrorText,
  type OpeningBalance, type OpeningReceipt, type OpeningSettings,
} from "@/lib/customerOpening";
import { customerOpeningImportSpec } from "@/lib/imports/customerOpening";

type Customer = { id: string; number: string; name: string; status: string };
type StatusFilter = "all" | "open" | "paid" | "cancelled";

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
function CustomerPicker({ customers, value, onChange }: { customers: Customer[]; value: string; onChange: (id: string) => void }) {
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
        <button type="button" onClick={() => { onChange(""); setQuery(""); }} className="rounded p-1 text-slate-500 hover:bg-white" title={t("تغيير العميل")} aria-label={t("تغيير العميل")}><X className="h-4 w-4" /></button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("ابحث باسم العميل أو رقمه")} className={`${inputClass} ps-9`} data-testid="opening-customer-search" autoFocus />
      </div>
      {query.trim() && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white text-sm shadow-sm">
          {matches.length === 0 ? <li className="px-3 py-2 text-xs text-slate-500">{t("لا يوجد عميل مطابق")}</li> : matches.map((customer) => (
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

export default function CustomerOpeningBalances() {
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
  const customerFilter = searchParams.get("customer") ?? "";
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
      const [config, opening, customerRows] = await Promise.all([
        loadOpeningSettings(),
        loadCustomerOpening(),
        selectAllRows((from, to) => supabase.from("customers").select("id, customer_number, name, status").order("customer_number").order("id").range(from, to)),
      ]);
      if (current !== requestId.current) return;
      setSettings(config);
      setInstalled(Boolean(config) && opening.installed);
      setBalances(opening.balances);
      setReceipts(opening.receipts);
      setCustomers((customerRows.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ""), number: String(row.customer_number ?? ""), name: String(row.name ?? ""), status: String(row.status ?? ""),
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
      .filter((balance) => !customerFilter || balance.customerId === customerFilter)
      .filter((balance) => {
        const status = statusOf(balance);
        if (statusFilter === "open") return status === "open" || status === "partial";
        if (statusFilter === "paid") return status === "paid";
        if (statusFilter === "cancelled") return status === "cancelled";
        return true;
      })
      .filter((balance) => !key || [balance.customerName, balance.number, balance.reference, customerById.get(balance.customerId)?.number ?? ""]
        .some((value) => normalizePartyName(value).includes(key)))
      .sort((first, second) => second.entryDate.localeCompare(first.entryDate) || second.number.localeCompare(first.number));
  }, [balances, search, statusFilter, customerFilter, customerById]);

  const totals = useMemo(() => {
    const posted = balances.filter((balance) => balance.status === "posted" && (!customerFilter || balance.customerId === customerFilter));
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
  const canReceive = Boolean(settings?.canReceive) && installed;
  const filteredCustomer = customerFilter ? customerById.get(customerFilter) : undefined;
  const importSpec = useMemo(() => customerOpeningImportSpec(t, defaultEntryDate), [t, defaultEntryDate]);

  const exportColumns: ReportColumn[] = [
    { key: "number", label: t("الرقم") },
    { key: "customer", label: t("العميل") },
    { key: "reference", label: t("الفاتورة الأصلية") },
    { key: "invoiceDate", label: t("تاريخ الفاتورة") },
    { key: "dueDate", label: t("تاريخ الاستحقاق") },
    { key: "entryDate", label: t("تاريخ القيد") },
    { key: "amount", label: t("المبلغ"), money: true },
    { key: "paid", label: t("المحصّل"), money: true },
    { key: "remaining", label: t("المتبقي"), money: true },
    { key: "status", label: t("الحالة") },
  ];
  const exportRows: Record<string, ReportCell>[] = visible.map((balance) => ({
    number: balance.number,
    customer: `${customerById.get(balance.customerId)?.number ?? ""} ${balance.customerName}`.trim(),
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
    title: t("أرصدة العملاء الافتتاحية"),
    subtitle: `${filteredCustomer ? `${filteredCustomer.number} — ${filteredCustomer.name} — ` : ""}${t("حتى تاريخ")} \u200E${today}`,
    columns: exportColumns,
    rows: exportRows,
    summary: [
      { label: t("إجمالي الأرصدة"), value: money(totals.amount) },
      { label: t("المحصّل"), value: money(totals.paid) },
      { label: t("المتبقي"), value: money(totals.remaining) },
    ],
    fileName: t("أرصدة العملاء الافتتاحية"),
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
          { label: t("التقارير"), href: "/crm/reports" },
        ],
      }}
    >
      <div className="space-y-5" dir={direction} data-testid="customer-opening-page">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="text-2xl font-semibold text-foreground">{t("أرصدة العملاء الافتتاحية")}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {t("مديونيات العملاء من النظام السابق، كل فاتورة غير مسددة برقمها وتاريخ استحقاقها. تظهر في كشف حساب العميل وأعمار الديون، بلا مبيعات ولا ضريبة قيمة مضافة جديدة.")}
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
            <span>{t("أرصدة العملاء الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AR-01")}</span>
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
                <span className="font-semibold">{t("قيد الرصيد")}:</span> {t("مدين")} <bdi>{accountLabel(settings.receivable)}</bdi> / {t("دائن")} <bdi>{accountLabel(settings.counter)}</bdi>
                <span className="mx-2 text-sky-300">|</span>
                <span className="font-semibold">{t("سند القبض")}:</span> {t("مدين الخزينة أو البنك")} / {t("دائن")} <bdi>{accountLabel(settings.receivable)}</bdi>
              </p>
              {!settings.canManage && <p className="text-sky-800">{t("الإدخال والاستيراد والإلغاء لمن يملك صلاحية إدارة المحاسبة.")}</p>}
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: "عدد الأرصدة", value: formatNumber(totals.count) },
            { label: "إجمالي الأرصدة", value: money(totals.amount) },
            { label: "المحصّل", value: money(totals.paid) },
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
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("ابحث بالعميل أو رقم الرصيد أو الفاتورة الأصلية")}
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
                {t("العميل")}: <bdi className="font-semibold">{filteredCustomer?.name ?? customerFilter}</bdi>
                <button type="button" onClick={() => { searchParams.delete("customer"); setSearchParams(searchParams, { replace: true }); }} className="rounded-full p-0.5 hover:bg-white" title={t("عرض كل العملاء")} aria-label={t("عرض كل العملاء")}><X className="h-3 w-3" /></button>
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm" data-testid="opening-table">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  {["الرقم", "العميل", "الفاتورة الأصلية", "تاريخ الفاتورة", "تاريخ الاستحقاق", "تاريخ القيد", "المبلغ", "المحصّل", "المتبقي", "الحالة", "الإجراءات"].map((label) => (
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
                        <bdi className="font-medium text-foreground">{balance.customerName}</bdi>
                        <span className="block text-[11px] text-muted-foreground" dir="ltr" style={{ textAlign: direction === "rtl" ? "right" : "left" }}>{customerById.get(balance.customerId)?.number ?? ""}</span>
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
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                              <HandCoins className="h-3.5 w-3.5" />{t("تحصيل")}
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
          <AddOpeningDialog customers={customers} defaultEntryDate={defaultEntryDate} initialCustomerId={customerFilter}
            onEntryDate={rememberEntryDate} onClose={() => setAdding(false)} onSaved={done} />
        </div>
      )}
      {receiving && (
        <div data-readonly-exempt>
          <ReceiveDialog balance={receiving} onClose={() => setReceiving(null)} onSaved={done} />
        </div>
      )}
      {cancelling && (
        <div data-readonly-exempt>
          <CancelDialog title={`${t("إلغاء الرصيد الافتتاحي")} ${cancelling.number}`}
            subtitle={t("يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين تسوية الأرصدة الافتتاحية / دائن الذمم)، ويبقى الرصيد في السجل ملغى")}
            minDate={cancelling.entryDate}
            run={async (reason, date) => {
              const { error } = await supabase.rpc("customer_opening_cancel", { p_id: cancelling.id, p_reason: reason, p_date: date });
              return error ? t(openingErrorText(error.message)) : null;
            }}
            onClose={() => setCancelling(null)}
            onSaved={() => done(`${t("تم إلغاء الرصيد الافتتاحي")} ${cancelling.number}`)} />
        </div>
      )}
      {cancellingReceipt && (
        <div data-readonly-exempt>
          <CancelDialog title={`${t("إلغاء سند القبض")} ${cancellingReceipt.number}`}
            subtitle={t("يُرحَّل قيد عكسي بتاريخ الإلغاء (مدين الذمم / دائن الخزينة أو البنك)، ويعود المبلغ متبقيًا على الرصيد")}
            minDate={cancellingReceipt.date}
            run={async (reason, date) => {
              const { error } = await supabase.rpc("customer_opening_receipt_cancel", { p_receipt_id: cancellingReceipt.id, p_reason: reason, p_date: date });
              return error ? t(openingErrorText(error.message)) : null;
            }}
            onClose={() => setCancellingReceipt(null)}
            onSaved={() => { setViewing(null); done(`${t("تم إلغاء سند القبض")} ${cancellingReceipt.number}`); }} />
        </div>
      )}
      {viewing && !cancellingReceipt && (
        <div data-readonly-exempt>
          <DetailsDialog balance={balances.find((item) => item.id === viewing.id) ?? viewing} receipts={receipts.filter((receipt) => receipt.balanceId === viewing.id)}
            customerNumber={customerById.get(viewing.customerId)?.number ?? ""} canManage={canManage}
            onCancelReceipt={(receipt) => { setNotice(""); setCancellingReceipt(receipt); }} onClose={() => setViewing(null)} money={money} />
        </div>
      )}
    </Layout>
  );
}

/* ───────────────────────────── إضافة رصيد ───────────────────────────── */

function AddOpeningDialog({ customers, defaultEntryDate, initialCustomerId, onEntryDate, onClose, onSaved }: {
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
    if (!customerId) { setError(t("اختر العميل")); return; }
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
      const result = await createCustomerOpening({
        requestId: requestIdRef.current, customerId, reference, invoiceDate, dueDate, entryDate, amount: Number(amount), notes,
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
    <TreasuryModal title={t("إضافة رصيد افتتاحي لعميل")} subtitle={t("فاتورة غير مسددة من النظام السابق: قيد مدين الذمم / دائن تسوية الأرصدة الافتتاحية، بلا مبيعات ولا ضريبة")}
      onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("حفظ وترحيل القيد")} />}>
      <ErrorBox message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label={t("العميل")} required><CustomerPicker customers={customers} value={customerId} onChange={setCustomerId} /></Field></div>
        <Field label={t("رقم الفاتورة الأصلية")} hint={t("من النظام السابق؛ لا يتكرر للعميل نفسه")}>
          <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={60} className={inputClass} data-testid="opening-reference" />
        </Field>
        <Field label={t("المبلغ المستحق")} required hint={t("المتبقي على الفاتورة شاملًا الضريبة كما في كشف العميل القديم")}>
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

function ReceiveDialog({ balance, onClose, onSaved }: { balance: OpeningBalance; onClose: () => void; onSaved: (message: string) => void }) {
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
  const kind = method === "نقدي" ? "cash" : method === "شيك" ? null : "bank";
  const options = (accounts ?? []).filter((account) => account.kind === kind);
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  useEffect(() => {
    let active = true;
    void listMyTreasuryAccounts({ strict: true })
      .then((list) => { if (active) setAccounts(list ?? []); })
      .catch((loadError) => { if (active) setAccountsError(t(openingErrorText(loadError instanceof Error ? loadError.message : String(loadError)))); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!accounts || !kind) return;
    if (options.some((account) => account.code === depositCode)) return;
    const legacy = kind === "cash" ? "1111" : "1113";
    setDepositCode(options.find((account) => account.code === legacy)?.code ?? options[0]?.code ?? "");
  }, [method, accounts]);

  const save = async () => {
    setError("");
    if (!isAmount(amount)) { setError(t("المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر")); return; }
    if (Number(amount) > balance.remaining + 0.0001) { setError(t("المبلغ أكبر من المتبقي على الرصيد")); return; }
    if (!isDay(date) || date > today) { setError(t("تاريخ القبض لا يكون في المستقبل")); return; }
    if (date < balance.entryDate) { setError(t("تاريخ القبض لا يكون قبل تاريخ قيد الرصيد")); return; }
    if (kind && !depositCode) { setError(t("اختر حساب الإيداع")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const { data, error: saveError } = await supabase.rpc("customer_opening_receive", {
      p_balance_id: balance.id,
      p_amount: Number(amount),
      p_payment_method: method,
      p_deposit_account_code: kind ? depositCode : null,
      p_receipt_date: date,
      p_reference: reference.trim() || null,
      p_notes: notes.trim() || null,
      p_client_request_id: requestIdRef.current,
    });
    inFlight.current = false;
    setBusy(false);
    if (saveError) { setError(t(openingErrorText(saveError.message))); return; }
    onSaved(`${t("تم تسجيل سند القبض")} ${String((data as Record<string, unknown> | null)?.number ?? "")}`);
  };

  return (
    <TreasuryModal title={`${t("تحصيل الرصيد الافتتاحي")} ${balance.number}`} subtitle={t("سند قبض: مدين الخزينة أو البنك / دائن ذمم العملاء")} onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("حفظ سند القبض")} disabled={!accounts && !accountsError} />}>
      <ErrorBox message={error || accountsError} />
      <div className="mb-4 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
        <div><span className="block text-slate-500">{t("العميل")}</span><bdi className="font-semibold text-slate-800">{balance.customerName}</bdi></div>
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
            {PAYMENT_METHODS.map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
        </Field>
        <Field label={t("حساب الإيداع")} required={Boolean(kind)} hint={kind ? undefined : t("الشيك يُودع في «شيكات تحت التحصيل» (1112)")}>
          {kind ? (
            <select value={depositCode} onChange={(event) => setDepositCode(event.target.value)} disabled={!accounts} className={inputClass} data-testid="receive-deposit">
              {!accounts ? <option value="">{t("جارٍ التحميل...")}</option> : options.length === 0 ? <option value="">{t(kind === "cash" ? "لا توجد خزينة متاحة لك" : "لا يوجد حساب بنكي متاح لك")}</option> : null}
              {options.map((account) => (
                <option key={account.code} value={account.code}>{account.code} — {locale === "en" && account.nameEn ? account.nameEn : account.name}</option>
              ))}
            </select>
          ) : <input value="1112" disabled className={inputClass} dir="ltr" />}
        </Field>
        <Field label={t("تاريخ القبض")} required>
          <input type="date" value={date} min={balance.entryDate} max={today} onChange={(event) => setDate(event.target.value)} className={inputClass} data-testid="receive-date" />
        </Field>
        <Field label={t("المرجع")} hint={t("رقم الحوالة أو الشيك أو الإيصال")}>
          <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={100} className={inputClass} />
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

function DetailsDialog({ balance, receipts, customerNumber, canManage, onCancelReceipt, onClose, money }: {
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
    <TreasuryModal title={`${t("الرصيد الافتتاحي")} ${balance.number}`} subtitle={balance.customerName} onClose={onClose} size="lg"
      footer={(
        <>
          <Link to={`/crm/reports?view=customer_statement&customer=${encodeURIComponent(balance.customerId)}`} className="me-auto text-sm font-semibold text-indigo-700 hover:underline">{t("كشف حساب العميل")}</Link>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">{t("إغلاق")}</button>
        </>
      )}>
      <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
        {item("العميل", <><bdi>{balance.customerName}</bdi> <span className="text-xs font-normal text-slate-500" dir="ltr">{customerNumber}</span></>)}
        {item("الفاتورة الأصلية", <bdi>{balance.reference || "—"}</bdi>)}
        {item("تاريخ الفاتورة", balance.invoiceDate)}
        {item("تاريخ الاستحقاق", balance.dueDate)}
        {item("تاريخ القيد", balance.entryDate)}
        {item("المبلغ", money(balance.amount))}
        {item("المحصّل", money(balance.paid))}
        {item("المتبقي", money(balance.remaining))}
        {balance.status === "cancelled" ? item("ملغى", <><span dir="ltr">{balance.cancelDate}</span> — <bdi>{balance.cancelReason}</bdi></>) : null}
        {balance.notes ? <div className="sm:col-span-3">{item("ملاحظات", <bdi>{balance.notes}</bdi>)}</div> : null}
      </div>
      <h3 className="mb-2 mt-4 text-sm font-bold text-slate-800">{t("سندات القبض")}</h3>
      {receipts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">{t("لا توجد سندات قبض على هذا الرصيد")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-xs" data-testid="opening-receipts-table">
            <thead className="bg-slate-50 text-slate-500">
              <tr>{["الرقم", "التاريخ", "طريقة الدفع", "حساب الإيداع", "المرجع", "المبلغ", "الحالة", ""].map((label, index) => <th key={index} className="px-2 py-2 text-start font-semibold">{label ? t(label) : ""}</th>)}</tr>
            </thead>
            <tbody>
              {receipts.map((receipt) => (
                <tr key={receipt.id} className="border-t border-slate-100">
                  <td className="px-2 py-2 font-mono" dir="ltr">{receipt.number}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{receipt.date}</td>
                  <td className="px-2 py-2">{t(receipt.method)}</td>
                  <td className="px-2 py-2"><span dir="ltr">{receipt.depositCode}</span> <bdi>{receipt.depositName}</bdi></td>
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

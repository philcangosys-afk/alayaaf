import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  FileText,
  HandCoins,
  Landmark,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  Wallet,
} from "lucide-react";
import Layout from "@/components/Layout";
import { useI18n } from "@/i18n";
import { supabase } from "@/lib/supabaseClient";
import { canManagePerm } from "@/lib/authSession";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { toast } from "@/hooks/use-toast";
import {
  loadTreasuryData,
  treasuryErrorText,
  type Custody,
  type Treasury,
  type TreasuryData,
  type TreasuryKind,
  type TreasuryTransfer,
} from "@/lib/treasury";
import {
  ConfirmDialog,
  CustodyFormDialog,
  ReverseTransferDialog,
  TransferDialog,
  TreasuryFormDialog,
  type TransferOption,
} from "@/components/treasury/TreasuryDialogs";
import TreasuryStatementDialog from "@/components/treasury/TreasuryStatementDialog";
import { Link } from "react-router-dom";
import { loadPosBoxAccounts, type PosBoxAccount } from "@/lib/pos";

/**
 * TR-01 — الخزائن والبنوك (المحاسبة والمالية)، كصفحة «الخزائن» في نظام الأستاذ:
 * الخزائن النقدية، والحسابات البنكية، وعهد الموظفين، وصناديق نقاط البيع، وسندات التحويل بينها.
 * لكل خزينة حساب فرعي في شجرة الحسابات، ورصيدها وكشف حسابها من القيود المرحّلة.
 */

type Tab = "cash" | "bank" | "custody" | "pos" | "transfers";

type Dialog =
  | { type: "treasury"; kind: TreasuryKind; treasury: Treasury | null }
  | { type: "custody"; custody: Custody | null }
  | { type: "transfer"; from?: string }
  | { type: "reverse"; transfer: TreasuryTransfer }
  | { type: "statement"; code: string; title: string; typeLabel: string }
  | { type: "archive"; kind: "treasury" | "custody"; id: string; name: string; archive: boolean }
  | { type: "delete"; kind: "treasury" | "custody"; id: string; name: string }
  | null;

const TYPE_LABEL: Record<"cash" | "bank" | "custody", string> = {
  cash: "خزينة نقدية",
  bank: "حساب بنكي",
  custody: "عهدة موظف",
};

export default function Treasuries() {
  const { t, direction, formatNumber, locale } = useI18n();
  const { permissions, ready } = useRolePermissions();
  // كما تقبل القاعدة (accounting_access_allowed): إدارة الحسابات أو المحاسبة أو التقارير الضريبية
  const canManage = ["accounting.accounts", "module.accounting", "accounting.tax_reports"].some((key) => canManagePerm(permissions, key));
  const [tab, setTab] = useState<Tab>("cash");
  const [data, setData] = useState<TreasuryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  // POS-01: صناديق أجهزة نقاط البيع (حساباتها في الخزائن النقدية وتُعرض في تبويبها)
  const [posBoxes, setPosBoxes] = useState<PosBoxAccount[]>([]);
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [treasuryData, boxes] = await Promise.all([loadTreasuryData(), loadPosBoxAccounts()]);
      setData(treasuryData);
      // نقاط البيع غير مطبّقة أو بلا صلاحية: لا صناديق
      setPosBoxes(boxes.data ?? []);
    } catch (caught) {
      setError(t(treasuryErrorText(caught instanceof Error ? caught.message : String(caught))));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const balance = (code: string) => data?.balances[code] ?? 0;
  const displayName = (item: { name: string; nameEn: string }) => (locale === "en" && item.nameEn ? item.nameEn : item.name);
  const listSeparator = locale === "en" ? ", " : "، ";
  const quoted = (value: string) => (locale === "en" ? `“${value}”` : `«${value}»`);
  const branchNames = (ids: string[]) => {
    if (!ids.length) return t("كل الفروع");
    return ids.map((id) => {
      const branch = data?.branches.find((item) => item.id === id);
      return branch ? (locale === "en" && branch.nameEn ? branch.nameEn : branch.name) : id;
    }).join(listSeparator);
  };
  const userNames = (ids: string[]) => {
    if (!ids.length) return t("الجميع");
    return ids.map((id) => data?.users.find((user) => user.authUserId === id)?.name ?? t("مستخدم")).join(listSeparator);
  };
  const employee = (id: string) => data?.employees.find((item) => item.id === id);

  const matches = (...values: string[]) => !query.trim() || values.join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const posCodes = useMemo(() => new Set(posBoxes.map((box) => box.account_code)), [posBoxes]);
  const posBoxRows = posBoxes
    .filter((box) => showArchived || box.device_active)
    .filter((box) => matches(box.device_name, box.account_code, box.warehouse_name ?? "", box.open_session_number ?? ""));
  const treasuries = (kind: TreasuryKind) => (data?.treasuries ?? [])
    .filter((item) => !posCodes.has(item.accountCode))
    .filter((item) => item.kind === kind && (showArchived || item.active))
    .filter((item) => matches(item.name, item.nameEn, item.accountCode, item.bankName, item.iban));
  const custodies = (data?.custodies ?? [])
    .filter((item) => showArchived || item.active)
    .filter((item) => matches(item.name, item.nameEn, item.accountCode, employee(item.employeeId)?.name ?? "", employee(item.employeeId)?.empId ?? ""));

  const labelFor = (code: string) => {
    const treasury = data?.treasuries.find((item) => item.accountCode === code);
    if (treasury) return displayName(treasury);
    const custody = data?.custodies.find((item) => item.accountCode === code);
    if (custody) return displayName(custody);
    return code;
  };
  const transfers = (data?.transfers ?? []).filter((item) => matches(item.number, labelFor(item.fromCode), labelFor(item.toCode), item.reference, item.notes));

  const totals = useMemo(() => {
    const sum = (codes: string[]) => codes.reduce((total, code) => total + (data?.balances[code] ?? 0), 0);
    return {
      cash: sum((data?.treasuries ?? []).filter((item) => item.kind === "cash" && item.active && !posCodes.has(item.accountCode)).map((item) => item.accountCode)),
      bank: sum((data?.treasuries ?? []).filter((item) => item.kind === "bank" && item.active).map((item) => item.accountCode)),
      custody: sum((data?.custodies ?? []).filter((item) => item.active).map((item) => item.accountCode)),
      pos: sum(posBoxes.map((box) => box.account_code)),
    };
  }, [data, posBoxes, posCodes]);

  const linkedCodes = useMemo(() => new Set([...(data?.treasuries ?? []).map((item) => item.accountCode), ...(data?.custodies ?? []).map((item) => item.accountCode)]), [data]);

  // الاسم العربي ← الإنجليزي لبيان كشف الحساب في الواجهة الإنجليزية
  const nameMap = useMemo(() => {
    const map: Record<string, string> = {};
    [...(data?.treasuries ?? []), ...(data?.custodies ?? [])].forEach((item) => { if (item.nameEn) map[item.name.trim()] = item.nameEn; });
    return map;
  }, [data]);

  const transferOptions: TransferOption[] = useMemo(() => [
    ...(data?.treasuries ?? []).filter((item) => item.active).map((item) => ({
      code: item.accountCode, label: displayName(item),
      group: t(posCodes.has(item.accountCode) ? "صناديق نقاط البيع" : item.kind === "cash" ? "الخزائن النقدية" : "الحسابات البنكية"),
      balance: data?.balances[item.accountCode] ?? 0, checkBalance: item.kind === "cash",
    })),
    ...(data?.custodies ?? []).filter((item) => item.active).map((item) => ({
      code: item.accountCode, label: displayName(item), group: t("عهد الموظفين"),
      balance: data?.balances[item.accountCode] ?? 0, checkBalance: true,
    })),
  ], [data, locale, posCodes]);

  const closeAndReload = (message: string) => {
    setDialog(null);
    toast({ title: message });
    void load();
  };

  const runArchive = async (kind: "treasury" | "custody", id: string, archive: boolean) => {
    const { error: archiveError } = await supabase.rpc("set_treasury_archived", { p_type: kind, p_id: id, p_archived: archive });
    if (archiveError) return t(treasuryErrorText(archiveError.message));
    closeAndReload(archive ? t("تمت الأرشفة") : t("تمت الاستعادة"));
    return null;
  };
  const runDelete = async (kind: "treasury" | "custody", id: string) => {
    const { error: deleteError } = await supabase.rpc("delete_treasury_record", { p_type: kind, p_id: id });
    if (deleteError) return t(treasuryErrorText(deleteError.message));
    closeAndReload(t("تم الحذف"));
    return null;
  };

  const tabs: Array<{ key: Tab; label: string; icon: typeof Wallet; count?: number }> = [
    { key: "cash", label: "الخزائن النقدية", icon: Wallet, count: (data?.treasuries ?? []).filter((item) => item.kind === "cash" && item.active && !posCodes.has(item.accountCode)).length },
    { key: "bank", label: "الحسابات البنكية", icon: Landmark, count: (data?.treasuries ?? []).filter((item) => item.kind === "bank" && item.active).length },
    { key: "custody", label: "عهد الموظفين", icon: HandCoins, count: (data?.custodies ?? []).filter((item) => item.active).length },
    { key: "pos", label: "صناديق نقاط البيع", icon: Monitor, count: posBoxes.filter((box) => box.device_active).length },
    { key: "transfers", label: "سندات التحويل", icon: ArrowLeftRight, count: (data?.transfers ?? []).length },
  ];

  const addLabel = tab === "cash" ? "إضافة خزينة نقدية" : tab === "bank" ? "إضافة حساب بنكي" : tab === "custody" ? "إضافة عهدة موظف" : tab === "transfers" ? "سند تحويل جديد" : "";
  const onAdd = () => {
    if (tab === "cash" || tab === "bank") setDialog({ type: "treasury", kind: tab, treasury: null });
    else if (tab === "custody") setDialog({ type: "custody", custody: null });
    else if (tab === "transfers") setDialog({ type: "transfer" });
  };

  const th = "whitespace-nowrap px-3 py-2.5 text-start text-xs font-semibold text-slate-600";
  const td = "px-3 py-2.5 text-start text-xs text-slate-700";
  const iconButton = "rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-700 disabled:opacity-40";

  const statusBadge = (active: boolean) => (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{t(active ? "نشط" : "مؤرشف")}</span>
  );
  const balanceCell = (code: string) => {
    const value = balance(code);
    return <span className={`font-semibold tabular-nums ${value < 0 ? "text-red-700" : "text-slate-800"}`}>{money(value)}</span>;
  };

  const rowActions = (kind: "treasury" | "custody", item: { id: string; accountCode: string; active: boolean; name: string; nameEn: string }, typeLabel: string, onEdit: () => void) => (
    <div className="flex items-center gap-0.5">
      <button type="button" className={iconButton} title={t("كشف حساب")} onClick={() => setDialog({ type: "statement", code: item.accountCode, title: displayName(item), typeLabel })}><FileText className="h-4 w-4" /></button>
      {canManage ? (
        <>
          <button type="button" className={iconButton} title={t("تحويل من هذا الحساب")} disabled={!item.active} onClick={() => setDialog({ type: "transfer", from: item.accountCode })}><ArrowLeftRight className="h-4 w-4" /></button>
          <button type="button" className={iconButton} title={t("تعديل")} onClick={onEdit}><Pencil className="h-4 w-4" /></button>
          <button type="button" className={iconButton} title={t(item.active ? "أرشفة" : "استعادة")} onClick={() => setDialog({ type: "archive", kind, id: item.id, name: displayName(item), archive: item.active })}>{item.active ? <Archive className="h-4 w-4" /> : <ArchiveRestore className="h-4 w-4" />}</button>
          <button type="button" className={`${iconButton} hover:!text-red-700`} title={t("حذف")} onClick={() => setDialog({ type: "delete", kind, id: item.id, name: displayName(item) })}><Trash2 className="h-4 w-4" /></button>
        </>
      ) : null}
    </div>
  );

  const emptyRow = (colSpan: number, message: string) => (
    <tr><td colSpan={colSpan} className="px-3 py-12 text-center text-sm text-slate-400">{t(message)}</td></tr>
  );

  return (
    <Layout>
      <main dir={direction} className="min-h-full bg-slate-50 p-4">
        <div className="mx-auto max-w-7xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-indigo-600 px-5 py-4">
            <div className="text-start">
              <p className="text-[11px] text-slate-400">{t("المحاسبة والمالية")}</p>
              <h1 className="text-lg font-bold text-slate-800">{t("الخزائن والبنوك")}</h1>
              <p className="mt-0.5 text-xs text-slate-500">{t("لكل خزينة حساب في شجرة الحسابات، ورصيدها من القيود المرحّلة")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" title={t("تحديث")}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></button>
              {canManage ? (
                <button type="button" onClick={() => setDialog({ type: "transfer" })} className="inline-flex items-center gap-2 rounded-lg border border-indigo-600 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                  <ArrowLeftRight className="h-4 w-4" />{t("تحويل بين الخزائن")}
                </button>
              ) : null}
              {canManage && addLabel ? (
                <button type="button" onClick={onAdd} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
                  <Plus className="h-4 w-4" />{t(addLabel)}
                </button>
              ) : null}
            </div>
          </header>

          <section className={`grid gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4 ${posBoxes.length ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
            {[
              { label: "إجمالي الخزائن النقدية", value: totals.cash, icon: Wallet, color: "text-emerald-700 bg-emerald-50" },
              { label: "إجمالي الحسابات البنكية", value: totals.bank, icon: Landmark, color: "text-sky-700 bg-sky-50" },
              { label: "إجمالي عهد الموظفين", value: totals.custody, icon: HandCoins, color: "text-amber-700 bg-amber-50" },
              ...(posBoxes.length ? [{ label: "إجمالي صناديق نقاط البيع", value: totals.pos, icon: Monitor, color: "text-indigo-700 bg-indigo-50" }] : []),
            ].map((card) => (
              <div key={card.label} className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <span className={`rounded-lg p-2 ${card.color}`}><card.icon className="h-5 w-5" /></span>
                <div className="text-start">
                  <p className="text-[11px] text-slate-500">{t(card.label)}</p>
                  <p className={`text-lg font-bold tabular-nums ${card.value < 0 ? "text-red-700" : "text-slate-800"}`}>{money(card.value)} <span className="text-xs font-medium text-slate-400">{t("ريال")}</span></p>
                </div>
              </div>
            ))}
          </section>

          <nav className="flex flex-wrap gap-1 border-b border-slate-200 px-5">
            {tabs.map((item) => (
              <button type="button" key={item.key} onClick={() => setTab(item.key)}
                className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${tab === item.key ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
                <item.icon className="h-4 w-4" />
                {t(item.label)}
                <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${tab === item.key ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-500"}`}>{item.count ?? 0}</span>
              </button>
            ))}
          </nav>

          {tab !== "pos" || posBoxes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="flex w-full max-w-sm items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5">
                <Search className="h-4 w-4 text-slate-400" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("بحث بالاسم أو رقم الحساب")} className="w-full bg-transparent text-sm outline-none" />
              </div>
              {tab !== "transfers" ? (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
                  {t("إظهار المؤرشف")}
                </label>
              ) : null}
            </div>
          ) : null}

          {error ? <div className="mx-5 mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : null}

          <section className="px-5 pb-6">
            {loading && !data ? (
              <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
            ) : tab === "pos" && posBoxes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-6 py-14 text-center">
                <Monitor className="mx-auto mb-3 h-9 w-9 text-slate-300" />
                <p className="text-sm font-semibold text-slate-600">{t("لا توجد صناديق نقاط بيع حاليًا")}</p>
                <p className="mt-1 text-xs text-slate-400">{t("عند إضافة جهاز نقطة بيع من نوع «صندوق» يظهر صندوقه هنا تلقائيًا، لكل جهاز صندوق وحساب")}</p>
                <Link to="/sales/pos" className="mt-3 inline-block text-xs font-semibold text-indigo-700 hover:underline">{t("أجهزة نقاط البيع")}</Link>
              </div>
            ) : tab === "pos" ? (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full">
                  <thead className="bg-slate-50"><tr>
                    <th className={th}>{t("الصندوق")}</th>
                    <th className={th}>{t("الحساب")}</th>
                    <th className={th}>{t("المستودع")}</th>
                    <th className={th}>{t("الجلسة المفتوحة")}</th>
                    <th className={th}>{t("الرصيد")}</th>
                    <th className={th}>{t("الحالة")}</th>
                    <th className={th}>{t("الإجراءات")}</th>
                  </tr></thead>
                  <tbody>
                    {posBoxRows.length === 0 ? emptyRow(7, "لا نتائج") : posBoxRows.map((box) => (
                      <tr key={box.account_code} className={`border-t border-slate-100 hover:bg-slate-50/70 ${box.device_active ? "" : "opacity-60"}`}>
                        <td className={`${td} font-semibold text-slate-800`}>{box.device_name}</td>
                        <td className={`${td} font-mono`}>{box.account_code}</td>
                        <td className={td}>{box.warehouse_name ?? "—"}</td>
                        <td className={td}>{box.open_session_number ? <><span className="font-mono" dir="ltr">{box.open_session_number}</span>{box.open_session_user ? ` — ${box.open_session_user}` : ""}</> : "—"}</td>
                        <td className={td}>{balanceCell(box.account_code)}</td>
                        <td className={td}>{statusBadge(box.device_active)}</td>
                        <td className={td}>
                          <div className="flex items-center gap-0.5">
                            <button type="button" className={iconButton} title={t("كشف حساب")} onClick={() => setDialog({ type: "statement", code: box.account_code, title: box.device_name, typeLabel: "صندوق نقطة بيع" })}><FileText className="h-4 w-4" /></button>
                            {canManage ? (
                              <button type="button" className={iconButton} disabled={Boolean(box.open_session_number)}
                                title={t(box.open_session_number ? "الصندوق مقفل أثناء فتح جلسة عليه" : "تحويل من هذا الحساب")}
                                onClick={() => setDialog({ type: "transfer", from: box.account_code })}><ArrowLeftRight className="h-4 w-4" /></button>
                            ) : null}
                            <Link to="/sales/pos" className={iconButton} title={t("يُدار من نقاط البيع ← الأجهزة")}><Pencil className="h-4 w-4" /></Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full">
                  {tab === "cash" || tab === "bank" ? (
                    <>
                      <thead className="bg-slate-50"><tr>
                        <th className={th}>{t("الاسم")}</th>
                        {tab === "bank" ? <><th className={th}>{t("البنك")}</th><th className={th}>{t("الآيبان")}</th></> : null}
                        <th className={th}>{t("الحساب")}</th>
                        <th className={th}>{t("الفروع")}</th>
                        <th className={th}>{t("المستخدمون")}</th>
                        <th className={th}>{t("الرصيد")}</th>
                        <th className={th}>{t("الحالة")}</th>
                        <th className={th}>{t("الإجراءات")}</th>
                      </tr></thead>
                      <tbody>
                        {treasuries(tab).length === 0 ? emptyRow(tab === "bank" ? 9 : 7, tab === "cash" ? "لا توجد خزائن نقدية" : "لا توجد حسابات بنكية") : treasuries(tab).map((item) => (
                          <tr key={item.id} className={`border-t border-slate-100 hover:bg-slate-50/70 ${item.active ? "" : "opacity-60"}`}>
                            <td className={`${td} font-semibold text-slate-800`}>{displayName(item)}{item.notes ? <span className="block text-[11px] font-normal text-slate-400">{item.notes}</span> : null}</td>
                            {tab === "bank" ? <><td className={td}>{item.bankName || "—"}</td><td className={`${td} whitespace-nowrap font-mono`} dir="ltr" style={{ textAlign: "inherit" }}>{item.iban || "—"}</td></> : null}
                            <td className={`${td} font-mono`}>{item.accountCode}</td>
                            <td className={td}>{branchNames(item.branchIds)}</td>
                            <td className={td}>{userNames(item.userIds)}</td>
                            <td className={`${td} whitespace-nowrap`}>{balanceCell(item.accountCode)}</td>
                            <td className={td}>{statusBadge(item.active)}</td>
                            <td className={td}>{rowActions("treasury", item, TYPE_LABEL[item.kind], () => setDialog({ type: "treasury", kind: item.kind, treasury: item }))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  ) : tab === "custody" ? (
                    <>
                      <thead className="bg-slate-50"><tr>
                        <th className={th}>{t("الاسم")}</th>
                        <th className={th}>{t("الموظف")}</th>
                        <th className={th}>{t("الحساب")}</th>
                        <th className={th}>{t("الرصيد")}</th>
                        <th className={th}>{t("الحالة")}</th>
                        <th className={th}>{t("الإجراءات")}</th>
                      </tr></thead>
                      <tbody>
                        {custodies.length === 0 ? emptyRow(6, "لا توجد عهد موظفين") : custodies.map((item) => (
                          <tr key={item.id} className={`border-t border-slate-100 hover:bg-slate-50/70 ${item.active ? "" : "opacity-60"}`}>
                            <td className={`${td} font-semibold text-slate-800`}>{displayName(item)}{item.notes ? <span className="block text-[11px] font-normal text-slate-400">{item.notes}</span> : null}</td>
                            <td className={td}>{employee(item.employeeId)?.name ?? "—"}{employee(item.employeeId)?.empId ? <span className="ms-1 font-mono text-[11px] text-slate-400">{employee(item.employeeId)?.empId}</span> : null}</td>
                            <td className={`${td} font-mono`}>{item.accountCode}</td>
                            <td className={`${td} whitespace-nowrap`}>{balanceCell(item.accountCode)}</td>
                            <td className={td}>{statusBadge(item.active)}</td>
                            <td className={td}>{rowActions("custody", item, TYPE_LABEL.custody, () => setDialog({ type: "custody", custody: item }))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  ) : (
                    <>
                      <thead className="bg-slate-50"><tr>
                        <th className={th}>{t("رقم السند")}</th>
                        <th className={th}>{t("التاريخ")}</th>
                        <th className={th}>{t("من")}</th>
                        <th className={th}>{t("إلى")}</th>
                        <th className={th}>{t("المبلغ")}</th>
                        <th className={th}>{t("المرجع")}</th>
                        <th className={th}>{t("الحالة")}</th>
                        <th className={th}>{t("الإجراءات")}</th>
                      </tr></thead>
                      <tbody>
                        {transfers.length === 0 ? emptyRow(8, "لا توجد سندات تحويل") : transfers.map((item) => (
                          <tr key={item.id} className="border-t border-slate-100 hover:bg-slate-50/70">
                            <td className={`${td} whitespace-nowrap font-mono font-semibold`}>{item.number}</td>
                            <td className={`${td} whitespace-nowrap tabular-nums`}>{item.date}</td>
                            <td className={td}>{labelFor(item.fromCode)} <span className="font-mono text-[11px] text-slate-400">{item.fromCode}</span></td>
                            <td className={td}>{labelFor(item.toCode)} <span className="font-mono text-[11px] text-slate-400">{item.toCode}</span></td>
                            <td className={`${td} whitespace-nowrap font-semibold tabular-nums`}>{money(item.amount)}</td>
                            <td className={td}>{item.reference || "—"}{item.notes ? <span className="block text-[11px] text-slate-400">{item.notes}</span> : null}</td>
                            <td className={td}>
                              {item.status === "posted"
                                ? <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">{t("مرحّل")}</span>
                                : <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700" title={item.reversalReason}>{t("معكوس")} <span className="ms-1 tabular-nums">{item.reversedOn}</span></span>}
                            </td>
                            <td className={td}>
                              {canManage && item.status === "posted" ? (
                                <button type="button" className={`${iconButton} hover:!text-red-700`} title={t("عكس التحويل")} onClick={() => setDialog({ type: "reverse", transfer: item })}><Undo2 className="h-4 w-4" /></button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  )}
                </table>
              </div>
            )}
            {ready && !canManage ? <p className="mt-3 text-xs text-slate-400">{t("العرض فقط؛ الإضافة والتحويل تتطلب صلاحية إدارة المحاسبة")}</p> : null}
          </section>
        </div>

        {dialog?.type === "treasury" && data ? (
          <TreasuryFormDialog kind={dialog.kind} treasury={dialog.treasury} accounts={data.accounts} linkedCodes={linkedCodes} branches={data.branches} users={data.users}
            onClose={() => setDialog(null)} onSaved={closeAndReload} />
        ) : null}
        {dialog?.type === "custody" && data ? (
          <CustodyFormDialog custody={dialog.custody} employees={data.employees} takenEmployeeIds={new Set(data.custodies.map((item) => item.employeeId))}
            accounts={data.accounts} linkedCodes={linkedCodes} custodyGroupCode={data.custodyGroupCode} onClose={() => setDialog(null)} onSaved={closeAndReload} />
        ) : null}
        {dialog?.type === "transfer" ? (
          <TransferDialog options={transferOptions} initialFrom={dialog.from} onClose={() => setDialog(null)} onSaved={closeAndReload} />
        ) : null}
        {dialog?.type === "reverse" ? (
          <ReverseTransferDialog transferId={dialog.transfer.id} number={dialog.transfer.number} minDate={dialog.transfer.date} onClose={() => setDialog(null)} onSaved={closeAndReload} />
        ) : null}
        {dialog?.type === "statement" ? (
          <TreasuryStatementDialog accountCode={dialog.code} title={dialog.title} typeLabel={dialog.typeLabel} nameMap={nameMap} onClose={() => setDialog(null)} />
        ) : null}
        {dialog?.type === "archive" ? (
          <ConfirmDialog title={t(dialog.archive ? "أرشفة" : "استعادة")}
            message={dialog.archive
              ? `${quoted(dialog.name)} — ${t("تُخفى من نوافذ السداد والتحصيل والتحويل، ويبقى حسابها وكشفها. لا تُؤرشف وفيها رصيد.")}`
              : `${quoted(dialog.name)} — ${t("تعود للظهور في نوافذ السداد والتحصيل والتحويل.")}`}
            confirmLabel={t(dialog.archive ? "أرشفة" : "استعادة")} onClose={() => setDialog(null)}
            onConfirm={() => runArchive(dialog.kind, dialog.id, dialog.archive)} />
        ) : null}
        {dialog?.type === "delete" ? (
          <ConfirmDialog title={t("حذف")} danger
            message={`${quoted(dialog.name)} — ${t("يُحذف نهائيًا مع حسابه إن كان أُنشئ معه. الحذف لما لم تُسجَّل عليه أي حركة؛ وإلا فأرشفه.")}`}
            confirmLabel={t("حذف")} onClose={() => setDialog(null)} onConfirm={() => runDelete(dialog.kind, dialog.id)} />
        ) : null}
      </main>
    </Layout>
  );
}

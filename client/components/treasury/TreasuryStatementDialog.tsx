import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import ExportButtons from "@/components/ExportButtons";
import { useI18n } from "@/i18n";
import { exportReportExcel, printReport, type ReportCell } from "@/lib/reportExport";
import { riyadhDateString } from "@/lib/utils";
import { REFERENCE_TYPE_LABELS, loadTreasuryStatement, treasuryErrorText, type StatementRow } from "@/lib/treasury";
import { Field, TreasuryModal, inputClass } from "./TreasuryDialogs";
import { toast } from "@/hooks/use-toast";

/** كشف حساب خزينة أو بنك أو عهدة: رصيد افتتاحي ثم الحركات المرحّلة برصيد جارٍ، وتصدير إكسل وPDF */
export default function TreasuryStatementDialog({ accountCode, title, typeLabel, nameMap = {}, onClose }: {
  accountCode: string;
  title: string;
  typeLabel: string;
  /** الاسم العربي للخزينة أو العهدة ← اسمها الإنجليزي (للواجهة الإنجليزية) */
  nameMap?: Record<string, string>;
  onClose: () => void;
}) {
  const { t, formatNumber, locale } = useI18n();
  const today = riyadhDateString();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [rows, setRows] = useState<StatementRow[]>([]);
  // الفترة التي حُمّلت حركاتها فعلًا: العرض والتصدير بها، لا بالحقلين قبل الضغط على «عرض»
  const [loaded, setLoaded] = useState({ from: "", to: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const load = async () => {
    if (!from || !to || from > to) { setError(t("فترة الكشف غير صحيحة")); return; }
    const id = request.current + 1;
    request.current = id;
    setLoading(true);
    setError("");
    try {
      const result = await loadTreasuryStatement(accountCode, from, to);
      if (request.current === id) { setRows(result); setLoaded({ from, to }); }
    } catch (caught) {
      if (request.current === id) setError(t(treasuryErrorText(caught instanceof Error ? caught.message : String(caught))));
    } finally {
      if (request.current === id) setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const opening = rows.find((row) => row.kind === "opening")?.balance ?? 0;
  const lines = rows.filter((row) => row.kind === "line");
  const totalDebit = lines.reduce((sum, row) => sum + row.debit, 0);
  const totalCredit = lines.reduce((sum, row) => sum + row.credit, 0);
  const closing = Math.round((opening + totalDebit - totalCredit) * 100) / 100;
  const typeText = (row: StatementRow) => t(REFERENCE_TYPE_LABELS[row.referenceType] ?? "قيد");
  // البيان والطرف في الواجهة الإنجليزية: نصوص القيود التي ينشئها النظام بصيغة ثابتة تُكتب بالإنجليزية،
  // وأسماء الخزائن والعهد بأسمائها الإنجليزية إن وُجدت. غير ذلك بيانات كما أُدخلت.
  const nameText = (value: string) => (locale === "en" ? nameMap[value.trim()] || value : value);
  const descriptionText = (row: StatementRow) => {
    const value = row.description;
    if (locale !== "en") return value;
    let match = value.match(/^رصيد افتتاحي: (.+)$/);
    if (match) return `Opening balance: ${nameText(match[1])}`;
    match = value.match(/^سند تحويل (\S+): من (.+) إلى (.+)$/);
    if (match) return `Transfer voucher ${match[1]}: from ${nameText(match[2])} to ${nameText(match[3])}`;
    match = value.match(/^عكس سند التحويل (\S+): ([\s\S]*)$/);
    if (match) return `Reversal of transfer voucher ${match[1]}: ${match[2]}`;
    match = value.match(/^سند قبض للفاتورة (.+)$/);
    if (match) return `Receipt voucher for invoice ${match[1]}`;
    return t(value);
  };

  const report = () => {
    const fileDate = loaded.to;
    const exportRows: Record<string, ReportCell>[] = [
      { date: loaded.from, document: "", type: "", description: "الرصيد الافتتاحي", counterparty: "", debit: "", credit: "", balance: opening },
      ...lines.map((row) => ({
        date: row.date,
        document: row.documentNumber,
        type: REFERENCE_TYPE_LABELS[row.referenceType] ?? "قيد",
        description: descriptionText(row),
        counterparty: nameText(row.counterparty),
        debit: row.debit || "",
        credit: row.credit || "",
        balance: row.balance,
      })),
    ];
    return {
      title: `${locale === "en" ? "Account statement" : "كشف حساب"}: ${title}`,
      subtitle: `${t(typeLabel)} — ${t("الحساب")} ${accountCode} — ${t("من")} ${loaded.from} ${t("إلى")} ${loaded.to}`,
      columns: [
        { key: "date", label: "التاريخ", width: 13, ltr: true },
        { key: "document", label: "المستند", width: 16, ltr: true },
        { key: "type", label: "النوع", width: 15 },
        { key: "description", label: "البيان", width: 44 },
        { key: "counterparty", label: "الطرف", width: 22 },
        { key: "debit", label: "مدين", width: 15, money: true },
        { key: "credit", label: "دائن", width: 15, money: true },
        { key: "balance", label: "الرصيد", width: 16, money: true },
      ],
      rows: exportRows,
      // سطر الإجمالي: مجموع المدين والدائن، وتحت الرصيد الرصيد الختامي
      totals: { debit: totalDebit, credit: totalCredit, balance: closing },
      summary: [
        { label: "الرصيد الافتتاحي", value: opening.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
        { label: "إجمالي المدين", value: totalDebit.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
        { label: "إجمالي الدائن", value: totalCredit.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
        { label: "الرصيد الختامي", value: closing.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
      ],
      fileName: locale === "en" ? `Statement-${accountCode}-${fileDate}` : `كشف-حساب-${accountCode}-${fileDate}`,
      landscape: true,
      theme: "statement" as const,
      fitRows: true,
    };
  };

  const exportExcel = () => exportReportExcel(report());
  const exportPdf = () => {
    if (!printReport(report())) toast({ title: t("تعذر فتح نافذة الطباعة"), description: t("اسمح بالنوافذ المنبثقة لهذا الموقع"), variant: "destructive" });
  };

  return (
    <TreasuryModal title={`${t("كشف حساب")}: ${title}`} subtitle={`${t(typeLabel)} — ${t("الحساب")} ${accountCode}`} onClose={onClose} size="xl">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-40"><Field label={t("من")}><input type="date" value={from} max={to || today} onChange={(event) => setFrom(event.target.value)} className={inputClass} /></Field></div>
        <div className="w-40"><Field label={t("إلى")}><input type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value)} className={inputClass} /></Field></div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {t("عرض")}
        </button>
        <div className="ms-auto"><ExportButtons onExcel={exportExcel} onPdf={exportPdf} disabled={loading || Boolean(error) || !loaded.from} /></div>
      </div>

      {loaded.from && (loaded.from !== from || loaded.to !== to) ? (
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{t("المعروض للفترة")} {loaded.from} — {loaded.to}. {t("اضغط «عرض» لتحميل الفترة الجديدة")}</p>
      ) : null}
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          ["الرصيد الافتتاحي", opening, "text-slate-800"],
          ["إجمالي المدين", totalDebit, "text-emerald-700"],
          ["إجمالي الدائن", totalCredit, "text-rose-700"],
          ["الرصيد الختامي", closing, closing < 0 ? "text-red-700" : "text-indigo-700"],
        ].map(([label, value, color]) => (
          <div key={String(label)} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-start">
            <p className="text-[11px] text-slate-500">{t(String(label))}</p>
            <p className={`mt-1 text-lg font-bold tabular-nums ${color}`} dir="ltr" style={{ textAlign: "inherit" }}>{money(Number(value))}</p>
          </div>
        ))}
      </div>

      {error ? <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-100 text-slate-600">
              <tr>
                {["التاريخ", "المستند", "النوع", "البيان", "الطرف", "مدين", "دائن", "الرصيد"].map((label) => (
                  <th key={label} className="whitespace-nowrap px-3 py-2 text-start font-semibold">{t(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="bg-amber-50/70 font-semibold">
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{loaded.from || from}</td>
                <td className="px-3 py-2" />
                <td className="px-3 py-2" />
                <td className="px-3 py-2">{t("الرصيد الافتتاحي")}</td>
                <td className="px-3 py-2" />
                <td className="px-3 py-2" />
                <td className="px-3 py-2" />
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{money(opening)}</td>
              </tr>
              {loading ? (
                <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
              ) : lines.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400">{t("لا توجد حركات في هذه الفترة")}</td></tr>
              ) : lines.map((row, index) => (
                <tr key={`${row.entryId}-${index}`} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{row.date}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono" dir="ltr" style={{ textAlign: "inherit" }}>{row.documentNumber || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{typeText(row)}</td>
                  <td className="min-w-[16rem] px-3 py-2 text-slate-700">{descriptionText(row)}</td>
                  <td className="px-3 py-2 text-slate-500">{nameText(row.counterparty) || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-emerald-700">{row.debit ? money(row.debit) : ""}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-rose-700">{row.credit ? money(row.credit) : ""}</td>
                  <td className={`whitespace-nowrap px-3 py-2 font-semibold tabular-nums ${row.balance < 0 ? "text-red-700" : "text-slate-800"}`}>{money(row.balance)}</td>
                </tr>
              ))}
            </tbody>
            {!loading && lines.length ? (
              <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                <tr>
                  <td colSpan={5} className="px-3 py-2">{t("الإجمالي")}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-emerald-700">{money(totalDebit)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-rose-700">{money(totalCredit)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{money(closing)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </TreasuryModal>
  );
}

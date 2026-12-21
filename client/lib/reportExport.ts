import * as XLSX from "xlsx";
import { COMPANY_PROFILE } from "@/lib/companyProfile";
import { currentLocale, translateText } from "@/i18n";
import { PRINT_BRAND_CSS, printBrandHeaderHtml } from "@/lib/printBranding";
import { downloadWorkbook, statementPrintCss, writeStatementSheet } from "@/lib/statementTheme";
import { toast } from "@/hooks/use-toast";

/*
 * التصدير والطباعة بلغة الواجهة المستعملة (HR-15): في الإنجليزية العناوين والأعمدة والنصوص الثابتة بالإنجليزية،
 * واتجاه من اليسار إلى اليمين. النصوص العربية الثابتة تُترجم من قاموس الواجهة (translateText) حتى لو نسيت
 * الصفحة المستدعية ترجمتها؛ وما لا ترجمة له (أسماء الموظفين والأقسام) يبقى كما أُدخل.
 * الأرقام إنجليزية والتاريخ ميلادي في اللغتين (HR-16): لا رقم عربي في أي طباعة أو تحميل.
 * تقارير الموارد البشرية (بلا brand) بالثيم الموحّد الأصفر كشكل كشف سمارت (HR-26) في الطباعة وExcel؛
 * التقارير المالية والضريبية والمخزون والأسطول وCRM والمشتريات (تمرّر brand) تبقى بتصميمها كما هو.
 */

export type ReportCell = string | number | null | undefined;

export type ReportColumn = {
  key: string;
  label: string;
  width?: number;
  /** عمود مبلغ: يُنسَّق بمنزلتين (#,##0.00) ويُجمع في سطر الإجمالي إن أُعطي totals */
  money?: boolean;
  /** قيمة لاتينية (جوال دولي، بريد، رقم ضريبي) تُعرض من اليسار إلى اليمين حتى في الجدول العربي (الثيم الأصفر) */
  ltr?: boolean;
};

export type ReportBrand = {
  /** السطر العلوي في ترويسة التقرير المطبوع (اسم الجهة المصدرة). */
  label: string;
  /** النص نفسه بالإنجليزية (يُستعمل في الواجهة الإنجليزية) */
  labelEn?: string;
  /** شارة قصيرة داخل المربع الملون في الترويسة. */
  mark?: string;
};

/** ترويسة التقارير المالية والضريبية: اسم المنشأة ورقمها الضريبي بدل ترويسة الموارد البشرية. */
export const COMPANY_REPORT_BRAND: ReportBrand = {
  label: `${COMPANY_PROFILE.companyNameAr} — الرقم الضريبي ${COMPANY_PROFILE.vatNumber}`,
  labelEn: `${COMPANY_PROFILE.companyNameEn} — VAT No. ${COMPANY_PROFILE.vatNumber}`,
  mark: "ERP",
};

/** الترويسة الافتراضية كما كانت (تستخدمها تقارير الموارد البشرية دون تغيير). */
const DEFAULT_BRAND = { label: "نظام إدارة الموارد البشرية", mark: "HR" };

type ReportExportOptions = {
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  fileName: string;
  summary?: Array<{ label: string; value: ReportCell }>;
  landscape?: boolean;
  brand?: ReportBrand;
  /** statement: الثيم الأصفر (الافتراضي بلا brand)؛ classic: التصميم السابق (الافتراضي مع brand) */
  theme?: "statement" | "classic";
  /** مجاميع الأعمدة المالية: سطر «الإجمالي» بالأصفر أسفل الجدول (الثيم الأصفر) */
  totals?: Record<string, number>;
  /** القوائم (الثيم الأصفر): في Excel ارتفاع كل صف بقدر أطول نص ملتف فيه فلا يُقص، وفي الطباعة عمود الترقيم يتسع لأرقام الصفوف */
  fitRows?: boolean;
};

const isStatementTheme = (options: ReportExportOptions) => (options.theme ?? (options.brand ? "classic" : "statement")) === "statement";

/** قيمة عمود مالي رقمًا (يقبل نصًا بفواصل آلاف وأرقام عربية)، أو null إن لم تكن رقمًا */
const moneyNumber = (value: ReportCell): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(latinDigits(String(value)).replace(/,/g, "").trim());
  return Number.isFinite(number) ? number : null;
};

/** مبلغ بمنزلتين وأرقام إنجليزية */
const moneyText = (value: ReportCell) => {
  if (value === null || value === undefined || value === "") return "-";
  const number = moneyNumber(value);
  return number !== null ? number.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : localize(String(value));
};

/** أرقام إنجليزية في النص: ٠-٩ و۰-۹، والفاصلة العشرية العربية ٫ وفاصل الآلاف ٬ والنسبة ٪ */
export const latinDigits = (value: string) => value
  .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
  .replace(/\u066B/g, ".")
  .replace(/\u066C/g, ",")
  .replace(/\u066A/g, "%");

/** النص الثابت بلغة الواجهة (في الإنجليزية مترجمًا)، بأرقام إنجليزية في اللغتين */
const localize = (value: string) => latinDigits(currentLocale() === "en" ? translateText(value) : value);

/** قيمة الخلية: النص يُترجم إن كان له ترجمة (حالات ثابتة مثل «معتمد»)، والأرقام والقيم الأخرى كما هي */
const localizeCell = (value: ReportCell): ReportCell => (typeof value === "string" ? localize(value) : value);

/** تاريخ الإصدار: ميلادي بأرقام إنجليزية في اللغتين */
const issueDate = () => new Intl.DateTimeFormat(currentLocale() === "en" ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const brandText = (brand: ReportBrand | undefined, fallback: string) => {
  if (!brand?.label) return localize(fallback);
  return currentLocale() === "en" && brand.labelEn ? brand.labelEn : localize(brand.label);
};

const text = (value: ReportCell) => value === null || value === undefined || value === "" ? "-" : String(value);

export const escapeReportHtml = (value: ReportCell) => text(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#039;");

export function printReport(options: ReportExportOptions) {
  if (isStatementTheme(options)) return printStatementReport(options);
  const { title: rawTitle, subtitle, columns, rows, summary = [], landscape = false, brand } = options;
  const english = currentLocale() === "en";
  const title = localize(rawTitle);
  const brandLabel = brandText(brand, DEFAULT_BRAND.label);
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;

  const tableRows = rows.length
    ? rows.map((row, index) => `<tr><td class="index">${index + 1}</td>${columns.map((column) => `<td>${escapeReportHtml(localizeCell(row[column.key]))}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${columns.length + 1}" class="empty">${escapeReportHtml(localize("لا توجد بيانات في التقرير"))}</td></tr>`;
  const summaryHtml = summary.length
    ? `<div class="summary">${summary.map((item) => `<div><span>${escapeReportHtml(localize(item.label))}</span><strong>${escapeReportHtml(localizeCell(item.value))}</strong></div>`).join("")}</div>`
    : "";

  printWindow.document.write(`<!doctype html>
<html dir="${english ? "ltr" : "rtl"}" lang="${english ? "en" : "ar"}"><head><meta charset="utf-8"><title>${escapeReportHtml(title)}</title>
<style>
@page{size:A4 ${landscape ? "landscape" : "portrait"};margin:10mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;background:#e8eef4;color:#10233d;font-family:${english ? "\"Segoe UI\",Arial,sans-serif" : "\"Tajawal\",\"Tahoma\",Arial,sans-serif"}}.report{max-width:${landscape ? "277mm" : "190mm"};min-height:180mm;margin:14px auto;background:#fff;padding:12mm;border-radius:18px;box-shadow:0 15px 45px #0f27441f}.header{display:flex;align-items:center;justify-content:space-between;padding:0 0 14px;border-bottom:4px solid #0f766e}.eyebrow{color:#0f766e;font-size:11px;font-weight:800;letter-spacing:.8px}.brand-head h1{margin:4px 0 3px;font-size:25px;color:#10233d}.brand-head p{margin:0;color:#64748b;font-size:11px}${PRINT_BRAND_CSS}.brand-head{border-bottom:4px solid #0f766e;padding-bottom:12px}.mark{width:58px;height:58px;border-radius:18px;background:linear-gradient(135deg,#075985,#0f766e);display:grid;place-items:center;color:#fff;font-size:18px;font-weight:900;box-shadow:0 8px 18px #0f766e40}.meta{display:flex;justify-content:space-between;gap:12px;margin:13px 0;color:#64748b;font-size:10px}.table-wrap{border:1px solid #dbe5ee;border-radius:12px;overflow:hidden}table{width:100%;border-collapse:collapse;font-size:${landscape ? "9px" : "10px"};table-layout:auto}thead{display:table-header-group}th{background:linear-gradient(135deg,#075985,#0f766e);color:#fff;font-weight:700;padding:8px 6px;text-align:center;border-left:1px solid #ffffff24}td{padding:7px 6px;text-align:center;border-bottom:1px solid #e7edf3;border-left:1px solid #edf2f7;vertical-align:middle;word-break:break-word}tbody tr:nth-child(even){background:#f6fafb}tbody tr:nth-child(odd){background:#fff}.index{width:30px;color:#64748b}.empty{padding:28px;color:#64748b}.summary{display:grid;grid-template-columns:repeat(${Math.min(Math.max(summary.length, 1), 4)},1fr);gap:8px;margin-top:12px}.summary div{border:1px solid #cfe4df;background:linear-gradient(135deg,#f0fdfa,#eff6ff);padding:10px;border-radius:10px}.summary span{display:block;color:#64748b;font-size:9px;margin-bottom:4px}.summary strong{font-size:14px;color:#0f766e}.footer{display:flex;justify-content:space-between;margin-top:16px;padding-top:9px;border-top:1px solid #e2e8f0;color:#94a3b8;font-size:9px}tr{page-break-inside:avoid}@media print{body{background:#fff}.report{max-width:none;margin:0;padding:0;box-shadow:none;border-radius:0}.no-print{display:none}}
</style></head><body><main class="report">${printBrandHeaderHtml(`<div class="eyebrow">${escapeReportHtml(brandLabel)}</div><h1>${escapeReportHtml(title)}</h1><p>${escapeReportHtml(localize(subtitle || "تقرير رسمي صادر من النظام"))}</p>`, { company: localize("شعار الشركة"), vision: localize("رؤية المملكة 2030") })}<div class="meta"><span>${escapeReportHtml(localize("عدد السجلات"))}: ${rows.length}</span><span>${escapeReportHtml(localize("تاريخ الإصدار"))}: ${issueDate()}</span></div><div class="table-wrap"><table><thead><tr><th>#</th>${columns.map((column) => `<th>${escapeReportHtml(localize(column.label))}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table></div>${summaryHtml}<footer class="footer"><span>${escapeReportHtml(title)}</span><span>${escapeReportHtml(localize("وثيقة تم إنشاؤها إلكترونياً"))}</span></footer></main><script>window.onload=()=>setTimeout(()=>window.print(),250)</script></body></html>`);
  printWindow.document.close();
  return true;
}

export function exportReportExcel(options: ReportExportOptions): Promise<void> | void {
  if (isStatementTheme(options)) {
    // يُعاد الوعد (EXP-01) حتى ينتظره الزر؛ المستدعون القدامى يتجاهلونه كما كانوا
    return exportStatementReportExcel(options).catch((error) => {
      console.error(error);
      toast({ title: localize("تعذر إنشاء ملف Excel"), variant: "destructive" });
    });
  }
  const { title, subtitle, columns, rows, fileName, summary = [], brand } = options;
  const english = currentLocale() === "en";
  const labels = columns.map((column) => localize(column.label));
  const subtitleText = subtitle ? localize(subtitle) : `${localize("تاريخ الإصدار")}: ${issueDate()}`;
  const headingRows: ReportCell[][] = [
    [localize(title)],
    [brand?.label ? `${brandText(brand, "")} — ${subtitleText}` : subtitleText],
    [],
    [english ? "#" : "م", ...labels],
    ...rows.map((row, index) => [index + 1, ...columns.map((column) => localizeCell(row[column.key] ?? "-"))]),
  ];

  if (summary.length) {
    headingRows.push([], [localize("الملخص")], ...summary.map((item) => [localize(item.label), localizeCell(item.value)]));
  }

  const worksheet = XLSX.utils.aoa_to_sheet(headingRows);
  worksheet["!rtl"] = !english;
  worksheet["!cols"] = [{ wch: 6 }, ...labels.map((label, index) => ({ wch: columns[index].width ?? Math.max(14, label.length + 4) }))];
  worksheet["!freeze"] = { xSplit: 0, ySplit: 4 };
  worksheet["!autofilter"] = rows.length ? { ref: XLSX.utils.encode_range({ r: 3, c: 0 }, { r: 3 + rows.length, c: columns.length }) } : undefined;
  worksheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: columns.length } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: columns.length } },
  ];

  const workbook = XLSX.utils.book_new();
  workbook.Workbook = { Views: [{ RTL: !english }] };
  XLSX.utils.book_append_sheet(workbook, worksheet, localize("التقرير").slice(0, 31));
  // اسم الملف بلغة الواجهة (إن كان نصًا ثابتًا له ترجمة)، بلا رموز لا يقبلها نظام الملفات
  XLSX.writeFile(workbook, `${english ? localize(fileName).replace(/[\\/:*?"<>|]+/g, "-") : fileName}.xlsx`, { compression: true });
}

// ───────────── الثيم الأصفر (HR-26): كشكل كشف سمارت ─────────────

const INDEX_KEY = "__index";
const columnWidth = (column: ReportColumn, label: string) => column.width ?? Math.max(12, label.length + 4);
const metaParts = (subtitle: string | undefined, count: number) => [
  subtitle ? localize(subtitle) : "",
  `${localize("عدد السجلات")}: ${count}`,
  `${localize("تاريخ الإصدار")}: ${issueDate()}`,
].filter(Boolean);

/** طباعة تقرير بالثيم الأصفر: الترويسة (الشعاران والعنوان) في رأس الجدول فتتكرر في كل صفحة، والإجمالي بالأصفر */
function printStatementReport({ title: rawTitle, subtitle, columns, rows, summary = [], landscape = false, totals, fitRows = false }: ReportExportOptions) {
  const english = currentLocale() === "en";
  const title = localize(rawTitle);
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;
  const labels = columns.map((column) => localize(column.label));
  // القوائم الطويلة (fitRows): عمود الترقيم يتسع لرقم الصف (100 فما فوق) فلا ينكسر على سطرين؛ غيرها كما كان
  const indexWidth = fitRows ? Math.max(6, String(rows.length).length * 2 + 2) : 6;
  const widths = columns.map((column, index) => columnWidth(column, labels[index]));
  const totalWidth = widths.reduce((sum, width) => sum + width, indexWidth);
  // العرض المكافئ في الورقة الأفقية (الطولية أضيق بنحو الثلث)
  const css = statementPrintCss({ totalWidth: landscape ? totalWidth : Math.round(totalWidth * 1.45), english, landscape });
  const count = columns.length + 1;
  const colgroup = `<colgroup><col style="width:${((indexWidth / totalWidth) * 100).toFixed(2)}%">${widths.map((width) => `<col style="width:${((width / totalWidth) * 100).toFixed(2)}%">`).join("")}</colgroup>`;
  const cell = (column: ReportColumn, value: ReportCell) => escapeReportHtml(column.money ? moneyText(value) : localizeCell(value));
  let body = rows.length
    ? rows.map((row, index) => `<tr><td>${index + 1}</td>${columns.map((column) => `<td${column.ltr ? ' dir="ltr"' : ""}>${cell(column, row[column.key])}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${count}" class="empty">${escapeReportHtml(localize("لا توجد بيانات في التقرير"))}</td></tr>`;
  if (totals && rows.length) {
    // «الإجمالي» على الأعمدة قبل أول عمود مالي (ومعها عمود الترقيم)، ثم مجموع كل عمود مالي
    const firstMoney = columns.findIndex((column) => column.money);
    const span = firstMoney < 0 ? count : firstMoney + 1;
    body += `<tr class="sum grand"><td colspan="${span}">${escapeReportHtml(localize("الإجمالي"))}</td>${columns.slice(span - 1).map((column) => `<td>${column.money ? escapeReportHtml(moneyText(totals[column.key] ?? 0)) : ""}</td>`).join("")}</tr>`;
  }
  const summaryHtml = summary.length
    ? `<table class="summary"><tbody>${summary.map((item) => `<tr><th>${escapeReportHtml(localize(item.label))}</th><td>${escapeReportHtml(localizeCell(item.value))}</td></tr>`).join("")}</tbody></table>`
    : "";
  const header = printBrandHeaderHtml(
    `<div class="title">${escapeReportHtml(title)}</div><div class="meta">${metaParts(subtitle, rows.length).map(escapeReportHtml).join(" &nbsp;|&nbsp; ")}</div>`,
    { company: localize("شعار الشركة"), vision: localize("رؤية المملكة 2030") },
  );
  printWindow.document.write(`<!doctype html>
<html dir="${english ? "ltr" : "rtl"}" lang="${english ? "en" : "ar"}"><head><meta charset="utf-8"><title>${escapeReportHtml(title)}</title>
<style>
${css}
</style></head><body>
<table>${colgroup}<thead><tr class="brand-row"><th colspan="${count}">${header}</th></tr><tr class="cols"><th>${english ? "#" : "م"}</th>${labels.map((label) => `<th>${escapeReportHtml(label)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
${summaryHtml}
<script>window.onload=()=>setTimeout(()=>window.print(),250)</script></body></html>`);
  printWindow.document.close();
  return true;
}

/** ورقة مستقلة في طباعة متعددة الأوراق (مثل كشف حضور موظف واحد): بياناتها في الترويسة، ثم جدولها وملخصها */
export type ReportSheet = {
  title: string;
  /** أزواج «اسم: قيمة» تحت العنوان (اسم الموظف ورقمه وإدارته...) */
  info?: Array<{ label: string; value: ReportCell }>;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  summary?: Array<{ label: string; value: ReportCell }>;
};

/**
 * طباعة أوراق مستقلة بالثيم الأصفر في نافذة واحدة، كل ورقة تبدأ في صفحة جديدة (HR-33: كشف حضور شهري لكل موظف).
 * documentTitle عنوان النافذة، وهو الاسم المقترح لملف PDF عند «حفظ بتنسيق PDF».
 */
export function printReportSheets({ documentTitle, sheets, landscape = false }: { documentTitle: string; sheets: ReportSheet[]; landscape?: boolean }) {
  if (!sheets.length) return false;
  const english = currentLocale() === "en";
  const printWindow = window.open("", "_blank");
  if (!printWindow) return false;
  const indexWidth = 6;
  // عروض الأعمدة من الورقة الأولى (أوراق الطباعة الواحدة بأعمدة متماثلة)
  const firstLabels = sheets[0].columns.map((column) => localize(column.label));
  const firstWidth = sheets[0].columns.reduce((sum, column, index) => sum + columnWidth(column, firstLabels[index]), indexWidth);
  const css = statementPrintCss({ totalWidth: landscape ? firstWidth : Math.round(firstWidth * 1.45), english, landscape });
  const sheetHtml = sheets.map((sheet) => {
    const labels = sheet.columns.map((column) => localize(column.label));
    const widths = sheet.columns.map((column, index) => columnWidth(column, labels[index]));
    const totalWidth = widths.reduce((sum, width) => sum + width, indexWidth);
    const count = sheet.columns.length + 1;
    const colgroup = `<colgroup><col style="width:${((indexWidth / totalWidth) * 100).toFixed(2)}%">${widths.map((width) => `<col style="width:${((width / totalWidth) * 100).toFixed(2)}%">`).join("")}</colgroup>`;
    const cell = (column: ReportColumn, value: ReportCell) => escapeReportHtml(column.money ? moneyText(value) : localizeCell(value));
    const body = sheet.rows.length
      ? sheet.rows.map((row, index) => `<tr><td>${index + 1}</td>${sheet.columns.map((column) => `<td>${cell(column, row[column.key])}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${count}" class="empty">${escapeReportHtml(localize("لا توجد بيانات في التقرير"))}</td></tr>`;
    const info = (sheet.info ?? []).map((item) => `${escapeReportHtml(localize(item.label))}: ${escapeReportHtml(localizeCell(item.value))}`).join(" &nbsp;|&nbsp; ");
    const header = printBrandHeaderHtml(
      `<div class="title">${escapeReportHtml(localize(sheet.title))}</div>${info ? `<div class="meta">${info}</div>` : ""}<div class="meta">${escapeReportHtml(`${localize("تاريخ الإصدار")}: ${issueDate()}`)}</div>`,
      { company: localize("شعار الشركة"), vision: localize("رؤية المملكة 2030") },
    );
    const summaryHtml = sheet.summary?.length
      ? `<table class="summary"><tbody>${sheet.summary.map((item) => `<tr><th>${escapeReportHtml(localize(item.label))}</th><td>${escapeReportHtml(localizeCell(item.value))}</td></tr>`).join("")}</tbody></table>`
      : "";
    return `<section class="sheet"><table>${colgroup}<thead><tr class="brand-row"><th colspan="${count}">${header}</th></tr><tr class="cols"><th>${english ? "#" : "م"}</th>${labels.map((label) => `<th>${escapeReportHtml(label)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>${summaryHtml}</section>`;
  }).join("");
  printWindow.document.write(`<!doctype html>
<html dir="${english ? "ltr" : "rtl"}" lang="${english ? "en" : "ar"}"><head><meta charset="utf-8"><title>${escapeReportHtml(localize(documentTitle))}</title>
<style>
${css}
.sheet{break-after:page;page-break-after:always}
.sheet:last-of-type{break-after:auto;page-break-after:auto}
.sheet table{font-size:10.5px}
.sheet td{height:21px;padding:2px 4px}
.sheet thead tr.cols th{padding:3px 4px}
.sheet .summary{margin-top:6px;break-inside:avoid;page-break-inside:avoid}
.sheet .summary td,.sheet .summary th{padding:2px 10px}
</style></head><body>
${sheetHtml}
<script>window.onload=()=>setTimeout(()=>window.print(),250)</script></body></html>`);
  printWindow.document.close();
  return true;
}

/** Excel تقرير بالثيم الأصفر: نفس الترويسة والرأس الأصفر والحدود السوداء، والإجمالي بالأصفر، والملخص أسفله */
async function exportStatementReportExcel({ title, subtitle, columns, rows, fileName, summary = [], totals, landscape = false, fitRows = false }: ReportExportOptions) {
  const english = currentLocale() === "en";
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Idarat Al Ayaf Management System";
  const sheet = workbook.addWorksheet(localize("التقرير").slice(0, 31));
  const labels = columns.map((column) => localize(column.label));
  writeStatementSheet(workbook, sheet, {
    title: localize(title),
    meta: metaParts(subtitle, rows.length),
    columns: [
      { key: INDEX_KEY, label: english ? "#" : "م", width: 6 },
      ...columns.map((column, index) => ({ key: column.key, label: labels[index], width: columnWidth(column, labels[index]), money: column.money, ltr: column.ltr })),
    ],
    sections: [{
      rows: rows.map((row, index) => ({
        [INDEX_KEY]: index + 1,
        ...Object.fromEntries(columns.map((column) => {
          const value = row[column.key];
          if (column.money) {
            const number = moneyNumber(value);
            return [column.key, number !== null ? number : value === null || value === undefined || value === "" ? "" : localizeCell(value)];
          }
          return [column.key, typeof value === "number" ? value : localizeCell(value ?? "-")];
        })),
      })),
    }],
    grand: totals && rows.length ? { label: localize("الإجمالي"), totals } : undefined,
    summary: summary.map((item) => ({ label: localize(item.label), value: typeof item.value === "number" ? item.value : String(localizeCell(item.value) ?? "-") })),
    emptyText: localize("لا توجد بيانات في التقرير"),
    // اتجاه الورقة كالطباعة؛ العريض جدًا أفقي دائمًا
    landscape: landscape || columns.reduce((sum, column, index) => sum + columnWidth(column, labels[index]), 6) > 120,
    fitRowHeight: fitRows,
    rtl: !english,
  });
  // اسم الملف بلغة الواجهة (إن كان نصًا ثابتًا له ترجمة)، بلا رموز لا يقبلها نظام الملفات
  await downloadWorkbook(workbook, `${(english ? localize(fileName) : fileName).replace(/[\\/:*?"<>|]+/g, "-")}.xlsx`);
}

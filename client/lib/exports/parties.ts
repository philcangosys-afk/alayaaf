/**
 * EXP-01 — تصدير قائمة العملاء أو الموردين (Excel وPDF) بالمحرك المشترك reportExport بالثيم الموحّد:
 * الشعاران والعنوان وعدد السجلات وتاريخ الإصدار، ورأس الجدول الملوّن، والأعمدة بعروض ثابتة تمنع التداخل،
 * وملخص التسجيل الضريبي. بلغة الواجهة: العناوين والقيم الثابتة (النوع، الحالة، التسجيل، الدولة) مترجمة،
 * والأسماء والعناوين كما أُدخلت، والأرقام إنجليزية دائمًا.
 */
import { currentLocale } from "@/i18n";
import { exportReportExcel, printReport, type ReportCell, type ReportColumn } from "@/lib/reportExport";

export type ExportParty = {
  number: string;
  name: string;
  type: string;
  status: string;
  country: string;
  taxRegistrationMode: "not_registered" | "registered_sa" | "non_resident";
  taxNumber: string;
  commercialRegistration: string;
  phone: string;
  email: string;
  city: string;
  street: string;
  buildingNumber: string;
  district: string;
  postalCode: string;
};

const TAX_MODE_LABEL: Record<ExportParty["taxRegistrationMode"], string> = {
  registered_sa: "مسجل",
  not_registered: "غير مسجل",
  non_resident: "غير مقيم",
};

function partiesReport(kind: "customer" | "vendor", parties: ExportParty[], filtered: boolean) {
  const isVendor = kind === "vendor";
  const english = currentLocale() === "en";
  const separator = english ? ", " : "، ";
  // العروض بوحدة أعمدة Excel، محسوبة لخط الطباعة الفعلي (Tahoma عريض للعربية، Calibri عريض للإنجليزية) على A4 أفقية
  // بخط 11 (مجموع العروض فوق 220): الرقم الضريبي (15 رقمًا) والجوال الدولي (حتى 14 خانة) والسجل ورقم العميل في سطر
  // واحد بهامش، والنصوص الطويلة (الاسم والعنوان والدولة) تلتف بين الكلمات داخل خانتها. أرقام Tahoma أعرض من Calibri
  // فأعمدة الأرقام في العربية أعرض، والكلمات الإنجليزية (International، Registered) أطول فأعمدة النصوص فيها أعرض.
  // ltr: الأرقام والبريد تُقرأ من اليسار إلى اليمين حتى في الجدول العربي فلا تنتقل «+» إلى آخر الرقم الدولي
  const w = (arabic: number, latin: number) => (english ? latin : arabic);
  const columns: ReportColumn[] = [
    { key: "number", label: isVendor ? "رقم المورد" : "رقم العميل", width: w(isVendor ? 20 : 19, 18), ltr: true },
    { key: "name", label: "الاسم", width: w(isVendor ? 24 : 30, 26) },
    { key: "type", label: isVendor ? "نوع المورد" : "نوع العميل", width: w(isVendor ? 13 : 12, isVendor ? 22 : 15) },
    { key: "taxMode", label: "التسجيل الضريبي", width: w(13, 18) },
    // «VAT number» كعمود الجدول في صفحة العملاء والموردين (الترجمة العامة للرقم الضريبي "Tax number")
    { key: "taxNumber", label: english ? "VAT number" : "الرقم الضريبي", width: w(isVendor ? 28 : 27, 26), ltr: true },
    { key: "cr", label: "السجل التجاري", width: w(isVendor ? 20 : 19, 18), ltr: true },
    { key: "phone", label: "الهاتف", width: w(isVendor ? 26 : 25, 22), ltr: true },
    { key: "email", label: "البريد الإلكتروني", width: w(isVendor ? 22 : 26, 28), ltr: true },
    ...(isVendor ? [{ key: "country", label: "الدولة", width: w(16, 15) }] : []),
    { key: "city", label: "المدينة", width: w(isVendor ? 15 : 14, 15) },
    { key: "address", label: "العنوان الوطني", width: w(isVendor ? 24 : 30, 26) },
    { key: "status", label: "الحالة", width: w(11, 15) },
  ];
  const rows: Record<string, ReportCell>[] = parties.map((party) => ({
    number: party.number,
    name: party.name,
    type: party.type,
    taxMode: TAX_MODE_LABEL[party.taxRegistrationMode],
    taxNumber: party.taxNumber,
    cr: party.commercialRegistration,
    phone: party.phone,
    email: party.email,
    country: party.country,
    city: party.city,
    // العنوان الوطني في خانة واحدة: رقم المبنى والشارع، الحي، الرمز البريدي
    address: [[party.buildingNumber, party.street].filter(Boolean).join(" "), party.district, party.postalCode].filter(Boolean).join(separator),
    status: party.status,
  }));
  const count = (mode: ExportParty["taxRegistrationMode"]) => parties.filter((party) => party.taxRegistrationMode === mode).length;
  const summary: Array<{ label: string; value: ReportCell }> = [
    // تسميات قصيرة تتسع في خانة الملخص في Excel (عمودا الترقيم والرقم) دون قص
    { label: "المسجلون ضريبيًا", value: count("registered_sa") },
    { label: "غير المسجلين", value: count("not_registered") },
    ...(isVendor ? [{ label: "غير المقيمين", value: count("non_resident") }] : []),
    { label: "النشطون", value: parties.filter((party) => party.status === "نشط").length },
  ];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const title = isVendor ? "قائمة الموردين" : "قائمة العملاء";
  return {
    title,
    subtitle: filtered ? "حسب البحث والفلاتر الحالية" : undefined,
    columns,
    rows,
    summary,
    landscape: true,
    theme: "statement" as const,
    fitRows: true,
    fileName: english ? `${isVendor ? "Vendors" : "Customers"}-List-${today}` : `${title.replace(/ /g, "-")}-${today}`,
  };
}

export const exportPartiesExcel = (kind: "customer" | "vendor", parties: ExportParty[], filtered: boolean) =>
  exportReportExcel(partiesReport(kind, parties, filtered));

/** PDF: نافذة الطباعة بالتصميم نفسه (عنوانها اسم ملف PDF المقترح). false إن منع المتصفح النافذة */
export const printPartiesPdf = (kind: "customer" | "vendor", parties: ExportParty[], filtered: boolean) =>
  printReport(partiesReport(kind, parties, filtered));

import { Fragment, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import {
  Users,
  Search,
  Eye,
  Edit,
  Trash2,
  Download,
  Columns3,
  Printer,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Banknote,
  CalendarClock,
  Wallet,
  CheckSquare,
  MinusSquare,
  Network,
  UserCog,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabaseClient";
import { PageHeader } from "@/components/SalesPageUI";
import EmployeeForm, { computeTotalSalary, emptyForm, mapRowToForm } from "./EmployeeForm";
import type { EmpFormData } from "./EmployeeForm";
import { EmployeePhoto, employeeFileName, isEmployeeStoragePath, openEmployeeFile } from "@/components/hr/employeeFiles";
import { exportReportExcel, printReport } from "@/lib/reportExport";
import ExportButtons from "@/components/ExportButtons";
import { loadOrgEnglishNames } from "@/lib/orgNames";
import EmployeeDeleteDialog, { type DeletableEmployee } from "@/components/hr/EmployeeDeleteDialog";
import BulkScheduleDialog from "@/components/hr/BulkScheduleDialog";
import BulkPaymentMethodDialog from "@/components/hr/BulkPaymentMethodDialog";
import EmployeesImportButton from "@/components/hr/EmployeesImportButton";
import BulkSectionDialog from "@/components/hr/BulkSectionDialog";
import BulkEmploymentTypeDialog from "@/components/hr/BulkEmploymentTypeDialog";
import { isSaudiNationality } from "@/lib/hrStatus";
import { canManagePerm } from "@/lib/authSession";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { fetchAllRows } from "@/lib/fetchAll";
import { isEmployeeActive } from "@/lib/employeeStatus";
import { useI18n } from "@/i18n";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import XlsxPopulate from "xlsx-populate/browser/xlsx-populate";

// ─── Constants ───────────────────────────────────────────────────────────────
// قائمة الموظفين للفعالين فقط؛ غير الفعال (غير فعال، منتهي، مستقيل…) في صفحة «الموظفون غير الفعالين»
const STATUSES = ["فعال", "إجازة"];

type OptionalColumn = "englishName" | "directorate" | "nationality" | "nationalId" | "hireDate" | "phone" | "email" | "workSchedule";
// فلتر جدول الدوام: موظفون بلا جدول
const NO_SCHEDULE = "__none__";

const OPTIONAL_COLUMNS: { key: OptionalColumn; label: string }[] = [
  { key: "englishName", label: "الاسم بالإنجليزية" },
  { key: "directorate", label: "الإدارة" },
  { key: "nationality", label: "الجنسية" },
  { key: "nationalId", label: "رقم الهوية" },
  { key: "hireDate", label: "تاريخ التعيين" },
  { key: "phone", label: "رقم الجوال" },
  { key: "email", label: "البريد الإلكتروني" },
  { key: "workSchedule", label: "جدول الدوام" },
];

const STATUS_COLORS: Record<string, string> = {
  "فعال": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "نشط": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "غير فعال": "bg-slate-100 text-slate-600 border-slate-200",
  "غير نشط": "bg-slate-100 text-slate-600 border-slate-200",
  "إجازة": "bg-amber-50 text-amber-700 border-amber-200",
  "منتهي": "bg-rose-50 text-rose-700 border-rose-200",
};

const EXPORT_ENGLISH_VALUES: Record<string, string> = {
  "شركة إدارة العياف للمقاولات": "Idarat Al Ayaf For Contracting",
  "الفرع الرئيسي": "Main Branch",
  "الإدارة العليا": "Executive Management",
  "إدارة الموارد البشرية": "Human Resources Management",
  "قسم الموارد البشرية": "Human Resources Department",
  "الموارد البشرية": "Human Resources",
  "إدارة المالية": "Finance Management",
  "قسم المالية": "Finance Department",
  "المحاسبة": "Accounting",
  "إدارة التشغيل": "Operations Management",
  "الصيانة والتشغيل": "Maintenance and Operations",
  "إدارة المبيعات": "Sales Management",
  "المبيعات": "Sales",
  "تقنية المعلومات": "Information Technology",
  "عامل نظافة": "Cleaner",
  "المملكة العربية السعودية": "Saudi Arabia", "الإمارات العربية المتحدة": "United Arab Emirates",
  "البحرين": "Bahrain", "الكويت": "Kuwait", "عُمان": "Oman", "قطر": "Qatar",
  "مصر": "Egypt", "السودان": "Sudan", "جنوب السودان": "South Sudan", "ليبيا": "Libya",
  "تونس": "Tunisia", "الجزائر": "Algeria", "المغرب": "Morocco", "موريتانيا": "Mauritania",
  "الصومال": "Somalia", "جيبوتي": "Djibouti", "جزر القمر": "Comoros", "سوريا": "Syria",
  "الأردن": "Jordan", "لبنان": "Lebanon", "فلسطين": "Palestine", "العراق": "Iraq", "اليمن": "Yemen",
  "الهند": "India", "باكستان": "Pakistan", "بنغلاديش": "Bangladesh", "سريلانكا": "Sri Lanka",
  "نيبال": "Nepal", "بوتان": "Bhutan", "أفغانستان": "Afghanistan", "المالديف": "Maldives",
  "الفلبين": "Philippines", "إندونيسيا": "Indonesia", "ماليزيا": "Malaysia", "تايلاند": "Thailand",
  "فيتنام": "Vietnam", "ميانمار": "Myanmar", "الصين": "China", "اليابان": "Japan", "كوريا الجنوبية": "South Korea",
  "إثيوبيا": "Ethiopia", "إريتريا": "Eritrea", "كينيا": "Kenya", "أوغندا": "Uganda",
  "تنزانيا": "Tanzania", "نيجيريا": "Nigeria", "غانا": "Ghana", "السنغال": "Senegal",
  "الكاميرون": "Cameroon", "جنوب أفريقيا": "South Africa", "تركيا": "Turkey", "إيران": "Iran",
  "أذربيجان": "Azerbaijan", "أوزبكستان": "Uzbekistan", "كازاخستان": "Kazakhstan",
  "روسيا": "Russia", "أوكرانيا": "Ukraine", "المملكة المتحدة": "United Kingdom", "فرنسا": "France",
  "ألمانيا": "Germany", "إيطاليا": "Italy", "إسبانيا": "Spain", "هولندا": "Netherlands",
  "السويد": "Sweden", "اليونان": "Greece", "الولايات المتحدة": "United States", "كندا": "Canada",
  "المكسيك": "Mexico", "البرازيل": "Brazil", "الأرجنتين": "Argentina", "أستراليا": "Australia",
  "نيوزيلندا": "New Zealand", "أخرى": "Other",
  // الجنسية بصيغة النسبة (سعودي/سعودية...) كما تُدخل في بعض الملفات
  "السعودية": "Saudi Arabia", "سعودي": "Saudi", "سعودية": "Saudi", "غير سعودي": "Non-Saudi", "غير سعودية": "Non-Saudi",
  "إماراتي": "Emirati", "إماراتية": "Emirati", "بحريني": "Bahraini", "بحرينية": "Bahraini", "كويتي": "Kuwaiti", "كويتية": "Kuwaiti",
  "عماني": "Omani", "عمانية": "Omani", "عُماني": "Omani", "عُمانية": "Omani", "قطري": "Qatari", "قطرية": "Qatari",
  "مصري": "Egyptian", "مصرية": "Egyptian", "سوداني": "Sudanese", "سودانية": "Sudanese", "يمني": "Yemeni", "يمنية": "Yemeni",
  "أردني": "Jordanian", "أردنية": "Jordanian", "سوري": "Syrian", "سورية": "Syrian", "لبناني": "Lebanese", "لبنانية": "Lebanese",
  "فلسطيني": "Palestinian", "فلسطينية": "Palestinian", "عراقي": "Iraqi", "عراقية": "Iraqi", "ليبي": "Libyan", "ليبية": "Libyan",
  "مغربي": "Moroccan", "مغربية": "Moroccan", "تونسي": "Tunisian", "تونسية": "Tunisian", "جزائري": "Algerian", "جزائرية": "Algerian",
  "موريتاني": "Mauritanian", "موريتانية": "Mauritanian", "صومالي": "Somali", "صومالية": "Somali",
  "هندي": "Indian", "هندية": "Indian", "باكستاني": "Pakistani", "باكستانية": "Pakistani", "بنغلاديشي": "Bangladeshi", "بنغلاديشية": "Bangladeshi",
  "سريلانكي": "Sri Lankan", "سريلانكية": "Sri Lankan", "نيبالي": "Nepali", "نيبالية": "Nepali", "أفغاني": "Afghan", "أفغانية": "Afghan",
  "فلبيني": "Filipino", "فلبينية": "Filipino", "إندونيسي": "Indonesian", "إندونيسية": "Indonesian",
  "إثيوبي": "Ethiopian", "إثيوبية": "Ethiopian", "إريتري": "Eritrean", "إريترية": "Eritrean", "كيني": "Kenyan", "كينية": "Kenyan",
  "أوغندي": "Ugandan", "أوغندية": "Ugandan", "نيجيري": "Nigerian", "نيجيرية": "Nigerian", "تركي": "Turkish", "تركية": "Turkish",
};

const toDeletable = (employee: EmpFormData): DeletableEmployee => ({
  id: employee.id,
  empId: employee.empId,
  name: employee.name || employee.firstName,
  email: employee.email,
  status: employee.status,
});

// ─── Main Component ──────────────────────────────────────────────────────────
/** نوع التوظيف «أساسي» (على كفالة الشركة): الفارغ يُعد أساسيًا كما في ملف الموظف، والهمزة لا تفرق (اساسي) */
const isBasicEmployee = (employee: EmpFormData) => {
  const type = employee.employmentType.trim().replace(/[أإآ]/g, "ا");
  return type === "" || type === "اساسي";
};

/**
 * قائمة الموظفين. scope="basic" (HR-21): «الموظفون الأساسيون» على كفالة الشركة، بكل أدوات القائمة نفسها.
 */
export default function HREmployees({ scope }: { scope?: "basic" } = {}) {
  const { t, direction, locale, formatNumber } = useI18n();
  const basicOnly = scope === "basic";
  const listTitle = basicOnly ? t("الموظفون الأساسيون") : t("قائمة الموظفين");
  const { permissions } = useRolePermissions();
  // تغيير جدول الدوام تعديل لملفات الموظفين: لمن يدير الموظفين (قاعدة البيانات تفرض ذلك أيضًا)
  const canManageEmployees = canManagePerm(permissions, "hr.employees", "module.hr");
  const [employees, setEmployees] = useState<EmpFormData[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<{ id: string; name: string; nameEn: string }[]>([]);
  // الإدارات (departments): لفلتر «الإدارة» واستثناء إدارة كاملة من التحديد
  const [administrationOptions, setAdministrationOptions] = useState<{ id: string; name: string; nameEn: string }[]>([]);
  const [bulkScheduleOpen, setBulkScheduleOpen] = useState(false);
  const [bulkPaymentOpen, setBulkPaymentOpen] = useState(false);
  const [bulkSectionOpen, setBulkSectionOpen] = useState(false);
  const [bulkTypeOpen, setBulkTypeOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  // من سيُحذف (موظف واحد من زر الحذف، أو المحددون من زر الحذف الجماعي)
  const [deleteTargets, setDeleteTargets] = useState<DeletableEmployee[] | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const isNewRoute = location.pathname.replace(/\/+$/, "").endsWith("/employees/new");
  const [mode, setMode] = useState<"list" | "create" | "edit" | "view">(isNewRoute ? "create" : "list");
  const [selected, setSelected] = useState<EmpFormData | null>(null);
  const [loading, setLoading] = useState(false);
  // أسماء الفروع والإدارات والأقسام والمسميات بالإنجليزية (name_en) في الواجهة الإنجليزية
  const [orgEnglish, setOrgEnglish] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    if (locale !== "en") return;
    let active = true;
    loadOrgEnglishNames().then((names) => { if (active) setOrgEnglish(names); }).catch(() => undefined);
    return () => { active = false; };
  }, [locale]);
  const orgName = (value: string) => {
    const raw = value.trim();
    if (!raw || locale !== "en") return value;
    return orgEnglish.get(raw) || t(raw);
  };

  // Filters
  const [fSearch, setFSearch] = useState("");
  const [fDepartment, setFDepartment] = useState("");
  const [fNationalId, setFNationalId] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fAdministration, setFAdministration] = useState("");
  const [fNationality, setFNationality] = useState<"" | "saudi" | "non-saudi" | "unknown">("");
  const [fSchedule, setFSchedule] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // من صار غير فعال، أو لم يعد أساسيًا في صفحة الأساسيين، يخرج من التحديد فلا يُطبع ولا يُعدَّل تحت عنوان القائمة
  useEffect(() => {
    setSelectedIds((current) => {
      const allowed = new Set(employees.filter((employee) => isEmployeeActive(employee.status) && (!basicOnly || isBasicEmployee(employee))).map((employee) => employee.id));
      const next = new Set([...current].filter((id) => allowed.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [basicOnly, employees]);
  const [visibleColumns, setVisibleColumns] = useState<Record<OptionalColumn, boolean>>({
    englishName: false,
    directorate: true,
    nationality: true,
    nationalId: true,
    hireDate: true,
    phone: true,
    email: true,
    workSchedule: true,
  });

  useEffect(() => {
    if (isNewRoute) setMode("create");
  }, [isNewRoute]);

  const backToList = () => {
    setMode("list");
    if (isNewRoute) navigate("/hr/employees", { replace: true });
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        // كل الموظفين على دفعات (لا يُقطع العدد عند حد 1000 صف)
        const [employeeResult, departmentResult, administrationResult] = await Promise.all([
          fetchAllRows<Record<string, any>>((from, to) =>
            supabase.from("employees").select("*").order("created_at", { ascending: false }).order("id").range(from, to))
            .then((data) => ({ data, error: null }), (error) => ({ data: null, error })),
          supabase.from("org_sections").select("id, name, name_en").order("name"),
          supabase.from("departments").select("id, name, name_en").order("name"),
        ]);
        if (!employeeResult.error && employeeResult.data) setEmployees(employeeResult.data.map(mapRowToForm));
        if (!departmentResult.error) {
          setDepartmentOptions((departmentResult.data ?? []).map((row) => ({
            id: String(row.id),
            name: String(row.name),
            nameEn: String(row.name_en ?? ""),
          })));
        }
        if (!administrationResult.error) {
          setAdministrationOptions((administrationResult.data ?? []).map((row) => ({
            id: String(row.id),
            name: String(row.name),
            nameEn: String(row.name_en ?? ""),
          })));
        }
      } catch {
        // no-op
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [refreshKey]);

  // غير الفعالين في نطاق الصفحة (للرابط إلى صفحتهم)
  const inactiveCount = useMemo(
    () => employees.filter((employee) => !isEmployeeActive(employee.status) && (!basicOnly || isBasicEmployee(employee))).length,
    [basicOnly, employees],
  );

  const filtered = useMemo(() => employees.filter((employee) => {
    if (!isEmployeeActive(employee.status)) return false;
    if (basicOnly && !isBasicEmployee(employee)) return false;
    const keyword = fSearch.trim().toLowerCase();
    if (keyword && ![employee.name, employee.firstName, employee.empId, employee.accountTitle, employee.phone, employee.email, employee.nationalId]
      .some((value) => value.toLowerCase().includes(keyword))) return false;

    const selectedDepartment = departmentOptions.find((item) => item.id === fDepartment);
    if (
      fDepartment
      && employee.sectionId !== fDepartment
      && employee.department.trim() !== selectedDepartment?.name.trim()
    ) return false;

    const nationalIdKeyword = fNationalId.replace(/\D/g, "");
    const employeeNationalId = employee.nationalId.replace(/\D/g, "");
    if (nationalIdKeyword && !employeeNationalId.includes(nationalIdKeyword)) return false;
    if (fStatus && employee.status !== fStatus) return false;

    const selectedAdministration = administrationOptions.find((item) => item.id === fAdministration);
    if (
      fAdministration
      && employee.departmentId !== fAdministration
      && employee.directorate.trim() !== selectedAdministration?.name.trim()
    ) return false;
    if (fNationality === "saudi" && !isSaudiNationality(employee.nationality)) return false;
    // الجنسية الفارغة «غير محددة»: لا تُعد سعودية ولا غير سعودية
    if (fNationality === "non-saudi" && (isSaudiNationality(employee.nationality) || !employee.nationality.trim())) return false;
    if (fNationality === "unknown" && employee.nationality.trim()) return false;
    if (fSchedule === NO_SCHEDULE ? employee.workSchedule.trim() !== "" : fSchedule && employee.workSchedule.trim() !== fSchedule) return false;
    return true;
  }), [administrationOptions, basicOnly, departmentOptions, employees, fSearch, fDepartment, fNationalId, fStatus, fAdministration, fNationality, fSchedule]);

  // جداول الدوام الموجودة في ملفات الموظفين (لفلتر الجدول)
  const scheduleOptions = useMemo(
    () => [...new Set(employees.map((employee) => employee.workSchedule.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar")),
    [employees],
  );

  useEffect(() => {
    setPage(1);
  }, [fSearch, fDepartment, fNationalId, fStatus, fAdministration, fNationality, fSchedule, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * pageSize;
  const pageData = filtered.slice(pageStart, pageStart + pageSize);
  const visibleColumnCount = 8 + Object.values(visibleColumns).filter(Boolean).length;
  const allPageSelected = pageData.length > 0 && pageData.every((employee) => selectedIds.has(employee.id));

  const exportPreservedEnglishTemplate = async () => {
    if (!filtered.length) {
      toast({ title: t("لا توجد بيانات للتصدير") });
      return;
    }

    const templateUrl = "/employee-template.xlsx";
    const dayName = new Date().toLocaleDateString("en-US", { weekday: "long" });
    const containsArabic = (value: string) => /[\u0600-\u06ff]/.test(value);
    const englishValue = (value: string | null | undefined, fallback = "-") => {
      const clean = String(value ?? "").trim();
      if (!clean) return fallback;
      return EXPORT_ENGLISH_VALUES[clean] || (!containsArabic(clean) ? clean : fallback);
    };
    const statusInEnglish: Record<string, string> = {
      "فعال": "Active", "نشط": "Active", active: "Active",
      "غير فعال": "Inactive", "غير نشط": "Inactive",
      "إجازة": "On Leave", "منتهي": "Terminated",
    };

    try {
      const [response, branchResult, departmentResult, jobResult, sectionResult] = await Promise.all([
        fetch(templateUrl),
        supabase.from("branches").select("id, name, name_en"),
        supabase.from("departments").select("id, name, name_en"),
        supabase.from("hr_jobs").select("name, name_en"),
        supabase.from("org_sections").select("id, name, name_en"),
      ]);
      if (!response.ok) throw new Error("Unable to download the Excel template");

      const branchesById = new Map((branchResult.data ?? []).map((row) => [
        String(row.id),
        englishValue(String(row.name_en ?? ""), englishValue(String(row.name ?? ""), "Not specified")),
      ]));
      const departmentsById = new Map((departmentResult.data ?? []).map((row) => [
        String(row.id),
        englishValue(String(row.name_en ?? ""), englishValue(String(row.name ?? ""), "Not specified")),
      ]));
      const jobsByName = new Map((jobResult.data ?? []).map((row) => [
        String(row.name ?? "").trim(),
        englishValue(String(row.name_en ?? ""), englishValue(String(row.name ?? ""), "Not specified")),
      ]));
      const sectionsById = new Map((sectionResult.data ?? []).map((row) => [
        String(row.id),
        englishValue(String(row.name_en ?? ""), englishValue(String(row.name ?? ""), "Not specified")),
      ]));

      const workbook = await XlsxPopulate.fromDataAsync(await response.arrayBuffer());
      const worksheet = workbook.sheet(0);
      const values = worksheet.usedRange().value();
      const headerIndex = values.findIndex((row) => row.some((value) => {
        const label = String(value ?? "").toLowerCase();
        return label.includes("employee") && (label.includes("id") || label.includes("name"));
      }));
      if (headerIndex < 0) throw new Error("The employee header row was not found in the template");

      const headers = values[headerIndex].map((value) => String(value ?? "").trim());
      const dataColumnIndex = headers.findIndex((header) => header.toLowerCase() === "data");
      if (dataColumnIndex >= 0) {
        worksheet.column(dataColumnIndex + 1).hidden(true);
        headers.splice(dataColumnIndex, 1);
      }
      const visibleColumnNumbers = values[headerIndex]
        .map((_, index) => index)
        .filter((index) => index !== dataColumnIndex);
      const templateDataRow = Math.min(headerIndex + 2, values.length);
      const templateStyleNames = [
        "bold", "italic", "underline", "strikethrough", "subscript", "superscript",
        "fontSize", "fontFamily", "fontGenericFamily", "fontColor", "fontScheme",
        "horizontalAlignment", "verticalAlignment", "wrapText", "shrinkToFit",
        "textDirection", "textRotation", "indent", "justifyLastLine", "fill",
        "numberFormat", "border", "borderColor", "borderStyle",
        "diagonalBorderDirection",
      ];
      const templateStyles = visibleColumnNumbers.map((columnIndex) =>
        worksheet.cell(templateDataRow, columnIndex + 1).style(templateStyleNames)
      );

      const valueForHeader = (employee: EmpFormData, header: string, index: number): string | number => {
        const key = header.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (["no", "number", "srno", "serial", "sno"].includes(key)) return index + 1;
        if (key.includes("employeeid") || key.includes("employeeno") || key === "id") return employee.empId || employee.accountTitle || "-";
        if (key.includes("arabicname")) return "-";
        if (key.includes("name")) return englishValue(employee.firstName, englishValue(employee.name, employee.empId || "-"));
        if (key.includes("status")) return statusInEnglish[employee.status] || englishValue(employee.status, "Not specified");
        if (key.includes("branch")) return branchesById.get(employee.branchId) || englishValue(employee.branch, "Not specified");
        if (key.includes("management") || key.includes("directorate")) return departmentsById.get(employee.departmentId) || englishValue(employee.directorate, "Not specified");
        if (key.includes("department") || key.includes("section")) return sectionsById.get(employee.sectionId) || englishValue(employee.department, "Not specified");
        if (key.includes("jobtitle") || key.includes("designation") || key.includes("position")) return jobsByName.get(employee.jobTitle.trim()) || englishValue(employee.jobTitle, "Not specified");
        if (key.includes("nationality")) return englishValue(employee.nationality, "Not specified");
        if (key.includes("nationalid") || key.includes("identity")) return employee.nationalId || "-";
        if (key.includes("hiredate") || key.includes("joiningdate")) return employee.hireDate || "-";
        if (key.includes("mobile") || key.includes("phone")) return employee.phone || "-";
        if (key.includes("email")) return englishValue(employee.email);
        return "-";
      };

      const dataStartRow = headerIndex + 2;
      const rowsToClear = Math.max(values.length - headerIndex - 1, filtered.length);
      for (let offset = 0; offset < rowsToClear; offset += 1) {
        visibleColumnNumbers.forEach((columnIndex) => worksheet.cell(dataStartRow + offset, columnIndex + 1).value(null));
      }
      filtered.forEach((employee, employeeIndex) => {
        visibleColumnNumbers.forEach((columnIndex, visibleIndex) => {
          const cell = worksheet.cell(dataStartRow + employeeIndex, columnIndex + 1);
          cell.value(valueForHeader(employee, headers[visibleIndex], employeeIndex));
          if (templateStyles[visibleIndex]) cell.style(templateStyles[visibleIndex]);
        });
      });

      values.slice(0, headerIndex).forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
        const text = String(value ?? "");
        if (text.toLowerCase().includes("employee") && text.toLowerCase().includes("list")) {
          worksheet.cell(rowIndex + 1, columnIndex + 1).value(`EMPLOYEE LIST — ${dayName.toUpperCase()}`);
        }
      }));

      const output = await workbook.outputAsync();
      const url = URL.createObjectURL(output);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Employee_List_${dayName}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (exportError) {
      toast({ title: "Excel export failed", description: exportError instanceof Error ? exportError.message : "Unable to generate the employee report", variant: "destructive" });
    }
  };

  // التصدير والطباعة: كل المحددين إن وُجد تحديد (ولو أخفاهم الفلتر الحالي؛ التحديد يبقى بين الفلاتر)، وإلا كل نتائج الفلتر
  const outputRows = selectedIds.size ? employees.filter((employee) => selectedIds.has(employee.id)) : filtered;

  // EXP-01: تقرير الموظفين نفسه للطباعة/PDF وExcel: أعمدة الطباعة المعتادة، والاختيارية منها (الإدارة، الجنسية، الهوية،
  // التعيين، الجوال) حسب ظهورها في الجدول. السجل الكامل بالبريد وجدول الدوام من أيقونة التنزيل في شريط الجدول.
  const employeesReport = () => {
    // العروض بوحدة أعمدة Excel محسوبة لخط الطباعة (Tahoma عريض 12.5 على A4 أفقية، فمجموعها لا يتجاوز 220 مع كل
    // الأعمدة): رقم الهوية والتاريخ والجوال الدولي (+966...) في سطر واحد بهامش، والأسماء والمسميات تلتف بين الكلمات
    const columns = [
      { key: "number", label: t("الرقم الوظيفي"), width: 16 },
      { key: "name", label: t("الاسم"), width: 26 },
      { key: "branch", label: t("الفرع"), width: 16 },
      ...(visibleColumns.directorate ? [{ key: "directorate", label: t("الإدارة"), width: 18 }] : []),
      { key: "department", label: t("القسم"), width: 18 },
      { key: "jobTitle", label: t("المسمى الوظيفي"), width: 18 },
      ...(visibleColumns.nationality ? [{ key: "nationality", label: t("الجنسية"), width: 15 }] : []),
      ...(visibleColumns.nationalId ? [{ key: "nationalId", label: t("رقم الهوية"), width: 20 }] : []),
      ...(visibleColumns.hireDate ? [{ key: "hireDate", label: t("تاريخ التعيين"), width: 19 }] : []),
      // الجوال من اليسار إلى اليمين حتى في الجدول العربي فلا تنتقل «+» في الأرقام الدولية إلى آخرها
      ...(visibleColumns.phone ? [{ key: "phone", label: t("رقم الجوال"), width: 25, ltr: true }] : []),
      { key: "status", label: t("الحالة"), width: 10 },
    ];
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
    return {
      title: listTitle,
      // العدد في سطر البيانات («عدد السجلات»)، فلا يتكرر هنا
      subtitle: selectedIds.size ? t("الموظفون المحددون") : t("حسب الفلتر الحالي"),
      columns,
      rows: outputRows.map((employee) => ({
        number: employee.accountTitle && employee.accountTitle !== employee.empId ? `${employee.accountTitle} (${employee.empId})` : employee.empId,
        name: locale === "en" ? employee.firstName || employee.name : employee.name || employee.firstName,
        branch: orgName(employee.branch),
        directorate: orgName(employee.directorate),
        department: orgName(employee.department),
        jobTitle: orgName(employee.jobTitle),
        nationality: employee.nationality ? t(employee.nationality) : "",
        nationalId: employee.nationalId,
        hireDate: employee.hireDate,
        phone: employee.phone,
        status: t(employee.status),
      })),
      fileName: locale === "en" ? `Employees-List-${today}` : `قائمة-الموظفين-${today}`,
      landscape: true,
      // Excel: ارتفاع الصف بقدر الاسم أو المسمى الطويل فلا يُقص، والطباعة: عمود الترقيم يتسع لـ 100 صف فأكثر
      fitRows: true,
    };
  };

  const printEmployees = () => {
    if (!outputRows.length) {
      toast({ title: t("لا توجد بيانات للطباعة") });
      return;
    }
    const opened = printReport(employeesReport());
    if (!opened) toast({ title: t("تعذر فتح نافذة الطباعة"), description: t("اسمح بالنوافذ المنبثقة لهذا الموقع"), variant: "destructive" });
  };

  // Excel بالتصميم نفسه للطباعة (الشعاران والعنوان ورأس ملوّن) وبلغة الواجهة
  const exportEmployeesListExcel = async () => {
    if (!outputRows.length) {
      toast({ title: t("لا توجد بيانات للتصدير") });
      return;
    }
    await exportReportExcel(employeesReport());
  };

  const exportSafeEmployeesExcel = async () => {
    if (!outputRows.length) {
      toast({ title: t("لا توجد بيانات للتصدير") });
      return;
    }

    // بلغة الواجهة: في الإنجليزية عناوين وقيم إنجليزية من اليسار، وفي العربية عناوين وقيم عربية من اليمين
    const english = locale === "en";
    const reportDate = new Date();
    const dateLabel = `${reportDate.getFullYear()}-${String(reportDate.getMonth() + 1).padStart(2, "0")}-${String(reportDate.getDate()).padStart(2, "0")}`;
    const dayName = reportDate.toLocaleDateString(english ? "en-US" : "ar-SA", { weekday: "long" });
    const containsArabic = (value: string) => /[\u0600-\u06ff]/.test(value);
    const englishValue = (value: string | null | undefined, fallback = "-") => {
      const clean = String(value ?? "").trim();
      if (!clean) return fallback;
      return EXPORT_ENGLISH_VALUES[clean] || (!containsArabic(clean) ? clean : fallback);
    };
    const statusInEnglish: Record<string, string> = {
      "فعال": "Active", "نشط": "Active", active: "Active",
      "غير فعال": "Inactive", "غير نشط": "Inactive",
      "إجازة": "On Leave", "منتهي": "Terminated",
    };

    try {
      const [branchResult, departmentResult, jobResult, sectionResult] = await Promise.all([
        supabase.from("branches").select("id, name, name_en"),
        supabase.from("departments").select("id, name, name_en"),
        supabase.from("hr_jobs").select("name, name_en"),
        supabase.from("org_sections").select("id, name, name_en"),
      ]);
      const firstError = branchResult.error ?? departmentResult.error ?? jobResult.error ?? sectionResult.error;
      if (firstError) throw firstError;

      const arabicValue = (value: string | null | undefined, fallback = "-") => String(value ?? "").trim() || fallback;
      const orgValue = (row: { name?: unknown; name_en?: unknown }) => english
        ? englishValue(String(row.name_en ?? ""), englishValue(String(row.name ?? ""), "Not specified"))
        : arabicValue(String(row.name ?? ""), "غير محدد");
      const branchesById = new Map((branchResult.data ?? []).map((row) => [String(row.id), orgValue(row)]));
      const departmentsById = new Map((departmentResult.data ?? []).map((row) => [String(row.id), orgValue(row)]));
      const sectionsById = new Map((sectionResult.data ?? []).map((row) => [String(row.id), orgValue(row)]));
      const jobsByName = new Map((jobResult.data ?? []).map((row) => [String(row.name ?? "").trim(), orgValue(row)]));
      const headers = english
        ? ["No.", "Employee ID", "Employee Name", "Status", "Branch", "Management", "Department", "Job Title", "Nationality", "National ID", "Hire Date", "Mobile Number", "Email Address"]
        : ["م", "الرقم الوظيفي", "اسم الموظف", "الحالة", "الفرع", "الإدارة", "القسم", "المسمى الوظيفي", "الجنسية", "رقم الهوية", "تاريخ التعيين", "رقم الجوال", "البريد الإلكتروني"];
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Idarat Al Ayaf Management System";
      workbook.created = reportDate;
      workbook.modified = reportDate;
      const worksheet = workbook.addWorksheet(english ? "Employees" : "الموظفون", { views: [{ state: "frozen", ySplit: 5, rightToLeft: !english }] });
      const lastColumn = headers.length;

      worksheet.mergeCells(1, 1, 1, lastColumn);
      worksheet.getCell(1, 1).value = english ? `EMPLOYEE LIST — ${dayName.toUpperCase()}` : `قائمة الموظفين — ${dayName}`;
      worksheet.mergeCells(2, 1, 2, lastColumn);
      worksheet.getCell(2, 1).value = english ? "Al Ayaf Contracting Management Company | Master employee register" : "شركة إدارة العياف للمقاولات | السجل الرئيسي للموظفين";
      worksheet.mergeCells(3, 1, 3, lastColumn);
      worksheet.getCell(3, 1).value = english
        ? `Last updated: ${dateLabel} | Use the filter arrows to search and sort records.`
        : `آخر تحديث: ${dateLabel} | استخدم أسهم التصفية للبحث وترتيب السجلات.`;
      worksheet.getRow(4).height = 8;
      worksheet.addRow(headers);

      outputRows.forEach((employee, index) => {
        worksheet.addRow(english ? [
          index + 1,
          employee.empId || employee.accountTitle || "-",
          englishValue(employee.firstName, englishValue(employee.name, employee.empId || "-")),
          statusInEnglish[employee.status] || englishValue(employee.status, "Not specified"),
          branchesById.get(employee.branchId) || englishValue(employee.branch, "Not specified"),
          departmentsById.get(employee.departmentId) || englishValue(employee.directorate, "Not specified"),
          sectionsById.get(employee.sectionId) || englishValue(employee.department, "Not specified"),
          jobsByName.get(employee.jobTitle.trim()) || englishValue(employee.jobTitle, "Not specified"),
          englishValue(employee.nationality, "Not specified"),
          employee.nationalId || "-",
          employee.hireDate || "-",
          employee.phone || "-",
          englishValue(employee.email),
        ] : [
          index + 1,
          employee.empId || employee.accountTitle || "-",
          arabicValue(employee.name, arabicValue(employee.firstName, employee.empId || "-")),
          arabicValue(employee.status, "غير محدد"),
          branchesById.get(employee.branchId) || arabicValue(employee.branch, "غير محدد"),
          departmentsById.get(employee.departmentId) || arabicValue(employee.directorate, "غير محدد"),
          sectionsById.get(employee.sectionId) || arabicValue(employee.department, "غير محدد"),
          jobsByName.get(employee.jobTitle.trim()) || arabicValue(employee.jobTitle, "غير محدد"),
          arabicValue(employee.nationality, "غير محدد"),
          employee.nationalId || "-",
          employee.hireDate || "-",
          employee.phone || "-",
          arabicValue(employee.email),
        ]);
      });

      worksheet.columns = [8, 16, 28, 14, 22, 24, 24, 26, 18, 18, 16, 18, 30].map((width) => ({ width }));
      worksheet.getRow(1).height = 42;
      worksheet.getRow(2).height = 24;
      worksheet.getRow(3).height = 22;
      worksheet.getRow(5).height = 30;
      worksheet.getCell(1, 1).font = { bold: true, size: 22, color: { argb: "FFFFFFFF" } };
      worksheet.getCell(1, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF12324A" } };
      worksheet.getCell(1, 1).alignment = { horizontal: english ? "left" : "right", vertical: "middle" };
      worksheet.getCell(2, 1).font = { italic: true, size: 12, color: { argb: "FF607080" } };
      worksheet.getCell(3, 1).font = { size: 10, color: { argb: "FF607080" } };
      worksheet.getRow(5).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF087B68" } };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        cell.border = { top: { style: "thin", color: { argb: "FFFFFFFF" } }, bottom: { style: "thin", color: { argb: "FFFFFFFF" } }, left: { style: "thin", color: { argb: "FFFFFFFF" } }, right: { style: "thin", color: { argb: "FFFFFFFF" } } };
      });
      for (let rowNumber = 6; rowNumber <= worksheet.rowCount; rowNumber += 1) {
        const row = worksheet.getRow(rowNumber);
        row.height = 22;
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowNumber % 2 === 0 ? "FFF1F7F5" : "FFFFFFFF" } };
          cell.border = { bottom: { style: "thin", color: { argb: "FFD9E5E1" } } };
        });
      }
      worksheet.autoFilter = { from: { row: 5, column: 1 }, to: { row: Math.max(5, worksheet.rowCount), column: lastColumn } };
      worksheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

      const output = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = english ? `Employee_List_${dateLabel}_${dayName}.xlsx` : `قائمة_الموظفين_${dateLabel}_${dayName}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (exportError) {
      toast({ title: t("تعذر تصدير ملف Excel"), description: exportError instanceof Error ? exportError.message : t("تعذر إنشاء تقرير الموظفين"), variant: "destructive" });
    }
  };

  const exportExactEnglishTemplate = async () => {
    if (!filtered.length) {
      toast({ title: t("لا توجد بيانات للتصدير") });
      return;
    }

    const templateUrl = "/employee-template.xlsx";
    const reportDate = new Date();
    const dayName = reportDate.toLocaleDateString("en-US", { weekday: "long" });
    const containsArabic = (value: string) => /[\u0600-\u06ff]/.test(value);
    const englishValue = (value: string | null | undefined, fallback = "-") => {
      const clean = String(value ?? "").trim();
      return clean && !containsArabic(clean) ? clean : fallback;
    };
    const statusInEnglish: Record<string, string> = {
      "فعال": "Active", "نشط": "Active", active: "Active",
      "غير فعال": "Inactive", "غير نشط": "Inactive",
      "إجازة": "On Leave", "منتهي": "Terminated",
    };

    try {
      const response = await fetch(templateUrl);
      if (!response.ok) throw new Error("Unable to download the Excel template");
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await response.arrayBuffer());
      const worksheet = workbook.worksheets[0];
      if (!worksheet) throw new Error("The Excel template has no worksheet");

      let headerRowNumber = 0;
      worksheet.eachRow((row, rowNumber) => {
        if (headerRowNumber) return;
        const labels = row.values as unknown[];
        if (labels.some((value) => {
          const label = String(value ?? "").toLowerCase();
          return label.includes("employee") && (label.includes("id") || label.includes("name"));
        })) headerRowNumber = rowNumber;
      });
      if (!headerRowNumber) throw new Error("The employee header row was not found in the template");

      const headerRow = worksheet.getRow(headerRowNumber);
      let dataColumnNumber = 0;
      headerRow.eachCell((cell, columnNumber) => {
        if (String(cell.value ?? "").trim().toLowerCase() === "data") dataColumnNumber = columnNumber;
      });
      if (dataColumnNumber) worksheet.spliceColumns(dataColumnNumber, 1);

      const refreshedHeader = worksheet.getRow(headerRowNumber);
      const templateDataRow = worksheet.getRow(headerRowNumber + 1);
      const templateHeight = templateDataRow.height;
      const templateStyles = Array.from({ length: refreshedHeader.cellCount }, (_, index) => {
        const source = templateDataRow.getCell(index + 1);
        return {
          style: JSON.parse(JSON.stringify(source.style || {})),
          numFmt: source.numFmt,
        };
      });

      if (worksheet.rowCount > headerRowNumber) {
        worksheet.spliceRows(headerRowNumber + 1, worksheet.rowCount - headerRowNumber);
      }

      const valueForHeader = (employee: EmpFormData, header: string, index: number): string | number => {
        const key = header.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (["no", "number", "srno", "serial", "sno"].includes(key)) return index + 1;
        if (key.includes("employeeid") || key.includes("employeeno") || key === "id") return englishValue(employee.empId || employee.accountTitle);
        if (key.includes("arabicname")) return "-";
        if (key.includes("name")) return englishValue(employee.firstName, englishValue(employee.name, employee.empId || "-"));
        if (key.includes("status")) return statusInEnglish[employee.status] || englishValue(employee.status, "Not specified");
        if (key.includes("branch")) return englishValue(employee.branch, "Not specified");
        if (key.includes("directorate")) return englishValue(employee.directorate, "Not specified");
        if (key.includes("department") || key.includes("section")) return englishValue(employee.department, "Not specified");
        if (key.includes("jobtitle") || key.includes("designation") || key.includes("position")) return englishValue(employee.jobTitle, "Not specified");
        if (key.includes("nationality")) return englishValue(employee.nationality, "Not specified");
        if (key.includes("nationalid") || key.includes("identity")) return englishValue(employee.nationalId);
        if (key.includes("hiredate") || key.includes("joiningdate")) return employee.hireDate || "-";
        if (key.includes("mobile") || key.includes("phone")) return employee.phone || "-";
        if (key.includes("email")) return englishValue(employee.email);
        return "-";
      };

      const headers = Array.from({ length: refreshedHeader.cellCount }, (_, index) => String(refreshedHeader.getCell(index + 1).value ?? ""));
      filtered.forEach((employee, employeeIndex) => {
        const row = worksheet.addRow(headers.map((header) => valueForHeader(employee, header, employeeIndex)));
        row.height = templateHeight;
        row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
          const templateStyle = templateStyles[columnNumber - 1];
          if (!templateStyle) return;
          cell.style = JSON.parse(JSON.stringify(templateStyle.style));
          cell.numFmt = templateStyle.numFmt;
        });
      });

      worksheet.views = [{ state: "frozen", ySplit: headerRowNumber, rightToLeft: false }];
      worksheet.autoFilter = {
        from: { row: headerRowNumber, column: 1 },
        to: { row: headerRowNumber + filtered.length, column: refreshedHeader.cellCount },
      };
      worksheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        if (rowNumber >= headerRowNumber) return;
        row.eachCell((cell) => {
          const value = String(cell.value ?? "");
          if (value.toLowerCase().includes("employee") && value.toLowerCase().includes("list")) {
            cell.value = `EMPLOYEE LIST — ${dayName.toUpperCase()}`;
          }
        });
      });

      const output = await workbook.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `Employee_List_${dayName}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (exportError) {
      toast({ title: "Excel export failed", description: exportError instanceof Error ? exportError.message : "Unable to generate the employee report", variant: "destructive" });
    }
  };

  const exportEmployeesExcel = async () => {
    if (!filtered.length) {
      toast({ title: t("لا توجد بيانات للتصدير") });
      return;
    }

    const reportDate = new Date();
    const dayName = reportDate.toLocaleDateString("en-US", { weekday: "long" });
    const templateUrl = "https://cdn.builder.io/o/assets%2Fce04605038104603b965d31c7c18e8db%2Fa317a0e4cc5a46c7aee5892deb5ae568?alt=media&token=5d4d3e42-291d-42f8-b9a6-37c1c39cf412&apiKey=ce04605038104603b965d31c7c18e8db";
    const statusInEnglish: Record<string, string> = {
      "فعال": "Active",
      "نشط": "Active",
      "active": "Active",
      "غير فعال": "Inactive",
      "غير نشط": "Inactive",
      "إجازة": "On Leave",
      "منتهي": "Terminated",
    };
    const headers = [
      "No.", "Employee ID", "Arabic Name", "English Name",
      "Status", "Branch", "Directorate", "Department",
      "Job Title", "Nationality", "National ID",
      "Hire Date", "Mobile Number", "Email Address",
    ];
    const rows = filtered.map((employee, index) => [
      index + 1,
      employee.empId || employee.accountTitle || "—",
      employee.name || "—",
      employee.firstName || "—",
      statusInEnglish[employee.status] || employee.status || "Not specified",
      employee.branch || "—",
      employee.directorate || "—",
      employee.department || "—",
      employee.jobTitle || "—",
      employee.nationality || "—",
      employee.nationalId || "—",
      employee.hireDate || "—",
      employee.phone || "—",
      employee.email || "—",
    ]);
    const activeCount = filtered.filter((employee) => ["فعال", "نشط", "active"].includes(employee.status)).length;

    try {
      const response = await fetch(templateUrl);
      if (!response.ok) throw new Error("Template download failed");
      const template = XLSX.read(await response.arrayBuffer(), { type: "array", cellStyles: true });
      const worksheet = template.Sheets[template.SheetNames[0]];
      const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1:A1");
      const rawRows = XLSX.utils.sheet_to_json<(string | number)[]>(worksheet, { header: 1, defval: "" });
      const headerRow = rawRows.findIndex((row) => row.some((value) => {
        const label = String(value).trim().toLowerCase();
        return label.includes("employee") && (label.includes("id") || label.includes("name"));
      }));
      if (headerRow < 0) throw new Error("Template header was not found");

      const templateHeaders = rawRows[headerRow].map((value) => String(value).trim());
      const dataColumn = templateHeaders.findIndex((label) => label.toLowerCase() === "data");
      if (dataColumn >= 0) {
        for (let row = range.s.r; row <= range.e.r; row += 1) delete worksheet[XLSX.utils.encode_cell({ r: row, c: dataColumn })];
        worksheet["!cols"]?.splice(dataColumn, 1);
        worksheet["!merges"] = (worksheet["!merges"] || []).filter((merge) => !(merge.s.c <= dataColumn && merge.e.c >= dataColumn));
        range.e.c = Math.max(range.s.c, range.e.c - 1);
        templateHeaders.splice(dataColumn, 1);
      }

      const normalizeHeader = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
      const employeeValue = (employee: EmpFormData, header: string, index: number) => {
        const key = normalizeHeader(header);
        if (["no", "number", "srno", "serial", "sno"].includes(key)) return index + 1;
        if (key.includes("employeeid") || key.includes("employeeno") || key === "id") return employee.empId || employee.accountTitle || "-";
        if (key.includes("englishname")) return employee.firstName || employee.name || "-";
        if (key.includes("arabicname")) return employee.name || "-";
        if (key === "name" || key.includes("employeename")) return employee.firstName || employee.name || "-";
        if (key.includes("status")) return statusInEnglish[employee.status] || employee.status || "Not specified";
        if (key.includes("branch")) return employee.branch || "-";
        if (key.includes("directorate")) return employee.directorate || "-";
        if (key.includes("department") || key.includes("section")) return employee.department || "-";
        if (key.includes("jobtitle") || key.includes("designation") || key.includes("position")) return employee.jobTitle || "-";
        if (key.includes("nationality")) return employee.nationality || "-";
        if (key.includes("nationalid") || key.includes("identity")) return employee.nationalId || "-";
        if (key.includes("hiredate") || key.includes("joiningdate")) return employee.hireDate || "-";
        if (key.includes("mobile") || key.includes("phone")) return employee.phone || "-";
        if (key.includes("email")) return employee.email || "-";
        return "-";
      };

      const styleSourceRow = Math.min(headerRow + 1, range.e.r);
      const styleByColumn = templateHeaders.map((_, column) => worksheet[XLSX.utils.encode_cell({ r: styleSourceRow, c: column })]?.s);
      for (let row = headerRow + 1; row <= range.e.r; row += 1) {
        for (let column = range.s.c; column <= range.e.c; column += 1) delete worksheet[XLSX.utils.encode_cell({ r: row, c: column })];
      }
      filtered.forEach((employee, employeeIndex) => {
        templateHeaders.forEach((header, column) => {
          const address = XLSX.utils.encode_cell({ r: headerRow + 1 + employeeIndex, c: column });
          const value = employeeValue(employee, header, employeeIndex);
          worksheet[address] = { t: typeof value === "number" ? "n" : "s", v: value, s: styleByColumn[column] };
        });
      });
      range.e.r = headerRow + filtered.length;
      worksheet["!ref"] = XLSX.utils.encode_range(range);
      worksheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: headerRow, c: range.s.c }, { r: range.e.r, c: range.e.c }) };
      worksheet["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };
      worksheet["!rtl"] = false;
      template.Workbook = { ...(template.Workbook || {}), Views: [{ RTL: false }] };

      rawRows.slice(0, headerRow).forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
        if (typeof value !== "string" || !value.toLowerCase().includes("employee") || !value.toLowerCase().includes("list")) return;
        const address = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
        if (worksheet[address]) worksheet[address].v = `EMPLOYEE LIST — ${dayName.toUpperCase()}`;
      }));

      XLSX.writeFile(template, `Employee_List_${dayName}.xlsx`, { compression: true, cellStyles: true });
      return;
    } catch {
      toast({ title: "The exact template could not be loaded", description: "A matching professional English report was generated instead." });
    }

    const reportRows = [
      ["IDARAT AL AYAF FOR CONTRACTING"],
      [`EMPLOYEE LIST REPORT — ${dayName.toUpperCase()}`],
      [`Report Date: ${reportDate.toLocaleDateString("en-GB")}`, "", "", `Total Employees: ${filtered.length}`, "", "", `Active Employees: ${activeCount}`],
      [],
      headers,
      ...rows,
    ];

    const worksheet = XLSX.utils.aoa_to_sheet(reportRows);
    const lastColumn = headers.length - 1;
    const lastRow = reportRows.length - 1;
    worksheet["!rtl"] = false;
    worksheet["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: lastColumn } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: lastColumn } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: 2 } },
      { s: { r: 2, c: 3 }, e: { r: 2, c: 5 } },
      { s: { r: 2, c: 6 }, e: { r: 2, c: 8 } },
    ];
    worksheet["!cols"] = [
      { wch: 6 }, { wch: 16 }, { wch: 28 }, { wch: 26 }, { wch: 12 },
      { wch: 22 }, { wch: 24 }, { wch: 24 }, { wch: 26 }, { wch: 16 },
      { wch: 18 }, { wch: 16 }, { wch: 18 }, { wch: 30 },
    ];
    worksheet["!rows"] = [{ hpt: 30 }, { hpt: 25 }, { hpt: 22 }, { hpt: 8 }, { hpt: 26 }];
    worksheet["!freeze"] = { xSplit: 0, ySplit: 5 };
    worksheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 4, c: 0 }, { r: lastRow, c: lastColumn }) };
    worksheet["!margins"] = { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };

    const titleStyle = { font: { bold: true, sz: 18, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "075F94" } }, alignment: { horizontal: "center", vertical: "center" } };
    const subtitleStyle = { font: { bold: true, sz: 14, color: { rgb: "075F94" } }, alignment: { horizontal: "center", vertical: "center" } };
    const summaryStyle = { font: { bold: true, color: { rgb: "075F94" } }, fill: { fgColor: { rgb: "EAF4FA" } }, alignment: { horizontal: "center", vertical: "center" }, border: { top: { style: "thin", color: { rgb: "B8D4E5" } }, bottom: { style: "thin", color: { rgb: "B8D4E5" } }, left: { style: "thin", color: { rgb: "B8D4E5" } }, right: { style: "thin", color: { rgb: "B8D4E5" } } } };
    const headerStyle = { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "075F94" } }, alignment: { horizontal: "center", vertical: "center", wrapText: true }, border: { top: { style: "thin", color: { rgb: "FFFFFF" } }, bottom: { style: "thin", color: { rgb: "FFFFFF" } }, left: { style: "thin", color: { rgb: "FFFFFF" } }, right: { style: "thin", color: { rgb: "FFFFFF" } } } };
    if (worksheet.A1) worksheet.A1.s = titleStyle;
    if (worksheet.A2) worksheet.A2.s = subtitleStyle;
    ["A3", "D3", "G3"].forEach((address) => { if (worksheet[address]) worksheet[address].s = summaryStyle; });
    for (let column = 0; column <= lastColumn; column += 1) {
      const address = XLSX.utils.encode_cell({ r: 4, c: column });
      if (worksheet[address]) worksheet[address].s = headerStyle;
    }
    for (let row = 5; row <= lastRow; row += 1) {
      for (let column = 0; column <= lastColumn; column += 1) {
        const address = XLSX.utils.encode_cell({ r: row, c: column });
        if (!worksheet[address]) continue;
        worksheet[address].s = {
          fill: { fgColor: { rgb: row % 2 === 0 ? "F3F8FB" : "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center" },
          border: { bottom: { style: "thin", color: { rgb: "DCE6EC" } } },
        };
      }
    }

    const workbook = XLSX.utils.book_new();
    workbook.Workbook = { Views: [{ RTL: false }] };
    XLSX.utils.book_append_sheet(workbook, worksheet, "Employees");
    XLSX.writeFile(workbook, `Employee_List_${dayName}.xlsx`, { compression: true, cellStyles: true });
  };

  // تحديد كل نتائج الفلترة (كل الصفحات) أو إزالتها من التحديد: مثلًا غير السعوديين ثم إزالة إدارة الموارد البشرية
  const selectAllFiltered = () => setSelectedIds((current) => new Set([...current, ...filtered.map((employee) => employee.id)]));
  const unselectFiltered = () => setSelectedIds((current) => {
    const removed = new Set(filtered.map((employee) => employee.id));
    return new Set([...current].filter((id) => !removed.has(id)));
  });
  const filteredSelectedCount = filtered.filter((employee) => selectedIds.has(employee.id)).length;

  const togglePageSelection = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      pageData.forEach((employee) => allPageSelected ? next.delete(employee.id) : next.add(employee.id));
      return next;
    });
  };

  if (mode === "create") {
    return (
      <EmployeeForm
        mode="create"
        initialData={emptyForm()}
        onBack={backToList}
        onSaved={() => { backToList(); setRefreshKey((k) => k + 1); }}
      />
    );
  }

  if (mode === "edit" && selected) {
    return (
      <EmployeeForm
        mode="edit"
        initialData={selected}
        onBack={() => setMode("list")}
        onSaved={() => { setMode("list"); setRefreshKey((k) => k + 1); }}
      />
    );
  }

  if (mode === "view" && selected) {
    return <EmployeeView employee={selected} orgName={orgName} onBack={() => setMode("list")} onEdit={() => setMode("edit")} />;
  }

  return (
    <Layout>
      <div dir={direction} className="space-y-4">
        {/* ─── Header bar ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-gray-800 flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-600" />
              {listTitle}
            </h1>
            {basicOnly && <p className="mt-1 text-xs text-gray-500">{t("الموظفون على كفالة الشركة (نوع التوظيف: أساسي)")}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* EXP-01: تصدير القائمة الظاهرة إكسل وPDF */}
            <ExportButtons onExcel={exportEmployeesListExcel} onPdf={printEmployees} disabled={!outputRows.length} />
            {/* IMP-01: الاستيراد لمن يدير الموظفين (القاعدة تفرض ذلك عند الحفظ أيضًا) */}
            {canManageEmployees && <EmployeesImportButton onDone={() => setRefreshKey((k) => k + 1)} />}
            <button
              onClick={() => setMode("create")}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition shadow"
            >
              + {t("إضافة موظف جديد")}
            </button>
          </div>
        </div>

        {/* ─── Table Card ─────────────────────────────────────────────────── */}
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden" onClick={() => showColumnMenu && setShowColumnMenu(false)}>
          {/* Blue title bar */}
          <div className="bg-blue-700 px-4 py-2.5 flex items-center justify-between text-white">
            <span className="font-semibold text-sm">
              {listTitle} — {formatNumber(filtered.length)} {t("موظف")}
              {inactiveCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigate("/hr/employees/inactive")}
                  className="ms-2 rounded bg-white/15 px-2 py-0.5 text-xs font-normal hover:bg-white/25"
                  title={t("الموظفون غير الفعالين")}
                >
                  {t("غير الفعالين")}: {formatNumber(inactiveCount)}
                </button>
              )}
            </span>
            <div className="flex items-center gap-1">
              <button onClick={() => void exportSafeEmployeesExcel()} title={selectedIds.size ? t("تحميل السجل الكامل للمحددين (إكسل)") : t("تحميل السجل الكامل للموظفين (إكسل)")} className="p-1.5 rounded hover:bg-white/20 transition"><Download className="h-4 w-4" /></button>
              <button onClick={printEmployees} title={selectedIds.size ? t("طباعة المحددين") : t("طباعة")} className="p-1.5 rounded hover:bg-white/20 transition"><Printer className="h-4 w-4" /></button>
              <button onClick={() => setRefreshKey((k) => k + 1)} title={t("تحديث")} className="p-1.5 rounded hover:bg-white/20 transition"><RefreshCw className="h-4 w-4" /></button>
              {/* القائمة خارج بطاقة الجدول (Portal): لا يقصّها إطارها حين تقل الصفوف، وتبقى داخل الشاشة */}
              <Popover open={showColumnMenu} onOpenChange={setShowColumnMenu}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => e.stopPropagation()}
                    title={t("إظهار/إخفاء الأعمدة")}
                    className="p-1.5 rounded hover:bg-white/20 transition"
                  >
                    <Columns3 className="h-4 w-4" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="bottom"
                  align={direction === "rtl" ? "start" : "end"}
                  sideOffset={4}
                  collisionPadding={8}
                  dir={direction}
                  className="w-48 max-h-[calc(100vh-16px)] overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg p-2 space-y-1"
                  onClick={(e) => e.stopPropagation()}
                >
                    <p className="text-xs font-semibold text-gray-500 px-2 pb-1">{t("إظهار / إخفاء الأعمدة")}</p>
                    {OPTIONAL_COLUMNS.map(({ key, label }) => (
                      <label key={key} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
                        <input
                          type="checkbox"
                          checked={visibleColumns[key]}
                          onChange={() => setVisibleColumns((prev) => ({ ...prev, [key]: !prev[key] }))}
                          className="rounded"
                        />
                        {t(label)}
                      </label>
                    ))}
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Filters row */}
          <div className="px-4 py-2.5 border-b border-gray-100 bg-gray-50 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder={t("البحث بالاسم أو الرقم الوظيفي...")}
                value={fSearch}
                onChange={(e) => setFSearch(e.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white pe-8 ps-3 py-1.5 text-sm text-start focus:outline-none focus:border-blue-400"
              />
            </div>
            <select
              value={fDepartment}
              onChange={(e) => setFDepartment(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-right focus:outline-none focus:border-blue-400"
            >
              <option value="">{t("جميع الأقسام")}</option>
              {departmentOptions.map((department) => (
                <option key={department.id} value={department.id}>
                  {locale === "en" && department.nameEn ? department.nameEn : department.name}
                </option>
              ))}
            </select>
            <div className="relative min-w-[170px]">
              <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                inputMode="numeric"
                placeholder={t("البحث برقم الهوية...")}
                value={fNationalId}
                onChange={(e) => setFNationalId(e.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white pe-8 ps-3 py-1.5 text-sm text-start focus:outline-none focus:border-blue-400"
              />
            </div>
            <select
              value={fStatus}
              onChange={(e) => setFStatus(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-right focus:outline-none focus:border-blue-400"
            >
              <option value="">{t("جميع الحالات")}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{t(s)}</option>)}
            </select>
            <select
              value={fAdministration}
              onChange={(e) => setFAdministration(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-right focus:outline-none focus:border-blue-400"
            >
              <option value="">{t("جميع الإدارات")}</option>
              {administrationOptions.map((administration) => (
                <option key={administration.id} value={administration.id}>
                  {locale === "en" && administration.nameEn ? administration.nameEn : administration.name}
                </option>
              ))}
            </select>
            <select
              value={fNationality}
              onChange={(e) => setFNationality(e.target.value as "" | "saudi" | "non-saudi" | "unknown")}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-right focus:outline-none focus:border-blue-400"
            >
              <option value="">{t("كل الجنسيات")}</option>
              <option value="saudi">{t("سعودي")}</option>
              <option value="non-saudi">{t("غير سعودي")}</option>
              <option value="unknown">{t("جنسية غير محددة")}</option>
            </select>
            <select
              value={fSchedule}
              onChange={(e) => setFSchedule(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-right focus:outline-none focus:border-blue-400"
            >
              <option value="">{t("كل جداول الدوام")}</option>
              {scheduleOptions.map((name) => <option key={name} value={name}>{t(name)}</option>)}
              <option value={NO_SCHEDULE}>{t("بلا جدول")}</option>
            </select>
            <button
              onClick={() => { setFSearch(""); setFDepartment(""); setFNationalId(""); setFStatus(""); setFAdministration(""); setFNationality(""); setFSchedule(""); }}
              className="px-3 py-1.5 text-sm rounded-md border border-gray-300 bg-white hover:bg-gray-100 transition text-gray-600"
            >
              {t("مسح")}
            </button>
            {filtered.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  disabled={filteredSelectedCount === filtered.length}
                  title={t("يحدد كل نتائج الفلترة في كل الصفحات")}
                  className="flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1.5 text-xs text-blue-700 hover:bg-blue-50 disabled:opacity-40"
                >
                  <CheckSquare className="h-3.5 w-3.5" />{t("تحديد كل النتائج")} ({formatNumber(filtered.length)})
                </button>
                {filteredSelectedCount > 0 && (
                  <button
                    type="button"
                    onClick={unselectFiltered}
                    title={t("يزيل نتائج الفلترة الحالية من التحديد ويُبقي غيرها")}
                    className="flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-600 hover:bg-gray-100"
                  >
                    <MinusSquare className="h-3.5 w-3.5" />{t("إزالة النتائج من التحديد")} ({formatNumber(filteredSelectedCount)})
                  </button>
                )}
              </>
            )}
            {selectedIds.size > 0 && (
              <span className="flex flex-wrap items-center gap-2 text-xs text-blue-700 font-semibold bg-blue-50 border border-blue-200 px-2 py-1 rounded-md">
                {formatNumber(selectedIds.size)} {t("محدد")} — {t("الطباعة والتصدير للمحددين فقط")}
                <button type="button" onClick={() => setSelectedIds(new Set())} className="text-rose-600 hover:underline">{t("إلغاء التحديد")}</button>
                <button
                  type="button"
                  onClick={() => setDeleteTargets(employees.filter((employee) => selectedIds.has(employee.id)).map(toDeletable))}
                  className="flex items-center gap-1 rounded border border-rose-300 bg-white px-2 py-0.5 text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />{t("حذف المحددين")}
                </button>
                {canManageEmployees && (
                  <button
                    type="button"
                    onClick={() => setBulkScheduleOpen(true)}
                    className="flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-blue-700 hover:bg-blue-50"
                  >
                    <CalendarClock className="h-3.5 w-3.5" />{t("تغيير جدول الدوام")}
                  </button>
                )}
                {canManageEmployees && (
                  <button
                    type="button"
                    onClick={() => setBulkPaymentOpen(true)}
                    className="flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-blue-700 hover:bg-blue-50"
                  >
                    <Banknote className="h-3.5 w-3.5" />{t("تغيير طريقة صرف الراتب")}
                  </button>
                )}
                {canManageEmployees && (
                  <button
                    type="button"
                    onClick={() => setBulkSectionOpen(true)}
                    className="flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-blue-700 hover:bg-blue-50"
                  >
                    <Network className="h-3.5 w-3.5" />{t("تغيير القسم")}
                  </button>
                )}
                {canManageEmployees && (
                  <button
                    type="button"
                    onClick={() => setBulkTypeOpen(true)}
                    className="flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-blue-700 hover:bg-blue-50"
                  >
                    <UserCog className="h-3.5 w-3.5" />{t("تغيير نوع التوظيف")}
                  </button>
                )}
              </span>
            )}
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs" dir={direction}>
              <thead>
                <tr className="bg-slate-100 border-b border-gray-200">
                  <th className="px-3 py-2.5 text-center font-semibold text-gray-600 w-8 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={togglePageSelection}
                      className="rounded"
                    />
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الرقم الوظيفي")}</th>
                  <th className="px-3 py-2.5 text-center font-semibold text-gray-600 whitespace-nowrap">{t("إجراءات")}</th>
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الاسم")}</th>
                  {visibleColumns.englishName && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الاسم بالإنجليزية")}</th>}
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الفرع")}</th>
                  {visibleColumns.directorate && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الإدارة")}</th>}
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("القسم")}</th>
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("المسمى الوظيفي")}</th>
                  {visibleColumns.nationality && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الجنسية")}</th>}
                  {visibleColumns.nationalId && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("رقم الهوية")}</th>}
                  {visibleColumns.hireDate && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("تاريخ التعيين")}</th>}
                  {visibleColumns.phone && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("رقم الجوال")}</th>}
                  {visibleColumns.email && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("البريد الإلكتروني")}</th>}
                  {visibleColumns.workSchedule && <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("جدول الدوام")}</th>}
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("وضع العمل")}</th>
                  <th className="px-3 py-2.5 text-start font-semibold text-gray-600 whitespace-nowrap">{t("الحالة")}</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={visibleColumnCount + 2} className="py-12 text-center text-gray-400 text-sm">{t("جاري التحميل...")}</td>
                  </tr>
                )}
                {!loading && pageData.map((emp, idx) => (
                  <tr
                    key={emp.id}
                    className={cn(
                      "border-b border-gray-100 transition-colors",
                      idx % 2 === 0 ? "bg-white" : "bg-slate-50/60",
                      selectedIds.has(emp.id) && "bg-blue-50",
                      "hover:bg-blue-50/70"
                    )}
                  >
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(emp.id)}
                        onChange={() => setSelectedIds((prev) => {
                          const next = new Set(prev);
                          next.has(emp.id) ? next.delete(emp.id) : next.add(emp.id);
                          return next;
                        })}
                        className="rounded"
                      />
                    </td>
                    <td className="px-3 py-2 font-mono text-blue-800 font-semibold whitespace-nowrap">
                      {emp.accountTitle || emp.empId || "—"}
                      {emp.accountTitle && emp.empId && emp.accountTitle !== emp.empId && (
                        <span className="text-[10px] text-gray-400 font-normal block">{emp.empId}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-center gap-0.5">
                        <button onClick={() => { setSelected(emp); setMode("view"); }} className="p-1 text-blue-600 hover:bg-blue-100 rounded" title={t("عرض")}><Eye className="h-3.5 w-3.5" /></button>
                        <button onClick={() => { setSelected(emp); setMode("edit"); }} className="p-1 text-emerald-600 hover:bg-emerald-100 rounded" title={t("تعديل")}><Edit className="h-3.5 w-3.5" /></button>
                        <button onClick={() => navigate(`/hr/employees/${encodeURIComponent(emp.id)}/financial`)} className="p-1 text-violet-600 hover:bg-violet-100 rounded" title={t("الحركات المالية")}><Wallet className="h-3.5 w-3.5" /></button>
                        <button onClick={() => handleDelete(emp)} className="p-1 text-rose-600 hover:bg-rose-100 rounded" title={t("حذف")}><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-semibold text-gray-800 whitespace-nowrap">
                      {/* الضغط على الاسم يفتح الحركات المالية للموظف (البدلات والخصومات والسلف والجزاءات) */}
                      <button
                        type="button"
                        data-readonly-exempt
                        onClick={() => navigate(`/hr/employees/${encodeURIComponent(emp.id)}/financial`)}
                        className="text-start font-semibold text-gray-800 hover:text-blue-700 hover:underline"
                        title={t("الحركات المالية")}
                      >
                        {locale === "en" ? emp.firstName || emp.name || "—" : emp.name || emp.firstName || "—"}
                      </button>
                    </td>
                    {visibleColumns.englishName && <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{emp.firstName || "—"}</td>}
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.branch ? orgName(emp.branch) : "—"}</td>
                    {visibleColumns.directorate && <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.directorate ? orgName(emp.directorate) : "—"}</td>}
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.department ? orgName(emp.department) : "—"}</td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.jobTitle ? orgName(emp.jobTitle) : "—"}</td>
                    {visibleColumns.nationality && <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.nationality ? t(emp.nationality) : "—"}</td>}
                    {visibleColumns.nationalId && <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">{emp.nationalId || "—"}</td>}
                    {visibleColumns.hireDate && <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{emp.hireDate || "—"}</td>}
                    {visibleColumns.phone && <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.phone || "—"}</td>}
                    {visibleColumns.email && <td className="px-3 py-2 text-gray-500 whitespace-nowrap max-w-[160px] truncate">{emp.email || "—"}</td>}
                    {visibleColumns.workSchedule && <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.workSchedule ? t(emp.workSchedule) : "—"}</td>}
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{emp.employmentType ? t(emp.employmentType) : "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={cn("inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border", STATUS_COLORS[emp.status] ?? "bg-gray-100 text-gray-600 border-gray-200")}>
                        {emp.status ? t(emp.status) : "—"}
                      </span>
                    </td>
                  </tr>
                ))}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={visibleColumnCount + 2} className="py-14 text-center text-gray-400">{t("لا يوجد موظفون")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Footer: pagination + page size + count */}
          <div className="px-4 py-2.5 border-t border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-600">
            <div className="flex items-center gap-2">
              <span>{t("عرض")}</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value) || 10)}
                className="rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none"
              >
                {[10, 25, 50, 100, 250, 500].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span>{t("من أصل")} {formatNumber(filtered.length)}</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="px-2 text-gray-500">
                {filtered.length > 0
                  ? `${formatNumber(pageStart + 1)} ${t("إلى")} ${formatNumber(Math.min(pageStart + pageSize, filtered.length))} ${t("من")} ${formatNumber(filtered.length)}`
                  : `0 ${t("نتائج")}`}
              </span>
              <button
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1 rounded border border-gray-300 bg-white hover:bg-gray-100 disabled:opacity-40 transition"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                const pageNumber = safePage <= 3 ? i + 1 : safePage + i - 2;
                if (pageNumber < 1 || pageNumber > totalPages) return null;
                return (
                  <button
                    key={pageNumber}
                    onClick={() => setPage(pageNumber)}
                    className={cn(
                      "w-6 h-6 rounded border text-[11px] transition",
                      pageNumber === safePage
                        ? "bg-blue-700 text-white border-blue-700 font-bold"
                        : "bg-white border-gray-300 hover:bg-gray-100"
                    )}
                  >
                    {pageNumber}
                  </button>
                );
              })}
              <button
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1 rounded border border-gray-300 bg-white hover:bg-gray-100 disabled:opacity-40 transition"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-gray-700">{t("العدد")}</span>
              <span className="font-bold text-blue-700">{formatNumber(filtered.length)}</span>
            </div>
          </div>
        </div>
      </div>
      <BulkScheduleDialog
        open={bulkScheduleOpen}
        employees={employees.filter((employee) => selectedIds.has(employee.id)).map((employee) => ({
          id: employee.id,
          empId: employee.empId,
          name: employee.name || employee.firstName,
          workSchedule: employee.workSchedule,
        }))}
        onClose={() => setBulkScheduleOpen(false)}
        onDone={() => setRefreshKey((k) => k + 1)}
      />
      <BulkPaymentMethodDialog
        open={bulkPaymentOpen}
        employees={employees.filter((employee) => selectedIds.has(employee.id)).map((employee) => ({
          id: employee.id,
          empId: employee.empId,
          name: employee.name || employee.firstName,
          salaryPaymentMethod: employee.salaryPaymentMethod,
        }))}
        onClose={() => setBulkPaymentOpen(false)}
        onDone={() => setRefreshKey((k) => k + 1)}
      />
      <BulkSectionDialog
        open={bulkSectionOpen}
        employees={employees.filter((employee) => selectedIds.has(employee.id)).map((employee) => ({
          id: employee.id,
          empId: employee.empId,
          name: employee.name || employee.firstName,
          sectionId: employee.sectionId,
          sectionName: employee.department,
          departmentId: employee.departmentId,
          directorate: employee.directorate,
          branchId: employee.branchId,
        }))}
        onClose={() => setBulkSectionOpen(false)}
        onDone={() => setRefreshKey((k) => k + 1)}
      />
      <BulkEmploymentTypeDialog
        open={bulkTypeOpen}
        employees={employees.filter((employee) => selectedIds.has(employee.id)).map((employee) => ({
          id: employee.id,
          empId: employee.empId,
          name: employee.name || employee.firstName,
          employmentType: employee.employmentType,
        }))}
        onClose={() => setBulkTypeOpen(false)}
        onDone={() => setRefreshKey((k) => k + 1)}
      />
      <EmployeeDeleteDialog
        open={deleteTargets !== null}
        employees={deleteTargets ?? []}
        onClose={() => setDeleteTargets(null)}
        onDeleted={(deletedIds) => {
          const removed = new Set(deletedIds);
          setEmployees((prev) => prev.filter((e) => !removed.has(e.id)));
          setSelectedIds((prev) => new Set(Array.from(prev).filter((id) => !removed.has(id))));
        }}
      />
    </Layout>
  );

  function handleDelete(emp: EmpFormData) {
    setDeleteTargets([toDeletable(emp)]);
  }
}

// ─── Employee View ────────────────────────────────────────────────────────────
function EmployeeView({ employee: emp, orgName, onBack, onEdit }: { employee: EmpFormData; orgName: (value: string) => string; onBack: () => void; onEdit: () => void }) {
  const { t, direction, locale, formatNumber } = useI18n();
  const money = (value: number) => `${formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t("ر.س")}`;
  const total = computeTotalSalary(emp.baseSalary, emp.allowances);
  const documentLabels: Record<string, string> = {
    id_card: "صورة بطاقة الهوية", passport: "صورة جواز السفر", cv: "سيرة ذاتية",
    personal_photo: "صورة شخصية", qualification: "المؤهل العملي", other: "وثائق أخرى",
  };
  const documents = Object.entries(emp.documents).filter(([key, value]) => !key.endsWith("_name") && value);

  return (
    <Layout>
      <div dir={direction} className="space-y-6 w-full">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{t("بيانات الموظف")}</h1>
          <div className="flex gap-2">
            <button onClick={onBack} className="flex items-center gap-1 px-4 py-2 rounded-lg border border-gray-300 bg-white text-sm hover:bg-gray-50">
              <ArrowRight className="h-4 w-4" /> {t("رجوع")}
            </button>
            <button onClick={onEdit} className="flex items-center gap-1 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700">
              <Edit className="h-4 w-4" /> {t("تعديل")}
            </button>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow border border-gray-100 p-6 space-y-6">
          {/* Header */}
          <div className="flex items-center gap-4 pb-4 border-b">
            <div className="h-16 w-16 overflow-hidden rounded-full bg-blue-600 flex items-center justify-center text-white text-2xl font-bold">
              <EmployeePhoto value={emp.photoUrl} name={emp.name || emp.firstName} />
            </div>
            <div>
              <div className="text-xl font-bold">{locale === "en" ? emp.firstName || emp.name : emp.name || emp.firstName}</div>
              <div className="text-sm text-gray-500">
                {emp.empId}{emp.accountTitle && emp.accountTitle !== emp.empId ? ` (${emp.accountTitle})` : ""} | {emp.jobTitle || "—"}
              </div>
              <span className={cn("inline-block px-2 py-0.5 rounded-full text-xs font-semibold border mt-1", STATUS_COLORS[emp.status] ?? "bg-gray-100 text-gray-600")}>
                {emp.status ? t(emp.status) : "—"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <InfoGroup title={t("المعلومات الشخصية")}>
              <InfoRow label={t("الجنسية")} value={emp.nationality ? t(emp.nationality) : ""} />
              <InfoRow label={t("رقم الهوية / الإقامة")} value={emp.nationalId} />
              <InfoRow label={t("تاريخ انتهاء الهوية")} value={emp.idExpiryDate} />
              <InfoRow label={t("الجنس")} value={emp.gender ? t(emp.gender) : ""} />
              <InfoRow label={t("تاريخ الميلاد")} value={emp.birthDate} />
              <InfoRow label={t("الحالة الاجتماعية")} value={emp.maritalStatus ? t(emp.maritalStatus) : ""} />
              <InfoRow label={t("الجوال")} value={emp.phone} />
              <InfoRow label={t("البريد الإلكتروني")} value={emp.email} />
              <InfoRow label={t("رقم جواز السفر")} value={emp.passportNumber} />
              <InfoRow label={t("انتهاء جواز السفر")} value={emp.passportExpiryDate} />
            </InfoGroup>
            <InfoGroup title={t("المعلومات الوظيفية")}>
              <InfoRow label={t("الفرع")} value={emp.branch ? orgName(emp.branch) : ""} />
              <InfoRow label={t("الإدارة")} value={emp.directorate ? orgName(emp.directorate) : ""} />
              <InfoRow label={t("القسم")} value={emp.department ? orgName(emp.department) : ""} />
              <InfoRow label={t("المسمى الوظيفي")} value={emp.jobTitle ? orgName(emp.jobTitle) : ""} />
              <InfoRow label={t("نوع التوظيف")} value={emp.employmentType ? t(emp.employmentType) : ""} />
              <InfoRow label={t("تاريخ التعيين")} value={emp.hireDate} />
              <InfoRow label={t("عقد محدد المدة")} value={emp.isContractEnd ? `${t("نعم")} — ${emp.contractEndDate || "—"}` : t("لا")} />
              <InfoRow label={t("المدير المباشر")} value={emp.directManager} />
              <InfoRow label={t("مكان العمل")} value={emp.workLocation ? orgName(emp.workLocation) : ""} />
              <InfoRow label={t("جدول العمل")} value={emp.workSchedule ? t(emp.workSchedule) : ""} />
              <InfoRow label={t("الدور في النظام")} value={emp.employeeRole ? t(emp.employeeRole) : ""} />
            </InfoGroup>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <InfoGroup title={t("الراتب والبدلات")}>
              <InfoRow label={t("الراتب الأساسي")} value={money(emp.baseSalary)} />
              {emp.allowances.map((allowance) => (
                <Fragment key={allowance.id}><InfoRow
                  label={`${t(allowance.type || "بدل")}${allowance.from || allowance.to ? ` (${allowance.from || "…"} → ${allowance.to || "…"})` : ""}`}
                  value={`${allowance.effect === "مخصوم" ? "−" : "+"} ${money(Number(allowance.amount) || 0)}`}
                /></Fragment>
              ))}
              <InfoRow label={t("إجمالي الراتب الشهري")} value={money(total)} />
              <InfoRow label={t("التأمينات الاجتماعية")} value={emp.socialInsurance === "نعم" ? `${t("نعم")} — ${emp.socialInsuranceType ? t(emp.socialInsuranceType) : "—"}` : emp.socialInsurance === "" ? t("غير محدد") : t("لا")} />
              <InfoRow label={t("البنك")} value={emp.bankName} />
              <InfoRow label={t("الآيبان")} value={emp.iban} />
            </InfoGroup>
            <InfoGroup title={t("الوثائق")}>
              {documents.length === 0 && <p className="text-sm text-gray-400">{t("لا توجد وثائق مرفوعة")}</p>}
              {documents.map(([key, value]) => (
                <div key={key} className="flex justify-between text-sm">
                  <span className="text-gray-500">{t(documentLabels[key] ?? key)}</span>
                  {isEmployeeStoragePath(value) ? (
                    <button
                      type="button"
                      className="font-medium text-blue-600 hover:underline"
                      onClick={async () => {
                        const opened = await openEmployeeFile(value);
                        if (!opened) toast({ title: t("تعذر فتح الملف"), variant: "destructive" });
                      }}
                    >
                      {emp.documents[`${key}_name`] || employeeFileName(value)}
                    </button>
                  ) : (
                    <span className="text-amber-600">{value} — {t("لم يُرفع الملف")}</span>
                  )}
                </div>
              ))}
            </InfoGroup>
          </div>
        </div>
      </div>
    </Layout>
  );
}

function InfoGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-sm font-semibold text-gray-700 mb-3 border-b pb-1">{title}</h4>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-gray-500">{label}</span>
      <span className="font-medium text-gray-800">{value || "—"}</span>
    </div>
  );
}

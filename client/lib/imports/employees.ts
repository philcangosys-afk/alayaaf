/**
 * IMP-01 — استيراد الموظفين من إكسل.
 * القالب: البيانات الشخصية، وبيانات العمل (الفرع والإدارة والقسم والجدول بأسمائها في الهيكل التنظيمي)،
 * والراتب الأساسي وبدلا السكن والنقل وطريقة الصرف والبنك، وتواريخ الوثائق.
 * السجل يُبنى بدالة نموذج الموظف نفسها (buildEmployeePayload) ويُدرج كما في «إضافة موظف جديد»:
 * الرقم الوظيفي يولّده الخادم، وتسري صلاحيات الموارد البشرية وحماية الأدوار وتكرار الهوية والبريد في القاعدة.
 * حساب الدخول والصورة والمستندات والتأمينات تُكمل من ملف كل موظف.
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { employeeErrorText } from "@/components/hr/employeeErrors";
import { SALARY_PAYMENT_METHODS } from "@/lib/salaryPaymentMethods";
import {
  EMAIL_PATTERN, alreadySaved, cleanCell, cleanText, looksMonthFirst, normalizeKey, normalizePhone, parseAmount, parseDateText,
  pickOption, type ImportSpec, type ImportValues, type Translate,
} from "@/lib/dataImport";
import type { Allowance, EmpFormData } from "@/pages/EmployeeForm";

export type EmployeeFormModule = {
  emptyForm: () => EmpFormData;
  buildEmployeePayload: (form: EmpFormData) => Record<string, unknown>;
  computeTotalSalary: (baseSalary: number, allowances: Allowance[]) => number;
  NATIONALITIES: string[];
  GENDERS: string[];
  EMPLOYMENT_TYPES: string[];
};

/** بيانات الهيكل التنظيمي (الفعالة) كما في نموذج الموظف */
export type EmployeeImportLists = {
  branches: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; name: string; branchId: string }>;
  sections: Array<{ id: string; name: string; departmentId: string }>;
  jobs: string[];
  schedules: string[];
  /** دقائق اليوم لكل جدول (ساعات اليوم في ملف الموظف من جدوله كما في الإضافة اليدوية) */
  scheduleMinutes: Map<string, number>;
  locations: string[];
  /** الأدوار المتاحة (بلا أدوار الإدارة العليا: الخادم يرفضها في الإضافة) */
  roles: string[];
};

type EmployeeValue = Record<string, unknown>;
type EmployeeContext = { ids: Map<string, string>; emails: Map<string, string>; names: Map<string, string> };

/** أدوار الإدارة العليا: لا تُمنح من الاستيراد ولا من الإضافة (الخادم يرفضها) */
export const ADMIN_ROLES = ["مدير النظام", "مدير عام", "المدير العام"];
const DEFAULT_ROLE = "موظف";

/** أسماء شائعة للجنسيات في الملفات المصدّرة (الصفة والاسم الإنجليزي) */
const NATIONALITY_ALIASES: Record<string, string[]> = {
  "المملكة العربية السعودية": ["السعودية", "سعودي", "سعودية", "saudi", "saudi arabia", "ksa", "sa"],
  "الإمارات العربية المتحدة": ["الامارات", "إماراتي", "uae", "emirates", "emirati"],
  "البحرين": ["بحريني", "bahrain", "bahraini"],
  "الكويت": ["كويتي", "kuwait", "kuwaiti"],
  "عُمان": ["عمان", "عماني", "oman", "omani"],
  "قطر": ["قطري", "qatar", "qatari"],
  "مصر": ["مصري", "مصرية", "egypt", "egyptian"],
  "السودان": ["سوداني", "سودانية", "sudan", "sudanese"],
  "اليمن": ["يمني", "يمنية", "yemen", "yemeni"],
  "الأردن": ["أردني", "اردني", "jordan", "jordanian"],
  "سوريا": ["سوري", "سورية", "syria", "syrian"],
  "لبنان": ["لبناني", "lebanon", "lebanese"],
  "فلسطين": ["فلسطيني", "palestine", "palestinian"],
  "العراق": ["عراقي", "iraq", "iraqi"],
  "تونس": ["تونسي", "tunisia", "tunisian"],
  "المغرب": ["مغربي", "morocco", "moroccan"],
  "الجزائر": ["جزائري", "algeria", "algerian"],
  "الهند": ["هندي", "هندية", "india", "indian"],
  "باكستان": ["باكستاني", "pakistan", "pakistani"],
  "بنغلاديش": ["بنجلاديش", "بنجلادش", "بنغلادش", "بنجلاديشي", "بنغلاديشي", "بنغالي", "bangladesh", "bangladeshi"],
  "سريلانكا": ["سريلانكي", "sri lanka", "sri lankan"],
  "نيبال": ["نيبالي", "nepal", "nepali", "nepalese"],
  "أفغانستان": ["أفغاني", "افغاني", "afghanistan", "afghan"],
  "الفلبين": ["الفيلبين", "فلبيني", "فلبينية", "philippines", "filipino", "filipina"],
  "إندونيسيا": ["اندونيسيا", "إندونيسي", "اندونيسي", "indonesia", "indonesian"],
  "ميانمار": ["بورما", "myanmar", "burma"],
  "إثيوبيا": ["اثيوبيا", "إثيوبي", "اثيوبي", "ethiopia", "ethiopian"],
  "إريتريا": ["اريتريا", "إريتري", "ارتيري", "eritrea", "eritrean"],
  "كينيا": ["كيني", "kenya", "kenyan"],
  "أوغندا": ["اوغندا", "أوغندي", "uganda", "ugandan"],
  "نيجيريا": ["نيجيري", "nigeria", "nigerian"],
  "الصومال": ["صومالي", "somalia", "somali"],
  "تركيا": ["تركي", "turkey", "turkish", "türkiye"],
  "الولايات المتحدة": ["أمريكي", "امريكي", "usa", "united states", "american"],
  "المملكة المتحدة": ["بريطاني", "uk", "united kingdom", "british", "england"],
};

const GENDER_ALIASES: Record<string, string[]> = {
  "ذكر": ["ذ", "رجل", "male", "m", "man"],
  "أنثى": ["انثي", "أ", "امرأة", "امراة", "female", "f", "woman"],
};

const PAYMENT_ALIASES: Record<string, string[]> = {
  "نقدي": ["نقدا", "نقداً", "كاش", "cash"],
  "مدد": ["mudad", "منصة مدد"],
  "تحويل بنكي": ["تحويل", "بنك", "بنكي", "bank", "bank transfer", "transfer"],
  "شيك": ["cheque", "check"],
};

const EMPLOYMENT_ALIASES: Record<string, string[]> = {
  "أساسي": ["اساسي", "دوام كامل", "كامل", "full time", "full-time", "permanent", "basic"],
  "جزئي": ["دوام جزئي", "part time", "part-time"],
  "عقد": ["مؤقت", "contract", "temporary"],
  "متعاون": ["freelance", "freelancer", "مستقل", "collaborator"],
};

const optionsOf = (values: string[], t: Translate, aliases: Record<string, string[]> = {}) =>
  values.map((value) => ({ value, labels: [t(value), ...(aliases[value] ?? [])] }));

export function employeesImportSpec(form: EmployeeFormModule, lists: EmployeeImportLists, t: Translate): ImportSpec<EmployeeValue, EmployeeContext> {
  const nationalityOptions = optionsOf(form.NATIONALITIES, t, NATIONALITY_ALIASES);
  const genderOptions = optionsOf(form.GENDERS, t, GENDER_ALIASES);
  const employmentOptions = optionsOf(form.EMPLOYMENT_TYPES, t, EMPLOYMENT_ALIASES);
  const paymentOptions = optionsOf([...SALARY_PAYMENT_METHODS], t, PAYMENT_ALIASES);
  // أسماء الهيكل بيانات من النظام: تُطابق كما كُتبت (بعد التوحيد) ولا تُترجم
  const dataOptions = (values: string[]) => values.map((value) => ({ value, labels: [] as string[] }));
  const jobOptions = dataOptions(lists.jobs);
  const scheduleOptions = dataOptions(lists.schedules);
  const locationOptions = dataOptions(lists.locations);
  const roles = lists.roles.filter((role) => !ADMIN_ROLES.includes(role));
  const roleOptions = dataOptions(roles);
  const byName = <T extends { name: string }>(items: T[], value: string) => {
    const key = normalizeKey(value);
    return items.filter((item) => normalizeKey(item.name) === key);
  };
  const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));

  /** تاريخ اختياري: yyyy-mm-dd أو رسالة خطأ */
  const dateOf = (values: ImportValues, key: string, label: string): { value: string } | { error: string } => {
    const text = cleanCell(values[key] ?? "");
    if (!text) return { value: "" };
    if (looksMonthFirst(text)) return { error: `${t(label)}: ${t("التاريخ يُكتب يوم/شهر/سنة أو سنة-شهر-يوم")} (${text})` };
    const parsed = parseDateText(text);
    if (!parsed) return { error: `${t(label)}: ${t("تاريخ غير صحيح؛ اكتبه ميلاديًا سنة-شهر-يوم مثل 2026-01-31")} (${text})` };
    return { value: parsed };
  };

  return {
    id: "employees",
    title: "الموظفون",
    fileName: "قالب استيراد الموظفين",
    titleKey: "name",
    maxRows: 1000,
    columns: [
      {
        key: "name", label: "الاسم", required: true, width: 32, hint: "الاسم الكامل بالعربي", example: "محمد أحمد علي",
        aliases: ["الاسم بالعربي", "الاسم الكامل", "الاسم العربي", "اسم الموظف", "الموظف", "employee name", "arabic name", "full name"],
      },
      {
        key: "firstName", label: "الاسم بالإنجليزي", width: 28, hint: "يظهر في التقارير والكشوف بالإنجليزية", example: "Mohammed Ahmed Ali",
        aliases: ["الاسم بالانجليزي", "الاسم الإنجليزي", "الاسم الانجليزي", "english name", "name in english", "name en"],
      },
      {
        key: "nationalId", label: "رقم الهوية / الإقامة", kind: "text",
        hint: "10 أرقام يبدأ بـ 1 أو 2 أو 3 أو 4، ولا يتكرر؛ عليه يُكتشف الموظف الموجود مسبقًا", example: "2123456789",
        aliases: ["رقم الهوية", "الهوية", "رقم الإقامة", "الإقامة", "رقم الهوية او الاقامة", "national id", "id number", "iqama", "iqama number", "iqama no"],
      },
      {
        key: "nationality", label: "الجنسية", options: form.NATIONALITIES, width: 24,
        hint: "من قائمة القالب، وتُقبل الصيغ الشائعة مثل «هندي» أو Indian", example: "الهند", aliases: ["nationality", "country"],
      },
      { key: "gender", label: "الجنس", options: form.GENDERS, hint: "ذكر أو أنثى", example: "ذكر", aliases: ["gender", "sex"] },
      { key: "birthDate", label: "تاريخ الميلاد", kind: "date", hint: "ميلادي: سنة-شهر-يوم", example: "1990-05-20", aliases: ["الميلاد", "birth date", "date of birth", "dob"] },
      {
        key: "phone", label: "الجوال", kind: "text", hint: "05xxxxxxxx أو رقم دولي، ويُقبل بلا صفر البداية", example: "0501234567",
        aliases: ["رقم الجوال", "الهاتف", "رقم الهاتف", "جوال", "phone", "mobile", "mobile number", "phone number"],
      },
      {
        key: "email", label: "البريد الإلكتروني", width: 28, hint: "اختياري، ولا يتكرر؛ حساب الدخول يُنشأ من ملف الموظف", example: "employee@example.com",
        aliases: ["البريد", "الايميل", "الإيميل", "email", "e-mail"],
      },
      {
        key: "jobTitle", label: "المسمى الوظيفي", options: lists.jobs, dataOptions: true, width: 26,
        hint: "مسمى موجود في الهيكل التنظيمي (الوظائف)", example: lists.jobs[0] ?? "محاسب",
        aliases: ["الوظيفة", "المسمى", "المهنة", "job", "job title", "position", "designation", "profession"],
      },
      {
        key: "branch", label: "الفرع", options: lists.branches.map((item) => item.name), dataOptions: true, width: 22,
        hint: "فرع موجود؛ يُترك فارغًا ليأخذ فرع الإدارة", example: lists.branches[0]?.name ?? "", aliases: ["branch"],
      },
      {
        key: "department", label: "الإدارة", options: unique(lists.departments.map((item) => item.name)), dataOptions: true, width: 24,
        hint: "إدارة موجودة في الفرع", example: lists.departments[0]?.name ?? "", aliases: ["directorate", "department", "administration"],
      },
      {
        key: "section", label: "القسم", options: unique(lists.sections.map((item) => item.name)), dataOptions: true, width: 24,
        hint: "قسم موجود في الإدارة؛ يُترك فارغًا إن لم يوجد", example: lists.sections[0]?.name ?? "", aliases: ["section", "unit"],
      },
      {
        key: "workSchedule", label: "جدول العمل", options: lists.schedules, dataOptions: true, width: 26,
        hint: "من «إعداد فترات الدوام»؛ منه ساعات اليوم وأيام العمل وقيمة ساعة الإضافي", example: lists.schedules[0] ?? "",
        aliases: ["جدول الدوام", "الجدول", "الدوام", "work schedule", "schedule", "shift"],
      },
      {
        key: "workLocation", label: "مكان العمل", options: lists.locations, dataOptions: true, width: 22,
        hint: "من مواقع العمل في الهيكل التنظيمي", example: lists.locations[0] ?? "", aliases: ["موقع العمل", "work location", "location"],
      },
      {
        key: "employmentType", label: "نوع التوظيف", options: form.EMPLOYMENT_TYPES,
        hint: "أساسي أو جزئي أو عقد أو متعاون؛ الفارغ أساسي", example: "أساسي", aliases: ["نوع العقد", "employment type", "contract type"],
      },
      { key: "hireDate", label: "تاريخ التعيين", kind: "date", hint: "ميلادي: سنة-شهر-يوم؛ عليه يُحسب الراتب والإجازات ومكافأة نهاية الخدمة", example: "2025-01-01", aliases: ["تاريخ المباشرة", "تاريخ الالتحاق", "hire date", "joining date", "start date"] },
      {
        key: "salary", label: "الراتب الأساسي", kind: "number", hint: "شهريًا قبل البدلات", example: "1500",
        aliases: ["الراتب", "الأساسي", "الاساسي", "راتب أساسي", "salary", "basic salary", "base salary", "basic"],
      },
      { key: "housing", label: "بدل السكن", kind: "number", hint: "شهريًا؛ يُضاف بدلًا ساريًا بلا تاريخ نهاية", example: "500", aliases: ["السكن", "housing", "housing allowance"] },
      { key: "transport", label: "بدل النقل", kind: "number", hint: "شهريًا؛ يُضاف بدلًا ساريًا بلا تاريخ نهاية", example: "300", aliases: ["النقل", "المواصلات", "بدل المواصلات", "transport", "transportation", "transport allowance"] },
      {
        key: "paymentMethod", label: "طريقة صرف الراتب", options: [...SALARY_PAYMENT_METHODS],
        hint: "نقدي أو مدد أو تحويل بنكي أو شيك؛ عليها يُقسَّم كشف الرواتب", example: "تحويل بنكي", aliases: ["طريقة الصرف", "طريقة الدفع", "payment method", "salary payment method"],
      },
      { key: "bankName", label: "اسم البنك", width: 22, hint: "اختياري", example: "مصرف الراجحي", aliases: ["البنك", "bank", "bank name"] },
      { key: "iban", label: "الآيبان", kind: "text", width: 30, hint: "SA ثم 22 رقمًا", example: "SA0380000000608010167519", aliases: ["الايبان", "رقم الآيبان", "رقم الايبان", "iban", "iban number"] },
      { key: "passportNumber", label: "رقم الجواز", kind: "text", hint: "اختياري", example: "A12345678", aliases: ["الجواز", "رقم جواز السفر", "passport", "passport number", "passport no"] },
      { key: "passportExpiry", label: "تاريخ انتهاء الجواز", kind: "date", hint: "ميلادي", example: "2030-01-01", aliases: ["انتهاء الجواز", "passport expiry", "passport expiry date"] },
      { key: "residenceExpiry", label: "تاريخ انتهاء الإقامة", kind: "date", hint: "ميلادي؛ للتنبيه قبل انتهائها", example: "2027-03-15", aliases: ["انتهاء الإقامة", "انتهاء الاقامة", "iqama expiry", "iqama expiry date", "residence expiry"] },
      { key: "idExpiry", label: "تاريخ انتهاء الهوية", kind: "date", hint: "ميلادي", example: "2029-07-01", aliases: ["انتهاء الهوية", "id expiry", "id expiry date"] },
      {
        key: "role", label: "الدور", options: roles, dataOptions: true, width: 22,
        hint: "صلاحية الموظف في النظام؛ الفارغ «موظف». أدوار الإدارة العليا تُمنح من ملف الموظف فقط", example: DEFAULT_ROLE,
        aliases: ["الصلاحية", "صلاحية الموظف", "role", "user role"],
      },
      { key: "notes", label: "ملاحظات", width: 30, hint: "اختياري", example: "", aliases: ["الملاحظات", "notes", "remarks"] },
    ],
    notes: [
      "الرقم الوظيفي يولّده النظام، والموظف الموجود برقم الهوية نفسه لا يتكرر.",
      "الفرع والإدارة والقسم والمسمى والجدول ومكان العمل بأسمائها كما في الهيكل التنظيمي؛ أضف الناقص منها أولًا.",
      "حساب الدخول والصورة والمستندات والتأمينات والبدلات الأخرى تُكمل من ملف كل موظف بعد الاستيراد.",
    ],

    prepare: async () => {
      const result = await selectAllRows((from, to) => supabase.from("employees").select("national_id, email, emp_id, name").order("id").range(from, to));
      if (result.error) throw new Error(t(employeeErrorText(result.error, "تعذر قراءة الموظفين")));
      const ids = new Map<string, string>();
      const emails = new Map<string, string>();
      const names = new Map<string, string>();
      (result.data as Array<{ national_id?: string | null; email?: string | null; emp_id?: string | null; name?: string | null }>).forEach((row) => {
        const label = `${row.emp_id ?? ""} ${row.name ?? ""}`.trim();
        const id = cleanCell(String(row.national_id ?? "")).replace(/\s/g, "");
        if (id && !ids.has(id)) ids.set(id, label);
        const email = String(row.email ?? "").trim().toLowerCase();
        if (email && !emails.has(email)) emails.set(email, label);
        const name = normalizeKey(String(row.name ?? ""));
        if (name && !names.has(name)) names.set(name, label);
      });
      return { ids, emails, names };
    },

    parse: (values, ctx) => {
      const warnings: string[] = [];
      const name = cleanText(values.name);
      if (name.length < 2) return { error: t("الاسم الكامل بالعربي مطلوب") };
      if (name.length > 150) return { error: t("الاسم أطول من 150 حرفًا") };

      const nationalId = cleanCell(values.nationalId).replace(/\s/g, "");
      if (nationalId && !/^[1-4]\d{9}$/.test(nationalId)) return { error: `${t("رقم الهوية / الإقامة / الحدود يجب أن يكون 10 أرقام ويبدأ بـ 1 أو 2 أو 3 أو 4")}: ${nationalId}` };
      if (nationalId && ctx.ids.has(nationalId)) return { error: `${t("يوجد موظف برقم الهوية نفسه")}: ${ctx.ids.get(nationalId)}` };
      if (!nationalId) {
        const sameName = ctx.names.get(normalizeKey(name));
        warnings.push(sameName ? `${t("بلا رقم هوية، ويوجد موظف بالاسم نفسه")}: ${sameName}` : t("بلا رقم هوية: لا يُكتشف التكرار إن رُفع الملف مرة أخرى"));
      }

      const nationalityText = cleanCell(values.nationality);
      const nationality = nationalityText ? pickOption(nationalityText, nationalityOptions) : "";
      if (nationality === null) return { error: `${t("الجنسية غير معروفة؛ اختر من قائمة القالب")}: ${nationalityText}` };
      const genderText = cleanCell(values.gender);
      const gender = genderText ? pickOption(genderText, genderOptions) : "";
      if (gender === null) return { error: `${t("الجنس غير معروف؛ ذكر أو أنثى")}: ${genderText}` };

      let phone = normalizePhone(values.phone);
      if (phone && !/^(05\d{8}|\+?\d{8,15})$/.test(phone)) {
        warnings.push(`${t("رقم الجوال غير صحيح فلم يُحفظ")}: ${cleanCell(values.phone)}`);
        phone = "";
      }
      const email = cleanCell(values.email).toLowerCase();
      if (email && !EMAIL_PATTERN.test(email)) return { error: `${t("البريد الإلكتروني غير صحيح")}: ${email}` };
      if (email && ctx.emails.has(email)) return { error: `${t("البريد مسجل لموظف آخر")}: ${ctx.emails.get(email)}` };

      // الهيكل التنظيمي: الأسماء كما في النظام؛ الإدارة داخل الفرع والقسم داخل الإدارة (كنموذج الموظف)
      let branch: { id: string; name: string } | null = null;
      if (cleanText(values.branch)) {
        const found = byName(lists.branches, values.branch);
        if (!found.length) return { error: `${t("الفرع غير موجود في الهيكل التنظيمي")}: ${cleanText(values.branch)}` };
        if (found.length > 1) return { error: `${t("اسم الفرع مكرر في الهيكل التنظيمي؛ صحّح الأسماء أو اختر الفرع من ملف الموظف")}: ${cleanText(values.branch)}` };
        branch = found[0];
      }
      let department: { id: string; name: string; branchId: string } | null = null;
      if (cleanText(values.department)) {
        let found = byName(lists.departments, values.department);
        if (branch) found = found.filter((item) => item.branchId === branch!.id);
        if (!found.length) {
          return { error: `${t(branch ? "الإدارة غير موجودة في هذا الفرع" : "الإدارة غير موجودة في الهيكل التنظيمي")}: ${cleanText(values.department)}` };
        }
        if (found.length > 1) {
          return { error: `${t(branch ? "اسم الإدارة مكرر في هذا الفرع؛ صحّح الأسماء في الهيكل التنظيمي" : "اسم الإدارة موجود في أكثر من فرع؛ حدد الفرع")}: ${cleanText(values.department)}` };
        }
        department = found[0];
        if (!branch && department.branchId) branch = lists.branches.find((item) => item.id === department!.branchId) ?? null;
      }
      let section: { id: string; name: string; departmentId: string } | null = null;
      if (cleanText(values.section)) {
        let found = byName(lists.sections, values.section);
        if (department) found = found.filter((item) => item.departmentId === department!.id);
        else if (branch) {
          const branchDepartments = new Set(lists.departments.filter((item) => item.branchId === branch!.id).map((item) => item.id));
          found = found.filter((item) => branchDepartments.has(item.departmentId));
        }
        if (!found.length) {
          return { error: `${t(department ? "القسم غير موجود في هذه الإدارة" : "القسم غير موجود في الهيكل التنظيمي")}: ${cleanText(values.section)}` };
        }
        if (found.length > 1) {
          return { error: `${t(department ? "اسم القسم مكرر في هذه الإدارة؛ صحّح الأسماء في الهيكل التنظيمي" : "اسم القسم موجود في أكثر من إدارة؛ حدد الإدارة")}: ${cleanText(values.section)}` };
        }
        section = found[0];
        if (!department && section.departmentId) {
          department = lists.departments.find((item) => item.id === section!.departmentId) ?? null;
          if (department && !branch && department.branchId) branch = lists.branches.find((item) => item.id === department!.branchId) ?? null;
        }
      }
      const pickData = (key: string, options: Array<{ value: string; labels: string[] }>, message: string): { value: string } | { error: string } => {
        const text = cleanText(values[key]);
        if (!text) return { value: "" };
        const picked = pickOption(text, options);
        return picked ? { value: picked } : { error: `${t(message)}: ${text}` };
      };
      const job = pickData("jobTitle", jobOptions, "المسمى غير موجود في الهيكل التنظيمي؛ أضفه أولًا أو اتركه فارغًا");
      if ("error" in job) return job;
      const schedule = pickData("workSchedule", scheduleOptions, "جدول العمل غير موجود في «إعداد فترات الدوام»");
      if ("error" in schedule) return schedule;
      const location = pickData("workLocation", locationOptions, "مكان العمل غير موجود في مواقع العمل");
      if ("error" in location) return location;
      const role = pickData("role", roleOptions, "الدور غير موجود أو من أدوار الإدارة العليا (تُمنح من ملف الموظف)");
      if ("error" in role) return role;

      const employmentText = cleanCell(values.employmentType);
      const employmentType = employmentText ? pickOption(employmentText, employmentOptions) : "أساسي";
      if (employmentType === null) return { error: `${t("نوع التوظيف غير معروف")}: ${employmentText} — ${form.EMPLOYMENT_TYPES.map((item) => t(item)).join(" / ")}` };

      const paymentText = cleanCell(values.paymentMethod);
      const paymentMethod = paymentText ? pickOption(paymentText, paymentOptions) : "";
      if (paymentMethod === null) return { error: `${t("طريقة صرف الراتب غير معروفة")}: ${paymentText} — ${SALARY_PAYMENT_METHODS.map((item) => t(item)).join(" / ")}` };

      // المبالغ
      const amountOf = (key: string, label: string): { value: number } | { error: string } => {
        const text = cleanCell(values[key] ?? "");
        if (!text) return { value: 0 };
        const amount = parseAmount(text);
        return amount === null ? { error: `${t(label)}: ${t("رقم موجب بخانتين عشريتين على الأكثر")} (${text})` } : { value: amount };
      };
      const salary = amountOf("salary", "الراتب الأساسي");
      if ("error" in salary) return salary;
      const housing = amountOf("housing", "بدل السكن");
      if ("error" in housing) return housing;
      const transport = amountOf("transport", "بدل النقل");
      if ("error" in transport) return transport;
      if (!(salary.value > 0) && employmentType !== "متعاون") warnings.push(t("الراتب الأساسي فارغ؛ أكمله من ملف الموظف قبل حساب الراتب"));

      const iban = cleanCell(values.iban).toUpperCase().replace(/[\s-]/g, "");
      if (iban && !/^SA\d{22}$/.test(iban)) return { error: `${t("رقم الآيبان يجب أن يبدأ بـ SA ويتبعه 22 رقمًا")}: ${iban}` };

      // التواريخ
      const dates: Record<string, string> = {};
      for (const [key, label] of [
        ["birthDate", "تاريخ الميلاد"], ["hireDate", "تاريخ التعيين"], ["passportExpiry", "تاريخ انتهاء الجواز"],
        ["residenceExpiry", "تاريخ انتهاء الإقامة"], ["idExpiry", "تاريخ انتهاء الهوية"],
      ] as const) {
        const parsed = dateOf(values, key, label);
        if ("error" in parsed) return parsed;
        dates[key] = parsed.value;
      }
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
      if (dates.birthDate && dates.birthDate >= today) return { error: t("تاريخ الميلاد غير صحيح") };
      if (!dates.hireDate) warnings.push(t("بلا تاريخ تعيين؛ أكمله من ملف الموظف (عليه الراتب والإجازات ونهاية الخدمة)"));

      const allowances: Allowance[] = [
        ...(housing.value > 0 ? [{ id: crypto.randomUUID(), type: "بدل السكن", amount: housing.value, from: "", to: "", effect: "مضاف" }] : []),
        ...(transport.value > 0 ? [{ id: crypto.randomUUID(), type: "بدل النقل", amount: transport.value, from: "", to: "", effect: "مضاف" }] : []),
      ];

      const minutes = schedule.value ? lists.scheduleMinutes.get(schedule.value) : undefined;
      const employee: EmpFormData = {
        ...form.emptyForm(),
        name,
        firstName: cleanText(values.firstName),
        birthDate: dates.birthDate,
        gender: gender ?? "",
        email,
        phone,
        nationality: nationality ?? "",
        nationalId,
        idExpiryDate: dates.idExpiry,
        passportNumber: cleanCell(values.passportNumber).replace(/\s/g, ""),
        passportExpiryDate: dates.passportExpiry,
        residencePermitDate: dates.residenceExpiry,
        jobTitle: job.value,
        branchId: branch?.id ?? "",
        branch: branch?.name ?? "",
        departmentId: department?.id ?? "",
        directorate: department?.name ?? "",
        sectionId: section?.id ?? "",
        department: section?.name ?? "",
        workSchedule: schedule.value,
        workLocation: location.value,
        employmentType,
        hireDate: dates.hireDate,
        // ساعات اليوم من الجدول كما في الإضافة اليدوية؛ بلا جدول تبقى القيمة الافتراضية
        dailyHours: minutes && minutes > 0 ? Math.round((minutes / 60) * 100) / 100 : form.emptyForm().dailyHours,
        baseSalary: salary.value,
        allowances,
        bankName: cleanText(values.bankName),
        iban,
        salaryPaymentMethod: paymentMethod ?? "",
        employeeRole: role.value || DEFAULT_ROLE,
        status: "فعال",
        notes: cleanText(values.notes),
      };
      const payload = form.buildEmployeePayload(employee);
      // الصورة والمستندات تُرفع من ملف الموظف (كما في الإضافة اليدوية)، وطريقة الصرف غير المحددة لا تُرسل
      delete payload.photo_url;
      delete payload.documents;
      if (!payload.salary_payment_method) delete payload.salary_payment_method;
      return {
        key: [nationalId ? `id:${nationalId}` : "", email ? `email:${email}` : ""].filter(Boolean),
        warning: warnings.join(" — ") || undefined,
        similar: [{ key: `name:${normalizeKey(name)}`, message: t("الاسم مكرر في الملف مع الصف") }],
        value: { ...payload, id: employee.id, total_salary: form.computeTotalSalary(employee.baseSalary, employee.allowances) },
      };
    },

    save: async (employee) => {
      const { error } = await supabase.from("employees").insert([employee]);
      // إعادة المحاولة بعد انقطاع: السجل نفسه (بالمعرّف نفسه) محفوظ مسبقًا
      if (alreadySaved(error)) return null;
      return error ? t(employeeErrorText(error, "تعذر حفظ الموظف")) : null;
    },
  };
}

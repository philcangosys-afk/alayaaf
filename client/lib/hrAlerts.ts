/**
 * تنبيهات الموارد البشرية لليوم: الوثائق والعقود المنتهية أو القريبة، والحضور، والإجازات المعلقة.
 * مصدر واحد تستخدمه لوحة الموارد البشرية واللوحة الرئيسية حتى تتطابق الأرقام في الشاشتين.
 * (نُقل منطقها كما هو من لوحة الموارد البشرية، وأُضيف تفصيل من استُثني من الحضور ولماذا.)
 */
import { supabase } from "@/lib/supabaseClient";
import { riyadhToday, addDays, isWeekend } from "@/lib/hrDates";
import { ACTIVE_EMPLOYEE_STATUSES, PENDING_STATUSES, isApprovedStatus, isInactiveEmployeeStatus } from "@/lib/hrStatus";
import { fetchAllRows } from "@/lib/fetchAll";

export type HrEmployee = {
  id: string; empId: string; nationality: string; totalSalary: number; status: string;
  branch: string; directorate: string; department: string; name: string; attendanceExempt: boolean;
};
export type DocumentAlert = { name: string; type: string; date: string; expired: boolean };
type HolidayScope = { branch: string; department: string; section: string; team: string };

export type AttendanceToday = {
  /** الجمعة والسبت: لا يُطلب حضور */
  weekend: boolean;
  /** الموظفون النشطون */
  activeCount: number;
  /** المطلوب حضورهم اليوم: النشطون بلا إعفاء ولا إجازة معتمدة ولا عطلة رسمية تشملهم (وبلا رقم وظيفي لا يُحتسبون) */
  requiredCount: number;
  /** من المطلوب حضورهم: من له سجل حضور اليوم */
  registeredCount: number;
  /** من المطلوب حضورهم: بلا سجل حضور اليوم */
  notRegisteredToday: number;
  exemptCount: number;
  onLeaveCount: number;
  holidayCount: number;
  noEmpIdCount: number;
  /** كل سجلات الحضور اليوم (لأي موظف) */
  recordsToday: number;
  absentToday: number;
  lateToday: number;
  /** تعذر جلب الإجازات المعتمدة: لم تُستبعد */
  leavesUnknown: boolean;
  recent: Array<{ emp_name: string; check_in: string; status: string }>;
};

export type HrAlerts = {
  today: string;
  employees: HrEmployee[];
  employeesLoaded: boolean;
  documents: DocumentAlert[];
  documentsTotal: number;
  documentsExpired: number;
  attendance: AttendanceToday | null;
  pendingLeaves: number;
  errors: string[];
};

export const isActiveEmployeeStatus = (status: string) => ACTIVE_EMPLOYEE_STATUSES.includes(status.trim());
const EMPLOYEE_SELECT = "id, emp_id, name, nationality, total_salary, base_salary, status, branch, directorate, department, id_expiry_date, passport_expiry_date, contract_end_date";
const errorText = (error: unknown) => (error as { message?: string } | null)?.message || "حدث خطأ غير متوقع";

// عطلة رسمية تشمل الموظف: كل حقل نطاق محدد يجب أن يطابق (الفرع، الإدارة = directorate، القسم = department).
// فريق العمل لا يُخزَّن في ملف الموظف، فالعطلة المحددة بفريق لا تُطبَّق هنا.
const holidayCovers = (holiday: HolidayScope, employee: HrEmployee) => {
  if (holiday.team) return false;
  if (holiday.branch && holiday.branch !== employee.branch.trim()) return false;
  if (holiday.department && holiday.department !== employee.directorate.trim()) return false;
  if (holiday.section && holiday.section !== employee.department.trim()) return false;
  return true;
};
export const DOCUMENT_FIELDS: Array<{ key: string; label: string }> = [
  { key: "id_expiry_date", label: "انتهاء الهوية / الإقامة" },
  { key: "passport_expiry_date", label: "انتهاء جواز السفر" },
  { key: "contract_end_date", label: "انتهاء العقد" },
];

/** t: لترجمة رسائل الخطأ (اختياري) */
export async function loadHrAlerts(t: (text: string) => string = (text) => text): Promise<HrAlerts> {
  const errors: string[] = [];
  const today = riyadhToday();

  // الموظفون (كل الصفوف، مع عمود الإعفاء من الحضور إن وُجد)
  let rawEmployees: any[] = [];
  let employeesLoaded = false;
  try {
    try {
      rawEmployees = await fetchAllRows<any>((from, to) =>
        supabase.from("employees").select(`${EMPLOYEE_SELECT}, attendance_exempt`).order("id").range(from, to));
    } catch (exemptError: any) {
      // قاعدة بيانات بلا عمود attendance_exempt: نعيد الجلب بدونه
      if (exemptError?.code !== "42703") throw exemptError;
      rawEmployees = await fetchAllRows<any>((from, to) =>
        supabase.from("employees").select(EMPLOYEE_SELECT).order("id").range(from, to));
    }
    employeesLoaded = true;
  } catch (empError) {
    console.error("Employees fetch error:", empError);
    errors.push(`${t("الموظفون")}: ${t(errorText(empError))}`);
  }
  const employees: HrEmployee[] = rawEmployees.map((r: any) => {
    const total = Number(r.total_salary ?? 0);
    return {
      id: String(r.id ?? ""),
      empId: String(r.emp_id ?? "").trim(),
      name: String(r.name ?? ""),
      nationality: String(r.nationality ?? ""),
      totalSalary: total > 0 ? total : Number(r.base_salary ?? 0),
      status: String(r.status ?? "نشط"),
      branch: String(r.branch ?? ""),
      directorate: String(r.directorate ?? ""),
      department: String(r.department ?? ""),
      attendanceExempt: r.attendance_exempt === true,
    };
  });
  const activeEmployees = employees.filter((e) => isActiveEmployeeStatus(e.status));

  // الوثائق والعقود: منتهية أو تنتهي خلال 30 يومًا؛ القادمة أولًا بالأقرب تاريخًا، ثم المنتهية (الأحدث انتهاءً أولًا)
  const alertLimit = addDays(today, 30);
  const docs: DocumentAlert[] = [];
  rawEmployees
    .filter((r: any) => !isInactiveEmployeeStatus(r.status))
    .forEach((r: any) => {
      DOCUMENT_FIELDS.forEach(({ key, label }) => {
        const date = String(r[key] ?? "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date <= alertLimit) {
          docs.push({ name: String(r.name ?? ""), type: label, date, expired: date < today });
        }
      });
    });
  docs.sort((a, b) => {
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    return a.expired ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date);
  });

  // الإجازات المعتمدة التي تشمل اليوم (الإجازة بلا تاريخ نهاية = يوم واحد)
  const onLeave = new Set<string>();
  let leavesUnknown = false;
  if (employeesLoaded) {
    const { data: leaveRows, error: leavesError } = await supabase
      .from("leave_requests")
      .select("employee_id, emp_id, start_date, end_date, status")
      .lte("start_date", today)
      .or(`end_date.gte.${today},end_date.is.null`);
    if (leavesError) {
      console.error("Approved leaves fetch error:", leavesError);
      leavesUnknown = true;
    } else {
      const codeCount = new Map<string, number>();
      employees.forEach((e) => { if (e.empId) codeCount.set(e.empId, (codeCount.get(e.empId) ?? 0) + 1); });
      const idByCode = new Map(employees.filter((e) => e.empId && codeCount.get(e.empId) === 1).map((e) => [e.empId, e.id]));
      (leaveRows ?? []).forEach((l: any) => {
        if (!isApprovedStatus(l.status)) return;
        const start = String(l.start_date ?? "").slice(0, 10);
        const end = String(l.end_date ?? "").slice(0, 10) || start;
        if (!start || start > today || end < today) return;
        const employeeId = String(l.employee_id ?? "").trim();
        // الربط بمعرّف الموظف أولًا، وبالرقم الوظيفي فقط إن كان غير مكرر
        const matched = employeeId || idByCode.get(String(l.emp_id ?? "").trim());
        if (matched) onLeave.add(matched);
      });
    }
  }

  // العطل الرسمية التي تشمل اليوم (يُتجاهل الفشل: التنبيه معلوماتي)
  let holidays: HolidayScope[] = [];
  const { data: holidayRows, error: holidaysError } = await supabase
    .from("official_holidays")
    .select("start_date, end_date, branch, department, section, team")
    .lte("start_date", today)
    .or(`end_date.gte.${today},end_date.is.null`);
  if (holidaysError) {
    console.error("Official holidays fetch error:", holidaysError);
  } else {
    holidays = (holidayRows ?? [])
      .filter((h: any) => {
        const start = String(h.start_date ?? "").slice(0, 10);
        const end = String(h.end_date ?? "").slice(0, 10) || start;
        return start && start <= today && end >= today;
      })
      .map((h: any) => ({
        branch: String(h.branch ?? "").trim(),
        department: String(h.department ?? "").trim(),
        section: String(h.section ?? "").trim(),
        team: String(h.team ?? "").trim(),
      }));
  }

  // حضور اليوم (بتوقيت الرياض)
  let attendance: AttendanceToday | null = null;
  try {
    const attData = await fetchAllRows<any>((from, to) =>
      supabase
        .from("attendance")
        .select("id, emp_id, emp_name, check_in, status, late_minutes")
        .eq("date", today)
        .order("check_in", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .range(from, to));
    const registered = new Set(attData.map((a: any) => String(a.emp_id ?? "").trim()));
    const weekend = isWeekend(today);
    // لا يُحتسب: المعفى من الحضور، ومن في إجازة معتمدة اليوم، ومن تشمله عطلة رسمية، وكل الموظفين في الجمعة والسبت
    let exemptCount = 0;
    let onLeaveCount = 0;
    let holidayCount = 0;
    let noEmpIdCount = 0;
    const required: HrEmployee[] = [];
    if (employeesLoaded && !weekend) {
      activeEmployees.forEach((e) => {
        if (e.attendanceExempt) exemptCount += 1;
        else if (onLeave.has(e.id)) onLeaveCount += 1;
        else if (holidays.some((holiday) => holidayCovers(holiday, e))) holidayCount += 1;
        else if (!e.empId) noEmpIdCount += 1;
        else required.push(e);
      });
    }
    const registeredCount = required.filter((e) => registered.has(e.empId)).length;
    attendance = {
      weekend,
      activeCount: activeEmployees.length,
      requiredCount: required.length,
      registeredCount,
      notRegisteredToday: required.length - registeredCount,
      exemptCount,
      onLeaveCount,
      holidayCount,
      noEmpIdCount,
      recordsToday: attData.length,
      absentToday: attData.filter((a: any) => String(a.status ?? "").includes("غائب")).length,
      lateToday: attData.filter((a: any) => (a.late_minutes ?? 0) > 0).length,
      leavesUnknown,
      recent: attData.slice(0, 5).map((a: any) => ({
        emp_name: String(a.emp_name ?? ""),
        check_in: String(a.check_in ?? "-"),
        status: String(a.status ?? ""),
      })),
    };
  } catch (attError) {
    console.error("Attendance fetch error:", attError);
    errors.push(`${t("الحضور")}: ${t(errorText(attError))}`);
  }

  // طلبات الإجازة المعلقة (عدّ فقط؛ الحالة الفارغة معلقة أيضًا)
  let pendingLeaves = 0;
  const { count: pendingCount, error: leaveError } = await supabase
    .from("leave_requests")
    .select("id", { count: "exact", head: true })
    .or(`status.is.null,status.eq."",status.in.(${PENDING_STATUSES.map((value) => `"${value}"`).join(",")})`);
  if (leaveError) console.error("Pending leaves count error:", leaveError);
  else pendingLeaves = pendingCount ?? 0;

  return {
    today,
    employees,
    employeesLoaded,
    documents: docs,
    documentsTotal: docs.length,
    documentsExpired: docs.filter((doc) => doc.expired).length,
    attendance,
    pendingLeaves,
    errors,
  };
}

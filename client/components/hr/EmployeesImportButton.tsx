import { useMemo, useState } from "react";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { useI18n } from "@/i18n";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "@/hooks/use-toast";
import { loadWorkSchedules } from "@/lib/workSchedule";
import DataImportDialog from "@/components/DataImportDialog";
import { ADMIN_ROLES, employeesImportSpec, type EmployeeFormModule, type EmployeeImportLists } from "@/lib/imports/employees";

type Loaded = { form: EmployeeFormModule; lists: EmployeeImportLists };

const rowsOf = (result: { data: unknown; error: unknown }) => {
  if (result.error) throw result.error;
  return (result.data ?? []) as Record<string, unknown>[];
};
const text = (value: unknown) => String(value ?? "").trim();

/**
 * IMP-01 — «استيراد من إكسل» في قائمة الموظفين.
 * الهيكل التنظيمي (الفروع والإدارات والأقسام والوظائف والجداول ومواقع العمل والأدوار) ونموذج الموظف
 * تُحمَّل عند الضغط فقط، كما يحمّلها نموذج «إضافة موظف جديد».
 */
export default function EmployeesImportButton({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const start = async () => {
    if (loading) return;
    setLoading(true);
    try {
      // القوائم تُقرأ من جديد عند كل فتح (قد يُضاف فرع أو جدول بين مرة وأخرى)
      const [form, branches, departments, sections, jobs, schedules, locations, roles, details] = await Promise.all([
        import("@/pages/EmployeeForm"),
        supabase.from("branches").select("id, name").eq("status", "فعال").order("name"),
        supabase.from("departments").select("id, name, branch_id").eq("status", "فعال").order("name"),
        supabase.from("org_sections").select("id, name, department_id").order("name"),
        supabase.from("hr_jobs").select("name").eq("status", "فعال").order("name"),
        supabase.from("attendance_schedules").select("name").eq("status", "فعال").order("name"),
        supabase.from("hr_work_locations").select("name").eq("status", "فعال").order("name"),
        supabase.from("user_roles").select("name_ar").eq("status", "فعال").order("name_ar"),
        loadWorkSchedules(),
      ]);
      const scheduleMinutes = new Map<string, number>();
      details.schedules.forEach((schedule, name) => scheduleMinutes.set(name, schedule.dailyMinutes));
      const lists: EmployeeImportLists = {
        branches: rowsOf(branches).map((row) => ({ id: text(row.id), name: text(row.name) })).filter((row) => row.id && row.name),
        departments: rowsOf(departments).map((row) => ({ id: text(row.id), name: text(row.name), branchId: text(row.branch_id) })).filter((row) => row.id && row.name),
        sections: rowsOf(sections).map((row) => ({ id: text(row.id), name: text(row.name), departmentId: text(row.department_id) })).filter((row) => row.id && row.name),
        jobs: rowsOf(jobs).map((row) => text(row.name)).filter(Boolean),
        schedules: rowsOf(schedules).map((row) => text(row.name)).filter(Boolean),
        scheduleMinutes,
        locations: rowsOf(locations).map((row) => text(row.name)).filter(Boolean),
        roles: rowsOf(roles).map((row) => text(row.name_ar)).filter((role) => role && !ADMIN_ROLES.includes(role)),
      };
      setLoaded({ form: form as unknown as EmployeeFormModule, lists });
      setOpen(true);
    } catch {
      toast({ title: t("تعذر تحميل الهيكل التنظيمي"), description: t("أعد المحاولة بعد قليل"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const spec = useMemo(() => (loaded ? employeesImportSpec(loaded.form, loaded.lists, t) : null), [loaded, t]);

  return (
    <>
      <button
        type="button"
        onClick={() => void start()}
        disabled={loading}
        title={t("إضافة موظفين من ملف إكسل")}
        className="inline-flex items-center gap-2 rounded-lg border border-emerald-600 bg-white px-4 py-2 text-sm font-medium text-emerald-700 shadow-sm transition hover:bg-emerald-50 disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
        {t("استيراد من إكسل")}
      </button>
      {open && spec && <DataImportDialog spec={spec} onClose={() => setOpen(false)} onDone={() => onDone()} />}
    </>
  );
}

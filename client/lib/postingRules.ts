/**
 * PR-01 — ضوابط حسابات الترحيل الافتراضية (مثل نوع الحساب في أودو وزوهو):
 * لكل دور صنف من الشجرة (أصول/التزامات/إيرادات/مصروفات)، ولا خزائن ولا بنوك ولا صناديق نقاط بيع ولا أصول ثابتة ولا مخزون أصناف،
 * وحساب مستقل لكل دور إلا ضريبة المخرجات والمدخلات. القاعدة تفرض ذلك عند الحفظ (accounting_posting_defaults_problems)،
 * وهذا الملف يعكسه في الواجهة لتصفية القوائم وإظهار السبب قبل الحفظ.
 */
export type AccountClass = "asset" | "liability" | "equity" | "income" | "expense";
export type AccountSpecial = "bank_cash" | "pos_box" | "fixed_asset" | "inventory";
export type AccountKind = { code: string; class: AccountClass | null; special: AccountSpecial | null };
export type PostingProblem = { field: string; code: string; reason: string; expected?: string[]; actual?: string; otherField?: string };

export const POSTING_ROLES: Array<{ field: string; label: string; classes: AccountClass[] }> = [
  { field: "receivableAccountCode", label: "ذمم العملاء", classes: ["asset"] },
  { field: "revenueAccountCode", label: "إيرادات المبيعات", classes: ["income"] },
  { field: "outputVatAccountCode", label: "ضريبة المخرجات", classes: ["liability"] },
  { field: "payableAccountCode", label: "ذمم الموردين", classes: ["liability"] },
  { field: "purchaseAccountCode", label: "المشتريات والمصروفات", classes: ["expense"] },
  { field: "inputVatAccountCode", label: "ضريبة المدخلات", classes: ["asset", "liability"] },
  { field: "inventoryShortageAccountCode", label: "مصروف عجز المخزون", classes: ["expense"] },
  { field: "inventorySurplusAccountCode", label: "إيراد فائض المخزون", classes: ["income"] },
  { field: "payrollExpenseAccountCode", label: "مصروف الرواتب والأجور", classes: ["expense"] },
  { field: "payrollPayableAccountCode", label: "رواتب مستحقة غير مدفوعة", classes: ["liability"] },
  { field: "payrollSocialInsuranceAccountCode", label: "التأمينات الاجتماعية المستحقة", classes: ["liability"] },
  { field: "payrollDeductionsAccountCode", label: "استقطاعات الموظفين المستحقة", classes: ["liability"] },
];
/** أدوار لا تُعدَّل من الشاشة وتدخل في منع التكرار */
export const FIXED_ROLES: Array<{ field: string; label: string }> = [
  { field: "grniAccountCode", label: "بضاعة مستلمة لم تصل فواتيرها" },
  { field: "payrollAdvancesAccountCode", label: "سلف الموظفين" },
];
const VAT_PAIR = ["outputVatAccountCode", "inputVatAccountCode"];

export const CLASS_LABEL: Record<string, string> = {
  asset: "الأصول", liability: "الالتزامات", equity: "حقوق الملكية", income: "الإيرادات", expense: "المصروفات",
};
export const SPECIAL_LABEL: Record<string, string> = {
  bank_cash: "خزينة أو بنك", pos_box: "صندوق نقاط بيع", fixed_asset: "أصل ثابت", inventory: "مخزون أصناف",
};

export const roleLabel = (field: string) =>
  POSTING_ROLES.find((role) => role.field === field)?.label ?? FIXED_ROLES.find((role) => role.field === field)?.label ?? field;

/** هل يصلح الحساب لهذا الدور (بلا فحص التكرار) */
export function allowedFor(field: string, kind: AccountKind | undefined): boolean {
  const role = POSTING_ROLES.find((item) => item.field === field);
  if (!role || !kind || !kind.class) return false;
  return role.classes.includes(kind.class) && !kind.special;
}

/** نفس فحص القاعدة، في المتصفح (للعرض قبل الحفظ) */
export function postingProblems(values: Record<string, string>, kinds: Map<string, AccountKind>, groupCodes: Set<string>): PostingProblem[] {
  const problems: PostingProblem[] = [];
  const all = [...POSTING_ROLES.map((role) => role.field), ...FIXED_ROLES.map((role) => role.field)];
  POSTING_ROLES.forEach((role) => {
    const code = (values[role.field] ?? "").trim();
    if (!code) { problems.push({ field: role.field, code: "", reason: "required" }); return; }
    if (groupCodes.has(code)) { problems.push({ field: role.field, code, reason: "group" }); return; }
    const kind = kinds.get(code);
    if (!kind) { problems.push({ field: role.field, code, reason: "missing" }); return; }
    if (!kind.class || !role.classes.includes(kind.class)) {
      problems.push({ field: role.field, code, reason: "class", expected: role.classes, actual: kind.class ?? "" });
      return;
    }
    if (kind.special) { problems.push({ field: role.field, code, reason: kind.special }); return; }
    const other = all.filter((field) => field !== role.field && (values[field] ?? "").trim() === code)
      .filter((field) => !(VAT_PAIR.includes(field) && VAT_PAIR.includes(role.field)))
      .sort()[0];
    if (other) problems.push({ field: role.field, code, reason: "duplicate", otherField: other });
  });
  return problems;
}

/** نص المشكلة بالعربية (يُمرَّر عبر t) */
export function problemText(problem: PostingProblem, t: (text: string) => string): string {
  const label = t(roleLabel(problem.field));
  const code = problem.code ? `\u200E${problem.code}` : "";
  switch (problem.reason) {
    case "required": return `${label}: ${t("اختر حسابًا")}`;
    case "missing": return `${label}: ${t("الحساب غير موجود في الشجرة")} ${code}`;
    case "group": return `${label}: ${t("الحساب تجميعي ولا يقبل الترحيل")} ${code}`;
    case "class": return `${label}: ${t("الحساب")} ${code} ${t("من")} ${t(CLASS_LABEL[problem.actual ?? ""] ?? "صنف غير معروف")}، ${t("والمطلوب حساب من")} ${(problem.expected ?? []).map((item) => t(CLASS_LABEL[item] ?? item)).join(` ${t("أو")} `)}`;
    case "duplicate": return `${label}: ${t("الحساب")} ${code} ${t("مستخدم أيضًا في")} «${t(roleLabel(problem.otherField ?? ""))}»؛ ${t("لكل دور حساب مستقل إلا ضريبة المخرجات والمدخلات")}`;
    default:
      if (SPECIAL_LABEL[problem.reason]) return `${label}: ${t("الحساب")} ${code} ${t(SPECIAL_LABEL[problem.reason])} ${t("ولا يصلح حسابًا افتراضيًا للترحيل")}`;
      return `${label}: ${t("حساب غير مناسب")} ${code}`;
  }
}

/** خطأ الحفظ من القاعدة: POSTING_ACCOUNT_INVALID:الحقل:السبب:الحساب */
export function parsePostingError(message: string): PostingProblem | null {
  const match = /POSTING_ACCOUNT_INVALID:([A-Za-z]+):([a-z_]+):([^\s"]*)/.exec(message ?? "");
  return match ? { field: match[1], reason: match[2], code: match[3] } : null;
}

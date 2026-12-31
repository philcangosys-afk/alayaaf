export type PermissionLevel = boolean | "read" | "manage";
export type PermissionMap = Record<string, PermissionLevel>;

export type UserSession = {
  id: string;
  email: string;
  empId: string;
  name: string;
  role: string;
  permissions: PermissionMap;
  portal: "business" | "employee";
  accountType?: "employee" | "special";
};

export function readUserSession(): UserSession | null {
  try {
    const value = localStorage.getItem("user_session");
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<UserSession>;
    if (!parsed.id || !parsed.portal) return null;
    return {
      id: parsed.id,
      email: parsed.email ?? "",
      empId: parsed.empId ?? "",
      name: parsed.name ?? "",
      role: parsed.role ?? "",
      permissions: parsed.permissions ?? {},
      portal: parsed.portal,
      accountType: parsed.accountType ?? "employee",
    };
  } catch {
    return null;
  }
}

/** أدوار مدير النظام، كما في is_main_system_admin() بقاعدة البيانات */
export const MAIN_ADMIN_ROLES = ["مدير النظام", "مدير عام", "المدير العام"];

/**
 * مدير النظام (حساب موظف دوره من أدوار المدير): قاعدة البيانات تستثنيه من حماية «لا تعدّل سجلك»
 * (جدول الدوام وطريقة صرف الراتب)، فلا يُستثنى سجله من التغيير الجماعي.
 */
export function isMainAdminSession(session: UserSession | null = readUserSession()): boolean {
  return Boolean(session && session.accountType !== "special" && MAIN_ADMIN_ROLES.includes(String(session.role ?? "").trim()));
}

/** الحكم الحي من قاعدة البيانات (is_main_system_admin)، فلا يعتمد على الدور المحفوظ عند الدخول؛ وإن تعذر فالدور المحفوظ */
export async function fetchIsMainAdmin(): Promise<boolean> {
  try {
    const { supabase } = await import("@/lib/supabaseClient");
    const { data, error } = await supabase.rpc("is_main_system_admin");
    if (!error && typeof data === "boolean") return data;
  } catch {
    // يُكتفى بالدور المحفوظ
  }
  return isMainAdminSession();
}

/** Check a permission key against a live permissions map fetched from DB. */
export function checkPerm(liveMap: PermissionMap, ...keys: string[]): boolean {
  if (liveMap["*"] === true || liveMap["*"] === "read" || liveMap["*"] === "manage") return true;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(liveMap, key)) continue;
    const value = liveMap[key];
    return value === true || value === "read" || value === "manage";
  }
  return false;
}

export function canManagePerm(
  liveMap: PermissionMap,
  ...keys: string[]
): boolean {
  if (liveMap["*"] === true || liveMap["*"] === "manage") return true;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(liveMap, key)) continue;
    const value = liveMap[key];
    return value === true || value === "manage";
  }
  return false;
}

export function permissionLevel(
  liveMap: PermissionMap,
  ...keys: string[]
): "none" | "read" | "manage" {
  if (!checkPerm(liveMap, ...keys)) return "none";
  return canManagePerm(liveMap, ...keys) ? "manage" : "read";
}

// ── Legacy helpers kept for non-sidebar code ─────────────────────────────────
export function hasPermission(
  session: UserSession | null,
  ...keys: string[]
): boolean {
  if (!session) return false;
  return checkPerm(session.permissions, ...keys);
}

export function hasFullAccess(session: UserSession | null): boolean {
  if (!session) return false;
  const perms = session.permissions;
  const keys = Object.keys(perms);
  if (perms["*"] === true || perms["*"] === "manage") return true;
  if (keys.length === 0) return false;
  return keys.every((k) => perms[k] === true || perms[k] === "manage");
}

// ── Path → permission key helpers ────────────────────────────────────────────
export function permissionForMainPath(path: string): string | null {
  if (path === "/") return null;
  if (path.startsWith("/sales")) return "module.sales";
  if (path.startsWith("/purchases")) return "module.purchases";
  if (path.startsWith("/hr")) return "module.hr";
  if (path.startsWith("/crm")) return "module.crm";
  if (path.startsWith("/expenses")) return "module.accounting";
  if (path.startsWith("/inventory")) return "module.inventory";
  if (path.startsWith("/users") || path.startsWith("/admin")) return "module.users";
  if (path.startsWith("/fleet")) return "module.fleet";
  if (path.startsWith("/ai")) return "module.ai";
  if (path.startsWith("/zatca")) return "module.settings";
  if (path.startsWith("/settings")) return "module.settings";
  return null;
}

export function permissionForMainSubPath(path: string): string[] {
  const rules: Array<[string, string, string]> = [
    ["/sales/quotations", "sales.quotations", "module.sales"],
    ["/sales/orders", "sales.orders", "module.sales"],
    ["/sales/invoices", "sales.invoices", "module.sales"],
    ["/sales/credit-note", "sales.credit_notes", "module.sales"],
    ["/sales/delivery-note", "sales.delivery_notes", "module.sales"],
    ["/purchases/invoices", "purchases.invoices", "module.purchases"],
    ["/purchases/cash-expenses", "purchases.cash_expenses", "module.purchases"],
    ["/purchases/debit-notes", "purchases.debit_notes", "module.purchases"],
    ["/purchases/credit-notes", "purchases.credit_notes", "module.purchases"],
    ["/purchases/customs-declarations", "purchases.invoices", "module.purchases"],
    ["/purchases/orders", "purchases.orders", "module.purchases"],
    ["/purchases/reports", "purchases.reports", "module.purchases"],
    ["/inventory/products", "inventory.items", "module.inventory"],
    ["/inventory/receipts", "inventory.movements", "module.inventory"],
    ["/inventory/issues", "inventory.movements", "module.inventory"],
    ["/inventory/delivery-notes", "inventory.movements", "module.inventory"],
    ["/inventory/transfers", "inventory.movements", "module.inventory"],
    ["/inventory/counts", "inventory.movements", "module.inventory"],
    ["/inventory/adjustments", "inventory.movements", "module.inventory"],
    ["/inventory/manufacturing", "inventory.movements", "module.inventory"],
    ["/inventory/assembly", "inventory.movements", "module.inventory"],
    ["/inventory/opening-balances", "inventory.movements", "module.inventory"],
    ["/inventory/warehouses", "inventory.warehouses", "module.inventory"],
    ["/inventory/reports", "inventory.reports", "module.inventory"],
    ["/crm/customers", "crm.customers", "module.crm"],
    ["/crm/opening-balances", "crm.customers", "module.crm"],
    ["/crm/vendor-opening-balances", "crm.vendors", "module.crm"],
    ["/crm/vendors", "crm.vendors", "module.crm"],
    ["/crm/reports", "crm.reports", "module.crm"],
    ["/expenses/reports", "accounting.reports", "module.accounting"],
    ["/expenses/tax-reports", "accounting.tax_reports", "module.accounting"],
    ["/expenses/zatca-status", "accounting.tax_reports", "module.accounting"],
    ["/expenses/tax", "accounting.tax", "module.accounting"],
    ["/expenses/reclassification", "accounting.reclassification", "module.accounting"],
    ["/expenses/manual-journals", "accounting.manual_journals", "module.accounting"],
    ["/expenses/settings", "accounting.settings", "module.accounting"],
    ["/expenses/fixed-assets", "accounting.fixed_assets", "module.accounting"],
    ["/expenses", "accounting.accounts", "module.accounting"],
    ["/fleet/vehicles", "fleet.vehicles", "module.fleet"],
    ["/fleet/drivers", "fleet.drivers", "module.fleet"],
    ["/fleet/maintenance", "fleet.maintenance", "module.fleet"],
    ["/fleet/insurance", "fleet.insurance", "module.fleet"],
    ["/fleet/trips", "fleet.trips", "module.fleet"],
    ["/fleet/fuel", "fleet.fuel", "module.fleet"],
    ["/fleet/reports", "fleet.reports", "module.fleet"],
    ["/fleet", "fleet.reports", "module.fleet"],
    ["/users/roles", "users.roles", "module.users"],
    ["/users/audit", "users.audit", "module.users"],
    ["/users", "users.list", "module.users"],
    ["/ai", "ai.assistant", "module.ai"],
  ];
  const match = rules.find(([prefix]) => path.startsWith(prefix));
  return match ? [match[1], match[2]] : [permissionForMainPath(path) ?? ""];
}

/** POS-01: نقاط البيع تحت المبيعات (/sales/pos...) */
export const isPosPath = (path: string) => path === "/sales/pos" || path.startsWith("/sales/pos/");

/** مفاتيح صفحة نقاط البيع (أي مفتاح يمنح، كما في الخادم pos_require)؛ تُقرأ بـ posPermissionLevel */
export function permissionForPosPath(path: string): string[] {
  if (path.startsWith("/sales/pos/sell")) return ["pos.sell"];
  if (path.startsWith("/sales/pos/sessions")) return ["pos.sell", "pos.sessions"];
  if (path.startsWith("/sales/pos/settings")) return ["pos.devices"];
  // الأجهزة: للبائع ومن يدير الأجهزة أو الجلسات
  return ["pos.sell", "pos.devices", "pos.sessions"];
}

const POS_LEVEL_RANK = { none: 0, read: 1, manage: 2 } as const;
const posLevelOf = (value: PermissionLevel | undefined): "none" | "read" | "manage" =>
  value === true || value === "manage" ? "manage" : value === "read" ? "read" : "none";

/** مفاتيح العرض: قراءة المبيعات تكفي لها. غيرها عمليات (بيع ومرتجع ونقد وخصم وتغيير سعر) تحتاج إدارة المبيعات */
const POS_VIEW_KEYS = new Set(["pos.sessions", "pos.devices"]);

/**
 * أعلى مستوى بين مفاتيح نقاط البيع، كما في الخادم pos_can: المفتاح المحدد في الدور يحسم ولو «بلا وصول»،
 * وغير المحدد يسري عليه مستوى قسم المبيعات (module.sales): الإدارة لكل شيء (والخصم حتى الحد)، والقراءة لعرض الجلسات والأجهزة فقط.
 */
export function posPermissionLevel(liveMap: PermissionMap, keys: readonly string[]): "none" | "read" | "manage" {
  if (liveMap["*"] === true || liveMap["*"] === "manage") return "manage";
  let best: "none" | "read" | "manage" = "none";
  for (const key of keys) {
    let level: "none" | "read" | "manage";
    if (Object.prototype.hasOwnProperty.call(liveMap, key)) {
      level = posLevelOf(liveMap[key]);
    } else {
      const sales = posLevelOf(liveMap["module.sales"]);
      level = sales === "read" && !POS_VIEW_KEYS.has(key) ? "none" : key === "pos.discount" && sales === "manage" ? "read" : sales;
    }
    if (POS_LEVEL_RANK[level] > POS_LEVEL_RANK[best]) best = level;
  }
  return best;
}

/** قائمة نقاط البيع: لمن يملك البيع أو الأجهزة أو الجلسات */
export function posAccessAllowed(liveMap: PermissionMap): boolean {
  return posPermissionLevel(liveMap, ["pos.sell", "pos.devices", "pos.sessions"]) !== "none";
}

export function permissionForHRPath(path: string): string[] {
  if (path === "/hr" || path === "/hr/dashboard") return ["module.hr"];
  // سجل النشاط: لمن يملك سجل المستخدمين (users.audit) أو إدارة الموظفين، كما تسمح قاعدة البيانات
  if (path.startsWith("/hr/user-logs")) return ["users.audit", "module.users", "hr.employees", "module.hr"];
  const groups: Array<[string, string]> = [
    ["/hr/employees", "hr.employees"],
    ["/hr/requests", "hr.requests"],
    ["/hr/attendance", "hr.attendance"],
    ["/hr/payroll", "hr.payroll"],
    ["/hr/reports", "hr.reports"],
    ["/hr/penalties", "hr.penalties"],
    ["/hr/leaves", "hr.leaves"],
    ["/hr/termination", "hr.termination"],
    ["/hr/insurance", "hr.insurance"],
    ["/hr/approvals", "hr.approvals"],
    ["/hr/financial-setup", "hr.finance_setup"],
    ["/hr/succession", "hr.succession"],
    ["/hr/certificates", "hr.certificates"],
    ["/hr/organization", "hr.org"],
    ["/hr/permissions", "hr.permissions"],
    ["/hr/settings", "hr.settings"],
  ];
  const group = groups.find(([prefix]) => path.startsWith(prefix));
  if (!group) return ["module.hr"];
  const suffix = path
    .slice(group[0].length)
    .replace(/^\//, "")
    .replace(/\//g, ".");
  return suffix
    ? [`${group[1]}.${suffix}`, group[1], "module.hr"]
    : [group[1], "module.hr"];
}

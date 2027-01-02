import { supabase } from "@/lib/supabaseClient";

/**
 * TR-01: الخزائن النقدية والحسابات البنكية وعهد الموظفين.
 * الكتابة كلها عبر دوال القاعدة (save_treasury وsave_employee_custody وpost_treasury_transfer ...)،
 * والقراءة من الجداول بصلاحية قراءة المحاسبة.
 */

export type TreasuryKind = "cash" | "bank";

export type Treasury = {
  id: string;
  kind: TreasuryKind;
  name: string;
  nameEn: string;
  bankName: string;
  iban: string;
  accountNumber: string;
  accountCode: string;
  active: boolean;
  notes: string;
  branchIds: string[];
  userIds: string[];
  ownsAccount: boolean;
};

export type Custody = {
  id: string;
  employeeId: string;
  name: string;
  nameEn: string;
  accountCode: string;
  active: boolean;
  notes: string;
  ownsAccount: boolean;
};

export type TreasuryTransfer = {
  id: string;
  number: string;
  date: string;
  fromCode: string;
  toCode: string;
  amount: number;
  reference: string;
  notes: string;
  status: "posted" | "reversed";
  reversedOn: string;
  reversalReason: string;
  createdAt: string;
};

export type Branch = { id: string; name: string; nameEn: string };
export type AssignableUser = { authUserId: string; name: string; empId: string; branchId: string };
export type EmployeeOption = { id: string; empId: string; name: string; branchId: string; active: boolean };
export type ChartAccount = { code: string; nameAr: string; nameEn: string; parentCode: string };

export type TreasuryData = {
  treasuries: Treasury[];
  custodies: Custody[];
  transfers: TreasuryTransfer[];
  balances: Record<string, number>;
  branches: Branch[];
  users: AssignableUser[];
  employees: EmployeeOption[];
  accounts: ChartAccount[];
  custodyGroupCode: string;
};

/** حساب في نوافذ التحصيل والسداد والجمارك: النشطة التي يستعملها المستخدم الحالي فقط */
export type UsableTreasury = { id: string; code: string; name: string; nameEn: string; kind: TreasuryKind; bankName: string };

export type StatementRow = {
  kind: "opening" | "line";
  entryId: string;
  date: string;
  createdAt: string;
  referenceType: string;
  documentNumber: string;
  description: string;
  counterparty: string;
  debit: number;
  credit: number;
  balance: number;
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const amount = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
};
const textArray = (value: unknown) => (Array.isArray(value) ? value.map((item) => String(item)) : []);

export async function loadTreasuryData(): Promise<TreasuryData> {
  const [treasuryResult, custodyResult, transferResult, balanceResult, branchResult, userResult, employeeResult, accountResult, settingsResult] = await Promise.all([
    supabase.from("accounting_bank_accounts").select("*").order("account_code"),
    supabase.from("accounting_employee_custodies").select("*").order("account_code"),
    supabase.from("accounting_treasury_transfers").select("*").order("transfer_date", { ascending: false }).order("transfer_number", { ascending: false }).limit(1000),
    supabase.rpc("get_treasury_balances"),
    supabase.from("branches").select("id, name, name_en").order("name"),
    supabase.rpc("list_treasury_assignable_users"),
    supabase.rpc("list_custody_employee_options"),
    supabase.from("accounting_accounts").select("code, name_ar, name_en, parent_code").order("code"),
    supabase.from("accounting_treasury_settings").select("custody_group_code").maybeSingle(),
  ]);
  // جداول الخزائن غير موجودة: لم يُشغَّل ملف قاعدة البيانات TR2 بعد
  if (custodyResult.error && /does not exist|Could not find|PGRST205|42P01/i.test(`${custodyResult.error.message} ${(custodyResult.error as { code?: string }).code ?? ""}`)) {
    throw new Error("TREASURY_FEATURE_NOT_INSTALLED");
  }
  const firstError = treasuryResult.error ?? custodyResult.error ?? transferResult.error ?? balanceResult.error ?? accountResult.error ?? settingsResult.error;
  if (firstError) throw new Error(firstError.message);

  const balances: Record<string, number> = {};
  ((balanceResult.data ?? []) as Record<string, unknown>[]).forEach((row) => {
    balances[text(row.account_code)] = amount(row.balance);
  });

  return {
    treasuries: ((treasuryResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: text(row.id),
      kind: row.account_kind === "cash" ? "cash" : "bank",
      name: text(row.name),
      nameEn: text(row.name_en),
      bankName: text(row.bank_name),
      iban: text(row.iban),
      accountNumber: text(row.account_number),
      accountCode: text(row.account_code),
      active: row.active !== false,
      notes: text(row.notes),
      branchIds: textArray(row.allowed_branch_ids),
      userIds: textArray(row.allowed_user_ids),
      ownsAccount: row.owns_account === true,
    })),
    custodies: ((custodyResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: text(row.id),
      employeeId: text(row.employee_id),
      name: text(row.name),
      nameEn: text(row.name_en),
      accountCode: text(row.account_code),
      active: row.active !== false,
      notes: text(row.notes),
      ownsAccount: row.owns_account === true,
    })),
    transfers: ((transferResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: text(row.id),
      number: text(row.transfer_number),
      date: text(row.transfer_date),
      fromCode: text(row.from_account_code),
      toCode: text(row.to_account_code),
      amount: amount(row.amount),
      reference: text(row.reference),
      notes: text(row.notes),
      status: row.status === "reversed" ? "reversed" : "posted",
      reversedOn: text(row.reversed_on),
      reversalReason: text(row.reversal_reason),
      createdAt: text(row.created_at),
    })),
    balances,
    // الفروع والمستخدمون والموظفون للعرض والاختيار؛ تعذر قراءتها لا يوقف الصفحة
    branches: ((branchResult.data ?? []) as Record<string, unknown>[]).map((row) => ({ id: text(row.id), name: text(row.name), nameEn: text(row.name_en) })),
    users: ((userResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      authUserId: text(row.auth_user_id),
      name: text(row.name),
      empId: text(row.emp_id),
      branchId: text(row.branch_id),
    })),
    // النشطون، وأصحاب العهد الحالية ولو لم يعودوا نشطين (للعرض)، من القاعدة لا من جدول الموظفين مباشرة
    employees: ((employeeResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: text(row.id),
      empId: text(row.emp_id),
      name: text(row.name),
      branchId: text(row.branch_id),
      active: row.active !== false,
    })),
    accounts: ((accountResult.data ?? []) as Record<string, unknown>[]).map((row) => ({
      code: text(row.code),
      nameAr: text(row.name_ar),
      nameEn: text(row.name_en),
      parentCode: text(row.parent_code),
    })),
    custodyGroupCode: text((settingsResult.data as Record<string, unknown> | null)?.custody_group_code),
  };
}

// الدالة نفسها غير موجودة (لا دالة مساعدة بداخلها)
const isMissingFunctionError = (error: { message?: string; code?: string }) =>
  String(error.code ?? "") === "PGRST202"
  || (/list_my_treasury_accounts/.test(String(error.message ?? "")) && /Could not find the function|does not exist/i.test(String(error.message ?? "")));

/**
 * الخزائن والبنوك المتاحة للمستخدم الحالي في نوافذ التحصيل والسداد والجمارك.
 * null: الدالة غير موجودة بعد (لم يُشغَّل TR2)، فتبقى النافذة على سلوكها السابق.
 * strict: أي خطأ آخر (انقطاع الشبكة، انتهاء الجلسة) يُرمى بدل الرجوع للسلوك السابق بصمت.
 * دون strict يرجع null عند أي خطأ؛ يناسب السداد والجمارك لأن الخادم يرفض الخزينة المقيّدة على كل حال.
 */
export async function listMyTreasuryAccounts(options: { strict?: boolean } = {}): Promise<UsableTreasury[] | null> {
  let data: unknown = null;
  try {
    const response = await supabase.rpc("list_my_treasury_accounts");
    if (response.error) {
      if (!options.strict || isMissingFunctionError(response.error)) return null;
      throw new Error(response.error.message || "TREASURY_LIST_FAILED");
    }
    data = response.data;
  } catch (error) {
    if (options.strict) throw error instanceof Error ? error : new Error("TREASURY_LIST_FAILED");
    return null;
  }
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: text(row.id),
    code: text(row.account_code),
    name: text(row.name),
    nameEn: text(row.name_en),
    kind: row.kind === "cash" ? "cash" : "bank",
    bankName: text(row.bank_name),
  }));
}

export async function loadTreasuryStatement(accountCode: string, from: string, to: string): Promise<StatementRow[]> {
  const { data, error } = await supabase.rpc("get_treasury_statement", { p_account_code: accountCode, p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    kind: row.row_kind === "opening" ? "opening" : "line",
    entryId: text(row.entry_id),
    date: text(row.entry_date),
    createdAt: text(row.created_at),
    referenceType: text(row.reference_type),
    documentNumber: text(row.document_number),
    description: text(row.description),
    counterparty: text(row.counterparty),
    debit: amount(row.debit),
    credit: amount(row.credit),
    balance: amount(row.balance),
  }));
}

/** نوع المستند في كشف الحساب */
export const REFERENCE_TYPE_LABELS: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات",
  customer_payment: "سند قبض",
  customer_payment_reversal: "عكس سند قبض",
  purchase_invoice: "فاتورة مشتريات",
  purchase_payment: "سداد مورد",
  purchase_payment_reversal: "عكس سداد مورد",
  purchase_cheque_clearing: "صرف شيك",
  customs_declaration: "بيان جمركي",
  customs_declaration_reversal: "عكس بيان جمركي",
  manual_journal: "قيد يدوي",
  inventory_receipt: "استلام مخزون",
  inventory_issue: "صرف مخزون",
  manual_journal_reversal: "عكس قيد يدوي",
  bulk_reclassification: "إعادة تصنيف",
  fixed_asset_capitalization: "رسملة أصل",
  fixed_asset_depreciation: "إهلاك أصل",
  fixed_asset_disposal: "استبعاد أصل",
  payroll: "رواتب",
  treasury_transfer: "سند تحويل",
  treasury_transfer_reversal: "عكس سند تحويل",
  treasury_opening_balance: "رصيد افتتاحي",
  // POS-01: نقاط البيع
  pos_expense: "مصروف نقطة بيع",
  pos_cash_in: "استلام نقدية (نقطة بيع)",
  pos_cash_out: "تسليم نقدية (نقطة بيع)",
  pos_shortage: "عجز إغلاق جلسة",
  pos_surplus: "زيادة إغلاق جلسة",
  pos_handover: "تسليم نقد الجلسة",
  pos_refund: "رد مرتجع نقطة بيع",
  pos_rounding: "تقريب مرتجع نقطة بيع",
  pos_return_stock: "إرجاع مخزون مرتجع",
  // AR-01: أرصدة العملاء الافتتاحية وسندات قبضها
  customer_opening_balance: "رصيد افتتاحي لعميل",
  customer_opening_balance_reversal: "إلغاء رصيد افتتاحي لعميل",
  customer_opening_receipt: "سند قبض رصيد افتتاحي",
  customer_opening_receipt_reversal: "إلغاء سند قبض رصيد افتتاحي",
  // AP-01: أرصدة الموردين الافتتاحية وسندات صرفها
  vendor_opening_balance: "رصيد افتتاحي لمورد",
  vendor_opening_balance_reversal: "إلغاء رصيد افتتاحي لمورد",
  vendor_opening_payment: "سند صرف رصيد افتتاحي",
  vendor_opening_payment_reversal: "إلغاء سند صرف رصيد افتتاحي",
};

/** رسائل أخطاء الخزائن بالعربية (تُترجم بـ t عند العرض) */
export function treasuryErrorText(message: string): string {
  const raw = String(message ?? "");
  const map: Array<[string, string]> = [
    ["ACCOUNTING_MANAGE_PERMISSION_REQUIRED", "هذا الإجراء يتطلب صلاحية إدارة المحاسبة"],
    ["ACCOUNTING_READ_PERMISSION_REQUIRED", "عرض الخزائن يتطلب صلاحية قراءة المحاسبة"],
    ["TREASURY_ACCESS_DENIED", "هذه الخزينة مخصصة لفروع أو مستخدمين آخرين"],
    ["POS_BOX_MANAGED_BY_DEVICE", "صندوق نقطة البيع يُدار من نقاط البيع ← الأجهزة"],
    ["POS_ACCOUNT_IN_OPEN_SESSION", "الحساب مقفل لأن عليه جلسة نقطة بيع مفتوحة؛ يُرحَّل عليه بعد إغلاقها"],
    ["TREASURY_NAME_REQUIRED", "اكتب الاسم"],
    ["TREASURY_NAME_TOO_LONG", "الاسم أطول من المسموح (120 حرفًا)"],
    ["TREASURY_TEXT_TOO_LONG", "أحد الحقول أطول من المسموح"],
    ["TREASURY_IBAN_INVALID", "الآيبان غير صحيح: يبدأ بـ SA ويليه 22 رقمًا"],
    ["TREASURY_BRANCH_NOT_FOUND", "أحد الفروع المختارة غير موجود"],
    ["TREASURY_USER_NOT_FOUND", "أحد المستخدمين المختارين غير موجود"],
    ["TREASURY_ACCESS_LIST_INVALID", "قائمة الفروع أو المستخدمين غير صحيحة"],
    ["TREASURY_KIND_INVALID", "نوع الخزينة غير صحيح"],
    ["TREASURY_KIND_IMMUTABLE", "لا يتغير نوع الخزينة بعد إنشائها"],
    ["TREASURY_ACCOUNT_IMMUTABLE", "لا يتغير الحساب المحاسبي بعد الإنشاء"],
    ["TREASURY_ACCOUNT_REQUIRED", "اختر الحساب"],
    ["TREASURY_ACCOUNT_NOT_FOUND", "الحساب غير موجود في شجرة الحسابات"],
    ["TREASURY_ACCOUNT_NOT_UNDER_CASH", "الحساب يجب أن يكون تحت «النقد وما يعادله» (111)"],
    ["CUSTODY_ACCOUNT_NOT_UNDER_GROUP", "الحساب يجب أن يكون تحت مجموعة «عهد الموظفين»"],
    ["TREASURY_ACCOUNT_MUST_BE_LEAF", "الحساب تجميعي؛ اختر حسابًا فرعيًا"],
    ["TREASURY_ACCOUNT_ALREADY_LINKED", "الحساب مربوط بخزينة أو عهدة أخرى"],
    ["TREASURY_ACCOUNT_NOT_ALLOWED", "هذا الحساب لا يكون خزينة (شيكات تحت التحصيل أو حساب ترحيل)"],
    ["TREASURY_ACCOUNT_MODE_INVALID", "اختيار الحساب غير صحيح"],
    ["TREASURY_PARENT_ACCOUNT_NOT_FOUND", "حساب «النقد وما يعادله» غير موجود في الشجرة"],
    ["TREASURY_OPENING_AMOUNT_INVALID", "مبلغ الرصيد الافتتاحي غير صحيح"],
    ["TREASURY_OPENING_DATE_REQUIRED", "اختر تاريخ الرصيد الافتتاحي"],
    ["TREASURY_OPENING_DATE_IN_FUTURE", "تاريخ الرصيد الافتتاحي لا يكون في المستقبل"],
    ["TREASURY_OPENING_ACCOUNT_HAS_POSTINGS", "الحساب عليه قيود؛ الرصيد الافتتاحي للحساب الجديد فقط"],
    ["TREASURY_OPENING_EQUITY_ACCOUNT_INVALID", "اختر حسابًا فرعيًا من حقوق الملكية أو من الأصول المتداولة للرصيد الافتتاحي"],
    ["TREASURY_OPENING_COUNTER_BALANCE_INSUFFICIENT", "المبلغ أكبر من رصيد الحساب المقابل في تاريخ الرصيد الافتتاحي"],
    ["TREASURY_OPENING_ONLY_ON_CREATE", "الرصيد الافتتاحي عند الإضافة فقط"],
    ["ACCOUNTING_FISCAL_PERIOD_CLOSED", "التاريخ في فترة مالية مقفلة"],
    ["ACCOUNTING_FISCAL_PERIOD_REQUIRED", "لا توجد فترة مالية لهذا التاريخ؛ أنشئها من إعدادات المحاسبة"],
    ["TREASURY_NOT_FOUND", "الخزينة غير موجودة"],
    ["CUSTODY_NOT_FOUND", "العهدة غير موجودة"],
    ["TREASURY_ARCHIVE_BALANCE_NOT_ZERO", "لا تُؤرشف وفيها رصيد؛ حوّل رصيدها أولًا"],
    ["TREASURY_HAS_TRANSACTIONS", "عليها حركات فلا تُحذف؛ يمكنك أرشفتها"],
    ["TREASURY_TYPE_INVALID", "النوع غير صحيح"],
    ["TREASURY_FEATURE_NOT_INSTALLED", "ميزة الخزائن لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف TR2"],
    ["TREASURY_ACCOUNT_PARENT_IMMUTABLE", "حساب الخزينة أو العهدة لا يُنقل إلى مجموعة أخرى"],
    ["CUSTODY_EMPLOYEE_REQUIRED", "اختر الموظف"],
    ["CUSTODY_EMPLOYEE_NOT_FOUND", "الموظف غير موجود"],
    ["CUSTODY_EMPLOYEE_INACTIVE", "الموظف غير نشط"],
    ["CUSTODY_EMPLOYEE_ALREADY_HAS_CUSTODY", "لهذا الموظف عهدة من قبل"],
    ["CUSTODY_EMPLOYEE_IMMUTABLE", "لا يتغير موظف العهدة"],
    ["CUSTODY_GROUP_HAS_POSTINGS", "مجموعة «عهد الموظفين» عليها قيود مباشرة؛ راجع المحاسب"],
    ["CUSTODY_GROUP_NOT_FOUND", "مجموعة «عهد الموظفين» غير موجودة"],
    ["TRANSFER_ACCOUNTS_REQUIRED", "اختر الحساب المحوَّل منه والمحوَّل إليه"],
    ["TRANSFER_SAME_ACCOUNT", "لا يكون التحويل من الحساب إلى نفسه"],
    ["TRANSFER_AMOUNT_INVALID", "المبلغ غير صحيح (أكبر من صفر وبخانتين عشريتين على الأكثر)"],
    ["TRANSFER_DATE_IN_FUTURE", "تاريخ التحويل لا يكون في المستقبل"],
    ["TRANSFER_ACCOUNT_NOT_ACTIVE_TREASURY", "الحسابان يجب أن يكونا خزينتين أو عهدتين نشطتين"],
    ["TRANSFER_NOT_FOUND", "سند التحويل غير موجود"],
    ["TRANSFER_ALREADY_REVERSED", "سند التحويل معكوس من قبل"],
    ["TRANSFER_REVERSAL_REASON_REQUIRED", "اكتب سبب العكس"],
    ["TRANSFER_REVERSAL_DATE_INVALID", "تاريخ العكس لا يكون قبل تاريخ السند ولا في المستقبل"],
    ["STATEMENT_DATES_INVALID", "فترة الكشف غير صحيحة"],
    ["CUSTOMER_PAYMENT_DEPOSIT_ACCOUNT_INVALID", "حساب الإيداع غير مناسب لطريقة السداد أو غير نشط"],
    ["ACCOUNT_CODE_SPACE_EXHAUSTED", "لا يوجد رمز متاح لحساب جديد تحت هذه المجموعة"],
    ["Failed to fetch", "تعذر الاتصال بالخادم؛ تحقق من الإنترنت ثم أعد المحاولة"],
  ];
  const match = map.find(([code]) => raw.includes(code));
  return match ? match[1] : raw || "تعذر تنفيذ العملية";
}

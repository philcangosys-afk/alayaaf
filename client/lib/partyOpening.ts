/**
 * الأرصدة الافتتاحية للعملاء (AR-01) والموردين (AP-01): فاتورة غير مسددة من النظام السابق مربوطة بالطرف
 * وبرقم الفاتورة الأصلية وتاريخها وتاريخ استحقاقها، وسندات تسويتها (قبض من العميل / صرف للمورد).
 * - العميل: مدين الذمم (112) / دائن تسوية الأرصدة الافتتاحية (323)؛ والقبض: مدين الخزينة أو البنك / دائن الذمم.
 * - المورد: مدين تسوية الأرصدة الافتتاحية (323) / دائن ذمم الموردين (2112)؛ والصرف: مدين ذمم الموردين / دائن الخزينة أو البنك.
 * بلا مبيعات ولا مشتريات ولا ضريبة. الكتابة من دوال القاعدة customer_opening_* وvendor_opening_* فقط.
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { treasuryErrorText } from "@/lib/treasury";

export type PartyKind = "customer" | "vendor";
export type OpeningStatus = "posted" | "cancelled";

export type OpeningBalance = {
  id: string;
  number: string;
  partyId: string;
  partyName: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  entryDate: string;
  amount: number;
  paid: number;
  remaining: number;
  status: OpeningStatus;
  cancelDate: string;
  cancelReason: string;
  notes: string;
  journalEntryId: string;
  createdAt: string;
};

/** سند التسوية: قبض من العميل أو صرف للمورد */
export type OpeningSettlement = {
  id: string;
  number: string;
  balanceId: string;
  partyId: string;
  amount: number;
  date: string;
  method: string;
  accountCode: string;
  accountName: string;
  reference: string;
  notes: string;
  status: OpeningStatus;
  cancelDate: string;
  cancelReason: string;
};

export type OpeningSettings = {
  /** حساب الطرف: الذمم (العميل) أو ذمم الموردين (المورد) */
  partyAccount: { code: string; name: string; nameEn: string } | null;
  counter: { code: string; name: string; nameEn: string } | null;
  canManage: boolean;
  canSettle: boolean;
  today: string;
};

type KindConfig = {
  balancesTable: string;
  settlementsTable: string;
  partyColumn: string;
  partyNameColumn: string;
  settlementNumberColumn: string;
  settlementDateColumn: string;
  settlementAccountColumn: string;
  settlementAccountNameColumn: string;
  settingsRpc: string;
  createRpc: string;
  partyParam: string;
  cancelRpc: string;
  settleRpc: string;
  settlementCancelRpc: string;
  settlementIdParam: string;
  prefix: string;
};

export const OPENING_KIND: Record<PartyKind, KindConfig> = {
  customer: {
    balancesTable: "customer_opening_balances", settlementsTable: "customer_opening_receipts",
    partyColumn: "customer_id", partyNameColumn: "customer_name",
    settlementNumberColumn: "receipt_number", settlementDateColumn: "receipt_date",
    settlementAccountColumn: "deposit_account_code", settlementAccountNameColumn: "deposit_account_name",
    settingsRpc: "customer_opening_settings", createRpc: "customer_opening_create", partyParam: "p_customer_id",
    cancelRpc: "customer_opening_cancel", settleRpc: "customer_opening_receive", settlementCancelRpc: "customer_opening_receipt_cancel",
    settlementIdParam: "p_receipt_id", prefix: "customer_opening",
  },
  vendor: {
    balancesTable: "vendor_opening_balances", settlementsTable: "vendor_opening_payments",
    partyColumn: "vendor_id", partyNameColumn: "vendor_name",
    settlementNumberColumn: "payment_number", settlementDateColumn: "payment_date",
    settlementAccountColumn: "withdrawal_account_code", settlementAccountNameColumn: "withdrawal_account_name",
    settingsRpc: "vendor_opening_settings", createRpc: "vendor_opening_create", partyParam: "p_vendor_id",
    cancelRpc: "vendor_opening_cancel", settleRpc: "vendor_opening_pay", settlementCancelRpc: "vendor_opening_payment_cancel",
    settlementIdParam: "p_payment_id", prefix: "vendor_opening",
  },
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const day = (value: unknown) => text(value).slice(0, 10);

/** الجداول أو الدوال غير موجودة بعد (لم يُشغَّل ملف AR-01 أو AP-01) */
export const isOpeningNotInstalled = (error: { message?: string; code?: string } | null | undefined) =>
  Boolean(error) && (
    ["PGRST202", "PGRST205", "42P01", "42883"].includes(String(error?.code ?? ""))
    || /(customer|vendor)_opening/.test(String(error?.message ?? "")) && /does not exist|Could not find/i.test(String(error?.message ?? ""))
  );

export const openingBalanceColumns = (kind: PartyKind) => {
  const config = OPENING_KIND[kind];
  return `id, balance_number, ${config.partyColumn}, ${config.partyNameColumn}, reference, invoice_date, due_date, entry_date, amount, paid, status, cancel_date, cancel_reason, notes, journal_entry_id, created_at`;
};
export const openingSettlementColumns = (kind: PartyKind) => {
  const config = OPENING_KIND[kind];
  return `id, ${config.settlementNumberColumn}, opening_balance_id, ${config.partyColumn}, amount, ${config.settlementDateColumn}, payment_method, ${config.settlementAccountColumn}, ${config.settlementAccountNameColumn}, reference, notes, status, cancel_date, cancel_reason`;
};

export const mapOpeningBalance = (kind: PartyKind) => (row: Record<string, unknown>): OpeningBalance => {
  const config = OPENING_KIND[kind];
  const amount = money(row.amount);
  const paid = money(row.paid);
  const status: OpeningStatus = row.status === "cancelled" ? "cancelled" : "posted";
  return {
    id: text(row.id),
    number: text(row.balance_number),
    partyId: text(row[config.partyColumn]),
    partyName: text(row[config.partyNameColumn]),
    reference: text(row.reference),
    invoiceDate: day(row.invoice_date),
    dueDate: day(row.due_date),
    entryDate: day(row.entry_date),
    amount,
    paid,
    remaining: status === "posted" ? money(amount - paid) : 0,
    status,
    cancelDate: day(row.cancel_date),
    cancelReason: text(row.cancel_reason),
    notes: text(row.notes),
    journalEntryId: text(row.journal_entry_id),
    createdAt: text(row.created_at),
  };
};

export const mapOpeningSettlement = (kind: PartyKind) => (row: Record<string, unknown>): OpeningSettlement => {
  const config = OPENING_KIND[kind];
  return {
    id: text(row.id),
    number: text(row[config.settlementNumberColumn]),
    balanceId: text(row.opening_balance_id),
    partyId: text(row[config.partyColumn]),
    amount: money(row.amount),
    date: day(row[config.settlementDateColumn]),
    method: text(row.payment_method),
    accountCode: text(row[config.settlementAccountColumn]),
    accountName: text(row[config.settlementAccountNameColumn]),
    reference: text(row.reference),
    notes: text(row.notes),
    status: row.status === "cancelled" ? "cancelled" : "posted",
    cancelDate: day(row.cancel_date),
    cancelReason: text(row.cancel_reason),
  };
};

/** كل الأرصدة والسندات (على صفحات). installed=false: لم يُشغَّل ملف الأرصدة بعد */
export async function loadOpening(kind: PartyKind): Promise<{ installed: boolean; balances: OpeningBalance[]; settlements: OpeningSettlement[] }> {
  const config = OPENING_KIND[kind];
  const [balances, settlements] = await Promise.all([
    selectAllRows((from, to) => supabase.from(config.balancesTable).select(openingBalanceColumns(kind)).order("entry_date").order("balance_number").range(from, to)),
    selectAllRows((from, to) => supabase.from(config.settlementsTable).select(openingSettlementColumns(kind)).order(config.settlementDateColumn).order(config.settlementNumberColumn).range(from, to)),
  ]);
  const error = balances.error ?? settlements.error;
  if (error) {
    if (isOpeningNotInstalled(error)) return { installed: false, balances: [], settlements: [] };
    throw new Error(error.message);
  }
  return {
    installed: true,
    balances: (balances.data as unknown as Record<string, unknown>[]).map(mapOpeningBalance(kind)),
    settlements: (settlements.data as unknown as Record<string, unknown>[]).map(mapOpeningSettlement(kind)),
  };
}

export async function loadOpeningSettings(kind: PartyKind): Promise<OpeningSettings | null> {
  const { data, error } = await supabase.rpc(OPENING_KIND[kind].settingsRpc);
  if (error) {
    if (isOpeningNotInstalled(error)) return null;
    throw new Error(error.message);
  }
  const value = (data ?? {}) as Record<string, unknown>;
  const account = (raw: unknown) => {
    const item = raw as Record<string, unknown> | null;
    return item && item.code ? { code: text(item.code), name: text(item.name), nameEn: text(item.nameEn) } : null;
  };
  return {
    partyAccount: account(kind === "customer" ? value.receivableAccount : value.payableAccount),
    counter: account(value.counterAccount),
    canManage: value.canManage === true,
    canSettle: (kind === "customer" ? value.canReceive : value.canPay) === true,
    today: day(value.today),
  };
}

export type CreateOpeningInput = {
  requestId: string;
  partyId: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  entryDate: string;
  amount: number;
  notes: string;
};

export async function createOpening(kind: PartyKind, input: CreateOpeningInput): Promise<{ id: string; number: string; duplicate: boolean }> {
  const config = OPENING_KIND[kind];
  const { data, error } = await supabase.rpc(config.createRpc, {
    [config.partyParam]: input.partyId,
    p_amount: input.amount,
    p_invoice_date: input.invoiceDate,
    p_due_date: input.dueDate,
    p_entry_date: input.entryDate,
    p_reference: input.reference.trim() || null,
    p_notes: input.notes.trim() || null,
    p_client_request_id: input.requestId,
  });
  if (error) throw new Error(error.message);
  const value = (data ?? {}) as Record<string, unknown>;
  return { id: text(value.id), number: text(value.number), duplicate: value.duplicate === true };
}

export async function cancelOpening(kind: PartyKind, id: string, reason: string, date: string): Promise<string | null> {
  const { error } = await supabase.rpc(OPENING_KIND[kind].cancelRpc, { p_id: id, p_reason: reason, p_date: date });
  return error ? error.message : null;
}

export type SettleInput = { balanceId: string; amount: number; method: string; accountCode: string | null; date: string; reference: string; notes: string; requestId: string };

export async function settleOpening(kind: PartyKind, input: SettleInput): Promise<{ number: string }> {
  const accountParam = kind === "customer" ? "p_deposit_account_code" : "p_withdrawal_account_code";
  const dateParam = kind === "customer" ? "p_receipt_date" : "p_payment_date";
  const { data, error } = await supabase.rpc(OPENING_KIND[kind].settleRpc, {
    p_balance_id: input.balanceId,
    p_amount: input.amount,
    p_payment_method: input.method,
    [accountParam]: input.accountCode,
    [dateParam]: input.date,
    p_reference: input.reference.trim() || null,
    p_notes: input.notes.trim() || null,
    p_client_request_id: input.requestId,
  });
  if (error) throw new Error(error.message);
  return { number: text((data as Record<string, unknown> | null)?.number) };
}

export async function cancelSettlement(kind: PartyKind, id: string, reason: string, date: string): Promise<string | null> {
  const config = OPENING_KIND[kind];
  const { error } = await supabase.rpc(config.settlementCancelRpc, { [config.settlementIdParam]: id, p_reason: reason, p_date: date });
  return error ? error.message : null;
}

/** رسائل الأخطاء بالعربية (تُترجم بـ t عند العرض)؛ غيرها من رسائل الخزائن والفترات */
export function openingErrorText(message: string): string {
  const raw = String(message ?? "");
  const shared: Array<[string, string]> = [
    ["MANAGE_PERMISSION_REQUIRED", "إدخال الأرصدة الافتتاحية وإلغاؤها يتطلب صلاحية إدارة المحاسبة"],
    ["CUSTOMER_OPENING_RECEIPT_PERMISSION_REQUIRED", "التحصيل يتطلب صلاحية سندات القبض في المبيعات أو إدارة المحاسبة"],
    ["VENDOR_OPENING_PAYMENT_PERMISSION_REQUIRED", "السداد يتطلب صلاحية إدارة الحسابات"],
    ["CUSTOMER_OPENING_READ_PERMISSION_REQUIRED", "لا تملك صلاحية عرض أرصدة العملاء الافتتاحية"],
    ["VENDOR_OPENING_READ_PERMISSION_REQUIRED", "لا تملك صلاحية عرض أرصدة الموردين الافتتاحية"],
    ["REQUEST_ID_CONFLICT", "تعارض في الإرسال؛ أغلق النافذة وأعد المحاولة"],
    ["REQUEST_ID_REQUIRED", "تعارض في الإرسال؛ أغلق النافذة وأعد المحاولة"],
    ["AMOUNT_PRECISION", "المبلغ بخانتين عشريتين على الأكثر"],
    ["OPENING_AMOUNT_INVALID", "المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر"],
    ["DATES_REQUIRED", "تاريخ الفاتورة وتاريخ الاستحقاق وتاريخ القيد مطلوبة"],
    ["ENTRY_DATE_FUTURE", "تاريخ القيد لا يكون في المستقبل"],
    ["INVOICE_AFTER_ENTRY", "تاريخ الفاتورة الأصلية لا يكون بعد تاريخ القيد"],
    ["DUE_BEFORE_INVOICE", "تاريخ الاستحقاق لا يكون قبل تاريخ الفاتورة"],
    ["TEXT_TOO_LONG", "أحد الحقول أطول من المسموح"],
    ["CUSTOMER_OPENING_CUSTOMER_NOT_FOUND", "العميل غير موجود"],
    ["VENDOR_OPENING_VENDOR_NOT_FOUND", "المورد غير موجود"],
    ["CUSTOMER_OPENING_REFERENCE_DUPLICATE", "هذه الفاتورة الأصلية مسجلة من قبل لهذا العميل"],
    ["VENDOR_OPENING_REFERENCE_DUPLICATE", "فاتورة المورد هذه مسجلة من قبل لهذا المورد"],
    ["CUSTOMER_OPENING_REFERENCE_IS_SYSTEM_INVOICE", "هذا الرقم فاتورة مبيعات موجودة في النظام لهذا العميل؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا"],
    ["VENDOR_OPENING_REFERENCE_IS_SYSTEM_INVOICE", "هذا الرقم فاتورة مشتريات موجودة في النظام لهذا المورد؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا"],
    ["COUNTER_ACCOUNT_MISSING", "حساب تسوية الأرصدة الافتتاحية غير مضبوط؛ شغّل ملف الأرصدة الافتتاحية"],
    ["OPENING_NOT_FOUND", "الرصيد الافتتاحي غير موجود"],
    ["OPENING_ALREADY_CANCELLED", "الرصيد الافتتاحي ملغى من قبل"],
    ["CUSTOMER_OPENING_HAS_RECEIPTS", "على الرصيد سندات قبض؛ ألغها أولًا ثم ألغِ الرصيد"],
    ["VENDOR_OPENING_HAS_PAYMENTS", "على الرصيد سندات صرف؛ ألغها أولًا ثم ألغِ الرصيد"],
    ["CANCEL_REASON_REQUIRED", "اكتب سبب الإلغاء"],
    ["CANCEL_DATE_INVALID", "تاريخ الإلغاء لا يكون قبل تاريخ المستند ولا في المستقبل"],
    ["CUSTOMER_OPENING_NOT_ACTIVE", "الرصيد الافتتاحي ملغى فلا يُحصَّل"],
    ["VENDOR_OPENING_NOT_ACTIVE", "الرصيد الافتتاحي ملغى فلا يُسدَّد"],
    ["CUSTOMER_OPENING_RECEIPT_EXCEEDS_REMAINING", "المبلغ أكبر من المتبقي على الرصيد"],
    ["VENDOR_OPENING_PAYMENT_EXCEEDS_REMAINING", "المبلغ أكبر من المتبقي على الرصيد"],
    ["CUSTOMER_OPENING_RECEIPT_DATE_FUTURE", "تاريخ القبض لا يكون في المستقبل"],
    ["VENDOR_OPENING_PAYMENT_DATE_FUTURE", "تاريخ السداد لا يكون في المستقبل"],
    ["CUSTOMER_OPENING_RECEIPT_BEFORE_BALANCE", "تاريخ القبض لا يكون قبل تاريخ قيد الرصيد"],
    ["VENDOR_OPENING_PAYMENT_BEFORE_BALANCE", "تاريخ السداد لا يكون قبل تاريخ قيد الرصيد"],
    ["CUSTOMER_OPENING_RECEIPT_NOT_FOUND", "سند القبض غير موجود"],
    ["VENDOR_OPENING_PAYMENT_NOT_FOUND", "سند الصرف غير موجود"],
    ["CUSTOMER_OPENING_RECEIPT_ALREADY_CANCELLED", "سند القبض ملغى من قبل"],
    ["VENDOR_OPENING_PAYMENT_ALREADY_CANCELLED", "سند الصرف ملغى من قبل"],
    ["VENDOR_OPENING_CHEQUE_NUMBER_REQUIRED", "اكتب رقم الشيك في المرجع"],
    ["PURCHASE_PAYMENT_ACCOUNT_KIND_MISMATCH", "النقد يُصرف من خزينة نقدية، وغيره من حساب بنكي"],
    ["PURCHASE_PAYMENT_ACCOUNT_INVALID", "اختر خزينة أو بنكًا نشطًا"],
    ["PURCHASE_PAYMENT_METHOD_INVALID", "طريقة الدفع غير مدعومة"],
    ["PAYMENT_METHOD_REQUIRED", "اختر طريقة الدفع"],
    ["UNSUPPORTED_PAYMENT_METHOD", "طريقة الدفع غير مدعومة"],
    ["UNAUTHORIZED", "انتهت الجلسة؛ سجّل الدخول من جديد"],
  ];
  const hit = shared.find(([code]) => raw.includes(code));
  if (hit) return hit[1];
  if (/customer_opening/.test(raw) && /Could not find|does not exist/i.test(raw)) return "أرصدة العملاء الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AR-01";
  if (/vendor_opening/.test(raw) && /Could not find|does not exist/i.test(raw)) return "أرصدة الموردين الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AP-01";
  return treasuryErrorText(raw);
}

export const PAYMENT_METHODS: Record<PartyKind, readonly string[]> = {
  customer: ["نقدي", "تحويل بنكي", "بطاقة", "شيك"],
  vendor: ["نقدي", "تحويل بنكي", "بطاقة ائتمانية", "شيك"],
};

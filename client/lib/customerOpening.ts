/**
 * AR-01 — أرصدة العملاء الافتتاحية: مديونية كل عميل من النظام السابق (فاتورة أصلية وتاريخ استحقاق)
 * بقيد مدين الذمم (112) / دائن تسوية الأرصدة الافتتاحية (323)، بلا مبيعات ولا ضريبة، وسندات قبضها.
 * الكتابة من دوال القاعدة customer_opening_* فقط (الصلاحيات والتواريخ والفترات والتكرار تُفرض هناك).
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { treasuryErrorText } from "@/lib/treasury";

export type OpeningStatus = "posted" | "cancelled";

export type OpeningBalance = {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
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

export type OpeningReceipt = {
  id: string;
  number: string;
  balanceId: string;
  customerId: string;
  amount: number;
  date: string;
  method: string;
  depositCode: string;
  depositName: string;
  reference: string;
  notes: string;
  status: OpeningStatus;
  cancelDate: string;
  cancelReason: string;
};

export type OpeningSettings = {
  receivable: { code: string; name: string; nameEn: string } | null;
  counter: { code: string; name: string; nameEn: string } | null;
  canManage: boolean;
  canReceive: boolean;
  today: string;
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const day = (value: unknown) => text(value).slice(0, 10);

/** الجداول أو الدوال غير موجودة بعد (لم يُشغَّل ملف AR-01) */
export const isOpeningNotInstalled = (error: { message?: string; code?: string } | null | undefined) =>
  Boolean(error) && (
    ["PGRST202", "PGRST205", "42P01", "42883"].includes(String(error?.code ?? ""))
    || /customer_opening/.test(String(error?.message ?? "")) && /does not exist|Could not find/i.test(String(error?.message ?? ""))
  );

export const mapOpeningBalance = (row: Record<string, unknown>): OpeningBalance => {
  const amount = money(row.amount);
  const paid = money(row.paid);
  const status: OpeningStatus = row.status === "cancelled" ? "cancelled" : "posted";
  return {
    id: text(row.id),
    number: text(row.balance_number),
    customerId: text(row.customer_id),
    customerName: text(row.customer_name),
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

export const mapOpeningReceipt = (row: Record<string, unknown>): OpeningReceipt => ({
  id: text(row.id),
  number: text(row.receipt_number),
  balanceId: text(row.opening_balance_id),
  customerId: text(row.customer_id),
  amount: money(row.amount),
  date: day(row.receipt_date),
  method: text(row.payment_method),
  depositCode: text(row.deposit_account_code),
  depositName: text(row.deposit_account_name),
  reference: text(row.reference),
  notes: text(row.notes),
  status: row.status === "cancelled" ? "cancelled" : "posted",
  cancelDate: day(row.cancel_date),
  cancelReason: text(row.cancel_reason),
});

export const OPENING_BALANCE_COLUMNS =
  "id, balance_number, customer_id, customer_name, reference, invoice_date, due_date, entry_date, amount, paid, status, cancel_date, cancel_reason, notes, journal_entry_id, created_at";
export const OPENING_RECEIPT_COLUMNS =
  "id, receipt_number, opening_balance_id, customer_id, amount, receipt_date, payment_method, deposit_account_code, deposit_account_name, reference, notes, status, cancel_date, cancel_reason";

/** كل الأرصدة والسندات (على صفحات). installed=false: لم يُشغَّل ملف AR-01 بعد */
export async function loadCustomerOpening(): Promise<{ installed: boolean; balances: OpeningBalance[]; receipts: OpeningReceipt[] }> {
  const [balances, receipts] = await Promise.all([
    selectAllRows((from, to) => supabase.from("customer_opening_balances").select(OPENING_BALANCE_COLUMNS).order("entry_date").order("balance_number").range(from, to)),
    selectAllRows((from, to) => supabase.from("customer_opening_receipts").select(OPENING_RECEIPT_COLUMNS).order("receipt_date").order("receipt_number").range(from, to)),
  ]);
  const error = balances.error ?? receipts.error;
  if (error) {
    if (isOpeningNotInstalled(error)) return { installed: false, balances: [], receipts: [] };
    throw new Error(error.message);
  }
  return {
    installed: true,
    balances: (balances.data as Record<string, unknown>[]).map(mapOpeningBalance),
    receipts: (receipts.data as Record<string, unknown>[]).map(mapOpeningReceipt),
  };
}

export async function loadOpeningSettings(): Promise<OpeningSettings | null> {
  const { data, error } = await supabase.rpc("customer_opening_settings");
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
    receivable: account(value.receivableAccount),
    counter: account(value.counterAccount),
    canManage: value.canManage === true,
    canReceive: value.canReceive === true,
    today: day(value.today),
  };
}

export type CreateOpeningInput = {
  requestId: string;
  customerId: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  entryDate: string;
  amount: number;
  notes: string;
};

export async function createCustomerOpening(input: CreateOpeningInput): Promise<{ id: string; number: string; duplicate: boolean }> {
  const { data, error } = await supabase.rpc("customer_opening_create", {
    p_customer_id: input.customerId,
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

/** رسائل أخطاء أرصدة العملاء الافتتاحية بالعربية (تُترجم بـ t عند العرض)؛ غيرها من رسائل الخزائن والفترات */
export function openingErrorText(message: string): string {
  const raw = String(message ?? "");
  const map: Array<[string, string]> = [
    ["CUSTOMER_OPENING_MANAGE_PERMISSION_REQUIRED", "إدخال الأرصدة الافتتاحية وإلغاؤها يتطلب صلاحية إدارة المحاسبة"],
    ["CUSTOMER_OPENING_RECEIPT_PERMISSION_REQUIRED", "التحصيل يتطلب صلاحية سندات القبض في المبيعات أو إدارة المحاسبة"],
    ["CUSTOMER_OPENING_READ_PERMISSION_REQUIRED", "لا تملك صلاحية عرض أرصدة العملاء الافتتاحية"],
    ["CUSTOMER_OPENING_REQUEST_ID_CONFLICT", "تعارض في الإرسال؛ أغلق النافذة وأعد المحاولة"],
    ["CUSTOMER_OPENING_REQUEST_ID_REQUIRED", "تعارض في الإرسال؛ أغلق النافذة وأعد المحاولة"],
    ["CUSTOMER_OPENING_AMOUNT_PRECISION", "المبلغ بخانتين عشريتين على الأكثر"],
    ["CUSTOMER_OPENING_AMOUNT_INVALID", "المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر"],
    ["CUSTOMER_OPENING_DATES_REQUIRED", "تاريخ الفاتورة وتاريخ الاستحقاق وتاريخ القيد مطلوبة"],
    ["CUSTOMER_OPENING_ENTRY_DATE_FUTURE", "تاريخ القيد لا يكون في المستقبل"],
    ["CUSTOMER_OPENING_INVOICE_AFTER_ENTRY", "تاريخ الفاتورة الأصلية لا يكون بعد تاريخ القيد"],
    ["CUSTOMER_OPENING_DUE_BEFORE_INVOICE", "تاريخ الاستحقاق لا يكون قبل تاريخ الفاتورة"],
    ["CUSTOMER_OPENING_TEXT_TOO_LONG", "أحد الحقول أطول من المسموح"],
    ["CUSTOMER_OPENING_CUSTOMER_NOT_FOUND", "العميل غير موجود"],
    ["CUSTOMER_OPENING_REFERENCE_DUPLICATE", "هذه الفاتورة الأصلية مسجلة من قبل لهذا العميل"],
    ["CUSTOMER_OPENING_REFERENCE_IS_SYSTEM_INVOICE", "هذا الرقم فاتورة مبيعات موجودة في النظام لهذا العميل؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا"],
    ["CUSTOMER_OPENING_COUNTER_ACCOUNT_MISSING", "حساب تسوية الأرصدة الافتتاحية غير مضبوط؛ شغّل ملف AR-01"],
    ["CUSTOMER_OPENING_NOT_FOUND", "الرصيد الافتتاحي غير موجود"],
    ["CUSTOMER_OPENING_ALREADY_CANCELLED", "الرصيد الافتتاحي ملغى من قبل"],
    ["CUSTOMER_OPENING_HAS_RECEIPTS", "على الرصيد سندات قبض؛ ألغها أولًا ثم ألغِ الرصيد"],
    ["CUSTOMER_OPENING_CANCEL_REASON_REQUIRED", "اكتب سبب الإلغاء"],
    ["CUSTOMER_OPENING_CANCEL_DATE_INVALID", "تاريخ الإلغاء لا يكون قبل تاريخ المستند ولا في المستقبل"],
    ["CUSTOMER_OPENING_NOT_ACTIVE", "الرصيد الافتتاحي ملغى فلا يُحصَّل"],
    ["CUSTOMER_OPENING_RECEIPT_EXCEEDS_REMAINING", "المبلغ أكبر من المتبقي على الرصيد"],
    ["CUSTOMER_OPENING_RECEIPT_DATE_FUTURE", "تاريخ القبض لا يكون في المستقبل"],
    ["CUSTOMER_OPENING_RECEIPT_BEFORE_BALANCE", "تاريخ القبض لا يكون قبل تاريخ قيد الرصيد"],
    ["CUSTOMER_OPENING_RECEIPT_NOT_FOUND", "سند القبض غير موجود"],
    ["CUSTOMER_OPENING_RECEIPT_ALREADY_CANCELLED", "سند القبض ملغى من قبل"],
    ["PAYMENT_METHOD_REQUIRED", "اختر طريقة الدفع"],
    ["UNSUPPORTED_PAYMENT_METHOD", "طريقة الدفع غير مدعومة"],
    ["UNAUTHORIZED", "انتهت الجلسة؛ سجّل الدخول من جديد"],
  ];
  const hit = map.find(([code]) => raw.includes(code));
  if (hit) return hit[1];
  if (isOpeningNotInstalled({ message: raw })) return "أرصدة العملاء الافتتاحية لم تُفعَّل في قاعدة البيانات بعد؛ شغّل ملف AR-01";
  return treasuryErrorText(raw);
}

export const PAYMENT_METHODS = ["نقدي", "تحويل بنكي", "بطاقة", "شيك"] as const;

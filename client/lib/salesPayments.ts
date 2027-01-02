import { supabase } from "@/lib/supabaseClient";
import { treasuryErrorText } from "@/lib/treasury";

/** SL-01: دفعة على فاتورة مبيعات كما تعرضها sales_invoice_payments */
export type InvoicePaymentRow = {
  id: string;
  number: string;
  date: string;
  amount: number;
  method: string;
  reference: string;
  depositCode: string;
  depositName: string;
  status: "posted" | "reversed";
  reversedOn: string;
  reversalReason: string;
  replacedByNumber: string;
  posLinked: boolean;
};

/** حركة مخزون خاصة بالفاتورة (إشعار تسليم أو مرتجع نقطة بيع) */
export type InvoiceStockMovement = {
  number: string;
  date: string;
  type: string;
  sku: string;
  product: string;
  warehouse: string;
  quantity: number;
  document: string;
};

/** نتيجة التسجيل أو التعديل أو الإلغاء: المدفوع والمتبقي وحالة سداد الفاتورة بعدها */
export type PaymentOutcome = { paid: number; remaining: number; status: string; number?: string };

export const PAYMENT_METHODS = ["تحويل بنكي", "نقدي", "بطاقة", "شيك"] as const;

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const num = (value: unknown) => Number(value ?? 0) || 0;

/** دالة الخادم غير موجودة بعد (ملف التحديث لم يُشغَّل) */
export const isMissingSalesFunction = (error: { message?: string; code?: string } | null | undefined) =>
  Boolean(error) &&
  (String(error?.code ?? "") === "PGRST202" ||
    /Could not find the function|does not exist/i.test(String(error?.message ?? "")) &&
      /sales_invoice_payments|sales_invoice_stock_movements|record_customer_payment_dated|reverse_customer_payment|edit_customer_payment/.test(String(error?.message ?? "")));

export const SALES_UPDATE_REQUIRED = "شغّل ملف تحديث المبيعات (دفعات الفاتورة) في Supabase أولًا";

const ERRORS: Array<[string, string]> = [
  ["FORBIDDEN_CUSTOMER_PAYMENT", "لا تملك صلاحية سندات القبض"],
  ["PAYMENT_AMOUNT_MUST_BE_POSITIVE", "المبلغ يجب أن يكون أكبر من صفر وبهللتين على الأكثر"],
  ["PAYMENT_EXCEEDS_REMAINING_BALANCE", "المبلغ أكبر من المتبقي على الفاتورة"],
  ["PAYMENT_METHOD_REQUIRED", "اختر طريقة الدفع"],
  ["UNSUPPORTED_PAYMENT_METHOD", "طريقة الدفع غير مدعومة"],
  ["PAYMENT_DATE_REQUIRED", "اختر تاريخ الدفعة"],
  ["PAYMENT_DATE_IN_FUTURE", "تاريخ الدفعة لا يكون بعد اليوم"],
  ["PAYMENT_DATE_BEFORE_INVOICE", "تاريخ الدفعة لا يسبق تاريخ الفاتورة"],
  ["CUSTOMER_PAYMENT_DEPOSIT_ACCOUNT_INVALID", "الخزينة المختارة غير صالحة لطريقة الدفع"],
  ["SALES_INVOICE_MUST_BE_POSTED_BEFORE_PAYMENT", "رحّل الفاتورة محاسبيًا قبل تسجيل الدفعة"],
  ["SALES_INVOICE_NOT_FOUND", "الفاتورة غير موجودة"],
  ["PAYMENT_REVERSAL_REASON_REQUIRED", "اكتب سبب الإلغاء أو التعديل"],
  ["PAYMENT_REVERSAL_DATE_INVALID", "تاريخ الإلغاء لا يسبق تاريخ الدفعة ولا يكون بعد اليوم"],
  ["CUSTOMER_PAYMENT_ALREADY_REVERSED", "الدفعة ملغاة من قبل"],
  ["CUSTOMER_PAYMENT_POS_LINKED", "دفعة نقطة البيع تُلغى بمرتجع من نقاط البيع"],
  ["CUSTOMER_PAYMENT_NOT_FOUND", "الدفعة غير موجودة"],
  ["CUSTOMER_PAYMENT_JOURNAL_NOT_FOUND", "قيد الدفعة غير موجود"],
  ["FORBIDDEN_SALES_INVOICE_STOCK", "لا تملك صلاحية عرض حركات المخزون"],
];

/** نص الخطأ للمستخدم (ثم أخطاء الخزائن والفترات المالية) */
export function salesPaymentErrorText(message: string): string {
  const raw = String(message ?? "");
  const found = ERRORS.find(([code]) => raw.includes(code));
  if (found) return found[1];
  return treasuryErrorText(raw);
}

export async function loadInvoicePayments(invoiceId: string): Promise<{ rows: InvoicePaymentRow[]; error: string }> {
  const { data, error } = await supabase.rpc("sales_invoice_payments", { p_invoice_id: invoiceId });
  if (error) return { rows: [], error: isMissingSalesFunction(error) ? SALES_UPDATE_REQUIRED : salesPaymentErrorText(error.message) };
  const rows = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: text(row.id),
    number: text(row.payment_number),
    date: text(row.payment_date),
    amount: num(row.amount),
    method: text(row.payment_method),
    reference: text(row.reference),
    depositCode: text(row.deposit_account_code),
    depositName: text(row.deposit_account_name),
    status: (text(row.status) === "reversed" ? "reversed" : "posted") as "posted" | "reversed",
    reversedOn: text(row.reversed_on),
    reversalReason: text(row.reversal_reason),
    replacedByNumber: text(row.replaced_by_number),
    posLinked: Boolean(row.pos_linked),
  }));
  return { rows, error: "" };
}

export async function loadInvoiceStockMovements(invoiceId: string): Promise<{ rows: InvoiceStockMovement[]; error: string }> {
  const { data, error } = await supabase.rpc("sales_invoice_stock_movements", { p_invoice_id: invoiceId });
  if (error) return { rows: [], error: isMissingSalesFunction(error) ? SALES_UPDATE_REQUIRED : salesPaymentErrorText(error.message) };
  const rows = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    number: text(row.movement_number),
    date: text(row.movement_date),
    type: text(row.movement_type),
    sku: text(row.product_sku),
    product: text(row.product_name),
    warehouse: text(row.warehouse_name),
    quantity: num(row.quantity),
    document: text(row.document_number),
  }));
  return { rows, error: "" };
}

type PaymentInput = { amount: number; method: string; depositCode: string | null; reference: string; date: string };

const outcomeOf = (data: unknown): PaymentOutcome => {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  return { paid: num(row?.paid), remaining: num(row?.remaining), status: text(row?.invoice_status), number: text(row?.payment_number) || undefined };
};

const failure = (error: { message?: string; code?: string }) =>
  new Error(isMissingSalesFunction(error) ? SALES_UPDATE_REQUIRED : salesPaymentErrorText(String(error.message ?? "")));

export async function addInvoicePayment(invoiceId: string, input: PaymentInput): Promise<PaymentOutcome> {
  const { data, error } = await supabase.rpc("record_customer_payment_dated", {
    p_invoice_id: invoiceId,
    p_amount: input.amount,
    p_payment_method: input.method,
    p_deposit_account_code: input.depositCode,
    p_reference: input.reference.trim() || null,
    p_payment_date: input.date,
  });
  if (error) throw failure(error);
  return outcomeOf(data);
}

export async function editInvoicePayment(paymentId: string, input: PaymentInput & { reason: string }): Promise<PaymentOutcome> {
  const { data, error } = await supabase.rpc("edit_customer_payment", {
    p_payment_id: paymentId,
    p_amount: input.amount,
    p_payment_method: input.method,
    p_deposit_account_code: input.depositCode,
    p_reference: input.reference.trim() || null,
    p_payment_date: input.date,
    p_reason: input.reason.trim(),
  });
  if (error) throw failure(error);
  return outcomeOf(data);
}

export async function cancelInvoicePayment(paymentId: string, date: string, reason: string): Promise<PaymentOutcome> {
  const { data, error } = await supabase.rpc("reverse_customer_payment", {
    p_payment_id: paymentId,
    p_reversal_date: date,
    p_reason: reason.trim(),
  });
  if (error) throw failure(error);
  return outcomeOf(data);
}

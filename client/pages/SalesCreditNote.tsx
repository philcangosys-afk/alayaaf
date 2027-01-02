import Layout from "@/components/Layout";
import { salesFeatures } from "./Sales";
import { Plus, Save, Trash2, ArrowRight, RefreshCw } from "lucide-react";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { riyadhDateString } from "@/lib/utils";
import { canManagePerm } from "@/lib/authSession";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabaseClient";
import ZatcaQrCode from "@/components/ZatcaQrCode";
import { useI18n } from "@/i18n";
import { COMPANY_PROFILE } from "@/lib/companyProfile";
import { useLocation, useNavigate } from "react-router-dom";

const zatcaStatusLabels: Record<string, string> = {
  pending: "بانتظار الإرسال",
  cleared: "مصادق من ZATCA",
  reported: "مُبلّغ لـ ZATCA",
  rejected: "مرفوض من ZATCA",
  failed: "فشل الإرسال",
  ambiguous: "يتطلب مراجعة — لا تعد الإرسال",
};

// إشعار مرحّل لم تقبله الهيئة بعد ولا نتيجة غير محسومة له: تجوز إعادة إرساله
const ZATCA_RESENDABLE_STATUSES = new Set(["pending", "failed", "rejected"]);
// نفس تعبير دالة الهيئة containsSyntheticMarker
const ZATCA_SYNTHETIC_MARKER =
  /(?:^|[^A-Z])(?:TEST(?:ING)?|SIM(?:ULATION|ULATED|ULATOR)?)(?:[^A-Z]|$)|تجريب/i;
const salesNoteErrorMessages: Array<[string, string]> = [
  ["SALES_NOTE_ORIGINAL_NOT_ACCEPTED", "الفاتورة الأصلية لم تقبلها الهيئة بعد؛ لا يُصدر إشعار عليها حتى تُبلَّغ"],
  ["SALES_NOTE_ORIGINAL_NOT_POSTED", "الفاتورة الأصلية غير مرحّلة محاسبيًا"],
  ["SALES_NOTE_ORIGINAL_NOT_FOUND", "الفاتورة الأصلية غير موجودة"],
  ["SALES_NOTE_ORIGINAL_BUYER_DATA_INCOMPLETE", "بيانات العميل في الفاتورة الأصلية (العنوان الوطني أو الرقم الضريبي) لا تكفي للهيئة؛ لا يمكن إصدار إشعار عليها"],
  ["SALES_NOTE_SYNTHETIC_TEXT", "نص الإشعار أو الفاتورة الأصلية يحتوي كلمة اختبارية (test أو simulation أو تجريبي) والهيئة ترفضه في الإنتاج"],
  ["SALES_NOTE_REASON_REQUIRED", "سبب الإشعار مطلوب"],
  ["SALES_NOTE_ITEMS_REQUIRED", "أضف بنداً بقيمة أكبر من صفر"],
  ["SALES_NOTE_ITEM_INVALID", "كل بند يحتاج وصفًا وكمية وسعرًا أكبر من صفر"],
  ["SALES_NOTE_TAX_RATE_INVALID", "نسبة الضريبة لكل بند 15%"],
  ["SALES_NOTE_PERMISSION_REQUIRED", "إنشاء الإشعارات يتطلب صلاحية إدارة الإشعارات الدائنة. لم يتم ترحيل أي شيء."],
  ["ACCOUNTING_MANAGE_PERMISSION_REQUIRED", "ترحيل الإشعار يتطلب صلاحية إدارة المحاسبة. لم يتم ترحيل أي شيء."],
  ["SALES_NOTE_REQUEST_REUSED", "أُنشئ إشعار من هذا النموذج في محاولة سابقة؛ حدّث القائمة للاطلاع عليه، ثم ابدأ إشعارًا جديدًا إن احتجت"],
  ["ACCOUNTING_FISCAL_PERIOD_CLOSED", "الفترة المحاسبية لتاريخ اليوم مقفلة"],
  ["SALES_NOTE_REASON_INVALID_CHARS", "سبب الإشعار لا يقبل الرموز < > & ولا محارف التحكم غير المرئية"],
  ["SALES_NOTE_INVALID_CHARS", "وصف أحد البنود يحتوي محارف تحكم غير مرئية لا يقبلها ملف الهيئة؛ أعد كتابة النص"],
  ["ZATCA_RESEND_PERMISSION_REQUIRED", "إعادة الإرسال تتطلب صلاحية إدارة فواتير المبيعات"],
];
// نتيجة zatca_resend_state: متى تجوز إعادة الإرسال
const zatcaResendStateMessages: Record<string, string> = {
  accepted: "المستند مقبول لدى الهيئة؛ لا حاجة لإعادة الإرسال",
  ambiguous: "نتيجة إرسال سابق غير محسومة؛ لا تعد الإرسال قبل المراجعة اليدوية",
  in_progress: "يوجد إرسال سابق لم يكتمل؛ يحتاج مراجعة يدوية قبل أي إعادة إرسال",
  not_posted: "المستند غير مرحّل محاسبيًا",
  not_found: "المستند غير موجود أو لا تملك صلاحية عليه",
};
const salesNoteErrorText = (message: string) =>
  salesNoteErrorMessages.find(([code]) => message.includes(code))?.[1] ?? message;

const accountingStatusLabels: Record<string, string> = {
  unposted: "غير مُرحّل",
  posted: "قيد مُرحّل",
  failed: "فشل الترحيل",
  reversed: "قيد معكوس",
};

const creditNoteTranslations: Record<string, string> = {
  "بانتظار الإرسال": "Pending submission",
  "مصادق من ZATCA": "Cleared by ZATCA",
  "مُبلّغ لـ ZATCA": "Reported to ZATCA",
  "مرفوض من ZATCA": "Rejected by ZATCA",
  "غير مُرحّل": "Unposted",
  "قيد مُرحّل": "Posted entry",
  "فشل الترحيل": "Posting failed",
  "قيد معكوس": "Reversed entry",
  "الفاتورة الأصلية مطلوبة": "Original invoice is required",
  "كل إشعار يجب أن يكون مرتبطاً بفاتورة مبيعات":
    "Every note must be linked to a sales invoice",
  "العميل مطلوب": "Customer is required",
  "اختر الفاتورة الأصلية أولاً": "Select the original invoice first",
  "مبلغ الإشعار غير صحيح": "Invalid note amount",
  "أضف بنداً بقيمة أكبر من صفر": "Add an item with a value greater than zero",
  "الحساب المحاسبي مطلوب": "Accounting account is required",
  "سبب الإشعار مطلوب": "Note reason is required",
  "اكتب السبب الحقيقي للإشعار الدائن أو المدين":
    "Enter the actual reason for the credit or debit note",
  "تعذر حفظ سبب الإشعار": "Unable to save the note reason",
  "سبب الإشعار الدائن/المدين*": "Credit/debit note reason*",
  "مثال: إلغاء جزئي، خطأ في السعر، أو تعديل كمية":
    "Example: partial cancellation, pricing error, or quantity adjustment",
  "اختر حساب الإيراد لكل بند من شجرة الحسابات":
    "Select a revenue account from the chart of accounts for each item",
  "تعذر ترحيل الإشعار": "Unable to post the note",
  "تعذر إرسال الإشعار إلى ZATCA": "Unable to submit the note to ZATCA",
  "حدث خطأ غير متوقع": "An unexpected error occurred",
  "تم ترحيل الإشعار الدائن": "Credit note posted",
  "تم ترحيل الإشعار المدين": "Debit note posted",
  "تم ربط": "Linked",
  بالفاتورة: "to invoice",
  "وتسجيل القيد المحاسبي": "and recorded the accounting entry",
  المبيعات: "Sales",
  "إشعارات تعديل المبيعات": "Sales adjustment notes",
  "إشعارات دائنة ومدينة مرتبطة بالفواتير":
    "Credit and debit notes linked to invoices",
  "إنشاء إشعار مرتبط بفاتورة مبيعات": "Create a note linked to a sales invoice",
  "إنشاء إشعار جديد": "Create new note",
  "الرجوع للإشعارات": "Back to notes",
  "حفظ الإشعار": "Save note",
  "عدد الإشعارات المرحلة": "Posted notes",
  "لا يوجد إشعارات محفوظة حالياً.": "No saved notes at this time.",
  "رقم الإشعار": "Note number",
  النوع: "Type",
  "الفاتورة الأصلية": "Original invoice",
  العميل: "Customer",
  التاريخ: "Date",
  الإجمالي: "Total",
  "الرصيد بعد الإشعار": "Balance after note",
  "القيد المحاسبي": "Accounting entry",
  "حالة ZATCA": "ZATCA status",
  دائن: "Credit",
  مدين: "Debit",
  "رجوع للقائمة": "Back to list",
  "إشعار دائن": "Credit note",
  "إشعار مدين": "Debit note",
  "المجموع الفرعي": "Subtotal",
  الضريبة: "Tax",
  "رقم القيد": "Entry number",
  "QR بعد الاعتماد": "QR after approval",
  "يظهر رمز الاستجابة السريعة بعد قبول ZATCA للإشعار.":
    "The QR code appears after ZATCA accepts the note.",
  "الشيخ محمد بن جبير": "Sheikh Mohammed Bin Jubair",
  "مكة المكرمة": "Makkah",
  "المملكة العربية السعودية": "Saudi Arabia",
  "رقم التسجيل الضريبي": "Tax registration number",
  "نوع الإشعار*": "Note type*",
  "إشعار دائن — يخفض رصيد الفاتورة":
    "Credit note — decreases the invoice balance",
  "إشعار مدين — يزيد رصيد الفاتورة":
    "Debit note — increases the invoice balance",
  "الفاتورة الأصلية*": "Original invoice*",
  "اختر الفاتورة": "Select an invoice",
  الرصيد: "Balance",
  "العميل المرتبط بالفاتورة": "Customer linked to the invoice",
  "يُحدد تلقائياً من الفاتورة": "Automatically populated from the invoice",
  "العملة*": "Currency*",
  "التاريخ*": "Date*",
  "أمر الشراء": "Purchase order",
  اختياري: "Optional",
  "مرجع الفاتورة": "Invoice reference",
  "يُحدد من الفاتورة الأصلية": "Populated from the original invoice",
  المشروع: "Project",
  المستودع: "Warehouse",
  "السعر شامل من الضريبة": "Price includes tax",
  "الأسعار غير شاملة الضريبة — تُضاف ضريبة القيمة المضافة 15% تلقائيًا":
    "Prices exclude VAT — 15% VAT is added automatically",
  "بنود الإشعار غير مكتملة": "Note lines are incomplete",
  "لم يُحفظ سبب الإشعار": "The note reason was not saved",
  "سيُرسل الإشعار إلى ZATCA بالسبب الافتراضي «تعديل على المستند الأصلي». راجع صلاحية الإشعارات الدائنة لهذا المستخدم.":
    "The note will be sent to ZATCA with the default reason. Review this user's credit note permission.",
  "صلاحية غير كافية": "Insufficient permission",
  "إنشاء الإشعارات يتطلب صلاحية إدارة الإشعارات الدائنة. لم يتم ترحيل أي شيء.":
    "Creating notes requires credit note management permission. Nothing was posted.",
  "كل بند يحتاج وصفًا وكمية وسعرًا أكبر من صفر":
    "Each line needs a description, quantity and price greater than zero",
  الوصف: "Description",
  "حساب*": "Account*",
  "الكمية*": "Quantity*",
  "السعر*": "Price*",
  المجموع: "Total",
  "مفتاح أو خدمة": "Item or service",
  "إيرادات المبيعات والخدمات": "Sales and service revenue",
  "﷼": "SAR",
  "حذف البند": "Delete item",
  "أضف بند": "Add item",
  "بنود الفاتورة كما صدرت (لا تُعدَّل). أدخل الكمية التي يشملها الإشعار، والنسبة من سعر الوحدة: 100% إرجاع، وأقل منها تخفيض في السعر.":
    "Invoice lines as issued (read-only). Enter the quantity the note covers and the percentage of the unit price: 100% is a return, less is a price reduction.",
  "إرجاع كامل الكميات المتبقية": "Return all remaining quantities",
  "على الفاتورة إشعارات دائنة سابقة غير مرتبطة بالبنود": "The invoice has earlier credit notes not linked to lines",
  "راجع الكميات قبل الحفظ": "review the quantities before saving",
  "الكمية في الفاتورة": "Invoiced quantity",
  "سعر الوحدة": "Unit price",
  الخصم: "Discount",
  "قيمة البند": "Line amount",
  "أُشعر به سابقًا": "Previously credited",
  "كمية الإشعار": "Note quantity",
  "النسبة من السعر %": "% of price",
  "قيمة الإشعار": "Note amount",
  المتاح: "Available",
  كمية: "qty",
  "أدخل كمية الإشعار لبند واحد على الأقل": "Enter a note quantity for at least one line",
  "كمية الإشعار أكبر من المتاح": "The note quantity exceeds what is available",
  "النسبة من 1 إلى 100": "The percentage must be from 1 to 100",
  "قيمة الإشعار أكبر من المتبقي للبند": "The note amount exceeds the line's remaining amount",
  المتبقي: "Remaining",
  "الإشعار أكبر من رصيد الفاتورة": "The note exceeds the invoice balance",
  "كمية الإشعار غير صحيحة": "The note quantity is invalid",
  "سعر الوحدة بعد النسبة صفر؛ ارفع النسبة": "The unit price after the percentage is zero; raise the percentage",
  "جارٍ تحميل الإشعارات السابقة على الفاتورة...": "Loading the invoice's earlier notes...",
  "تعذر تحميل الإشعارات السابقة على الفاتورة": "Could not load the invoice's earlier notes",
  "إعادة المحاولة": "Retry",
  "لم تُحمَّل الإشعارات السابقة على الفاتورة بعد": "The invoice's earlier notes have not loaded yet",
  "تغيّرت الإشعارات على هذه الفاتورة": "The notes on this invoice have changed",
  "حُدّثت الكميات والمبالغ المتاحة؛ راجعها ثم احفظ مرة أخرى. لم يُحفظ شيء.":
    "The available quantities and amounts were refreshed; review them and save again. Nothing was saved.",
  "تعذر التحقق من الإشعارات السابقة؛ لم يُحفظ شيء": "Could not verify the earlier notes; nothing was saved",
  "تعذر التحقق من الإشعارات السابقة؛ أعد المحاولة لاسترجاع الإشعار المسجّل":
    "Could not verify the earlier notes; retry to retrieve the recorded note",
  "قيمة الإشعار تتجاوز قيمة الفاتورة الأصلية": "The note amount exceeds the original invoice value",
  "رمز الاستجابة السريعة يظهر لعرض متطلبات هيئة الزكاة والضريبة والجمارك بالفاتورة الإلكترونية.":
    "The QR code displays the Zakat, Tax and Customs Authority requirements for electronic invoices.",
  "إجمالي ضريبة القيمة المضافة": "Total VAT",
  "فشل الإرسال": "Submission failed",
  "يتطلب مراجعة — لا تعد الإرسال": "Needs review — do not resend",
  "إعادة الإرسال للهيئة": "Resend to ZATCA",
  "تم إلغاء إعادة الإرسال": "Resend cancelled",
  "لم يُرسل شيء إلى ZATCA.": "Nothing was sent to ZATCA.",
  "تلقائي عند الحفظ": "Assigned on save",
  "تظهر الفواتير المقبولة لدى الهيئة فقط": "Only invoices accepted by ZATCA are listed",
  "الفاتورة الأصلية لم تقبلها الهيئة بعد؛ لا يُصدر إشعار عليها حتى تُبلَّغ":
    "ZATCA has not accepted the original invoice yet; no note can be issued until it is reported",
  "الفاتورة الأصلية غير مرحّلة محاسبيًا": "The original invoice is not posted",
  "الفاتورة الأصلية غير موجودة": "The original invoice does not exist",
  "بيانات العميل في الفاتورة الأصلية (العنوان الوطني أو الرقم الضريبي) لا تكفي للهيئة؛ لا يمكن إصدار إشعار عليها":
    "The customer data on the original invoice (national address or VAT number) is insufficient for ZATCA; no note can be issued on it",
  "نص الإشعار أو الفاتورة الأصلية يحتوي كلمة اختبارية (test أو simulation أو تجريبي) والهيئة ترفضه في الإنتاج":
    "The note or original invoice text contains a test word (test, simulation, تجريبي); ZATCA production rejects it",
  "نسبة الضريبة لكل بند 15%": "Each line's VAT rate is 15%",
  "ترحيل الإشعار يتطلب صلاحية إدارة المحاسبة. لم يتم ترحيل أي شيء.":
    "Posting the note requires accounting management permission. Nothing was posted.",
  "الفترة المحاسبية لتاريخ اليوم مقفلة": "Today's accounting period is closed",
  "نص اختباري في الإشعار": "Test text in the note",
  "سبب الإشعار لا يقبل الرموز < > & ولا محارف التحكم غير المرئية": "The note reason cannot contain < > & or invisible control characters",
  "وصف أحد البنود يحتوي محارف تحكم غير مرئية لا يقبلها ملف الهيئة؛ أعد كتابة النص":
    "A line description contains invisible control characters that ZATCA XML rejects; retype the text",
  "أُنشئ إشعار من هذا النموذج في محاولة سابقة؛ حدّث القائمة للاطلاع عليه، ثم ابدأ إشعارًا جديدًا إن احتجت":
    "A note was already created from this form in a previous attempt; refresh the list to see it, then start a new note if needed",
  "رموز غير مقبولة في السبب": "Characters not allowed in the reason",
  "إعادة الإرسال تتطلب صلاحية إدارة فواتير المبيعات": "Resending requires sales invoice management permission",
  "تعذر إعادة الإرسال": "Cannot resend",
  "المستند مقبول لدى الهيئة؛ لا حاجة لإعادة الإرسال": "The document is accepted by ZATCA; no resend needed",
  "نتيجة إرسال سابق غير محسومة؛ لا تعد الإرسال قبل المراجعة اليدوية":
    "A previous submission result is unresolved; do not resend before manual review",
  "يوجد إرسال سابق لم يكتمل؛ يحتاج مراجعة يدوية قبل أي إعادة إرسال":
    "A previous submission did not complete; it needs manual review before any resend",
  "المستند غير مرحّل محاسبيًا": "The document is not posted",
  "المستند غير موجود أو لا تملك صلاحية عليه": "The document does not exist or you lack permission",
  "تعذر التأكد من حفظ الإشعار": "Could not confirm the note was saved",
  "انقطع الاتصال قبل وصول الرد. حدّث القائمة؛ إعادة الحفظ من هذا النموذج لن تنشئ إشعارًا مكررًا.":
    "The connection dropped before the reply. Refresh the list; saving again from this form will not create a duplicate note.",
  "الإشعار مسجّل مسبقًا": "Note already recorded",
  "لم يُنشأ إشعار جديد؛ هذا هو الإشعار المسجّل من المحاولة السابقة.":
    "No new note was created; this is the note recorded by the previous attempt.",
};

type AccountingAccount = {
  code: string;
  nameAr: string;
};

type CreditNoteItem = {
  id: string;
  description: string;
  account: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  // إشعار دائن من بنود الفاتورة: خصم البند بنسبة الكمية، ورقم البند في الفاتورة والنسبة من السعر
  discount?: number;
  sourceLine?: number;
  sourceQuantity?: number;
  sourceUnitPrice?: number;
  percent?: number;
};

// بند الفاتورة الأصلية كما حُفظ (للعرض فقط في الإشعار الدائن)
type OriginalInvoiceLine = {
  index: number;
  description: string;
  accountCode: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  net: number;
};

// ما يُدخله المستخدم لكل بند: الكمية المُشعَر بها ونسبتها من سعر الوحدة
type CreditLineInput = { quantity: string; percent: string };

type SavedCreditNote = {
  id: string;
  noteNumber: string;
  noteType: "sales_credit" | "sales_debit";
  originalInvoiceId: string;
  customer: string;
  reason: string;
  currency: string;
  date: string;
  orderRef: string;
  reference: string;
  project: string;
  warehouse: string;
  subtotal: number;
  tax: number;
  total: number;
  balanceBefore: number;
  balanceAfter: number;
  items: CreditNoteItem[];
  zatcaStatus: string;
  qrCodeData: string;
  accountingStatus: string;
  accountingJournalEntryId: string;
};

type OriginalInvoice = {
  id: string;
  customer: string;
  total: number;
  adjustedTotal: number;
  zatcaStatus: string;
  lines: OriginalInvoiceLine[];
};

// تقريب إلى هللة كما تقرّب القاعدة (round(x, 2) على العشري الدقيق: النصف بعيدًا عن الصفر).
// toFixed(6) يزيل خطأ الفاصلة العائمة أولًا: 14.5 × 0.15 = 2.1749999… تصبح 217.5 هللة فتُقرَّب 2.18 كما في القاعدة
const roundHalala = (value: number) => {
  const cents = Number((Number(value) * 100).toFixed(6));
  return (Math.sign(cents) * Math.round(Math.abs(cents))) / 100;
};
// الكميات قد تكون كسرية: التقريب إلى 6 خانات يزيل بواقي الفاصلة العائمة (1 - 0.7 = 0.30000000000000004)
const roundQuantity = (value: number) => Math.round((Number(value) + Number.EPSILON) * 1e6) / 1e6;
const toAmount = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
// أكبر خصم بالهللات لا يتجاوز قيمة البند (القاعدة ترفض خصمًا أكبر من الكمية × السعر)
const maxDiscountFor = (gross: number) => Math.max(Math.floor((gross + 1e-9) * 100) / 100, 0);

const itemNet = (item: CreditNoteItem) =>
  Number(item.quantity) * Number(item.unitPrice) - (Number(item.discount) || 0);

/** بنود الفاتورة الأصلية من عمود items (المحفوظ هو ما رُحّل وأُرسل للهيئة)؛ رقم البند موضعه في المصفوفة.
 * الحساب من accountCode فقط كما يقرؤه قيد الفاتورة، وإلا الحساب الافتراضي */
const parseInvoiceLines = (value: unknown): OriginalInvoiceLine[] =>
  (Array.isArray(value) ? value : [])
    .map((raw, index) => {
      const row = (raw ?? {}) as Record<string, unknown>;
      const quantity = toAmount(row.quantity);
      const unitPrice = toAmount(row.unitPrice);
      const discount = Math.max(toAmount(row.discount), 0);
      return {
        index,
        description: String(row.description ?? row.name ?? "").trim(),
        accountCode: String(row.accountCode ?? "").trim(),
        quantity,
        unitPrice,
        discount,
        net: roundHalala(quantity * unitPrice - discount),
      };
    })
    .filter((line) => line.description && line.quantity > 0 && line.unitPrice > 0);

// ما أُشعر به سابقًا لكل بند: الكمية المُرجعة (إشعارات 100%) والقيمة؛ وما لا يُعرف بنده (إشعارات قبل الربط بالبنود)
type LineCredits = {
  byLine: Map<number, { quantity: number; amount: number }>;
  unlinkedAmount: number;
};
const summarizeCredits = (notes: Array<{ items?: unknown }>): LineCredits => {
  const byLine = new Map<number, { quantity: number; amount: number }>();
  let unlinkedAmount = 0;
  for (const note of notes) {
    for (const raw of Array.isArray(note.items) ? note.items : []) {
      const item = (raw ?? {}) as CreditNoteItem;
      const amount = itemNet(item);
      if (typeof item.sourceLine === "number") {
        const current = byLine.get(item.sourceLine) ?? { quantity: 0, amount: 0 };
        // الكمية المُرجعة = المُشعَر بها بكامل السعر؛ تخفيض السعر لا يرجع كمية
        if ((Number(item.percent) || 100) >= 100) {
          current.quantity = roundQuantity(current.quantity + (Number(item.quantity) || 0));
        }
        current.amount += amount;
        byLine.set(item.sourceLine, current);
      } else {
        unlinkedAmount += amount;
      }
    }
  }
  return { byLine, unlinkedAmount };
};

/** المتاح للبند: الكمية التي لم تُرجع بعد، والقيمة التي لم يُشعر بها بعد */
const lineAvailableFrom = (line: OriginalInvoiceLine, credits: LineCredits) => {
  const previous = credits.byLine.get(line.index);
  return {
    quantity: Math.max(roundQuantity(line.quantity - (previous?.quantity ?? 0)), 0),
    amount: Math.max(roundHalala(line.net - (previous?.amount ?? 0)), 0),
  };
};

/** بند الإشعار من بند الفاتورة.
 * الإرجاع (100%): بسعر الفاتورة، وقيمته نصيب الكمية من المتبقي للبند (يشمل خصم البند وأي تخفيض سابق)،
 *   وإرجاع كل الكمية المتبقية = المتبقي كاملًا؛ الفرق عن السعر يظهر خصمًا.
 * التخفيض (أقل من 100%): سعر الوحدة × النسبة مقرّبًا إلى هللة، وخصم البند بنسبة الكمية والنسبة. */
const creditItemFromLine = (
  line: OriginalInvoiceLine,
  quantity: number,
  percent: number,
  available: { quantity: number; amount: number },
  fallbackAccount: string,
): CreditNoteItem => {
  let unitPrice: number;
  let discount: number;
  if (percent >= 100) {
    unitPrice = line.unitPrice;
    const gross = quantity * unitPrice;
    const value =
      available.quantity > 0 && quantity < available.quantity
        ? (available.amount * quantity) / available.quantity
        : available.amount;
    discount = Math.min(Math.max(roundHalala(gross - value), 0), maxDiscountFor(gross));
  } else {
    unitPrice = roundHalala((line.unitPrice * percent) / 100);
    const prorated =
      line.discount > 0 ? roundHalala((line.discount * quantity * percent) / (line.quantity * 100)) : 0;
    discount = Math.min(prorated, maxDiscountFor(quantity * unitPrice));
  }
  return {
    id: `line-${line.index}`,
    description: line.description,
    account: line.accountCode || fallbackAccount,
    quantity,
    unitPrice,
    taxPercent: 15,
    ...(discount > 0 ? { discount } : {}),
    sourceLine: line.index,
    sourceQuantity: line.quantity,
    sourceUnitPrice: line.unitPrice,
    percent: percent >= 100 ? 100 : percent,
  };
};

/** إجمالي الإشعار كما تحسبه القاعدة: الصافي مقرّبًا + الضريبة مقرّبة */
const noteTotalAsDb = (items: CreditNoteItem[]) => {
  const net = items.reduce((sum, item) => sum + itemNet(item), 0);
  return roundHalala(net) + roundHalala((net * 15) / 100);
};

/** ضريبة كل إشعار تُقرَّب وحدها، فالإشعار الذي يُكمل رصيد الفاتورة قد يزيد عليه بهللات:
 * تُضاف الزيادة (حتى 10 هللات) إلى خصم آخر بند يتسع لها، وما زاد على ذلك يُرفض عند الحفظ */
const fitToBalance = (items: CreditNoteItem[], balance: number) => {
  const excess = noteTotalAsDb(items) - balance;
  if (!items.length || !(excess > 1e-9) || excess > 0.1 + 1e-9) return items;
  const next = items.map((item) => ({ ...item }));
  for (let step = 0; step < 20 && noteTotalAsDb(next) > balance + 1e-9; step += 1) {
    const target = [...next]
      .reverse()
      .find(
        (item) =>
          roundHalala((Number(item.discount) || 0) + 0.01) <=
          maxDiscountFor(Number(item.quantity) * Number(item.unitPrice)),
      );
    if (!target) break;
    target.discount = roundHalala((Number(target.discount) || 0) + 0.01);
  }
  return next;
};

/** الإشعارات الدائنة السابقة على الفاتورة ورصيدها، من القاعدة مباشرة (لا من قائمة الصفحة المحمّلة مرة واحدة) */
const fetchInvoiceCredits = async (invoiceId: string) => {
  const notesQuery = (columns: string) =>
    supabase
      .from("invoice_adjustment_notes")
      .select(columns)
      .eq("original_invoice_id", invoiceId)
      .eq("note_type", "sales_credit");
  const [firstNotesResult, invoiceResult] = await Promise.all([
    notesQuery("id, items, client_request_id"),
    supabase
      .from("sales_invoices")
      .select("total, adjusted_total")
      .eq("id", invoiceId)
      .maybeSingle(),
  ]);
  // احتياط: إن لم يكن عمود رقم الطلب مقروءًا (غير موجود) تُقرأ الإشعارات بدونه، ويبقى فحص التغيّر قبل الحفظ؛
  // أي خطأ آخر (انقطاع مؤقت مثلًا) يبقى خطأً
  const missingColumn = ["42703", "PGRST204"].includes(String(firstNotesResult.error?.code ?? ""));
  const notesResult = missingColumn ? await notesQuery("id, items") : firstNotesResult;
  if (notesResult.error || invoiceResult.error || !invoiceResult.data) {
    return { ok: false as const };
  }
  const rows = (notesResult.data ?? []) as unknown as Array<{ id: unknown; items?: unknown; client_request_id?: unknown }>;
  const invoiceRow = invoiceResult.data as { total?: unknown; adjusted_total?: unknown };
  return {
    ok: true as const,
    noteIds: rows.map((row) => String(row.id)).sort().join(","),
    // أرقام طلبات الحفظ: إن وُجد إشعار برقم طلب هذا النموذج فقد حُفظ في محاولة سابقة انقطع ردها
    requestIds: rows.map((row) => String(row.client_request_id ?? "")).filter(Boolean),
    credits: summarizeCredits(rows),
    balance:
      Number(
        invoiceRow.adjusted_total ?? String(invoiceRow.total || "0").replace(/[^0-9.-]/g, ""),
      ) || 0,
  };
};

type InvoiceCreditsState = {
  invoiceId: string;
  status: "loading" | "ready" | "error";
  noteIds: string;
  requestIds: string[];
  credits: LineCredits;
  balance: number;
};
const EMPTY_CREDITS: LineCredits = { byLine: new Map(), unlinkedAmount: 0 };

type CreditNoteForm = {
  noteNumber: string;
  noteType: "sales_credit" | "sales_debit";
  originalInvoiceId: string;
  customer: string;
  reason: string;
  currency: string;
  date: string;
  orderRef: string;
  reference: string;
  project: string;
  warehouse: string;
  items: CreditNoteItem[];
};

const STORAGE_KEY = "sales-credit-notes";
const START_NUMBER = 100;

const emptyItem = (): CreditNoteItem => ({
  id: crypto.randomUUID(),
  description: "",
  account: "411",
  quantity: 1,
  unitPrice: 0,
  taxPercent: 15,
});

const buildNoteNumber = (sequence: number) =>
  `CN-${String(sequence).padStart(6, "0")}`;

const extractSequence = (noteNumber: string) => {
  const parsed = Number(noteNumber.replace("CN-", ""));
  return Number.isFinite(parsed) ? parsed : START_NUMBER;
};

const createEmptyForm = (sequence: number): CreditNoteForm => ({
  noteNumber: buildNoteNumber(sequence),
  noteType: "sales_credit",
  originalInvoiceId: "",
  customer: "",
  reason: "",
  currency: "SAR",
  date: riyadhDateString(),
  orderRef: "",
  reference: "",
  project: "",
  warehouse: "",
  items: [emptyItem()],
});

export default function SalesCreditNote() {
  const {
    t: translate,
    locale,
    direction,
    formatDate,
    formatNumber,
  } = useI18n();
  const t = (value: string) =>
    locale === "en"
      ? (creditNoteTranslations[value] ?? translate(value))
      : translate(value);
  const [savedNotes, setSavedNotes] = useState<SavedCreditNote[]>([]);
  const [invoices, setInvoices] = useState<OriginalInvoice[]>([]);
  const [revenueAccounts, setRevenueAccounts] = useState<AccountingAccount[]>(
    [],
  );
  const [defaultRevenueAccount, setDefaultRevenueAccount] = useState("411");
  const [nextSequence, setNextSequence] = useState(START_NUMBER);
  // يمنع ترحيل/إرسال الإشعار مرتين عند النقر المتكرر
  const saveInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  // معرّف الطلب يمنع إنشاء الإشعار مرتين: يبقى كما هو حتى ينجح الحفظ أو يُبدأ إشعار جديد،
  // فإعادة المحاولة بعد انقطاع الاتصال تعيد الإشعار المسجّل بدل إنشاء آخر
  const requestIdRef = useRef<string>(crypto.randomUUID());
  const resendInFlight = useRef<Set<string>>(new Set());
  const { permissions, ready: permissionsReady } = useRolePermissions();
  const [mode, setMode] = useState<"list" | "create" | "details">("list");
  const [selectedNote, setSelectedNote] = useState<SavedCreditNote | null>(
    null,
  );
  const [form, setForm] = useState<CreditNoteForm>(() =>
    createEmptyForm(START_NUMBER),
  );
  // الإشعار الدائن من بنود الفاتورة: كمية الإشعار ونسبتها من السعر لكل بند (مفتاحه رقم البند)
  const [creditLines, setCreditLines] = useState<Record<number, CreditLineInput>>({});
  // الإشعارات السابقة على الفاتورة المختارة ورصيدها (تُحمَّل عند اختيار الفاتورة وتُفحص مجددًا قبل الحفظ)
  const [invoiceCredits, setInvoiceCredits] = useState<InvoiceCreditsState | null>(null);
  const [creditsReload, setCreditsReload] = useState(0);
  // SL-01: «إنشاء مرتجع» من قائمة الفواتير يفتح إشعارًا دائنًا مرتبطًا بالفاتورة الأصلية
  const location = useLocation();
  const navigate = useNavigate();
  const pendingCreditInvoice = useRef<string>(
    String((location.state as { creditInvoiceId?: string } | null)?.creditInvoiceId ?? ""),
  );
  const [invoicesLoaded, setInvoicesLoaded] = useState(false);

  useEffect(() => {
    const load = async () => {
      const [notesResult, invoicesResult, accountsResult, ruleResult] =
        await Promise.all([
          supabase
            .from("invoice_adjustment_notes")
            .select(
              "id, note_number, note_type, original_invoice_id, counterparty, reason, currency, issue_date, subtotal, tax, total, balance_before, balance_after, items, zatca_status, qr_code_data, accounting_status, accounting_journal_entry_id",
            )
            .in("note_type", ["sales_credit", "sales_debit"])
            .order("created_at", { ascending: false }),
          supabase
            .from("sales_invoices")
            .select("id, customer, total, adjusted_total, accounting_status, zatca_status, uuid, items")
            .eq("accounting_status", "posted")
            .order("date", { ascending: false }),
          supabase
            .from("accounting_accounts")
            .select("code, name_ar, parent_code")
            .like("code", "4%")
            .order("code"),
          supabase
            .from("accounting_posting_rules")
            .select("revenue_account_code")
            .eq("rule_code", "sales_default")
            .maybeSingle(),
        ]);

      if (!notesResult.error) {
        const parsed = (notesResult.data ?? []).map((row: any) => ({
          id: String(row.id),
          noteNumber: String(row.note_number),
          noteType: row.note_type as "sales_credit" | "sales_debit",
          originalInvoiceId: String(row.original_invoice_id),
          customer: String(row.counterparty),
          reason: String(row.reason ?? ""),
          currency: String(row.currency),
          date: String(row.issue_date),
          orderRef: "",
          reference: String(row.original_invoice_id),
          project: "",
          warehouse: "",
          subtotal: Number(row.subtotal),
          tax: Number(row.tax),
          total: Number(row.total),
          balanceBefore: Number(row.balance_before),
          balanceAfter: Number(row.balance_after),
          items: Array.isArray(row.items) ? row.items : [],
          zatcaStatus: String(row.zatca_status ?? "pending"),
          qrCodeData: String(row.qr_code_data ?? ""),
          accountingStatus: String(row.accounting_status ?? "unposted"),
          accountingJournalEntryId: String(
            row.accounting_journal_entry_id ?? "",
          ),
        }));
        setSavedNotes(parsed);
        const sequence =
          parsed.reduce(
            (max, note) => Math.max(max, extractSequence(note.noteNumber)),
            START_NUMBER - 1,
          ) + 1;
        setNextSequence(sequence);
        setForm(createEmptyForm(sequence));
      }

      if (!invoicesResult.error) {
        setInvoices(
          (invoicesResult.data ?? [])
            // القاعدة ترفض الإشعار على فاتورة لم تقبلها الهيئة؛ نعرض المقبولة فقط
            .filter(
              (row: any) =>
                ["reported", "cleared"].includes(String(row.zatca_status ?? "")) &&
                String(row.uuid ?? "").trim() !== "",
            )
            .map((row: any) => ({
            id: String(row.id),
            customer: String(row.customer || ""),
            zatcaStatus: String(row.zatca_status ?? ""),
            lines: parseInvoiceLines(row.items),
            total:
              Number(String(row.total || "0").replace(/[^0-9.-]/g, "")) || 0,
            adjustedTotal:
              Number(
                row.adjusted_total ??
                  String(row.total || "0").replace(/[^0-9.-]/g, ""),
              ) || 0,
          })),
        );
      }

      if (!accountsResult.error) {
        const accountRows = accountsResult.data ?? [];
        setRevenueAccounts(
          accountRows
            .filter(
              (account: any) =>
                !accountRows.some(
                  (child: any) => child.parent_code === account.code,
                ),
            )
            .map((row: any) => ({
              code: String(row.code),
              nameAr: String(row.name_ar),
            })),
        );
      }
      if (!ruleResult.error && ruleResult.data?.revenue_account_code) {
        const configuredRevenue = String(ruleResult.data.revenue_account_code);
        setDefaultRevenueAccount(configuredRevenue);
        setForm((current) => ({
          ...current,
          items: current.items.map((item) => ({
            ...item,
            account: configuredRevenue,
          })),
        }));
      }
    };
    void load().finally(() => setInvoicesLoaded(true));
  }, []);

  useEffect(() => {
    if (!pendingCreditInvoice.current) return;
    // لا يعود الطلب عند تحديث الصفحة
    navigate(location.pathname, { replace: true, state: null });
  }, []);

  useEffect(() => {
    const invoiceId = pendingCreditInvoice.current;
    if (!invoicesLoaded || !invoiceId) return;
    pendingCreditInvoice.current = "";
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (!invoice) {
      toast({
        title: t("لا يصدر إشعار دائن على هذه الفاتورة"),
        description: `${invoiceId}: ${t("تظهر الفواتير المرحّلة التي قبلتها الهيئة فقط")}`,
        variant: "destructive",
      });
      return;
    }
    requestIdRef.current = crypto.randomUUID();
    setCreditLines({});
    setInvoiceCredits(null);
    const nextForm = createEmptyForm(nextSequence);
    nextForm.items = nextForm.items.map((item) => ({ ...item, account: defaultRevenueAccount }));
    setForm({ ...nextForm, noteType: "sales_credit", originalInvoiceId: invoice.id, customer: invoice.customer, reference: invoice.id });
    setMode("create");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoicesLoaded, invoices]);

  const selectedInvoice = invoices.find((invoice) => invoice.id === form.originalInvoiceId);
  // الإشعار الدائن من بنود الفاتورة (البنود مقفلة، والمدخل الكمية والنسبة)؛ المدين أو الفاتورة بلا بنود: بنود حرة كما كانت
  const fromInvoiceLines =
    form.noteType === "sales_credit" && Boolean(selectedInvoice) && (selectedInvoice?.lines.length ?? 0) > 0;
  useEffect(() => {
    if (!fromInvoiceLines) {
      setInvoiceCredits(null);
      return;
    }
    const invoiceId = form.originalInvoiceId;
    let cancelled = false;
    const failed: InvoiceCreditsState = {
      invoiceId,
      status: "error",
      noteIds: "",
      requestIds: [],
      credits: EMPTY_CREDITS,
      balance: 0,
    };
    setInvoiceCredits({ ...failed, status: "loading" });
    void fetchInvoiceCredits(invoiceId)
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setInvoiceCredits(failed);
          return;
        }
        setInvoiceCredits({
          invoiceId,
          status: "ready",
          noteIds: result.noteIds,
          requestIds: result.requestIds,
          credits: result.credits,
          balance: result.balance,
        });
        // رصيد الفاتورة في القائمة كما هو الآن
        setInvoices((current) =>
          current.map((invoice) =>
            invoice.id === invoiceId ? { ...invoice, adjustedTotal: result.balance } : invoice,
          ),
        );
      })
      .catch(() => {
        if (!cancelled) setInvoiceCredits(failed);
      });
    return () => {
      cancelled = true;
    };
  }, [fromInvoiceLines, form.originalInvoiceId, creditsReload]);
  const lineCredits =
    invoiceCredits && invoiceCredits.invoiceId === form.originalInvoiceId && invoiceCredits.status === "ready"
      ? invoiceCredits
      : null;
  const creditsLoading = fromInvoiceLines && !lineCredits && invoiceCredits?.status !== "error";
  const previousCredits = lineCredits?.credits ?? EMPTY_CREDITS;
  const lineAvailable = (line: OriginalInvoiceLine) => lineAvailableFrom(line, previousCredits);
  // النسبة المُدخلة صالحة من 1 إلى 100 (فارغة = 100 حتى يُغادر الحقل)
  const parsePercent = (input?: CreditLineInput) => {
    const text = String(input?.percent ?? "100").trim();
    const value = Number(text === "" ? "100" : text);
    return Number.isFinite(value) && value >= 1 && value <= 100 ? value : null;
  };
  const invoiceLineItems = useMemo(() => {
    if (!fromInvoiceLines || !selectedInvoice || !lineCredits) return [] as CreditNoteItem[];
    const items = selectedInvoice.lines
      .map((line) => {
        const input = creditLines[line.index];
        const quantity = roundQuantity(Number(input?.quantity) || 0);
        const percent = parsePercent(input);
        if (!(quantity > 0) || percent === null) return null;
        return creditItemFromLine(
          line,
          quantity,
          percent,
          lineAvailableFrom(line, lineCredits.credits),
          defaultRevenueAccount,
        );
      })
      .filter((item): item is CreditNoteItem => item !== null);
    return fitToBalance(items, lineCredits.balance);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromInvoiceLines, selectedInvoice, creditLines, lineCredits, defaultRevenueAccount]);
  const effectiveItems = fromInvoiceLines ? invoiceLineItems : form.items;
  const subtotal = useMemo(
    () => effectiveItems.reduce((sum, item) => sum + itemNet(item), 0),
    [effectiveItems],
  );
  const tax = useMemo(() => subtotal * 0.15, [subtotal]);
  const total = useMemo(() => subtotal + tax, [subtotal, tax]);
  const setCreditLine = (index: number, changes: Partial<CreditLineInput>) =>
    setCreditLines((current) => ({
      ...current,
      [index]: { quantity: current[index]?.quantity ?? "", percent: current[index]?.percent ?? "100", ...changes },
    }));
  // إرجاع كامل: كل بند بكميته المتبقية وبكامل السعر
  const creditAllLines = () => {
    if (!selectedInvoice || !lineCredits) return;
    const next: Record<number, CreditLineInput> = {};
    for (const line of selectedInvoice.lines) {
      const available = lineAvailable(line);
      if (available.quantity > 0 && available.amount > 0) {
        next[line.index] = { quantity: String(available.quantity), percent: "100" };
      }
    }
    setCreditLines(next);
  };
  /** فحص الإشعار من البنود قبل الحفظ؛ يعيد رسالة الخطأ أو null */
  const lineNoteProblem = (): { title: string; description: string } | null => {
    if (!selectedInvoice) return null;
    if (!lineCredits) {
      return {
        title: t("لم تُحمَّل الإشعارات السابقة على الفاتورة بعد"),
        description: t(
          creditsLoading ? "جارٍ تحميل الإشعارات السابقة على الفاتورة..." : "تعذر تحميل الإشعارات السابقة على الفاتورة",
        ),
      };
    }
    const money = (value: number) =>
      formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    for (const line of selectedInvoice.lines) {
      const input = creditLines[line.index];
      const quantityText = String(input?.quantity ?? "").trim();
      if (quantityText === "" || Number(quantityText) === 0) continue;
      const quantity = roundQuantity(Number(quantityText));
      if (!Number.isFinite(quantity) || !(quantity > 0)) {
        return { title: t("كمية الإشعار غير صحيحة"), description: line.description };
      }
      if (parsePercent(input) === null) {
        return { title: t("النسبة من 1 إلى 100"), description: line.description };
      }
      const available = lineAvailable(line);
      // الإرجاع والتخفيض كلاهما على الكمية التي لم تُرجع بعد
      if (quantity > available.quantity + 1e-9) {
        return {
          title: t("كمية الإشعار أكبر من المتاح"),
          description: `${line.description} — ${t("المتاح")}: ${formatNumber(available.quantity)}`,
        };
      }
      const item = invoiceLineItems.find((candidate) => candidate.sourceLine === line.index);
      if (!item) continue;
      if (!(Number(item.unitPrice) > 0)) {
        return { title: t("سعر الوحدة بعد النسبة صفر؛ ارفع النسبة"), description: line.description };
      }
      if (itemNet(item) > available.amount + 0.0051) {
        return {
          title: t("قيمة الإشعار أكبر من المتبقي للبند"),
          description: `${line.description} — ${t("المتبقي")}: ${money(available.amount)}`,
        };
      }
    }
    if (invoiceLineItems.length && noteTotalAsDb(invoiceLineItems) > lineCredits.balance + 1e-9) {
      return {
        title: t("الإشعار أكبر من رصيد الفاتورة"),
        description: `${t("الرصيد")}: ${money(lineCredits.balance)}`,
      };
    }
    return null;
  };

  const updateItem = (
    id: string,
    key: keyof CreditNoteItem,
    value: string | number,
  ) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === id ? { ...item, [key]: value } : item,
      ),
    }));
  };

  const addItem = () =>
    setForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { ...emptyItem(), account: defaultRevenueAccount },
      ],
    }));

  const removeItem = (id: string) =>
    setForm((prev) => ({
      ...prev,
      items:
        prev.items.length > 1
          ? prev.items.filter((item) => item.id !== id)
          : prev.items,
    }));

  const createNewNote = () => {
    requestIdRef.current = crypto.randomUUID();
    setCreditLines({});
    setInvoiceCredits(null);
    const nextForm = createEmptyForm(nextSequence);
    nextForm.items = nextForm.items.map((item) => ({
      ...item,
      account: defaultRevenueAccount,
    }));
    setForm(nextForm);
    setMode("create");
  };

  const handleSave = async () => {
    if (!form.originalInvoiceId) {
      toast({
        title: t("الفاتورة الأصلية مطلوبة"),
        description: t("كل إشعار يجب أن يكون مرتبطاً بفاتورة مبيعات"),
      });
      return;
    }
    if (!form.customer.trim()) {
      toast({
        title: t("العميل مطلوب"),
        description: t("اختر الفاتورة الأصلية أولاً"),
      });
      return;
    }
    // إشعار حُفظ من هذا النموذج في محاولة انقطع ردها: الحفظ يعيده كما سُجّل (لا فحص على أرصدة تشمله)
    const savedEarlier =
      fromInvoiceLines && Boolean(lineCredits?.requestIds.includes(requestIdRef.current));
    // الإشعار الدائن من البنود: الكمية والنسبة لكل بند، ولا يتجاوز المتاح للبند ولا رصيد الفاتورة
    if (fromInvoiceLines && !savedEarlier) {
      const problem = lineNoteProblem();
      if (problem) {
        toast({ ...problem, variant: "destructive" });
        return;
      }
    }
    if (!savedEarlier && (fromInvoiceLines ? noteTotalAsDb(effectiveItems) <= 0 : total <= 0)) {
      toast({
        title: t("مبلغ الإشعار غير صحيح"),
        description: t(
          fromInvoiceLines ? "أدخل كمية الإشعار لبند واحد على الأقل" : "أضف بنداً بقيمة أكبر من صفر",
        ),
      });
      return;
    }
    if (!form.reason.trim()) {
      toast({
        title: t("سبب الإشعار مطلوب"),
        description: t("اكتب السبب الحقيقي للإشعار الدائن أو المدين"),
        variant: "destructive",
      });
      return;
    }
    if (/[<>&]/.test(form.reason)) {
      toast({
        title: t("رموز غير مقبولة في السبب"),
        description: t("سبب الإشعار لا يقبل الرموز < > & ولا محارف التحكم غير المرئية"),
        variant: "destructive",
      });
      return;
    }
    if (effectiveItems.some((item) => !item.account)) {
      toast({
        title: t("الحساب المحاسبي مطلوب"),
        description: t("اختر حساب الإيراد لكل بند من شجرة الحسابات"),
      });
      return;
    }
    // نفس شروط دالة ZATCA قبل الإرسال: وصف وكمية وسعر أكبر من صفر لكل بند
    if (
      effectiveItems.some(
        (item) =>
          !item.description.trim() ||
          !(Number(item.quantity) > 0) ||
          !(Number(item.unitPrice) > 0),
      )
    ) {
      toast({
        title: t("بنود الإشعار غير مكتملة"),
        description: t("كل بند يحتاج وصفًا وكمية وسعرًا أكبر من صفر"),
        variant: "destructive",
      });
      return;
    }
    if (
      effectiveItems.some((item) => ZATCA_SYNTHETIC_MARKER.test(item.description))
    ) {
      toast({
        title: t("نص اختباري في الإشعار"),
        description: t(salesNoteErrorText("SALES_NOTE_SYNTHETIC_TEXT")),
        variant: "destructive",
      });
      return;
    }
    if (saveInFlight.current) return;
    if (permissionsReady && !canManagePerm(permissions, "sales.credit_notes")) {
      toast({
        title: t("صلاحية غير كافية"),
        description: t(
          "إنشاء الإشعارات يتطلب صلاحية إدارة الإشعارات الدائنة. لم يتم ترحيل أي شيء.",
        ),
        variant: "destructive",
      });
      return;
    }

    const productionConfirmation = window.prompt(
      "هذا إشعار إنتاج حقيقي وملزم قانونيًا لدى ZATCA. اكتب SUBMIT_REAL_ZATCA_INVOICE للمتابعة:",
    );
    if (productionConfirmation?.trim() !== "SUBMIT_REAL_ZATCA_INVOICE") {
      toast({
        title: t("تم إلغاء الإرسال الحقيقي"),
        description: t("لم يتم إنشاء أو إرسال الإشعار إلى ZATCA."),
        variant: "destructive",
      });
      return;
    }

    const cleanedItems = effectiveItems.filter(
      (item) =>
        item.description.trim() || item.account.trim() || item.unitPrice > 0,
    );
    const requestId = requestIdRef.current;

    saveInFlight.current = true;
    setSaving(true);
    try {
      // الإشعار من البنود: الإشعارات السابقة ورصيد الفاتورة كما هي الآن في القاعدة؛ إن تغيّرت منذ التحميل يتوقف الحفظ للمراجعة
      if (fromInvoiceLines && lineCredits) {
        const fresh = await fetchInvoiceCredits(form.originalInvoiceId);
        if (!fresh.ok) {
          toast({
            title: t(
              savedEarlier
                ? "تعذر التحقق من الإشعارات السابقة؛ أعد المحاولة لاسترجاع الإشعار المسجّل"
                : "تعذر التحقق من الإشعارات السابقة؛ لم يُحفظ شيء",
            ),
            variant: "destructive",
          });
          return;
        }
        const savedBefore = fresh.requestIds.includes(requestId);
        if (
          !savedBefore &&
          (fresh.noteIds !== lineCredits.noteIds || Math.abs(fresh.balance - lineCredits.balance) > 0.0001)
        ) {
          setInvoiceCredits({
            invoiceId: form.originalInvoiceId,
            status: "ready",
            noteIds: fresh.noteIds,
            requestIds: fresh.requestIds,
            credits: fresh.credits,
            balance: fresh.balance,
          });
          setInvoices((current) =>
            current.map((invoice) =>
              invoice.id === form.originalInvoiceId ? { ...invoice, adjustedTotal: fresh.balance } : invoice,
            ),
          );
          toast({
            title: t("تغيّرت الإشعارات على هذه الفاتورة"),
            description: t("حُدّثت الكميات والمبالغ المتاحة؛ راجعها ثم احفظ مرة أخرى. لم يُحفظ شيء."),
            variant: "destructive",
          });
          return;
        }
      }
      // الرقم والتاريخ (اليوم بتوقيت الرياض) والإجماليات من القاعدة، والسبب يُحفظ مع الترحيل نفسه
      const { data: result, error } = await supabase.rpc(
        "post_sales_adjustment_note",
        {
          p_request_id: requestId,
          p_note_type: form.noteType,
          p_original_invoice_id: form.originalInvoiceId,
          p_reason: form.reason.trim(),
          p_items: cleanedItems,
        },
      );

      if (error || !result?.id) {
        if (error && !error.code) {
          // خطأ اتصال لا رد من القاعدة: قد يكون الإشعار حُفظ. نُبقي معرّف الطلب نفسه لإعادة المحاولة
          toast({
            title: t("تعذر التأكد من حفظ الإشعار"),
            description: t(
              "انقطع الاتصال قبل وصول الرد. حدّث القائمة؛ إعادة الحفظ من هذا النموذج لن تنشئ إشعارًا مكررًا.",
            ),
            variant: "destructive",
          });
          return;
        }
        toast({
          title: t("تعذر ترحيل الإشعار"),
          description: t(salesNoteErrorText(String(error?.message ?? ""))),
          variant: "destructive",
        });
        return;
      }
      if (result.existing) {
        toast({
          title: t("الإشعار مسجّل مسبقًا"),
          description: `${String(result.noteNumber)} — ${t("لم يُنشأ إشعار جديد؛ هذا هو الإشعار المسجّل من المحاولة السابقة.")}`,
        });
      }
      const data = String(result.id);
      const issueDate = String(result.issueDate ?? riyadhDateString());
      const savedSubtotal = Number(result.subtotal ?? subtotal);
      const savedTax = Number(result.tax ?? tax);
      const savedTotal = Number(result.total ?? total);

      // بيانات الإشعار كما حُفظت في القاعدة (قد يكون مسجّلًا من محاولة سابقة)
      const { data: postedNote } = await supabase
        .from("invoice_adjustment_notes")
        .select("accounting_status, accounting_journal_entry_id, reason, items, balance_before, balance_after")
        .eq("id", String(data))
        .single();

      const zatca = await supabase.functions.invoke("zatca-invoice", {
        body: {
          noteId: String(data),
          mode: "production",
          deviceSerial: localStorage.getItem(
            "zatca-active-production-device-serial",
          ),
          productionConfirmation: productionConfirmation.trim(),
        },
      });
      // الحالة الفعلية من رد الدالة (مثل ambiguous) بدل افتراض "مرفوض" عند أي خطأ
      let zatcaFailureStatus = "rejected";
      if (zatca.error || zatca.data?.error) {
        const context = (zatca.error as { context?: Response } | null)?.context;
        const payload = context
          ? await context
              .clone()
              .json()
              .catch(() => null)
          : null;
        if (
          payload?.status === "ambiguous" ||
          zatca.data?.status === "ambiguous"
        ) {
          zatcaFailureStatus = "ambiguous";
        }
        toast({
          title: t("تعذر إرسال الإشعار إلى ZATCA"),
          description: String(
            payload?.error ??
              zatca.data?.error ??
              zatca.error?.message ??
              t("حدث خطأ غير متوقع"),
          ),
          variant: "destructive",
        });
      } else {
        toast({ title: "ZATCA", description: String(zatca.data.message) });
      }

      const invoice = invoices.find(
        (item) => item.id === form.originalInvoiceId,
      )!;
      const signedAmount =
        form.noteType === "sales_credit" ? -savedTotal : savedTotal;
      const payload: SavedCreditNote = {
        id: String(data),
        noteNumber: String(result.noteNumber),
        noteType: form.noteType,
        originalInvoiceId: form.originalInvoiceId,
        customer: form.customer,
        reason: String(postedNote?.reason ?? form.reason.trim()),
        currency: "SAR",
        date: issueDate,
        orderRef: form.orderRef,
        reference: form.originalInvoiceId,
        project: form.project,
        warehouse: form.warehouse,
        subtotal: savedSubtotal,
        tax: savedTax,
        total: savedTotal,
        balanceBefore: Number(postedNote?.balance_before ?? invoice.adjustedTotal),
        balanceAfter: Number(
          postedNote?.balance_after ?? invoice.adjustedTotal + signedAmount,
        ),
        items: Array.isArray(postedNote?.items)
          ? postedNote.items
          : cleanedItems.length > 0
            ? cleanedItems
            : [emptyItem()],
        zatcaStatus: String(
          zatca.error || zatca.data?.error
            ? zatcaFailureStatus
            : (zatca.data?.status ?? "pending"),
        ),
        qrCodeData: String(zatca.data?.qrCodeData ?? ""),
        accountingStatus: String(postedNote?.accounting_status ?? "posted"),
        accountingJournalEntryId: String(
          postedNote?.accounting_journal_entry_id ?? "",
        ),
      };
      setSavedNotes((current) => [
        payload,
        ...current.filter((note) => note.id !== payload.id),
      ]);
      setInvoices((current) =>
        current.map((item) =>
          item.id === form.originalInvoiceId
            ? { ...item, adjustedTotal: payload.balanceAfter }
            : item,
        ),
      );

      requestIdRef.current = crypto.randomUUID();
      const sequence = extractSequence(payload.noteNumber) + 1;
      setNextSequence(sequence);
      const nextForm = createEmptyForm(sequence);
      nextForm.items = nextForm.items.map((item) => ({
        ...item,
        account: defaultRevenueAccount,
      }));
      setForm(nextForm);
      setCreditLines({});
      setMode("list");
      toast({
        title:
          form.noteType === "sales_credit"
            ? t("تم ترحيل الإشعار الدائن")
            : t("تم ترحيل الإشعار المدين"),
        description: `${t("تم ربط")} ${payload.noteNumber} ${t("بالفاتورة")} ${payload.originalInvoiceId} ${t("وتسجيل القيد المحاسبي")}`,
      });
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };

  // إعادة إرسال إشعار مرحّل لم تقبله الهيئة بعد (نفس الدالة ونفس مفتاح عدم التكرار)
  const resendNote = async (note: SavedCreditNote) => {
    if (
      note.accountingStatus !== "posted" ||
      !ZATCA_RESENDABLE_STATUSES.has(note.zatcaStatus) ||
      resendInFlight.current.has(note.id)
    ) {
      return;
    }
    // القاعدة تحسم: لا إعادة أثناء إرسال لم يكتمل أو نتيجة غير محسومة أو بعد القبول
    const { data: resendState, error: resendStateError } = await supabase.rpc(
      "zatca_resend_state",
      { p_table: "invoice_adjustment_notes", p_id: note.id },
    );
    if (resendStateError || resendState !== "allowed") {
      toast({
        title: t("تعذر إعادة الإرسال"),
        description: t(
          zatcaResendStateMessages[String(resendState ?? "")] ??
            salesNoteErrorText(String(resendStateError?.message ?? resendState ?? "")),
        ),
        variant: "destructive",
      });
      return;
    }
    const confirmation = window.prompt(
      `إعادة إرسال الإشعار ${note.noteNumber} إلى ZATCA (إنتاج حقيقي وملزم قانونيًا). اكتب SUBMIT_REAL_ZATCA_INVOICE للمتابعة:`,
    );
    if (confirmation?.trim() !== "SUBMIT_REAL_ZATCA_INVOICE") {
      toast({
        title: t("تم إلغاء إعادة الإرسال"),
        description: t("لم يُرسل شيء إلى ZATCA."),
        variant: "destructive",
      });
      return;
    }
    resendInFlight.current.add(note.id);
    try {
      const zatca = await supabase.functions.invoke("zatca-invoice", {
        body: {
          noteId: note.id,
          mode: "production",
          deviceSerial: localStorage.getItem(
            "zatca-active-production-device-serial",
          ),
          productionConfirmation: confirmation.trim(),
        },
      });
      if (zatca.error || zatca.data?.error) {
        const context = (zatca.error as { context?: Response } | null)?.context;
        const errorPayload = context
          ? await context
              .clone()
              .json()
              .catch(() => null)
          : null;
        toast({
          title: t("تعذر إرسال الإشعار إلى ZATCA"),
          description: String(
            errorPayload?.error ??
              zatca.data?.error ??
              zatca.error?.message ??
              t("حدث خطأ غير متوقع"),
          ),
          variant: "destructive",
        });
      } else {
        toast({ title: "ZATCA", description: String(zatca.data.message) });
      }
      // الحالة الفعلية من القاعدة بعد المحاولة
      const { data: fresh } = await supabase
        .from("invoice_adjustment_notes")
        .select("zatca_status, qr_code_data")
        .eq("id", note.id)
        .maybeSingle();
      if (fresh) {
        setSavedNotes((current) =>
          current.map((item) =>
            item.id === note.id
              ? {
                  ...item,
                  zatcaStatus: String(fresh.zatca_status ?? item.zatcaStatus),
                  qrCodeData: String(fresh.qr_code_data ?? item.qrCodeData ?? ""),
                }
              : item,
          ),
        );
      }
    } finally {
      resendInFlight.current.delete(note.id);
    }
  };

  return (
    <Layout subMenu={{ title: t("المبيعات"), items: salesFeatures }}>
      <div dir={direction} className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-foreground">
              {t("إشعارات تعديل المبيعات")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {mode === "list"
                ? t("إشعارات دائنة ومدينة مرتبطة بالفواتير")
                : t("إنشاء إشعار مرتبط بفاتورة مبيعات")}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {mode === "list" ? (
              <button
                onClick={createNewNote}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                {t("إنشاء إشعار جديد")}
              </button>
            ) : (
              <>
                <button
                  onClick={() => setMode("list")}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium"
                >
                  <ArrowRight
                    className={`h-4 w-4 ${direction === "ltr" ? "rotate-180" : ""}`}
                  />
                  {t("الرجوع للإشعارات")}
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <Save className="h-4 w-4" />
                  {t("حفظ الإشعار")}
                </button>
              </>
            )}
          </div>
        </div>

        {mode === "list" ? (
          <div className="space-y-4 rounded-xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">
              {t("عدد الإشعارات المرحلة")}:{" "}
              <span className="font-semibold text-foreground">
                {formatNumber(savedNotes.length)}
              </span>
            </p>

            {savedNotes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("لا يوجد إشعارات محفوظة حالياً.")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table
                  className={`w-full min-w-[700px] text-sm ${direction === "rtl" ? "text-right" : "text-left"}`}
                >
                  <thead>
                    <tr className="bg-muted/40">
                      <th className="px-3 py-2">{t("رقم الإشعار")}</th>
                      <th className="px-3 py-2">{t("النوع")}</th>
                      <th className="px-3 py-2">{t("الفاتورة الأصلية")}</th>
                      <th className="px-3 py-2">{t("العميل")}</th>
                      <th className="px-3 py-2">{t("التاريخ")}</th>
                      <th className="px-3 py-2">{t("الإجمالي")}</th>
                      <th className="px-3 py-2">{t("الرصيد بعد الإشعار")}</th>
                      <th className="px-3 py-2">{t("القيد المحاسبي")}</th>
                      <th className="px-3 py-2">{t("حالة ZATCA")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {savedNotes.map((note) => (
                      <tr key={note.id} className="border-t border-border">
                        <td className="px-3 py-2">
                          <button
                            onClick={() => {
                              setSelectedNote(note);
                              setMode("details");
                            }}
                            className="font-semibold text-primary underline-offset-2 hover:underline"
                          >
                            {note.noteNumber}
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          {note.noteType === "sales_credit"
                            ? `${t("دائن")} −`
                            : `${t("مدين")} +`}
                        </td>
                        <td className="px-3 py-2 font-medium">
                          {note.originalInvoiceId}
                        </td>
                        <td className="px-3 py-2">{note.customer}</td>
                        <td className="px-3 py-2">{formatDate(note.date)}</td>
                        <td className="px-3 py-2">
                          {formatNumber(note.total, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          {note.currency}
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          {formatNumber(note.balanceAfter, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          {note.currency}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-1 text-xs font-semibold ${
                              note.accountingStatus === "posted"
                                ? "bg-blue-100 text-blue-700"
                                : "bg-amber-100 text-amber-700"
                            }`}
                          >
                            {t(
                              accountingStatusLabels[note.accountingStatus] ??
                                note.accountingStatus,
                            )}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-1 text-xs font-semibold ${
                              note.zatcaStatus === "cleared" ||
                              note.zatcaStatus === "reported"
                                ? "bg-emerald-100 text-emerald-700"
                                : note.zatcaStatus === "rejected"
                                  ? "bg-rose-100 text-rose-700"
                                  : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {t(
                              zatcaStatusLabels[note.zatcaStatus] ??
                                note.zatcaStatus,
                            )}
                          </span>
                          {note.accountingStatus === "posted" &&
                            ZATCA_RESENDABLE_STATUSES.has(note.zatcaStatus) && (
                              <button
                                onClick={() => resendNote(note)}
                                className="ms-2 inline-flex items-center gap-1 rounded-md border border-amber-200 px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                              >
                                <RefreshCw className="h-3 w-3" />
                                {t("إعادة الإرسال للهيئة")}
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : mode === "details" && selectedNote ? (
          <div className="space-y-4 rounded-xl border border-border bg-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-foreground">
                {selectedNote.noteNumber}
              </h2>
              <button
                onClick={() => setMode("list")}
                className="rounded-md border border-border px-4 py-2 text-sm font-semibold"
              >
                {t("رجوع للقائمة")}
              </button>
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <p>
                {t("النوع")}:{" "}
                {selectedNote.noteType === "sales_credit"
                  ? t("إشعار دائن")
                  : t("إشعار مدين")}
              </p>
              <p>
                {t("الفاتورة الأصلية")}: {selectedNote.originalInvoiceId}
              </p>
              <p>
                {t("العميل")}: {selectedNote.customer}
              </p>
              <p>
                {t("التاريخ")}: {formatDate(selectedNote.date)}
              </p>
              <p>
                {t("المجموع الفرعي")}:{" "}
                {formatNumber(selectedNote.subtotal, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                {selectedNote.currency}
              </p>
              <p>
                {t("الضريبة")}:{" "}
                {formatNumber(selectedNote.tax, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                {selectedNote.currency}
              </p>
              <p>
                {t("الإجمالي")}:{" "}
                {formatNumber(selectedNote.total, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{" "}
                {selectedNote.currency}
              </p>
              <p>
                {t("حالة ZATCA")}:{" "}
                {t(
                  zatcaStatusLabels[selectedNote.zatcaStatus] ??
                    selectedNote.zatcaStatus,
                )}
              </p>
              <p>
                {t("القيد المحاسبي")}:{" "}
                {t(
                  accountingStatusLabels[selectedNote.accountingStatus] ??
                    selectedNote.accountingStatus,
                )}
              </p>
              {selectedNote.accountingJournalEntryId && (
                <p>
                  {t("رقم القيد")}: {selectedNote.accountingJournalEntryId}
                </p>
              )}
            </div>
            <div className="flex items-center gap-4 border-t border-border pt-4">
              {selectedNote.qrCodeData ? (
                <ZatcaQrCode value={selectedNote.qrCodeData} size={112} />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground">
                  {t("QR بعد الاعتماد")}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {t("يظهر رمز الاستجابة السريعة بعد قبول ZATCA للإشعار.")}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
              <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                <img
                  src={COMPANY_PROFILE.logoUrl}
                  alt={COMPANY_PROFILE.companyNameAr}
                  className="h-20 w-40 object-contain"
                />
                <h2 className="text-xl font-bold text-foreground">
                  {COMPANY_PROFILE.companyNameAr}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {COMPANY_PROFILE.addressAr}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("رقم التسجيل الضريبي")}: {COMPANY_PROFILE.vatNumber}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("رقم السجل التجاري")}:{" "}
                  {COMPANY_PROFILE.commercialRegistration}
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                <Field label={t("رقم الإشعار")}>
                  <input
                    value={t("تلقائي عند الحفظ")}
                    readOnly
                    className="h-10 w-full rounded-md border border-border bg-muted/30 px-3 text-sm"
                  />
                </Field>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("نوع الإشعار*")}>
                    <select
                      value={form.noteType}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          noteType: e.target.value as
                            | "sales_credit"
                            | "sales_debit",
                        })
                      }
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                    >
                      <option value="sales_credit">
                        {t("إشعار دائن — يخفض رصيد الفاتورة")}
                      </option>
                      <option value="sales_debit">
                        {t("إشعار مدين — يزيد رصيد الفاتورة")}
                      </option>
                    </select>
                  </Field>
                  <Field label={t("الفاتورة الأصلية*")}>
                    <select
                      value={form.originalInvoiceId}
                      onChange={(e) => {
                        const invoice = invoices.find(
                          (item) => item.id === e.target.value,
                        );
                        setForm({
                          ...form,
                          originalInvoiceId: e.target.value,
                          customer: invoice?.customer || "",
                          reference: e.target.value,
                        });
                        setCreditLines({});
                      }}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                    >
                      <option value="">{t("اختر الفاتورة")} — {t("تظهر الفواتير المقبولة لدى الهيئة فقط")}</option>
                      {invoices.map((invoice) => (
                        <option key={invoice.id} value={invoice.id}>
                          {invoice.id} — {invoice.customer} — {t("الرصيد")}{" "}
                          {formatNumber(invoice.adjustedTotal, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          SAR
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <Field label={t("سبب الإشعار الدائن/المدين*")}>
                  <textarea
                    value={form.reason}
                    onChange={(e) =>
                      setForm({ ...form, reason: e.target.value })
                    }
                    rows={3}
                    placeholder={t(
                      "مثال: إلغاء جزئي، خطأ في السعر، أو تعديل كمية",
                    )}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                  />
                </Field>

                <Field label={t("العميل المرتبط بالفاتورة")}>
                  <input
                    value={form.customer}
                    readOnly
                    placeholder={t("يُحدد تلقائياً من الفاتورة")}
                    className="h-10 w-full rounded-md border border-border bg-muted/30 px-3 text-sm"
                  />
                </Field>

                <div className="grid gap-3 sm:grid-cols-2">
                  {/* القيد وملف ZATCA بالريال دائمًا، فالعملة للعرض فقط */}
                  <Field label={t("العملة*")}>
                    <input
                      value="SAR"
                      readOnly
                      disabled
                      className="h-10 w-full rounded-md border border-border bg-muted/30 px-3 text-sm"
                    />
                  </Field>
                  {/* تاريخ الإصدار = اليوم بتوقيت الرياض ولا يُعدَّل للمستند الإلكتروني */}
                  <Field label={t("التاريخ*")}>
                    <input
                      type="date"
                      value={form.date}
                      readOnly
                      disabled
                      className="h-10 w-full rounded-md border border-border bg-muted/30 px-3 text-sm"
                    />
                  </Field>
                </div>

                {/* أمر الشراء والمشروع والمستودع أُزيلت: لم تكن تُحفظ في أي مكان */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("مرجع الفاتورة")}>
                    <input
                      value={form.reference}
                      readOnly
                      placeholder={t("يُحدد من الفاتورة الأصلية")}
                      className="h-10 w-full rounded-md border border-border bg-muted/30 px-3 text-sm"
                    />
                  </Field>
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-semibold text-foreground">
                {t(
                  "الأسعار غير شاملة الضريبة — تُضاف ضريبة القيمة المضافة 15% تلقائيًا",
                )}
              </p>

              {fromInvoiceLines && selectedInvoice ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] text-muted-foreground">
                      {t("بنود الفاتورة كما صدرت (لا تُعدَّل). أدخل الكمية التي يشملها الإشعار، والنسبة من سعر الوحدة: 100% إرجاع، وأقل منها تخفيض في السعر.")}
                    </p>
                    <button
                      type="button"
                      onClick={creditAllLines}
                      disabled={!lineCredits}
                      className="rounded-md border border-border bg-background px-3 py-1.5 text-[12px] font-semibold hover:bg-muted/40 disabled:opacity-50"
                    >
                      {t("إرجاع كامل الكميات المتبقية")}
                    </button>
                  </div>
                  {creditsLoading && (
                    <p className="text-[12px] text-muted-foreground">{t("جارٍ تحميل الإشعارات السابقة على الفاتورة...")}</p>
                  )}
                  {invoiceCredits?.status === "error" && invoiceCredits.invoiceId === form.originalInvoiceId && (
                    <p className="flex flex-wrap items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
                      {t("تعذر تحميل الإشعارات السابقة على الفاتورة")}
                      <button
                        type="button"
                        onClick={() => setCreditsReload((value) => value + 1)}
                        className="rounded border border-rose-300 bg-white px-2 py-0.5 font-semibold"
                      >
                        {t("إعادة المحاولة")}
                      </button>
                    </p>
                  )}
                  {previousCredits.unlinkedAmount > 0.005 && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                      {t("على الفاتورة إشعارات دائنة سابقة غير مرتبطة بالبنود")}:{" "}
                      {formatNumber(previousCredits.unlinkedAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                      {t("﷼")} — {t("راجع الكميات قبل الحفظ")}
                    </p>
                  )}
                  <div className="overflow-x-auto">
                    <table
                      className={`w-full min-w-[980px] text-sm ${direction === "rtl" ? "text-right" : "text-left"}`}
                    >
                      <thead>
                        <tr className="bg-muted/40 text-[12px]">
                          <th className="px-3 py-2">{t("الوصف")}</th>
                          <th className="px-3 py-2">{t("الكمية في الفاتورة")}</th>
                          <th className="px-3 py-2">{t("سعر الوحدة")}</th>
                          <th className="px-3 py-2">{t("الخصم")}</th>
                          <th className="px-3 py-2">{t("قيمة البند")}</th>
                          <th className="px-3 py-2">{t("أُشعر به سابقًا")}</th>
                          <th className="px-3 py-2">{t("كمية الإشعار")}</th>
                          <th className="px-3 py-2">{t("النسبة من السعر %")}</th>
                          <th className="px-3 py-2">{t("قيمة الإشعار")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedInvoice.lines.map((line) => {
                          const input = creditLines[line.index];
                          const previous = previousCredits.byLine.get(line.index);
                          const available = lineAvailable(line);
                          const item = invoiceLineItems.find((candidate) => candidate.sourceLine === line.index);
                          const exhausted = !lineCredits || available.amount <= 0.005 || available.quantity <= 0;
                          return (
                            <tr key={line.index} className={`border-t border-border ${exhausted ? "bg-muted/30 text-muted-foreground" : ""}`}>
                              <td className="px-3 py-2">
                                <div className="font-medium">{line.description}</div>
                                {line.accountCode && (
                                  <div className="text-[11px] text-muted-foreground" dir="ltr">{line.accountCode}</div>
                                )}
                              </td>
                              <td className="px-3 py-2">{formatNumber(line.quantity)}</td>
                              <td className="px-3 py-2">
                                {formatNumber(line.unitPrice, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                              </td>
                              <td className="px-3 py-2">
                                {formatNumber(line.discount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="px-3 py-2">
                                {formatNumber(line.net, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="px-3 py-2 text-[12px]">
                                {previous
                                  ? `${formatNumber(previous.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${previous.quantity > 0 ? ` (${t("كمية")} ${formatNumber(previous.quantity)})` : ""}`
                                  : "—"}
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min={0}
                                  max={line.quantity}
                                  step="any"
                                  value={input?.quantity ?? ""}
                                  disabled={exhausted}
                                  placeholder="0"
                                  onChange={(e) => setCreditLine(line.index, { quantity: e.target.value })}
                                  className="h-9 w-24 rounded-md border border-border bg-background px-2 disabled:bg-muted/40"
                                />
                                <div className="mt-0.5 text-[11px] text-muted-foreground">
                                  {t("المتاح")}: {lineCredits ? formatNumber(available.quantity) : "…"}
                                </div>
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  step="any"
                                  value={input?.percent ?? "100"}
                                  disabled={exhausted}
                                  onChange={(e) => setCreditLine(line.index, { percent: e.target.value })}
                                  onBlur={(e) => {
                                    if (e.target.value.trim() === "") setCreditLine(line.index, { percent: "100" });
                                  }}
                                  className="h-9 w-20 rounded-md border border-border bg-background px-2 disabled:bg-muted/40"
                                />
                              </td>
                              <td className="px-3 py-2 font-semibold">
                                {item && item.quantity <= available.quantity + 1e-9
                                  ? `${formatNumber(itemNet(item), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t("﷼")}`
                                  : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
              <>
              <div className="overflow-x-auto">
                <table
                  className={`w-full min-w-[900px] text-sm ${direction === "rtl" ? "text-right" : "text-left"}`}
                >
                  <thead>
                    <tr className="bg-muted/40">
                      <th className="px-3 py-2">{t("الوصف")}</th>
                      <th className="px-3 py-2">{t("حساب*")}</th>
                      <th className="px-3 py-2">{t("الكمية*")}</th>
                      <th className="px-3 py-2">{t("السعر*")}</th>
                      <th className="px-3 py-2">{t("المجموع")}</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {form.items.map((item) => {
                      const lineTotal = itemNet(item);
                      return (
                        <tr key={item.id} className="border-t border-border">
                          <td className="px-3 py-2">
                            <input
                              value={item.description}
                              onChange={(e) =>
                                updateItem(
                                  item.id,
                                  "description",
                                  e.target.value,
                                )
                              }
                              placeholder={t("مفتاح أو خدمة")}
                              className="h-10 w-full rounded-md border border-border bg-background px-3"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={item.account}
                              onChange={(e) =>
                                updateItem(item.id, "account", e.target.value)
                              }
                              className="h-10 w-full rounded-md border border-border bg-background px-3"
                            >
                              {(revenueAccounts.length
                                ? revenueAccounts
                                : [
                                    {
                                      code: "411",
                                      nameAr: "إيرادات المبيعات والخدمات",
                                    },
                                  ]
                              ).map((account) => (
                                <option key={account.code} value={account.code}>
                                  {account.code} — {t(account.nameAr)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) =>
                                updateItem(
                                  item.id,
                                  "quantity",
                                  Number(e.target.value) || 1,
                                )
                              }
                              className="h-10 w-24 rounded-md border border-border bg-background px-3"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={0}
                              value={item.unitPrice}
                              onChange={(e) =>
                                updateItem(
                                  item.id,
                                  "unitPrice",
                                  Number(e.target.value) || 0,
                                )
                              }
                              className="h-10 w-32 rounded-md border border-border bg-background px-3"
                            />
                          </td>
                          <td className="px-3 py-2 font-semibold">
                            {formatNumber(lineTotal, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{" "}
                            {t("﷼")}
                          </td>
                          <td className="px-3 py-2">
                            <button
                              onClick={() => removeItem(item.id)}
                              className="rounded-md border border-red-200 px-3 py-2 text-red-600 hover:bg-red-50"
                              aria-label={t("حذف البند")}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  onClick={addItem}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm font-medium"
                >
                  <Plus className="h-4 w-4" />
                  {t("أضف بند")}
                </button>
              </div>
              </>
              )}
            </div>

            <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
              <div className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
                {t(
                  "رمز الاستجابة السريعة يظهر لعرض متطلبات هيئة الزكاة والضريبة والجمارك بالفاتورة الإلكترونية.",
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span>{t("المجموع الفرعي")}</span>
                  <span>
                    {formatNumber(subtotal, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{" "}
                    {t("﷼")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>{t("إجمالي ضريبة القيمة المضافة")}</span>
                  <span>
                    {formatNumber(tax, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{" "}
                    {t("﷼")}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2 text-base font-semibold">
                  <span>{t("المجموع")}</span>
                  <span>
                    {formatNumber(total, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{" "}
                    {t("﷼")}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[140px_1fr]">
      <label className="text-sm font-medium text-foreground">{label}</label>
      {children}
    </div>
  );
}

import { supabase } from "@/lib/supabaseClient";

/**
 * المساعد الذكي (AI-01): الاتصال بدالة ai-agent، وأنواع المسودات، وتجهيز المرفقات والصوت.
 * الدالة تعمل بجلسة المستخدم نفسه؛ مفتاح OpenAI سرّ في Supabase ولا يصل للمتصفح.
 */

export type AiScopeLevels = { sales: number; purchases: number; accounting: number; hr: number; admin: boolean };

export type AiDraftLine = {
  description: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  taxPercent: number;
  accountCode: string;
};
export type AiDraftTotals = { subtotal: number; tax: number; total: number };

export type SalesInvoiceAiDraft = {
  kind: "sales_invoice";
  customer: {
    id: string | null;
    name: string;
    vatNumber: string;
    commercialRegistration: string;
    address: string;
    addressComplete: boolean;
    isNew: boolean;
  };
  invoiceType: "standard" | "simplified";
  dueDate: string;
  notes: string;
  lines: AiDraftLine[];
  totals: AiDraftTotals;
  printedTotal: number | null;
  warnings: string[];
};

export type PurchaseInvoiceAiDraft = {
  kind: "purchase_invoice";
  vendor: { id: string | null; name: string; vatNumber: string; vatState: "yes" | "no" | ""; isNew: boolean };
  supplierInvoiceNo: string;
  date: string;
  dueDate: string;
  payment: "credit" | "cash";
  notes: string;
  lines: AiDraftLine[];
  totals: AiDraftTotals;
  printedTotal: number | null;
  warnings: string[];
};

export type AiAction =
  | { type: "navigate"; path: string; label: string }
  | { type: "sales_invoice_draft"; draft: SalesInvoiceAiDraft }
  | { type: "purchase_invoice_draft"; draft: PurchaseInvoiceAiDraft };

export type AiChatTurn = { role: "user" | "assistant"; content: string };
export type AiAttachment = { kind: "image" | "pdf"; name: string; dataUrl: string };

export class AiAgentError extends Error {
  constructor(public code: string, public detail = "") {
    super(code);
  }
}

/** رسالة الخطأ للمستخدم (تمر عبر t) */
export const AI_ERROR_TEXT: Record<string, string> = {
  AI_NOT_CONFIGURED: "المساعد الذكي غير مفعّل بعد: مفتاح OpenAI غير مضاف في إعدادات Supabase",
  AI_NO_ACCESS: "دورك لا يسمح باستخدام المساعد الذكي؛ يمنحه مدير النظام من «الأدوار والصلاحيات»",
  AI_UNAUTHORIZED: "انتهت الجلسة؛ سجّل الدخول من جديد",
  AI_KEY_INVALID: "مفتاح OpenAI غير صحيح أو موقوف",
  AI_RATE_LIMIT: "تجاوزت حد الاستخدام أو الرصيد في OpenAI؛ حاول بعد قليل",
  AI_USER_LIMIT: "وصلت إلى الحد المسموح من الأسئلة في الساعة؛ حاول بعد قليل",
  AI_TIMEOUT: "استغرق الرد وقتًا طويلًا؛ جرّب سؤالًا أقصر أو صورة أوضح",
  AI_PROVIDER_ERROR: "تعذر الاتصال بخدمة الذكاء الاصطناعي",
  AI_ATTACHMENT_TOO_LARGE: "المرفق كبير جدًا (الصورة حتى 6 ميجا، وPDF حتى 10 ميجا)",
  AI_TOO_MANY_ATTACHMENTS: "أرفق 4 صور على الأكثر وملف PDF واحدًا",
  AI_ATTACHMENT_TYPE: "نوع المرفق غير مدعوم؛ أرفق صورة أو PDF",
  AI_AUDIO_INVALID: "تعذر قراءة التسجيل الصوتي",
  AI_EMPTY_MESSAGE: "اكتب سؤالك أو أرفق صورة",
  AI_FUNCTION_MISSING: "دالة المساعد الذكي غير منشورة بعد في Supabase (ai-agent)",
  AI_NETWORK: "تعذر الاتصال بالخادم؛ تحقق من الإنترنت",
  AI_INTERNAL: "حدث خطأ غير متوقع في المساعد",
};

export async function callAiAgent<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("ai-agent", { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    let payload: Record<string, unknown> | null = null;
    if (context && typeof context.clone === "function") {
      payload = await context.clone().json().catch(() => null);
    }
    const status = context?.status ?? 0;
    const code = String(payload?.error ?? (status === 404 ? "AI_FUNCTION_MISSING" : status === 0 ? "AI_NETWORK" : "AI_INTERNAL"));
    throw new AiAgentError(code, String(payload?.detail ?? ""));
  }
  if (data && typeof data === "object" && "error" in data && (data as Record<string, unknown>).error) {
    throw new AiAgentError(String((data as Record<string, unknown>).error));
  }
  return data as T;
}

/** نسخة مختصرة من المسودة تُرسل مع تاريخ المحادثة حتى يعدّلها المساعد في الطلب التالي */
export function actionContext(actions: AiAction[] | undefined): string {
  if (!actions?.length) return "";
  const parts = actions.map((action) => {
    if (action.type === "navigate") return `[shown button: ${action.path}]`;
    const draft = action.draft;
    const compact = JSON.stringify({
      ...draft,
      warnings: undefined,
      lines: draft.lines.map((line) => [line.description, line.quantity, line.unitPrice, line.discount, line.taxPercent, line.accountCode]),
    });
    return `[prepared ${draft.kind} draft (lines = description, qty, unit price excl. VAT, discount, VAT %, account): ${compact.slice(0, 3500)}]`;
  });
  return `\n${parts.join("\n")}`;
}

/* ───────────── المرفقات ───────────── */

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });

/** الصورة تُصغَّر إلى 2000 بكسل JPEG قبل الإرسال (أوضح للقراءة وأخف في الرفع) */
export async function prepareAttachment(file: File): Promise<AiAttachment> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    if (file.size > 10 * 1024 * 1024) throw new AiAgentError("AI_ATTACHMENT_TOO_LARGE");
    const dataUrl = await readAsDataUrl(file);
    return { kind: "pdf", name: file.name, dataUrl: dataUrl.replace(/^data:[^;]*;/, "data:application/pdf;") };
  }
  if (!file.type.startsWith("image/")) throw new AiAgentError("AI_ATTACHMENT_TYPE");
  if (file.size > 25 * 1024 * 1024) throw new AiAgentError("AI_ATTACHMENT_TOO_LARGE");
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    if (dataUrl.length > 7_900_000) throw new AiAgentError("AI_ATTACHMENT_TOO_LARGE");
    return { kind: "image", name: file.name.replace(/\.[^.]+$/, "") + ".jpg", dataUrl };
  } catch (error) {
    if (error instanceof AiAgentError) throw error;
    // متصفح لا يفك الصيغة (مثل HEIC): نرسلها كما هي إن كانت صيغة مدعومة
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new AiAgentError("AI_ATTACHMENT_TYPE");
    if (file.size > 6 * 1024 * 1024) throw new AiAgentError("AI_ATTACHMENT_TOO_LARGE");
    return { kind: "image", name: file.name, dataUrl: await readAsDataUrl(file) };
  }
}

/* ───────────── الصوت ───────────── */

export function pickRecorderMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"];
  return options.find((mime) => MediaRecorder.isTypeSupported?.(mime)) ?? "";
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await readAsDataUrl(blob);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

/* ───────────── تحذيرات المسودة ───────────── */

/** نص تحذيرات المسودة القادمة من الخادم برموز ثابتة */
export function aiWarningText(code: string, t: (value: string) => string, formatAmount: (value: number) => string): string {
  const line = code.match(/^LINE_(\d+)_(.+)$/);
  if (line) {
    const [, number, rest] = line;
    const prefix = `${t("البند")} ${number}: `;
    if (rest === "VAT_FORCED_15") return prefix + t("ضريبة المبيعات 15% دائمًا؛ عُدّلت النسبة");
    if (rest.startsWith("VAT_SET_")) return prefix + t("نسبة الضريبة غير معتادة؛ عُدّلت إلى") + ` ${rest.slice(8)}%`;
    if (rest === "VAT_ZERO_VENDOR_NOT_REGISTERED") return prefix + t("المورد غير مسجل ضريبيًا؛ الضريبة 0%");
    if (rest === "NO_DESCRIPTION") return prefix + t("بلا وصف؛ أكمله");
    if (rest === "QTY_OR_PRICE_MISSING") return prefix + t("الكمية أو السعر غير مكتمل");
    if (rest === "DISCOUNT_TOO_HIGH") return prefix + t("الخصم أكبر من قيمة البند؛ أُلغي");
    const replaced = rest.match(/^ACCOUNT_REPLACED_(.+)$/);
    if (replaced) return prefix + t("الحساب المقترح غير متاح؛ استُخدم الحساب") + ` ${replaced[1]}`;
    const review = rest.match(/^ACCOUNT_(.+)_REVIEW$/);
    if (review) return prefix + t("راجع الحساب المختار") + ` (${review[1]})`;
  }
  const printed = code.match(/^TOTAL_DIFFERS_FROM_PRINTED_([\d.]+)$/);
  if (printed) return `${t("الإجمالي المحسوب يختلف عن الإجمالي المطبوع")} (${formatAmount(Number(printed[1]))})`;
  const rounding = code.match(/^VAT_INCLUSIVE_ROUNDING_(-?[\d.]+)$/);
  if (rounding) return `${t("الأسعار شاملة الضريبة: الإجمالي بعد التقريب يختلف قليلًا عن")} ${formatAmount(Number(rounding[1]))}`;
  const recorded = code.match(/^ALREADY_RECORDED_AS_(.+)$/);
  if (recorded) return `${t("فاتورة المورد نفسها مسجلة مسبقًا برقم")} ${recorded[1]}`;
  const future = code.match(/^INVOICE_DATE_IN_FUTURE_(.+)_SET_TODAY$/);
  if (future) return `${t("تاريخ الفاتورة مستقبلي؛ وُضع تاريخ اليوم")} (${future[1]})`;
  const map: Record<string, string> = {
    CUSTOMER_NOT_REGISTERED: "العميل غير مسجل في النظام؛ أضفه من «إنشاء عميل جديد» في النموذج ثم اختره",
    CUSTOMER_INACTIVE: "العميل غير نشط في النظام؛ فعّله من شاشة العملاء أو اختر عميلًا آخر",
    VENDOR_INACTIVE: "المورد غير نشط في النظام؛ فعّله من شاشة الموردين أو اختر موردًا آخر",
    CUSTOMER_ADDRESS_INCOMPLETE: "العنوان الوطني للعميل غير مكتمل؛ الهيئة تشترطه قبل الحفظ",
    STANDARD_NEEDS_CUSTOMER_VAT_AND_CR: "الفاتورة الضريبية (B2B) تحتاج الرقم الضريبي والسجل التجاري للعميل؛ ستصدر مبسطة",
    DUE_DATE_MOVED_TO_TODAY: "تاريخ الاستحقاق كان ماضيًا؛ جُعل اليوم",
    VENDOR_NOT_REGISTERED: "المورد غير مسجل في النظام؛ أضفه من «إنشاء مورد جديد» ثم اختره",
    VENDOR_NON_RESIDENT_CHOOSE_TREATMENT_IN_FORM: "مورد غير مقيم: حدّد نوع الفاتورة وعملتها في النموذج",
    SUPPLIER_INVOICE_NUMBER_MISSING: "رقم فاتورة المورد غير موجود؛ أدخله كما هو مطبوع",
  };
  return t(map[code] ?? code);
}

/* ───────────── حفظ المحادثة في الجلسة ───────────── */

// المحادثة محفوظة في sessionStorage لكل مستخدم على حدة (مفتاح برقم حسابه)
export const AI_CHAT_STORAGE_PREFIX = "ai-agent-chat-v1:";
// keepKey: محادثة المستخدم الحالي تبقى، وغيرها يُمسح
export function clearAiChats(keepKey?: string) {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith(AI_CHAT_STORAGE_PREFIX) && key !== keepKey)
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // التخزين غير متاح
  }
}
// على مستوى التطبيق (هذا الملف يُحمَّل مع الصفحة الرئيسية): أي تسجيل خروج من أي صفحة يمسح المحادثات
if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") clearAiChats();
  });
}

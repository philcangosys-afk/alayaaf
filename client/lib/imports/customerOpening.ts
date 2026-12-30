/**
 * AR-01 — استيراد أرصدة العملاء الافتتاحية من إكسل: سطر لكل فاتورة غير مسددة من النظام السابق
 * (العميل، رقم الفاتورة الأصلية، تاريخها، تاريخ استحقاقها، المبلغ المتبقي).
 * كل سطر يُحفظ بالدالة نفسها التي تستخدمها الشاشة (customer_opening_create): قيد مدين الذمم / دائن تسوية الأرصدة الافتتاحية،
 * بمعرّف طلب ثابت للسطر فلا يتكرر القيد إن أُعيد الحفظ بعد انقطاع.
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { normalizePartyName } from "@/lib/partyErrors";
import { createCustomerOpening, openingErrorText, OPENING_BALANCE_COLUMNS, mapOpeningBalance } from "@/lib/customerOpening";
import {
  cleanCell, cleanText, looksMonthFirst, normalizeKey, parseAmount, parseDateText,
  type ImportColumn, type ImportSpec, type Translate,
} from "@/lib/dataImport";

type Customer = { id: string; number: string; name: string };
type OpeningContext = {
  byCode: Map<string, Customer | null>;
  byName: Map<string, Customer>;
  /** أرقام الفواتير الأصلية المسجلة لكل عميل (أرصدة غير ملغاة) */
  references: Set<string>;
  /** فواتير المبيعات في النظام لكل عميل (لا تُدخل رصيدًا افتتاحيًا) */
  systemInvoices: Set<string>;
  today: string;
};
export type OpeningImportRow = {
  requestId: string;
  customerId: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  entryDate: string;
  amount: number;
  notes: string;
};

const refKey = (customerId: string, reference: string) => `${customerId}|${normalizeKey(reference)}`;

const columns: ImportColumn[] = [
  { key: "customerCode", label: "رقم أو كود العميل", hint: "رقم العميل في النظام، أو الكود من النظام السابق (المحفوظ في «المعرّف» ببطاقة العميل). يكفي هو أو اسم العميل.",
    example: "CUS-000123", kind: "text", width: 20,
    aliases: ["رقم العميل", "كود العميل", "الكود", "المعرف", "المعرّف", "customer code", "customer no", "customer number", "code", "account code"] },
  { key: "customerName", label: "اسم العميل", hint: "كما هو في بطاقة العميل. يكفي هو أو الرقم.", example: "شركة النور للتجارة", width: 30,
    aliases: ["العميل", "الاسم", "customer", "customer name", "name", "account name"] },
  { key: "reference", label: "رقم الفاتورة الأصلية", hint: "رقم الفاتورة في النظام السابق؛ لا تتكرر للعميل نفسه.", example: "INV-2025-0457", kind: "text", width: 20,
    aliases: ["رقم الفاتورة", "الفاتورة", "المرجع", "invoice", "invoice no", "invoice number", "bill no", "reference", "ref"] },
  { key: "invoiceDate", label: "تاريخ الفاتورة", required: true, hint: "يوم/شهر/سنة أو سنة-شهر-يوم؛ لا يكون بعد تاريخ القيد.", example: "15/11/2025", kind: "date", width: 16,
    aliases: ["التاريخ", "invoice date", "date", "bill date"] },
  { key: "dueDate", label: "تاريخ الاستحقاق", hint: "إن تُرك فارغًا فهو تاريخ الفاتورة (مستحقة فورًا). منه تُحسب أعمار الديون.", example: "15/12/2025", kind: "date", width: 16,
    aliases: ["الاستحقاق", "due date", "due", "maturity date"] },
  { key: "amount", label: "المبلغ المستحق", required: true, hint: "المتبقي على الفاتورة شاملًا الضريبة كما في كشف العميل القديم؛ لا تُحتسب ضريبة جديدة.", example: "11500.00", kind: "number", width: 16,
    aliases: ["المبلغ", "المتبقي", "الرصيد", "المستحق", "amount", "balance", "outstanding", "remaining", "due amount", "amount due"] },
  { key: "entryDate", label: "تاريخ القيد", hint: "تاريخ ترحيل الرصيد في الدفاتر؛ إن تُرك فارغًا يُؤخذ تاريخ القيد المختار في النافذة.", example: "01/01/2026", kind: "date", width: 16,
    aliases: ["تاريخ الترحيل", "entry date", "posting date", "opening date"] },
  { key: "notes", label: "ملاحظات", hint: "اختياري (300 حرف).", width: 30, aliases: ["ملاحظة", "البيان", "notes", "note", "description"] },
];

export function customerOpeningImportSpec(t: Translate, defaultEntryDate: string): ImportSpec<OpeningImportRow, OpeningContext> {
  const date = (value: string, label: string): { value: string } | { error: string } | null => {
    const raw = cleanCell(value);
    if (!raw) return null;
    if (looksMonthFirst(raw)) return { error: `${t(label)}: \u200E${raw} — ${t("التاريخ بصيغة يوم/شهر/سنة؛ هذا يبدو شهر/يوم/سنة")}` };
    const parsed = parseDateText(raw);
    return parsed ? { value: parsed } : { error: `${t(label)} ${t("غير صحيح")}: \u200E${raw}` };
  };

  return {
    id: "customer-opening",
    title: "أرصدة العملاء الافتتاحية",
    fileName: "قالب أرصدة العملاء الافتتاحية",
    titleKey: "customerName",
    columns,
    maxRows: 2000,
    notes: [
      "سطر لكل فاتورة غير مسددة من النظام السابق؛ العميل له أكثر من سطر إن كان عليه أكثر من فاتورة.",
      "كل سطر قيد: مدين ذمم العملاء (112) / دائن تسوية الأرصدة الافتتاحية (323)، بلا مبيعات ولا ضريبة قيمة مضافة جديدة.",
      "العميل يجب أن يكون مضافًا في النظام قبل الاستيراد (من شاشة العملاء أو باستيراد العملاء).",
      "تاريخ القيد في فترة محاسبية مفتوحة، ولا يكون في المستقبل.",
    ],

    prepare: async () => {
      const [customers, balances, invoices] = await Promise.all([
        selectAllRows((from, to) => supabase.from("customers").select("id, customer_number, name, invoice_ref").order("id").range(from, to)),
        selectAllRows((from, to) => supabase.from("customer_opening_balances").select(OPENING_BALANCE_COLUMNS).eq("status", "posted").order("id").range(from, to)),
        selectAllRows((from, to) => supabase.from("sales_invoices").select("id, customer_id, customer").order("id").range(from, to)),
      ]);
      const error = customers.error ?? balances.error;
      if (error) throw new Error(t(openingErrorText(error.message)));
      const byCode = new Map<string, Customer | null>();
      const byName = new Map<string, Customer>();
      // الرمز نفسه لعميلين (رقم أحدهما كود الآخر): لا يُخمَّن، ويُطلب الاسم
      const addCode = (code: string, customer: Customer) => {
        const key = normalizeKey(code);
        if (!key) return;
        const found = byCode.get(key);
        if (found === undefined) byCode.set(key, customer);
        else if (found && found.id !== customer.id) byCode.set(key, null);
      };
      (customers.data as Array<Record<string, unknown>>).forEach((row) => {
        const customer = { id: String(row.id ?? ""), number: String(row.customer_number ?? ""), name: String(row.name ?? "") };
        addCode(customer.number, customer);
        addCode(String(row.invoice_ref ?? ""), customer);
        byName.set(normalizePartyName(customer.name), customer);
      });
      const references = new Set<string>();
      (balances.data as Array<Record<string, unknown>>).map(mapOpeningBalance).forEach((balance) => {
        if (balance.reference) references.add(refKey(balance.customerId, balance.reference));
      });
      const systemInvoices = new Set<string>();
      // فواتير لا يراها المستخدم لا تُفحص هنا؛ القاعدة تفحصها عند الحفظ
      (invoices.error ? [] : (invoices.data as Array<Record<string, unknown>>)).forEach((row) => {
        const id = String(row.id ?? "");
        const customer = byName.get(normalizePartyName(String(row.customer ?? "")));
        if (row.customer_id) systemInvoices.add(refKey(String(row.customer_id), id));
        if (customer) systemInvoices.add(refKey(customer.id, id));
      });
      const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      return { byCode, byName, references, systemInvoices, today: now };
    },

    parse: (values, ctx) => {
      // العميل: بالرقم أو الكود، أو بالاسم؛ وإن كُتبا معًا يجب أن يدلا على العميل نفسه
      const code = cleanCell(values.customerCode);
      const name = cleanText(values.customerName);
      if (!code && !name) return { error: t("اكتب رقم العميل أو اسمه") };
      let customer: Customer | undefined;
      if (code) {
        const found = ctx.byCode.get(normalizeKey(code));
        if (found === null) {
          if (!name) return { error: `${t("الكود لأكثر من عميل؛ اكتب اسم العميل")}: ${code}` };
        } else if (found) {
          customer = found;
        } else if (!name) {
          return { error: `${t("لا يوجد عميل بهذا الرقم أو الكود")}: ${code}` };
        }
      }
      if (name) {
        const byName = ctx.byName.get(normalizePartyName(name));
        if (customer && byName && byName.id !== customer.id) return { error: `${t("الرقم والاسم لعميلين مختلفين")}: ${code} / ${name}` };
        if (!customer && !byName) return { error: `${t("لا يوجد عميل بهذا الاسم؛ أضفه أولًا")}: ${name}` };
        if (!customer) customer = byName;
      }
      if (!customer) return { error: t("العميل غير موجود") };

      const invoice = date(values.invoiceDate, "تاريخ الفاتورة");
      if (!invoice) return { error: t("تاريخ الفاتورة مطلوب") };
      if ("error" in invoice) return invoice;
      const due = date(values.dueDate, "تاريخ الاستحقاق");
      if (due && "error" in due) return due;
      const entry = date(values.entryDate, "تاريخ القيد");
      if (entry && "error" in entry) return entry;
      const entryDate = entry && "value" in entry ? entry.value : defaultEntryDate;
      if (!entryDate) return { error: t("اختر تاريخ القيد") };
      const dueDate = due && "value" in due ? due.value : invoice.value;
      // علامة LRM قبل التاريخ حتى لا ينقلب ترتيب أجزائه بعد النص العربي
      if (entryDate > ctx.today) return { error: `${t("تاريخ القيد لا يكون في المستقبل")}: \u200E${entryDate}` };
      if (invoice.value > entryDate) return { error: `${t("تاريخ الفاتورة الأصلية لا يكون بعد تاريخ القيد")}: \u200E${invoice.value} > ${entryDate}` };
      if (dueDate < invoice.value) return { error: `${t("تاريخ الاستحقاق لا يكون قبل تاريخ الفاتورة")}: \u200E${dueDate}` };

      const amountText = cleanCell(values.amount);
      if (!amountText) return { error: t("المبلغ مطلوب") };
      const amount = parseAmount(amountText);
      if (amount === null || amount <= 0) return { error: `${t("المبلغ غير صحيح؛ يجب أن يكون أكبر من صفر")}: ${amountText}` };

      const reference = cleanText(values.reference);
      if (reference.length > 60) return { error: t("رقم الفاتورة الأصلية أطول من 60 حرفًا") };
      const notes = cleanText(values.notes);
      if (notes.length > 300) return { error: t("الملاحظات أطول من 300 حرف") };
      if (reference && ctx.references.has(refKey(customer.id, reference))) {
        return { error: `${t("هذه الفاتورة الأصلية مسجلة من قبل لهذا العميل")}: ${reference}` };
      }
      if (reference && ctx.systemInvoices.has(refKey(customer.id, reference))) {
        return { error: `${t("هذا الرقم فاتورة مبيعات موجودة في النظام لهذا العميل؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا")}: ${reference}` };
      }

      const warnings: string[] = [];
      if (!due) warnings.push(t("بلا تاريخ استحقاق: مستحقة من تاريخ الفاتورة"));
      if (!reference) warnings.push(t("بلا رقم فاتورة أصلية"));
      return {
        // الفاتورة نفسها للعميل نفسه مرتين في الملف تُرفض؛ وبلا رقم: نفس العميل والتاريخ والمبلغ تنبيه
        key: reference ? `ref:${refKey(customer.id, reference)}` : null,
        similar: reference ? [] : [{ key: `same:${customer.id}|${invoice.value}|${amount}`, message: t("عميل وتاريخ ومبلغ مثل الصف") }],
        warning: warnings.join(" — ") || undefined,
        value: {
          requestId: crypto.randomUUID(),
          customerId: customer.id,
          reference,
          invoiceDate: invoice.value,
          dueDate,
          entryDate,
          amount,
          notes,
        },
      };
    },

    save: async (row) => {
      try {
        await createCustomerOpening(row);
        return null;
      } catch (error) {
        return t(openingErrorText(error instanceof Error ? error.message : String(error)));
      }
    },
  };
}

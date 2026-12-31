/**
 * استيراد الأرصدة الافتتاحية من إكسل للعملاء (AR-01) والموردين (AP-01): سطر لكل فاتورة غير مسددة من النظام السابق
 * (الطرف، رقم الفاتورة الأصلية، تاريخها، تاريخ استحقاقها، المبلغ المتبقي).
 * كل سطر يُحفظ بالدالة نفسها التي تستخدمها الشاشة، بمعرّف طلب ثابت للسطر فلا يتكرر القيد إن أُعيد الحفظ بعد انقطاع.
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { normalizePartyName } from "@/lib/partyErrors";
import { createOpening, mapOpeningBalance, openingBalanceColumns, openingErrorText, OPENING_KIND, type PartyKind } from "@/lib/partyOpening";
import {
  cleanCell, cleanText, looksMonthFirst, normalizeKey, parseAmount, parseDateText,
  type ImportColumn, type ImportSpec, type Translate,
} from "@/lib/dataImport";

type Party = { id: string; number: string; name: string };
type OpeningContext = {
  byCode: Map<string, Party | null>;
  byName: Map<string, Party>;
  /** أرقام الفواتير الأصلية المسجلة لكل طرف (أرصدة غير ملغاة) */
  references: Set<string>;
  /** فواتير النظام لكل طرف (لا تُدخل رصيدًا افتتاحيًا) */
  systemInvoices: Set<string>;
  today: string;
};
export type OpeningImportRow = {
  requestId: string;
  partyId: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  entryDate: string;
  amount: number;
  notes: string;
};

const refKey = (partyId: string, reference: string) => `${partyId}|${normalizeKey(reference)}`;

const TEXT = {
  customer: {
    codeLabel: "رقم أو كود العميل",
    codeHint: "رقم العميل في النظام، أو الكود من النظام السابق (المحفوظ في «المعرّف» ببطاقة العميل). يكفي هو أو اسم العميل.",
    codeExample: "CUS-000123",
    nameLabel: "اسم العميل", nameHint: "كما هو في بطاقة العميل. يكفي هو أو الرقم.", nameExample: "شركة النور للتجارة",
    nameAliases: ["العميل", "الاسم", "customer", "customer name", "name", "account name"],
    codeAliases: ["رقم العميل", "كود العميل", "الكود", "المعرف", "المعرّف", "customer code", "customer no", "customer number", "code", "account code"],
    title: "أرصدة العملاء الافتتاحية", fileName: "قالب أرصدة العملاء الافتتاحية",
    rowNote: "سطر لكل فاتورة غير مسددة من النظام السابق؛ العميل له أكثر من سطر إن كان عليه أكثر من فاتورة.",
    amountHint: "المتبقي على الفاتورة شاملًا الضريبة كما في كشف العميل القديم؛ لا تُحتسب ضريبة جديدة.",
    entryNote: "كل سطر قيد: مدين ذمم العملاء (112) / دائن تسوية الأرصدة الافتتاحية (323)، بلا مبيعات ولا ضريبة قيمة مضافة جديدة.",
    existNote: "العميل يجب أن يكون مضافًا في النظام قبل الاستيراد (من شاشة العملاء أو باستيراد العملاء).",
    refHint: "رقم الفاتورة في النظام السابق؛ لا تتكرر للعميل نفسه.",
    missingName: "اكتب رقم العميل أو اسمه", multiCode: "الكود لأكثر من عميل؛ اكتب اسم العميل",
    noCode: "لا يوجد عميل بهذا الرقم أو الكود", mismatch: "الرقم والاسم لعميلين مختلفين",
    noName: "لا يوجد عميل بهذا الاسم؛ أضفه أولًا", notFound: "العميل غير موجود",
    duplicate: "هذه الفاتورة الأصلية مسجلة من قبل لهذا العميل",
    systemInvoice: "هذا الرقم فاتورة مبيعات موجودة في النظام لهذا العميل؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا",
    similar: "عميل وتاريخ ومبلغ مثل الصف",
  },
  vendor: {
    codeLabel: "رقم أو كود المورد",
    codeHint: "رقم المورد في النظام، أو الكود من النظام السابق (المحفوظ في «المعرّف» ببطاقة المورد). يكفي هو أو اسم المورد.",
    codeExample: "VEN-000045",
    nameLabel: "اسم المورد", nameHint: "كما هو في بطاقة المورد. يكفي هو أو الرقم.", nameExample: "مؤسسة التوريدات الحديثة",
    nameAliases: ["المورد", "الاسم", "vendor", "vendor name", "supplier", "supplier name", "name", "account name"],
    codeAliases: ["رقم المورد", "كود المورد", "الكود", "المعرف", "المعرّف", "vendor code", "vendor no", "vendor number", "supplier code", "code", "account code"],
    title: "أرصدة الموردين الافتتاحية", fileName: "قالب أرصدة الموردين الافتتاحية",
    rowNote: "سطر لكل فاتورة مورد غير مسددة من النظام السابق؛ المورد له أكثر من سطر إن كان له أكثر من فاتورة.",
    amountHint: "المتبقي للمورد على الفاتورة شاملًا الضريبة كما في كشف المورد القديم؛ لا تُحتسب ضريبة جديدة.",
    entryNote: "كل سطر قيد: مدين تسوية الأرصدة الافتتاحية (323) / دائن ذمم الموردين (2112)، بلا مشتريات ولا ضريبة قيمة مضافة جديدة.",
    existNote: "المورد يجب أن يكون مضافًا في النظام قبل الاستيراد (من شاشة الموردين أو باستيراد الموردين).",
    refHint: "رقم فاتورة المورد في النظام السابق؛ لا يتكرر للمورد نفسه.",
    missingName: "اكتب رقم المورد أو اسمه", multiCode: "الكود لأكثر من مورد؛ اكتب اسم المورد",
    noCode: "لا يوجد مورد بهذا الرقم أو الكود", mismatch: "الرقم والاسم لموردين مختلفين",
    noName: "لا يوجد مورد بهذا الاسم؛ أضفه أولًا", notFound: "المورد غير موجود",
    duplicate: "فاتورة المورد هذه مسجلة من قبل لهذا المورد",
    systemInvoice: "هذا الرقم فاتورة مشتريات موجودة في النظام لهذا المورد؛ ذممها مسجلة منها فلا تُدخل رصيدًا افتتاحيًا",
    similar: "مورد وتاريخ ومبلغ مثل الصف",
  },
} as const;

const columnsFor = (kind: PartyKind): ImportColumn[] => {
  const text = TEXT[kind];
  return [
    { key: "partyCode", label: text.codeLabel, hint: text.codeHint, example: text.codeExample, kind: "text", width: 20, aliases: [...text.codeAliases] },
    { key: "partyName", label: text.nameLabel, hint: text.nameHint, example: text.nameExample, width: 30, aliases: [...text.nameAliases] },
    { key: "reference", label: "رقم الفاتورة الأصلية", hint: text.refHint, example: "INV-2025-0457", kind: "text", width: 20,
      aliases: ["رقم الفاتورة", "الفاتورة", "المرجع", "invoice", "invoice no", "invoice number", "bill no", "reference", "ref"] },
    { key: "invoiceDate", label: "تاريخ الفاتورة", required: true, hint: "يوم/شهر/سنة أو سنة-شهر-يوم؛ لا يكون بعد تاريخ القيد.", example: "15/11/2025", kind: "date", width: 16,
      aliases: ["التاريخ", "invoice date", "date", "bill date"] },
    { key: "dueDate", label: "تاريخ الاستحقاق", hint: "إن تُرك فارغًا فهو تاريخ الفاتورة (مستحقة فورًا). منه تُحسب أعمار الديون.", example: "15/12/2025", kind: "date", width: 16,
      aliases: ["الاستحقاق", "due date", "due", "maturity date"] },
    { key: "amount", label: "المبلغ المستحق", required: true, hint: text.amountHint, example: "11500.00", kind: "number", width: 16,
      aliases: ["المبلغ", "المتبقي", "الرصيد", "المستحق", "amount", "balance", "outstanding", "remaining", "due amount", "amount due"] },
    { key: "entryDate", label: "تاريخ القيد", hint: "تاريخ ترحيل الرصيد في الدفاتر؛ إن تُرك فارغًا يُؤخذ تاريخ القيد المختار في النافذة.", example: "01/01/2026", kind: "date", width: 16,
      aliases: ["تاريخ الترحيل", "entry date", "posting date", "opening date"] },
    { key: "notes", label: "ملاحظات", hint: "اختياري (300 حرف).", width: 30, aliases: ["ملاحظة", "البيان", "notes", "note", "description"] },
  ];
};

export function partyOpeningImportSpec(kind: PartyKind, t: Translate, defaultEntryDate: string): ImportSpec<OpeningImportRow, OpeningContext> {
  const text = TEXT[kind];
  const date = (value: string, label: string): { value: string } | { error: string } | null => {
    const raw = cleanCell(value);
    if (!raw) return null;
    // علامة LRM قبل التاريخ حتى لا ينقلب ترتيب أجزائه بعد النص العربي
    if (looksMonthFirst(raw)) return { error: `${t(label)}: \u200E${raw} — ${t("التاريخ بصيغة يوم/شهر/سنة؛ هذا يبدو شهر/يوم/سنة")}` };
    const parsed = parseDateText(raw);
    return parsed ? { value: parsed } : { error: `${t(label)} ${t("غير صحيح")}: \u200E${raw}` };
  };

  return {
    id: `${kind}-opening`,
    title: text.title,
    fileName: text.fileName,
    titleKey: "partyName",
    columns: columnsFor(kind),
    maxRows: 2000,
    notes: [
      text.rowNote,
      text.entryNote,
      text.existNote,
      "تاريخ القيد في فترة محاسبية مفتوحة، ولا يكون في المستقبل.",
    ],

    prepare: async () => {
      const partyTable = kind === "customer" ? "customers" : "vendors";
      const numberColumn = kind === "customer" ? "customer_number" : "vendor_number";
      const [parties, balances, invoices] = await Promise.all([
        selectAllRows((from, to) => supabase.from(partyTable).select(`id, ${numberColumn}, name, invoice_ref`).order("id").range(from, to)),
        selectAllRows((from, to) => supabase.from(OPENING_KIND[kind].balancesTable).select(openingBalanceColumns(kind)).eq("status", "posted").order("id").range(from, to)),
        kind === "customer"
          ? selectAllRows((from, to) => supabase.from("sales_invoices").select("id, customer_id, customer").order("id").range(from, to))
          : selectAllRows((from, to) => supabase.from("purchase_invoices").select("id, vendor_id, vendor, reference_no").order("id").range(from, to)),
      ]);
      const error = parties.error ?? balances.error;
      if (error) throw new Error(t(openingErrorText(error.message)));
      const byCode = new Map<string, Party | null>();
      const byName = new Map<string, Party>();
      // الرمز نفسه لطرفين (رقم أحدهما كود الآخر): لا يُخمَّن، ويُطلب الاسم
      const addCode = (code: string, party: Party) => {
        const key = normalizeKey(code);
        if (!key) return;
        const found = byCode.get(key);
        if (found === undefined) byCode.set(key, party);
        else if (found && found.id !== party.id) byCode.set(key, null);
      };
      (parties.data as Array<Record<string, unknown>>).forEach((row) => {
        const party = { id: String(row.id ?? ""), number: String(row[numberColumn] ?? ""), name: String(row.name ?? "") };
        addCode(party.number, party);
        addCode(String(row.invoice_ref ?? ""), party);
        byName.set(normalizePartyName(party.name), party);
      });
      const references = new Set<string>();
      (balances.data as unknown as Array<Record<string, unknown>>).map(mapOpeningBalance(kind)).forEach((balance) => {
        if (balance.reference) references.add(refKey(balance.partyId, balance.reference));
      });
      const systemInvoices = new Set<string>();
      // فواتير لا يراها المستخدم لا تُفحص هنا؛ القاعدة تفحصها عند الحفظ
      (invoices.error ? [] : (invoices.data as Array<Record<string, unknown>>)).forEach((row) => {
        const partyIdColumn = kind === "customer" ? "customer_id" : "vendor_id";
        const party = byName.get(normalizePartyName(String(row[kind === "customer" ? "customer" : "vendor"] ?? "")));
        const ids = [String(row[partyIdColumn] ?? ""), party?.id ?? ""].filter(Boolean);
        const refs = [String(row.id ?? ""), kind === "vendor" ? String(row.reference_no ?? "").trim() : ""].filter(Boolean);
        ids.forEach((id) => refs.forEach((ref) => systemInvoices.add(refKey(id, ref))));
      });
      const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      return { byCode, byName, references, systemInvoices, today: now };
    },

    parse: (values, ctx) => {
      // الطرف: بالرقم أو الكود، أو بالاسم؛ وإن كُتبا معًا يجب أن يدلا على الطرف نفسه
      const code = cleanCell(values.partyCode);
      const name = cleanText(values.partyName);
      if (!code && !name) return { error: t(text.missingName) };
      let party: Party | undefined;
      if (code) {
        const found = ctx.byCode.get(normalizeKey(code));
        if (found === null) {
          if (!name) return { error: `${t(text.multiCode)}: ${code}` };
        } else if (found) {
          party = found;
        } else if (!name) {
          return { error: `${t(text.noCode)}: ${code}` };
        }
      }
      if (name) {
        const byName = ctx.byName.get(normalizePartyName(name));
        if (party && byName && byName.id !== party.id) return { error: `${t(text.mismatch)}: ${code} / ${name}` };
        if (!party && !byName) return { error: `${t(text.noName)}: ${name}` };
        if (!party) party = byName;
      }
      if (!party) return { error: t(text.notFound) };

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
      if (reference && ctx.references.has(refKey(party.id, reference))) return { error: `${t(text.duplicate)}: ${reference}` };
      if (reference && ctx.systemInvoices.has(refKey(party.id, reference))) return { error: `${t(text.systemInvoice)}: ${reference}` };

      const warnings: string[] = [];
      if (!due) warnings.push(t("بلا تاريخ استحقاق: مستحقة من تاريخ الفاتورة"));
      if (!reference) warnings.push(t("بلا رقم فاتورة أصلية"));
      return {
        // الفاتورة نفسها للطرف نفسه مرتين في الملف تُرفض؛ وبلا رقم: نفس الطرف والتاريخ والمبلغ تنبيه
        key: reference ? `ref:${refKey(party.id, reference)}` : null,
        similar: reference ? [] : [{ key: `same:${party.id}|${invoice.value}|${amount}`, message: t(text.similar) }],
        warning: warnings.join(" — ") || undefined,
        value: { requestId: crypto.randomUUID(), partyId: party.id, reference, invoiceDate: invoice.value, dueDate, entryDate, amount, notes },
      };
    },

    save: async (row) => {
      try {
        await createOpening(kind, row);
        return null;
      } catch (error) {
        return t(openingErrorText(error instanceof Error ? error.message : String(error)));
      }
    },
  };
}

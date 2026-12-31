/**
 * IMP-01 — استيراد العملاء والموردين من إكسل.
 * القالب بحقول ملف التصدير المعتاد من الأنظمة الأخرى (الكود، النوع، الاسم، الرقم الضريبي، السجل التجاري، الهوية،
 * جهة الاتصال والعنوان)، ويُقبل ملف التصدير نفسه بأعمدة جهة الاتصال (1) و(2).
 * الحفظ كما في شاشة العملاء والموردين: إدراج في الجدول بالقيم نفسها، والقاعدة تمنع تكرار الاسم وتولّد الرقم
 * وتتحقق من الرقم الضريبي والسجل والعنوان. الرصيد الافتتاحي لا يُستورد (يُسجَّل بقيد محاسبي).
 */
import { supabase } from "@/lib/supabaseClient";
import { selectAllRows } from "@/lib/ledgerData";
import { normalizePartyName, partyErrorText } from "@/lib/partyErrors";
import { SAUDI_VAT_NUMBER_PATTERN } from "@/lib/utils";
import {
  EMAIL_PATTERN, alreadySaved, cleanCell, cleanText, normalizeKey, normalizePhone, pickOption,
  type ImportColumn, type ImportSpec, type ImportValues, type Translate,
} from "@/lib/dataImport";

type PartyRow = Record<string, unknown>;
type PartyContext = { names: Set<string>; taxNumbers: Map<string, string>; codes: Map<string, string> };
type PartyKind = "customer" | "vendor";
type TaxMode = "registered_sa" | "not_registered" | "non_resident";

const SAUDI = "المملكة العربية السعودية";

const CUSTOMER_TYPES = ["شركة", "فرد", "جهة حكومية"];
const VENDOR_TYPES = ["مورد محلي", "مورد دولي", "مورد خدمات"];

const TYPE_ALIASES: Record<string, string[]> = {
  "شركة": ["تجاري", "تجارية", "company", "business", "commercial", "منشأة", "مؤسسة", "b2b"],
  "فرد": ["فردي", "individual", "person", "شخص", "b2c"],
  "جهة حكومية": ["حكومي", "حكومية", "government", "governmental"],
  "مورد محلي": ["local", "local vendor", "محلي"],
  "مورد دولي": ["international", "foreign", "دولي", "خارجي", "international vendor"],
  "مورد خدمات": ["services", "service", "خدمات", "service vendor"],
};
/** نوع الطرف في ملفات الأنظمة الأخرى (تجاري/فردي) لا يحدد نوع المورد: يأخذ الافتراضي */
const GENERIC_PARTY_TYPES = ["تجاري", "تجارية", "فردي", "حكومي", "حكومية", "شركة", "فرد", "جهة حكومية", "company", "individual", "commercial"];

const TAX_MODES: ReadonlyArray<{ value: TaxMode; labels: string[] }> = [
  { value: "registered_sa", labels: ["مسجل", "مسجل في ضريبة القيمة المضافة", "registered", "vat registered", "نعم", "yes"] },
  { value: "not_registered", labels: ["غير مسجل", "غير مسجل في ضريبة القيمة المضافة", "not registered", "لا", "no"] },
  { value: "non_resident", labels: ["غير مقيم", "مورد غير مقيم", "non resident", "non-resident", "nonresident"] },
];

/** الدولة باسمها العربي كما في شاشة العملاء والموردين؛ الرموز والأسماء الإنجليزية الشائعة تُحوَّل، وغيرها يبقى كما كُتب */
const COUNTRIES: Record<string, string[]> = {
  [SAUDI]: ["sa", "ksa", "sau", "السعودية", "saudi", "saudi arabia", "kingdom of saudi arabia", "المملكة"],
  "الإمارات العربية المتحدة": ["ae", "uae", "are", "الامارات", "الإمارات", "emirates", "united arab emirates"],
  "قطر": ["qa", "qat", "qatar"],
  "الكويت": ["kw", "kwt", "kuwait"],
  "البحرين": ["bh", "bhr", "bahrain"],
  "عُمان": ["om", "omn", "oman", "عمان"],
  "مصر": ["eg", "egy", "egypt"],
  "الأردن": ["jo", "jor", "jordan", "الاردن"],
  "الصين": ["cn", "chn", "china"],
  "الهند": ["in", "ind", "india"],
  "تركيا": ["tr", "tur", "turkey", "türkiye"],
  "الولايات المتحدة": ["us", "usa", "united states", "america", "امريكا", "أمريكا"],
  "المملكة المتحدة": ["gb", "uk", "united kingdom", "britain", "بريطانيا"],
  "ألمانيا": ["de", "deu", "germany", "المانيا"],
};
const COUNTRY_OPTIONS = Object.entries(COUNTRIES).map(([value, labels]) => ({ value, labels }));

const countryText = (value: string) => {
  const text = cleanText(value);
  if (!text) return "";
  return pickOption(text, COUNTRY_OPTIONS) ?? text;
};

/**
 * «عنوان 1» في ملفات التصدير: الشارع ورقم المبنى معًا ("شارع الامل 3602" أو "6606 الطريق الدائري") أو رقم المبنى وحده.
 * رقم المبنى في العنوان الوطني 4 أرقام.
 */
export function splitAddressLine(value: string): { building: string; street: string } {
  const text = cleanText(value);
  const digits = cleanCell(value);
  if (!text) return { building: "", street: "" };
  if (/^\d{4}$/.test(digits)) return { building: digits, street: "" };
  const leading = digits.match(/^(\d{4})\s+(.+)$/);
  if (leading) return { building: leading[1], street: cleanText(text.slice(text.length - leading[2].length)) };
  const trailing = digits.match(/^(.+?)\s+(\d{4})$/);
  if (trailing) return { building: trailing[2], street: cleanText(text.slice(0, trailing[1].length)) };
  return { building: "", street: text };
}

/**
 * خطأ الحفظ نصًا مترجمًا: أخطاء القاعدة المعروفة برسالتها، وانقطاع الاتصال برسالة واضحة،
 * وغير المعروف برسالة عامة (لا يظهر نص إنجليزي خام في الواجهة العربية)
 */
function saveErrorText(message: string, isVendor: boolean, t: Translate): string {
  const text = String(message ?? "");
  if (/failed to fetch|network|fetch_failed|load failed/i.test(text)) return t("تعذر الاتصال بالخادم؛ تحقق من الإنترنت ثم أعد المحاولة");
  const mapped = partyErrorText(text, isVendor);
  if (mapped !== text) return t(mapped);
  // الخطأ الأصلي في سجل المتصفح للمتابعة الفنية
  console.warn("IMP-01 save error:", text);
  return t(isVendor ? "تعذر حفظ المورد؛ أعد المحاولة أو أضفه من شاشة الموردين" : "تعذر حفظ العميل؛ أعد المحاولة أو أضفه من شاشة العملاء");
}

/** أعمدة جهة الاتصال: الأولى في القالب، والثانية مخفية تُقرأ من ملفات التصدير فقط (بديل إن كانت الأولى فارغة) */
const contactColumns = (suffix: "" | " (2)", hidden: boolean): ImportColumn[] => {
  const tag = suffix ? "2" : "";
  const one = (label: string) => (suffix ? [] : [`${label} (1)`]);
  // جهة الاتصال الثانية بعناوينها الإنجليزية في ملفات التصدير الإنجليزية
  const two = (...labels: string[]) => (suffix ? labels.map((label) => `${label} (2)`) : []);
  return [
    {
      key: `email${tag}`, label: `البريد الإلكتروني${suffix}`, hidden, width: 28, hint: "اختياري", example: "info@example.com",
      aliases: suffix ? two("email", "e-mail") : [...one("البريد الإلكتروني"), "البريد", "الايميل", "الإيميل", "email", "e-mail", "email address"],
    },
    {
      key: `mobile${tag}`, label: `الجوال${suffix}`, hidden, kind: "text", hint: "05xxxxxxxx، ويُقبل بلا صفر البداية أو بمفتاح الدولة", example: "0501234567",
      aliases: suffix ? two("mobile") : [...one("الجوال"), "رقم الجوال", "جوال", "mobile", "mobile number"],
    },
    {
      key: `phone${tag}`, label: `الهاتف${suffix}`, hidden, kind: "text", hint: "يُستخدم إن لم يوجد جوال (يُحفظ رقم واحد)", example: "0126000000",
      aliases: suffix ? two("phone", "telephone") : [...one("الهاتف"), "رقم الهاتف", "هاتف", "phone", "phone number", "tel", "telephone"],
    },
    {
      // «عنوان 1» في ملفات التصدير؛ عنوان القالب «العنوان» (رقم المبنى والشارع)
      key: `address${tag}`, label: `العنوان${suffix}`, hidden, width: 30,
      hint: "رقم المبنى (4 أرقام) واسم الشارع، مثل 8697 نخبة العلماء؛ يُفصلان تلقائيًا", example: "8697 نخبة العلماء",
      aliases: suffix ? ["عنوان 1 (2)", "العنوان 1 (2)", ...two("address 1", "address line 1", "address")] : ["عنوان 1", "عنوان 1 (1)", "العنوان 1", "الشارع", "address", "address 1", "address line 1", "street"],
    },
    {
      key: `district${tag}`, label: `الحي${suffix}`, hidden, hint: "اسم الحي", example: "الأندلس",
      aliases: suffix ? two("district") : [...one("الحي"), "district", "neighborhood"],
    },
    {
      key: `city${tag}`, label: `المدينة${suffix}`, hidden, hint: "اسم المدينة", example: "جدة",
      aliases: suffix ? two("city") : [...one("المدينة"), "city"],
    },
    {
      key: `postal${tag}`, label: `الرمز البريدي${suffix}`, hidden, kind: "text", hint: "5 أرقام", example: "23326",
      aliases: suffix ? two("postal code", "zip code", "zip") : [...one("الرمز البريدي"), "الرمز", "postal code", "zip", "zip code"],
    },
    {
      key: `country${tag}`, label: `الدولة${suffix}`, hidden, hint: "اسم الدولة أو رمزها (SA للسعودية)", example: "SA",
      aliases: suffix ? two("country") : [...one("الدولة"), "البلد", "country"],
    },
    // رقم المبنى في عمود مستقل (في بعض ملفات التصدير): يُقدَّم على الرقم المأخوذ من «العنوان»
    {
      key: `building${tag}`, label: `رقم المبنى${suffix}`, hidden: true, kind: "text", hint: "4 أرقام", example: "8697",
      aliases: suffix ? two("building number", "building no") : [...one("رقم المبنى"), "المبنى", "building number", "building no", "building"],
    },
  ];
};

/** جهة الاتصال المعتمدة: الأولى، وإن كان عنوانها فارغًا كله فعنوان الثانية؛ والجوال ثم الهاتف من الأولى ثم الثانية */
function pickContact(values: ImportValues) {
  const addressOf = (tag: string) => ({
    building: values[`building${tag}`] ?? "",
    address: values[`address${tag}`] ?? "",
    district: values[`district${tag}`] ?? "",
    city: values[`city${tag}`] ?? "",
    postal: values[`postal${tag}`] ?? "",
    country: values[`country${tag}`] ?? "",
  });
  const first = addressOf("");
  const second = addressOf("2");
  const empty = (item: ReturnType<typeof addressOf>) =>
    !cleanText(item.address) && !cleanCell(item.building) && !cleanText(item.district) && !cleanText(item.city) && !cleanCell(item.postal);
  const address = empty(first) && !empty(second) ? { ...second, country: second.country || first.country } : first;
  // أول رقم صحيح من الجوال ثم الهاتف (الأولى ثم الثانية)؛ وإن لم يصح أي منها يُذكر الأول في التنبيه
  const phones = [values.mobile, values.phone, values.mobile2, values.phone2].map((value) => cleanCell(value ?? "")).filter(Boolean);
  const phone = phones.find((value) => /^\+?\d{7,15}$/.test(normalizePhone(value))) ?? phones[0] ?? "";
  const email = [values.email, values.email2].map((value) => cleanCell(value ?? "")).find(Boolean) ?? "";
  return { address, phone, email, usedSecond: address !== first };
}

export function partiesImportSpec(kind: PartyKind, t: Translate): ImportSpec<PartyRow, PartyContext> {
  const isVendor = kind === "vendor";
  const table = isVendor ? "vendors" : "customers";
  const types = isVendor ? VENDOR_TYPES : CUSTOMER_TYPES;
  const typeOptions = types.map((type) => ({ value: type, labels: [t(type), ...(TYPE_ALIASES[type] ?? [])] }));
  const genericTypes = new Set(GENERIC_PARTY_TYPES.map(normalizeKey));
  const party = (customer: string, vendor: string) => (isVendor ? vendor : customer);

  const columns: ImportColumn[] = [
    {
      key: "code", label: "الكود", kind: "text",
      hint: party("رقم العميل في النظام السابق؛ يُحفظ في «المعرّف»، ورقم العميل الجديد يولّده النظام", "رقم المورد في النظام السابق؛ يُحفظ في «المعرّف»، ورقم المورد الجديد يولّده النظام"),
      example: "1-000001",
      aliases: ["كود", "الرمز المرجعي", "المعرف", "المعرّف", "code", "reference", "ref", party("رقم العميل", "رقم المورد"), party("كود العميل", "كود المورد"), party("customer code", "vendor code")],
    },
    {
      key: "type", label: "النوع", options: types,
      hint: isVendor
        ? "مورد محلي أو مورد دولي أو مورد خدمات؛ «تجاري» و«فردي» من الأنظمة الأخرى تأخذ الافتراضي (محلي، أو دولي لغير المقيم)"
        : "شركة أو فرد أو جهة حكومية؛ ويُقبل «تجاري» و«فردي» و«حكومي». الفارغ: شركة إن وُجد رقم ضريبي، وإلا فرد",
      example: isVendor ? "مورد محلي" : "تجاري",
      aliases: ["type", "category", "التصنيف", party("نوع العميل", "نوع المورد")],
    },
    {
      key: "name", label: "الاسم", required: true, width: 36,
      hint: party("اسم العميل أو المنشأة كما يظهر في الفاتورة، ولا يتكرر", "اسم المورد كما يظهر في فواتيره، ولا يتكرر"),
      example: party("شركة النخبة التجارية", "مؤسسة التوريدات الحديثة"),
      aliases: isVendor
        ? ["اسم المورد", "المورد", "اسم المنشأة", "vendor", "vendor name", "supplier", "supplier name", "name"]
        : ["اسم العميل", "العميل", "اسم المنشأة", "customer", "customer name", "client", "client name", "name"],
    },
    {
      key: "vat", label: "الرقم الضريبي", kind: "text",
      hint: isVendor
        ? "للمسجل: 15 رقمًا يبدأ وينتهي بالرقم 3. للمورد غير المقيم: رقمه في بلده (للتوثيق)"
        : "للمسجل في ضريبة القيمة المضافة: 15 رقمًا يبدأ وينتهي بالرقم 3، وإلا اتركه فارغًا",
      example: "300000000000003",
      aliases: ["رقم التسجيل الضريبي", "رقم ضريبي", "الرقم الضريبي للعميل", "vat", "vat number", "vat no", "tax number", "tax id", "trn"],
    },
    ...(isVendor
      ? [{
          key: "taxMode", label: "حالة التسجيل الضريبي", options: ["مسجل", "غير مسجل", "غير مقيم"],
          hint: "اختياري: الفارغ = مسجل إن وُجد رقم ضريبي صحيح وإلا غير مسجل. «غير مقيم» لمورد منشأته خارج المملكة (الاحتساب العكسي) ويتطلب الدولة",
          example: "مسجل",
          aliases: ["التسجيل الضريبي", "التسجيل في ضريبة القيمة المضافة", "tax registration", "vat registration", "vat status"],
        } as ImportColumn]
      : []),
    {
      key: "cr", label: "السجل التجاري", kind: "text", hint: "من 10 إلى 15 رقمًا", example: "7000000000",
      aliases: ["رقم السجل التجاري", "السجل", "cr", "cr number", "commercial registration", "commercial register"],
    },
    {
      key: "nationalId", label: "الهوية الوطنية", kind: "text",
      hint: party("للعميل الفرد: رقم الهوية أو الإقامة (10 أرقام)؛ يُحفظ في «رقم الترخيص» بنوع فرد", "للمورد الفرد: رقم الهوية أو الإقامة (10 أرقام)؛ يُحفظ في «رقم الترخيص» بنوع فرد"),
      example: "1012345678",
      aliases: ["رقم الهوية", "الهوية", "رقم الإقامة", "national id", "id number", "iqama"],
    },
    ...contactColumns("", false),
    ...contactColumns(" (2)", true),
  ];

  return {
    id: table,
    title: party("العملاء", "الموردون"),
    fileName: party("قالب استيراد العملاء", "قالب استيراد الموردين"),
    titleKey: "name",
    columns,
    notes: [
      party("رقم العميل في نظامنا يولّده النظام تلقائيًا، و«الكود» من النظام السابق يُحفظ في «المعرّف».", "رقم المورد في نظامنا يولّده النظام تلقائيًا، و«الكود» من النظام السابق يُحفظ في «المعرّف»."),
      "يُقبل ملف التصدير من النظام السابق كما هو، ومنه أعمدة جهة الاتصال (1) و(2): يُؤخذ عنوان الثانية إن كان عنوان الأولى فارغًا.",
      party("الرصيد الافتتاحي لا يُستورد هنا: يُستورد بعد العملاء من «أرصدة العملاء الافتتاحية» بالفاتورة الأصلية وتاريخ الاستحقاق، فيُسجَّل بقيد محاسبي ويظهر في كشف الحساب وأعمار الديون.",
        "الرصيد الافتتاحي لا يُستورد هنا: يُستورد بعد الموردين من «أرصدة الموردين الافتتاحية» بفاتورة المورد وتاريخ الاستحقاق، فيُسجَّل بقيد محاسبي ويظهر في كشف الحساب وأعمار الديون."),
      ...(isVendor
        ? ["المورد غير المقيم يحتاج دولته (غير السعودية)، وعليه يُبنى الاحتساب العكسي في فواتير المشتريات."]
        : ["العميل المسجل ضريبيًا يحتاج العنوان الوطني كاملًا (رقم المبنى، الشارع، الحي، المدينة، الرمز البريدي) لإصدار فاتورة ضريبية له؛ يُستورد بدونه بتنبيه ويُكمل من بطاقته."]),
    ],
    ignoredColumns: [
      { labels: ["الرصيد", "الرصيد الافتتاحي", "balance", "opening balance"], reason: party("الرصيد الافتتاحي يُستورد من «أرصدة العملاء الافتتاحية»", "الرصيد الافتتاحي يُستورد من «أرصدة الموردين الافتتاحية»") },
      { labels: ["الملاحظات", "ملاحظات", "notes"], reason: party("لا يوجد حقل ملاحظات في بطاقة العميل", "لا يوجد حقل ملاحظات في بطاقة المورد") },
      { labels: ["اسم جهة الاتصال", "اسم جهة الاتصال (2)", "contact name", "contact name (2)"], reason: "لا يوجد حقل لاسم جهة الاتصال" },
      { labels: ["المنطقة", "المنطقة (2)", "region", "region (2)"], reason: "المنطقة لا تُحفظ؛ يكفي الحي والمدينة" },
      { labels: ["عنوان 2", "عنوان 2 (2)", "العنوان 2", "العنوان 2 (2)", "address 2", "address 2 (2)", "address line 2", "address line 2 (2)"], reason: "الرقم الإضافي لا يُحفظ في العنوان الوطني لدينا" },
    ],

    prepare: async () => {
      const result = await selectAllRows((from, to) => supabase.from(table).select("name, tax_number, invoice_ref").order("id").range(from, to));
      if (result.error) throw new Error(saveErrorText(result.error.message, isVendor, t));
      const names = new Set<string>();
      const taxNumbers = new Map<string, string>();
      const codes = new Map<string, string>();
      (result.data as Array<{ name?: string | null; tax_number?: string | null; invoice_ref?: string | null }>).forEach((row) => {
        names.add(normalizePartyName(String(row.name ?? "")));
        const tax = String(row.tax_number ?? "").trim();
        if (tax && !taxNumbers.has(tax)) taxNumbers.set(tax, String(row.name ?? ""));
        const code = normalizeKey(String(row.invoice_ref ?? ""));
        if (code && !codes.has(code)) codes.set(code, String(row.name ?? ""));
      });
      return { names, taxNumbers, codes };
    },

    parse: (values, ctx) => {
      const warnings: string[] = [];
      // الاسم كما في الملف (الأرقام لا تتغير)، ويُقارن بالموجود بتوحيد القاعدة نفسه (المسافات وحالة الأحرف)
      const name = cleanText(values.name);
      if (name.length < 2) return { error: t("الاسم مطلوب (حرفان على الأقل)") };
      if (name.length > 200) return { error: t("الاسم أطول من 200 حرف") };
      const normalized = normalizePartyName(name);
      if (ctx.names.has(normalized)) return { error: t(party("يوجد عميل بالاسم نفسه في النظام", "يوجد مورد بالاسم نفسه في النظام")) };

      const contact = pickContact(values);
      const country = countryText(contact.address.country);
      const foreignCountry = Boolean(country) && country !== SAUDI;

      // التسجيل الضريبي
      const vatRaw = cleanCell(values.vat).replace(/\s/g, "");
      const vatValid = SAUDI_VAT_NUMBER_PATTERN.test(vatRaw);
      let mode: TaxMode;
      if (isVendor && cleanCell(values.taxMode)) {
        const picked = pickOption(values.taxMode, TAX_MODES);
        if (!picked) return { error: `${t("حالة التسجيل الضريبي غير معروفة")}: ${cleanCell(values.taxMode)} — ${t("مسجل / غير مسجل / غير مقيم")}` };
        mode = picked;
      } else {
        mode = vatValid ? "registered_sa" : "not_registered";
      }
      if (mode === "registered_sa" && !vatValid) {
        return { error: vatRaw ? `${t("الرقم الضريبي غير صحيح؛ 15 رقمًا يبدأ وينتهي بالرقم 3")}: ${vatRaw}` : t("المسجل ضريبيًا يحتاج رقمًا ضريبيًا") };
      }
      if (mode === "not_registered" && vatRaw) {
        if (!isVendor || !cleanCell(values.taxMode)) {
          return {
            error: isVendor
              ? `${t("الرقم الضريبي غير صحيح؛ 15 رقمًا يبدأ وينتهي بالرقم 3 (وللمورد غير المقيم اختر «غير مقيم»)")}: ${vatRaw}`
              : `${t("الرقم الضريبي غير صحيح؛ 15 رقمًا يبدأ وينتهي بالرقم 3")}: ${vatRaw}`,
          };
        }
        warnings.push(t("غير مسجل: الرقم الضريبي لا يُحفظ"));
      }
      if (mode === "non_resident") {
        if (!country) return { error: t("المورد غير المقيم يحتاج دولته (غير السعودية)") };
        if (!foreignCountry) return { error: t("المورد غير المقيم منشأته خارج المملكة؛ دولته لا تكون السعودية") };
        if (vatRaw.length > 50) return { error: t("رقم المورد الضريبي في بلده أطول من 50 حرفًا") };
      }
      const taxNumber = mode === "registered_sa" || mode === "non_resident" ? vatRaw : "";
      if (taxNumber && mode === "registered_sa" && ctx.taxNumbers.has(taxNumber)) {
        warnings.push(`${t("الرقم الضريبي مسجل أيضًا لـ")} ${ctx.taxNumbers.get(taxNumber)}`);
      }

      // النوع
      let type = isVendor ? (mode === "non_resident" ? "مورد دولي" : "مورد محلي") : vatValid ? "شركة" : "فرد";
      const typeText = cleanCell(values.type);
      if (typeText && !(isVendor && genericTypes.has(normalizeKey(typeText)))) {
        const picked = pickOption(typeText, typeOptions);
        if (!picked) return { error: `${t("النوع غير معروف")}: ${typeText} — ${types.map((item) => t(item)).join(" / ")}` };
        type = picked;
      }

      // السجل التجاري والهوية
      const cr = cleanCell(values.cr).replace(/\s/g, "");
      if (cr && !/^\d{10,15}$/.test(cr)) return { error: `${t("السجل التجاري يجب أن يتكون من 10 إلى 15 رقمًا")}: ${cr}` };
      let nationalId = cleanCell(values.nationalId).replace(/\s/g, "");
      if (nationalId && !/^\d{10}$/.test(nationalId)) {
        warnings.push(`${t("رقم الهوية غير صحيح (10 أرقام) فلم يُحفظ")}: ${nationalId}`);
        nationalId = "";
      }

      // التواصل
      let phone = normalizePhone(contact.phone);
      if (phone && !/^\+?\d{7,15}$/.test(phone)) {
        warnings.push(`${t("رقم الجوال غير صحيح فلم يُحفظ")}: ${contact.phone}`);
        phone = "";
      }
      let email = cleanCell(contact.email).toLowerCase();
      if (email && !EMAIL_PATTERN.test(email)) {
        warnings.push(`${t("البريد الإلكتروني غير صحيح فلم يُحفظ")}: ${contact.email}`);
        email = "";
      }

      // العنوان الوطني: رقم المبنى من عموده المستقل إن وُجد، وإلا من «العنوان»
      const split = splitAddressLine(contact.address.address);
      const buildingCell = cleanCell(contact.address.building).replace(/\s/g, "");
      let building = split.building;
      if (buildingCell) {
        if (/^\d{4}$/.test(buildingCell)) building = buildingCell;
        else warnings.push(`${t("رقم المبنى 4 أرقام فلم يُحفظ")}: ${buildingCell}`);
      }
      const line = { building, street: split.street };
      let postal = cleanCell(contact.address.postal).replace(/\s/g, "");
      if (postal && !/^\d{5}$/.test(postal)) {
        warnings.push(`${t("الرمز البريدي 5 أرقام فلم يُحفظ")}: ${postal}`);
        postal = "";
      }
      const district = cleanText(contact.address.district);
      const city = cleanText(contact.address.city);
      if (contact.usedSecond) warnings.push(t("العنوان من جهة الاتصال الثانية (عنوان الأولى فارغ)"));
      const addressComplete = Boolean(line.building && line.street && district && city && postal);
      if (!isVendor && mode === "registered_sa" && !addressComplete) {
        const missing = [
          !line.building && t("رقم المبنى"),
          !line.street && t("الشارع"),
          !district && t("الحي"),
          !city && t("المدينة"),
          !postal && t("الرمز البريدي"),
        ].filter(Boolean);
        warnings.push(`${t("العنوان الوطني ناقص؛ أكمله من بطاقة العميل قبل إصدار فاتورة ضريبية له")}: ${missing.join(" / ")}`);
      }
      if (isVendor && foreignCountry && mode !== "non_resident") {
        warnings.push(t("دولة المورد خارج المملكة؛ إن كان غير مقيم اختر «غير مقيم» في حالة التسجيل الضريبي"));
      }

      const code = cleanText(values.code);
      if (code.length > 60) return { error: t("الكود أطول من 60 حرفًا") };
      const codeOwner = code ? ctx.codes.get(normalizeKey(code)) : undefined;
      if (codeOwner) warnings.push(`${t("الكود مسجل أيضًا لـ")} ${codeOwner}`);

      return {
        key: `name:${normalized}`,
        warning: warnings.join(" — ") || undefined,
        // فرعان أو جهتان برقم ضريبي واحد (أو كود واحد) في الملف: يُستوردان بتنبيه
        similar: [
          ...(taxNumber ? [{ key: `vat:${taxNumber}`, message: t("الرقم الضريبي مكرر في الملف مع الصف") }] : []),
          ...(code ? [{ key: `code:${normalizeKey(code)}`, message: t("الكود مكرر في الملف مع الصف") }] : []),
        ],
        value: {
          id: crypto.randomUUID(),
          name,
          type,
          email,
          phone,
          // الأرصدة الافتتاحية للأطراف تُسجَّل بقيد محاسبي، لا من الاستيراد (كما في شاشة العملاء والموردين)
          opening_balance: "0",
          credit_limit: "0",
          status: "نشط",
          country: country || (mode === "registered_sa" ? SAUDI : ""),
          tax_registration_mode: mode,
          tax_number: taxNumber,
          commercial_registration: cr,
          city,
          street: line.street,
          building_number: line.building,
          district,
          postal_code: postal,
          invoice_ref: code,
          currency: "SAR",
          payment_terms: "",
          business_type: nationalId ? "فرد" : "",
          license_number: nationalId,
        },
      };
    },

    save: async (row) => {
      const { error } = await supabase.from(table).insert([row]);
      // إعادة الصف بعد انقطاع والسجل نفسه (بمعرّفه) محفوظ من الدفعة: نجاح
      if (alreadySaved(error)) return null;
      return error ? saveErrorText(error.message, isVendor, t) : null;
    },
    saveBatch: async (rows) => {
      const { error } = await supabase.from(table).insert(rows);
      return error ? saveErrorText(error.message, isVendor, t) : null;
    },
  };
}

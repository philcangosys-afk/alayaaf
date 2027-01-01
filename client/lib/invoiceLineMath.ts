// حساب بنود فاتورة المبيعات في الواجهة (مثل الأستاذ):
// - إدخال الكسور (الهللات) في الكمية والسعر والخصم بأرقام إنجليزية.
// - كتابة إجمالي البند قبل الضريبة فيُوزَّع على الكمية (تحديث السعر) أو يُحسب منه عدد الوحدات (تحديث الكمية).
// - مجاميع الفاتورة كما يرحّلها قيد الفاتورة: المجموع الفرعي = مجموع مبالغ البنود مقرّبة إلى هللة،
//   والضريبة مقرّبة من مجموعها، والإجمالي مجموعهما. لا يمس مسار الهيئة ولا دوال القاعدة.

export const PRICE_DECIMALS = 6;
export const QUANTITY_DECIMALS = 6;
export const MONEY_DECIMALS = 2;

// أقصى فرق مسموح بين المحفوظ والمجموع الدقيق للبنود (تحقق الفاتورة ودالة الهيئة يسمحان بهللة)
const TOLERANCE = 0.009;

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

/** الأرقام العربية والفاصلة العشرية العربية إلى أرقام إنجليزية ونقطة */
export const normalizeDecimalText = (text: string) =>
  String(text ?? "")
    .replace(/[٠-٩۰-۹]/g, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .replace(/[٫,،]/g, ".")
    .replace(/\s+/g, "");

/** نص رقم موجب أثناء الكتابة: أرقام ونقطة واحدة وحتى maxDecimals بعدها (يقبل "12." أثناء الكتابة) */
export const isDecimalDraft = (text: string, maxDecimals: number) =>
  maxDecimals > 0
    ? new RegExp(`^\\d*(\\.\\d{0,${maxDecimals}})?$`).test(text)
    : /^\d*$/.test(text);

export const parseDecimalDraft = (text: string) => {
  if (!text || text === ".") return 0;
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
};

/** تقريب بنصف بعيد عن الصفر مثل round في PostgreSQL، بعد إزالة أثر كسور الحاسب */
export const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  const scaled = Number((Math.abs(value) * factor).toFixed(6));
  return (Math.sign(value) * Math.round(scaled)) / factor;
};

export const roundMoney = (value: number) => roundTo(value, MONEY_DECIMALS);

/** عرض الرقم بلا أصفار زائدة وبلا صيغة أسية (10 و33.333334 و0.5) */
export const formatDecimal = (value: number, maxDecimals: number) => {
  if (!Number.isFinite(value)) return "0";
  const fixed = roundTo(value, maxDecimals).toFixed(maxDecimals);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
};

type LineLike = {
  quantity: number;
  unitPrice: number;
  discount: number;
  taxPercent: number;
};

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** مبلغ البند قبل الضريبة بكسوره كما تحسبه القاعدة ودالة الهيئة */
export const exactLineNet = (line: LineLike) =>
  num(line.quantity) * num(line.unitPrice) - num(line.discount);

/** مبلغ البند قبل الضريبة مقرّبًا إلى هللة، كما يرحّله قيد الفاتورة */
export const lineNet = (line: LineLike) => roundMoney(exactLineNet(line));

/**
 * قسمة مبلغ على عدد: بخانتين إن كانت القسمة بالهللة تامة (40 ÷ 4 = 10)،
 * وإلا بست خانات مقرّبة لأعلى حتى لا ينقص الإجمالي (100 ÷ 3 = 33.333334)، كما في الأستاذ.
 */
const divideForTotal = (amount: number, divisor: number) => {
  const exact = amount / divisor;
  const cents = exact * 100;
  if (Math.abs(cents - Math.round(cents)) < 1e-7) return roundTo(exact, 2);
  return Math.ceil(Number((exact * 1e6).toFixed(4)) - 1e-7) / 1e6;
};

/** سعر الوحدة الذي يجعل إجمالي البند قبل الضريبة = total (يحسب الخصم الحالي) */
export const priceForLineTotal = (total: number, line: LineLike) => {
  const quantity = num(line.quantity);
  const target = roundMoney(num(total)) + num(line.discount);
  if (!(quantity > 0) || !(target > 0)) return null;
  return divideForTotal(target, quantity);
};

/** الكمية التي تجعل إجمالي البند قبل الضريبة = total بالسعر الحالي */
export const quantityForLineTotal = (total: number, line: LineLike) => {
  const price = num(line.unitPrice);
  const target = roundMoney(num(total)) + num(line.discount);
  if (!(price > 0) || !(target > 0)) return null;
  return divideForTotal(target, price);
};

export type InvoiceTotals = {
  /** مجموع مبالغ البنود مقرّبة إلى هللة (كما يرحّلها القيد) */
  subtotal: number;
  discount: number;
  /** الضريبة مقرّبة إلى هللة من مجموعها الدقيق */
  tax: number;
  total: number;
  exactSubtotal: number;
  exactTax: number;
  exactTotal: number;
  /** المجاميع المقرّبة تبتعد هللة أو أكثر عن المجموع الدقيق: تحقق الفاتورة ودالة الهيئة سيرفضانها */
  mismatch: boolean;
};

export const invoiceTotals = (lines: LineLike[]): InvoiceTotals => {
  let subtotal = 0;
  let discount = 0;
  let exactSubtotal = 0;
  let exactTax = 0;
  for (const line of lines) {
    const exact = exactLineNet(line);
    exactSubtotal += exact;
    exactTax += (exact * num(line.taxPercent)) / 100;
    subtotal += lineNet(line);
    discount += num(line.discount);
  }
  subtotal = roundMoney(subtotal);
  const tax = roundMoney(exactTax);
  const total = roundMoney(subtotal + tax);
  const exactTotal = exactSubtotal + exactTax;
  return {
    subtotal,
    discount: roundMoney(discount),
    tax,
    total,
    exactSubtotal,
    exactTax,
    exactTotal,
    mismatch:
      Math.abs(subtotal - exactSubtotal) > TOLERANCE ||
      Math.abs(tax - exactTax) > TOLERANCE ||
      Math.abs(total - exactTotal) > TOLERANCE,
  };
};

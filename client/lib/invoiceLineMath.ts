// حساب بنود فاتورة المبيعات في الواجهة (مثل الأستاذ):
// - إدخال الكسور (الهللات) في الكمية والسعر والخصم بأرقام إنجليزية.
// - كتابة إجمالي البند قبل الضريبة فيُوزَّع على الكمية (تحديث السعر) أو يُحسب منه عدد الوحدات (تحديث الكمية).
// - مجاميع الفاتورة كما يرحّلها قيد الفاتورة: المجموع الفرعي = مجموع مبالغ البنود مقرّبة إلى هللة،
//   والضريبة مقرّبة من مجموعها، والإجمالي مجموعهما. لا يمس مسار الهيئة ولا دوال القاعدة.

// سعر الوحدة بعشر خانات بعد الفاصلة (الهللات وكسورها كما يكتبها المستخدم: 63.000008). السعر المحسوب من الإجمالي بست خانات
export const PRICE_DECIMALS = 10;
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

/**
 * عرض الرقم بلا أصفار زائدة وبلا صيغة أسية (10 و33.333334 و0.5)، وبخانات لا تقل عن minDecimals (10.00 للسعر).
 * أكثر من ست خانات: toFixed مباشرة (الضرب في 10^10 يتجاوز دقة أرقام الحاسب)
 */
export const formatDecimal = (value: number, maxDecimals: number, minDecimals = 0) => {
  if (!Number.isFinite(value)) return minDecimals > 0 ? (0).toFixed(minDecimals) : "0";
  const fixed = maxDecimals > 6 ? value.toFixed(maxDecimals) : roundTo(value, maxDecimals).toFixed(maxDecimals);
  if (!fixed.includes(".")) return minDecimals > 0 ? `${fixed}.${"0".repeat(minDecimals)}` : fixed;
  const [whole, fraction] = fixed.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  const digits = trimmed.length >= minDecimals ? trimmed : trimmed.padEnd(minDecimals, "0");
  return digits ? `${whole}.${digits}` : whole;
};

/** نص رقم كما كتبه المستخدم عند الخروج من الخانة: بلا نقطة معلّقة، ومكمّل إلى minDecimals (63.5 ← 63.50)، ولا تُحذف خاناته */
export const finishDecimalDraft = (text: string, minDecimals = 0) => {
  let value = text.endsWith(".") ? text.slice(0, -1) : text;
  if (!value) return value;
  if (value.startsWith(".")) value = `0${value}`;
  const [rawWhole, fraction] = value.split(".");
  const whole = rawWhole.replace(/^0+(?=\d)/, "");
  if (minDecimals <= 0) return fraction === undefined ? whole : `${whole}.${fraction}`;
  return `${whole}.${(fraction ?? "").padEnd(minDecimals, "0")}`;
};

/** المبلغ شامل الضريبة لمبلغ قبلها (الضريبة مقرّبة إلى هللة) */
export const inclusiveOf = (net: number, taxPercent: number) => {
  const cents = Math.round(Number((net * 100).toFixed(6)));
  return (cents + Math.round((cents * taxPercent) / 100)) / 100;
};

/**
 * المبلغ قبل الضريبة (بالهللة) الذي يعطي المبلغ شامل الضريبة المكتوب: 115 ← 100.
 * إن لم يوجد مبلغ يطابقه تمامًا فالأقرب إليه (exact = false).
 */
export const netForInclusive = (inclusive: number, taxPercent: number): { net: number; exact: boolean } => {
  const target = Math.round(Number((inclusive * 100).toFixed(6)));
  if (!(target > 0)) return { net: 0, exact: target === 0 };
  const guess = Math.round(target / (1 + taxPercent / 100));
  let best = { cents: guess, diff: Number.POSITIVE_INFINITY };
  for (let delta = -3; delta <= 3; delta += 1) {
    const cents = guess + delta;
    if (cents < 0) continue;
    const diff = Math.abs(cents + Math.round((cents * taxPercent) / 100) - target);
    if (diff < best.diff || (diff === best.diff && Math.abs(delta) < Math.abs(best.cents - guess))) best = { cents, diff };
  }
  return { net: best.cents / 100, exact: best.diff === 0 };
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

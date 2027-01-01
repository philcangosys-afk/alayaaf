import { useEffect, useState, type InputHTMLAttributes } from "react";
import {
  formatDecimal,
  isDecimalDraft,
  normalizeDecimalText,
  parseDecimalDraft,
} from "@/lib/invoiceLineMath";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onValueChange: (value: number) => void;
  /** أقصى عدد خانات بعد الفاصلة */
  maxDecimals: number;
  /** يعرض الصفر خانة فارغة (للسعر والخصم) */
  emptyWhenZero?: boolean;
};

/**
 * خانة رقم موجب بكسور (مثل 12.50): نصية لا type="number"، لأن خانة الأرقام في المتصفح
 * تُفرغ قيمتها عند كتابة "12." فتعود صفرًا ولا تُكتب الهللات. الأرقام العربية تُحوَّل إلى إنجليزية.
 */
export default function DecimalInput({
  value,
  onValueChange,
  maxDecimals,
  emptyWhenZero = false,
  onBlur,
  onFocus,
  ...rest
}: Props) {
  const display = (next: number) => (emptyWhenZero && !next ? "" : formatDecimal(next, maxDecimals));
  const [draft, setDraft] = useState(() => display(value));

  // قيمة جاءت من خارج الخانة (تحديث السعر من الإجمالي، أو اختيار صنف): تُعرض كما هي
  useEffect(() => {
    if (Math.abs(parseDecimalDraft(draft) - value) > 1e-9) setDraft(display(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={draft}
      onChange={(event) => {
        const text = normalizeDecimalText(event.target.value);
        if (!isDecimalDraft(text, maxDecimals)) return;
        setDraft(text);
        onValueChange(parseDecimalDraft(text));
      }}
      onFocus={(event) => {
        event.currentTarget.select();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setDraft(display(parseDecimalDraft(draft)));
        onBlur?.(event);
      }}
    />
  );
}

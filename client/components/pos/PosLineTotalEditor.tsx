import { useState } from "react";
import { Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import DecimalInput from "@/components/sales/DecimalInput";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { MONEY_DECIMALS, inclusiveOf, netForInclusive } from "@/lib/invoiceLineMath";
import { computeCart, fromCents, lineTotalOptions, type CartLine } from "@/lib/pos";
import { num, useMoney } from "@/components/pos/PosUi";

type Props = {
  line: CartLine;
  /** صلاحية تغيير السعر (تحديث السعر يغيّره) */
  canPrice: boolean;
  disabled?: boolean;
  onOpen?: () => void;
  onApply: (changes: Partial<Pick<CartLine, "unitPrice" | "quantity">>) => void;
};

/** ضريبة القيمة المضافة في نقاط البيع */
const VAT_PERCENT = 15;

/**
 * POS-02: تعديل إجمالي البند في شاشة البيع (مثل الأستاذ وفاتورة المبيعات): يُكتب إجمالي البند بعد خصمه قبل الضريبة أو شاملها،
 * فيُوزَّع على الكمية (تحديث السعر بست خانات) أو يُحسب منه عدد الوحدات بالسعر الحالي (تحديث الكمية بثلاث خانات).
 */
export default function PosLineTotalEditor({ line, canPrice, disabled = false, onOpen, onApply }: Props) {
  const { t } = useI18n();
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [inclusive, setInclusive] = useState(0);
  // آخر مبلغ كتبه المستخدم: قبل الضريبة أو شاملها (الآخر يُحسب منه)
  const [typed, setTyped] = useState<"net" | "inclusive">("net");
  const [mode, setMode] = useState<"price" | "quantity">("price");

  // مبلغ البند الحالي بعد خصمه (قبل خصم الفاتورة والضريبة)
  const currentCents = (() => {
    const result = computeCart([line], 0).lines[0];
    return result && !result.error ? result.netCents : 0;
  })();
  const targetCents = Math.round(amount * 100);
  const options = lineTotalOptions(line, targetCents);
  const price = canPrice ? options.price : null;
  const quantity = options.quantity;
  const effectiveMode = mode === "price" && !price ? (quantity ? "quantity" : "price") : mode === "quantity" && !quantity ? "price" : mode;
  const chosen = effectiveMode === "price" ? price : quantity;

  const apply = () => {
    if (!chosen) return;
    onApply(effectiveMode === "price" ? { unitPrice: chosen.value } : { quantity: chosen.value });
    setOpen(false);
  };

  const differs = (option: { resultCents: number } | null) =>
    option && option.resultCents !== targetCents ? ` — ${t("الإجمالي")} ${money(fromCents(option.resultCents))}` : "";
  // المبلغ شامل الضريبة الذي كُتب ولا يطابقه مبلغ بالهللة تمامًا: يُعرض الأقرب
  const inclusiveResult = inclusiveOf(amount, VAT_PERCENT);
  const inclusiveOff = typed === "inclusive" && Math.abs(inclusiveResult - inclusive) > 0.001;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setAmount(fromCents(currentCents));
          setInclusive(inclusiveOf(fromCents(currentCents), VAT_PERCENT));
          setTyped("net");
          setMode(canPrice ? "price" : "quantity");
          onOpen?.();
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          onClick={(event) => event.stopPropagation()}
          title={t("تعديل إجمالي البند")}
          aria-label={t("تعديل إجمالي البند")}
          data-testid="pos-line-total-edit"
          className="rounded p-1 text-[#0f6b63] hover:bg-[#e6f2f0] disabled:opacity-40"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3" data-testid="pos-line-total-popover" onClick={(event) => event.stopPropagation()}>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <label className="block space-y-1 text-xs font-medium text-slate-600">
            <span>{t("إجمالي البند قبل الضريبة")}</span>
            <DecimalInput
              autoFocus
              value={amount}
              onValueChange={(value) => {
                setTyped("net");
                setAmount(value);
                setInclusive(inclusiveOf(value, VAT_PERCENT));
              }}
              maxDecimals={MONEY_DECIMALS}
              minDecimals={2}
              dir="ltr"
              data-testid="pos-line-total-input"
              className={cn("h-10 w-full rounded-lg border border-slate-300 px-3 text-center text-base font-bold text-slate-900 focus:border-[#0f6b63] focus:outline-none focus:ring-2 focus:ring-[#0f6b63]/15", num)}
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-slate-600">
            <span>{t("إجمالي البند شامل الضريبة")}</span>
            <DecimalInput
              value={inclusive}
              onValueChange={(value) => {
                setTyped("inclusive");
                setInclusive(value);
                setAmount(netForInclusive(value, VAT_PERCENT).net);
              }}
              maxDecimals={MONEY_DECIMALS}
              minDecimals={2}
              dir="ltr"
              data-testid="pos-line-total-inclusive-input"
              className={cn("h-10 w-full rounded-lg border border-slate-300 px-3 text-center text-base font-bold text-slate-900 focus:border-[#0f6b63] focus:outline-none focus:ring-2 focus:ring-[#0f6b63]/15", num)}
            />
            {inclusiveOff && (
              <span className={cn("block text-[11px] font-normal text-amber-700", num)}>
                {t("أقرب مبلغ شامل للضريبة بالهللة")}: {money(inclusiveResult)}
              </span>
            )}
          </label>
          <div className="space-y-1.5 text-sm">
            <label className={cn("flex items-start gap-2", !price && "opacity-50")}>
              <input
                type="radio"
                name={`pos-line-total-mode-${line.key}`}
                className="mt-1"
                checked={effectiveMode === "price"}
                disabled={!price}
                onChange={() => setMode("price")}
                data-testid="pos-line-total-mode-price"
              />
              <span>
                {t("تحديث السعر")}
                {price ? <>{" "}<span className={num} dir="ltr">({price.value})</span></> : null}
                {price ? <span className={cn("text-xs text-amber-700", num)}>{differs(price)}</span> : null}
                {!canPrice && <span className="block text-[11px] text-slate-500">{t("لا تملك صلاحية تغيير السعر")}</span>}
              </span>
            </label>
            <label className={cn("flex items-start gap-2", !quantity && "opacity-50")}>
              <input
                type="radio"
                name={`pos-line-total-mode-${line.key}`}
                className="mt-1"
                checked={effectiveMode === "quantity"}
                disabled={!quantity}
                onChange={() => setMode("quantity")}
                data-testid="pos-line-total-mode-quantity"
              />
              <span>
                {t("تحديث الكمية")}
                {quantity ? <>{" "}<span className={num} dir="ltr">({quantity.value})</span></> : null}
                {quantity ? <span className={cn("text-xs text-amber-700", num)}>{differs(quantity)}</span> : null}
              </span>
            </label>
          </div>
          <button
            type="submit"
            disabled={!chosen}
            data-testid="pos-line-total-apply"
            className="h-10 w-full rounded-lg bg-[#0f6b63] text-sm font-bold text-white hover:bg-[#0b5751] disabled:opacity-40"
          >
            {t("تطبيق")}
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

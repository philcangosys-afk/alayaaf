import { useState } from "react";
import { Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import DecimalInput from "@/components/sales/DecimalInput";
import { useI18n } from "@/i18n";
import {
  MONEY_DECIMALS,
  formatDecimal,
  inclusiveOf,
  lineNet,
  netForInclusive,
  priceForLineTotal,
  quantityForLineTotal,
} from "@/lib/invoiceLineMath";

type Line = {
  quantity: number;
  unitPrice: number;
  discount: number;
  taxPercent: number;
};

type Props = {
  line: Line;
  onApply: (changes: { unitPrice?: number; quantity?: number }) => void;
  disabled?: boolean;
};

/**
 * إجمالي البند قبل الضريبة وشاملها مع زر تعديل (مثل الأستاذ): يُكتب الإجمالي قبل الضريبة أو شاملها،
 * فيُوزَّع على الكمية (تحديث السعر)، أو يُحسب منه عدد الوحدات بالسعر الحالي (تحديث الكمية).
 */
export default function LineTotalEditor({ line, onApply, disabled = false }: Props) {
  const { t, formatNumber } = useI18n();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [inclusive, setInclusive] = useState(0);
  // آخر مبلغ كتبه المستخدم: قبل الضريبة أو شاملها (الآخر يُحسب منه)
  const [typed, setTyped] = useState<"net" | "inclusive">("net");
  const [mode, setMode] = useState<"price" | "quantity">("price");

  const taxPercent = Number(line.taxPercent) || 0;
  const current = lineNet(line);
  const price = priceForLineTotal(amount, line);
  const quantity = quantityForLineTotal(amount, line);
  const canPrice = price !== null;
  const canQuantity = quantity !== null;
  const effectiveMode = mode === "quantity" && !canQuantity ? "price" : mode;
  const canApply = effectiveMode === "price" ? canPrice : canQuantity;
  const money = (value: number) =>
    formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // المبلغ شامل الضريبة الذي كُتب ولا يطابقه مبلغ بالهللة تمامًا: يُعرض الأقرب
  const inclusiveResult = inclusiveOf(amount, taxPercent);
  const inclusiveOff = typed === "inclusive" && Math.abs(inclusiveResult - inclusive) > 0.001;

  const apply = () => {
    if (!canApply) return;
    if (effectiveMode === "price" && price !== null) onApply({ unitPrice: price });
    if (effectiveMode === "quantity" && quantity !== null) onApply({ quantity });
    setOpen(false);
  };

  return (
    <div className="flex h-10 w-full items-center gap-1 rounded-xl border border-border/40 bg-muted/30 px-2 text-sm">
      <span className="flex min-w-0 flex-1 flex-col text-start leading-tight">
        <span className="tabular-nums" data-testid="line-total">
          {money(current)}
        </span>
        {taxPercent > 0 && (
          <span className="truncate text-[10px] text-muted-foreground tabular-nums" data-testid="line-total-inclusive">
            {t("شامل الضريبة")} {money(inclusiveOf(current, taxPercent))}
          </span>
        )}
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setAmount(current);
            setInclusive(inclusiveOf(current, taxPercent));
            setTyped("net");
            setMode("price");
          }
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            title={t("تعديل إجمالي البند")}
            aria-label={t("تعديل إجمالي البند")}
            data-testid="line-total-edit"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-primary hover:bg-primary/10 disabled:opacity-40"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 space-y-3 p-3" data-testid="line-total-popover">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              apply();
            }}
          >
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">
              <span>{t("إجمالي البند قبل الضريبة")}</span>
              <DecimalInput
                autoFocus
                value={amount}
                onValueChange={(value) => {
                  setTyped("net");
                  setAmount(value);
                  setInclusive(inclusiveOf(value, taxPercent));
                }}
                maxDecimals={MONEY_DECIMALS}
                minDecimals={2}
                data-testid="line-total-input"
                className="h-9 w-full rounded-lg border border-border/60 px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </label>
            {taxPercent > 0 && (
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>{t("إجمالي البند شامل الضريبة")}</span>
                <DecimalInput
                  value={inclusive}
                  onValueChange={(value) => {
                    setTyped("inclusive");
                    setInclusive(value);
                    setAmount(netForInclusive(value, taxPercent).net);
                  }}
                  maxDecimals={MONEY_DECIMALS}
                  minDecimals={2}
                  data-testid="line-total-inclusive-input"
                  className="h-9 w-full rounded-lg border border-border/60 px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                {inclusiveOff && (
                  <span className="block text-[11px] font-normal text-amber-700 tabular-nums">
                    {t("أقرب مبلغ شامل للضريبة بالهللة")}: {money(inclusiveResult)}
                  </span>
                )}
              </label>
            )}
            <div className="space-y-1.5 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="line-total-mode"
                  checked={effectiveMode === "price"}
                  onChange={() => setMode("price")}
                  data-testid="line-total-mode-price"
                />
                <span>
                  {t("تحديث السعر")}
                  {canPrice ? ` (${formatDecimal(price, 6, 2)})` : ""}
                </span>
              </label>
              <label className={`flex items-center gap-2 ${canQuantity ? "" : "opacity-50"}`}>
                <input
                  type="radio"
                  name="line-total-mode"
                  checked={effectiveMode === "quantity"}
                  disabled={!canQuantity}
                  onChange={() => setMode("quantity")}
                  data-testid="line-total-mode-quantity"
                />
                <span>
                  {t("تحديث الكمية")}
                  {canQuantity ? ` (${formatDecimal(quantity, 6)})` : ""}
                </span>
              </label>
            </div>
            <button
              type="submit"
              disabled={!canApply}
              data-testid="line-total-apply"
              className="h-9 w-full rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {t("تطبيق")}
            </button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

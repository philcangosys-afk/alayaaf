import { useState } from "react";
import { Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import DecimalInput from "@/components/sales/DecimalInput";
import { useI18n } from "@/i18n";
import {
  MONEY_DECIMALS,
  formatDecimal,
  lineNet,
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
 * إجمالي البند قبل الضريبة مع زر تعديل (مثل الأستاذ): يُكتب الإجمالي فيُوزَّع على الكمية
 * (تحديث السعر)، أو يُحسب منه عدد الوحدات بالسعر الحالي (تحديث الكمية).
 */
export default function LineTotalEditor({ line, onApply, disabled = false }: Props) {
  const { t, formatNumber } = useI18n();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [mode, setMode] = useState<"price" | "quantity">("price");

  const current = lineNet(line);
  const price = priceForLineTotal(amount, line);
  const quantity = quantityForLineTotal(amount, line);
  const canPrice = price !== null;
  const canQuantity = quantity !== null;
  const effectiveMode = mode === "quantity" && !canQuantity ? "price" : mode;
  const canApply = effectiveMode === "price" ? canPrice : canQuantity;
  const money = (value: number) =>
    formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const apply = () => {
    if (!canApply) return;
    if (effectiveMode === "price" && price !== null) onApply({ unitPrice: price });
    if (effectiveMode === "quantity" && quantity !== null) onApply({ quantity });
    setOpen(false);
  };

  return (
    <div className="flex h-10 w-full items-center gap-1 rounded-xl border border-border/40 bg-muted/30 px-2 text-sm">
      <span className="flex-1 text-start tabular-nums" data-testid="line-total">
        {money(current)}
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setAmount(current);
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
        <PopoverContent align="start" className="w-64 space-y-3 p-3" data-testid="line-total-popover">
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
                onValueChange={setAmount}
                maxDecimals={MONEY_DECIMALS}
                data-testid="line-total-input"
                className="h-9 w-full rounded-lg border border-border/60 px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </label>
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
                  {canPrice ? ` (${formatDecimal(price, 6)})` : ""}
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

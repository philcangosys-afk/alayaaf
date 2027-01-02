import { Fragment } from "react";
import { MoreVertical } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

/** بند في قائمة الإجراءات (⋮). hidden: لا يظهر لهذا المستند أو حالته */
export type RowAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  tone?: "default" | "danger" | "warning";
  hidden?: boolean;
  /** خط فاصل قبل البند */
  separated?: boolean;
};

/**
 * SL-01: زر ⋮ لعمود الإجراءات في جداول المبيعات. العمود آخر الجدول، فيقع في أقصى اليسار بالعربية
 * وأقصى اليمين بالإنجليزية، والقائمة تفتح نحو داخل الجدول.
 * label: النص مترجمًا من الصفحة (كل صفحة لها قاموسها).
 */
export default function RowActionsMenu({ actions, label }: { actions: RowAction[]; label: string }) {
  const { direction } = useI18n();
  const visible = actions.filter((action) => !action.hidden);
  if (visible.length === 0) return null;
  return (
    <DropdownMenu dir={direction} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 data-[state=open]:bg-slate-100"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="min-w-[13rem] rounded-xl p-1.5">
        {visible.map((action) => {
          const Icon = action.icon;
          return (
            <Fragment key={action.key}>
              {action.separated ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                onSelect={() => action.onSelect()}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium",
                  action.tone === "danger" && "text-red-600 focus:bg-red-50 focus:text-red-700",
                  action.tone === "warning" && "text-amber-700 focus:bg-amber-50 focus:text-amber-800",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="text-start">{action.label}</span>
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

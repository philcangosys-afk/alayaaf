/** AR-01: انتقل الاستيراد إلى partyOpening.ts (العملاء والموردون معًا)؛ يبقى هذا الملف للتوافق فقط */
import { partyOpeningImportSpec } from "@/lib/imports/partyOpening";
import type { Translate } from "@/lib/dataImport";

export type { OpeningImportRow } from "@/lib/imports/partyOpening";
export const customerOpeningImportSpec = (t: Translate, defaultEntryDate: string) => partyOpeningImportSpec("customer", t, defaultEntryDate);

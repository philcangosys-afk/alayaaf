import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Loader2, Search, X } from "lucide-react";
import { useI18n } from "@/i18n";
import { riyadhDateString } from "@/lib/utils";
import { supabase } from "@/lib/supabaseClient";
import {
  treasuryErrorText,
  type AssignableUser,
  type Branch,
  type ChartAccount,
  type Custody,
  type EmployeeOption,
  type Treasury,
  type TreasuryKind,
} from "@/lib/treasury";

/* ───────────────────────────── أدوات مشتركة ───────────────────────────── */

/** نافذة لا تُغلق بالنقر خارجها (حتى لا يضيع ما كُتب)، وتُغلق بزر الإغلاق أو «إلغاء» */
export function TreasuryModal({ title, subtitle, onClose, children, footer, size = "md" }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "md" | "lg" | "xl";
}) {
  const { direction, t } = useI18n();
  const width = size === "xl" ? "max-w-6xl" : size === "lg" ? "max-w-3xl" : "max-w-xl";
  return (
    <div dir={direction} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true">
      <section className={`flex max-h-[92vh] w-full ${width} flex-col overflow-hidden rounded-xl bg-white shadow-2xl`}>
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="text-start">
            <h2 className="text-base font-bold text-slate-800">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" title={t("إغلاق")} aria-label={t("إغلاق")}>
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">{footer}</footer> : null}
      </section>
    </div>
  );
}

export function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-start">
      <span className="block text-xs font-semibold text-slate-600">
        {label}
        {required ? <span className="text-red-600"> *</span> : null}
      </span>
      {children}
      {hint ? <span className="block text-[11px] leading-relaxed text-slate-400">{hint}</span> : null}
    </label>
  );
}

export const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-start outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-500";

function ErrorBox({ message }: { message: string }) {
  // الرسالة أعلى النافذة: تُمرَّر إليها إن كان المستخدم في أسفلها (مثل الرصيد الافتتاحي)
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (message) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [message]);
  if (!message) return null;
  return <div ref={ref} role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{message}</span></div>;
}

function FooterButtons({ busy, onCancel, onSave, saveLabel, danger }: { busy: boolean; onCancel: () => void; onSave: () => void; saveLabel: string; danger?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50">{t("إلغاء")}</button>
      <button type="button" onClick={onSave} disabled={busy} className={`inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-indigo-600 hover:bg-indigo-700"}`}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {saveLabel}
      </button>
    </>
  );
}

/** المبلغ: أرقام إنجليزية فقط (تُحوَّل العربية)، وخانتان عشريتان */
export const normalizeAmountInput = (value: string) => value
  .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
  .replace(/[٫,]/g, ".")
  .replace(/[^0-9.]/g, "")
  .replace(/(\..*)\./g, "$1");

/** الآيبان: حروف لاتينية كبيرة وأرقام إنجليزية بلا مسافات */
const normalizeIban = (value: string) => value
  .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, "")
  .slice(0, 24);

const isAmount = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0;

/** اختيار متعدد بمربعات: الفروع أو المستخدمون */
function MultiCheck({ options, selected, onChange, emptyHint, searchable }: {
  options: Array<{ id: string; label: string; detail?: string }>;
  selected: string[];
  onChange: (next: string[]) => void;
  emptyHint: string;
  searchable?: boolean;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const visible = options.filter((option) => !query.trim() || `${option.label} ${option.detail ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  return (
    <div className="rounded-lg border border-slate-300">
      {searchable ? (
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("بحث")} className="w-full bg-transparent py-1 text-xs outline-none" />
        </div>
      ) : null}
      <div className="max-h-36 overflow-y-auto p-2">
        {visible.length === 0 ? <p className="px-1 py-2 text-xs text-slate-400">{t("لا توجد نتائج")}</p> : visible.map((option) => (
          <label key={option.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-slate-50">
            <input type="checkbox" checked={selected.includes(option.id)} onChange={() => toggle(option.id)} className="h-3.5 w-3.5 accent-indigo-600" />
            <span className="font-medium text-slate-700">{option.label}</span>
            {option.detail ? <span className="text-slate-400">{option.detail}</span> : null}
          </label>
        ))}
      </div>
      <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
        {selected.length ? `${t("المختار")}: ${selected.length}` : emptyHint}
      </p>
    </div>
  );
}

/* ───────────────────────────── خزينة نقدية أو حساب بنكي ───────────────────────────── */

/** الحساب المقابل للرصيد الافتتاحي: حقوق الملكية، أو أصل متداول برصيده المرحّل (TR-02) */
type OpeningCounterAccount = { code: string; nameAr: string; nameEn: string; kind: "equity" | "current"; balance: number };

export function TreasuryFormDialog({ kind, treasury, accounts, linkedCodes, branches, users, onClose, onSaved }: {
  kind: TreasuryKind;
  treasury: Treasury | null;
  accounts: ChartAccount[];
  linkedCodes: Set<string>;
  branches: Branch[];
  users: AssignableUser[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t, locale, formatNumber } = useI18n();
  const editing = Boolean(treasury);
  const [name, setName] = useState(treasury?.name ?? "");
  const [nameEn, setNameEn] = useState(treasury?.nameEn ?? "");
  const [accountMode, setAccountMode] = useState<"new" | "existing">("new");
  const [accountCode, setAccountCode] = useState("");
  const [bankName, setBankName] = useState(treasury?.bankName ?? "");
  const [iban, setIban] = useState(treasury?.iban ?? "");
  const [accountNumber, setAccountNumber] = useState(treasury?.accountNumber ?? "");
  const [branchIds, setBranchIds] = useState<string[]>(treasury?.branchIds ?? []);
  const [userIds, setUserIds] = useState<string[]>(treasury?.userIds ?? []);
  const [notes, setNotes] = useState(treasury?.notes ?? "");
  const [openingAmount, setOpeningAmount] = useState("");
  const [openingDate, setOpeningDate] = useState(riyadhDateString());
  const [equityCode, setEquityCode] = useState("");
  const [busy, setBusy] = useState(false);
  // يمنع الإرسال المكرر بالنقر السريع قبل أن يتعطل الزر
  const inFlight = useRef(false);
  const [error, setError] = useState("");

  const accountLabel = (account: ChartAccount) => `${account.code} — ${locale === "en" && account.nameEn ? account.nameEn : account.nameAr}`;
  const parentCodes = useMemo(() => new Set(accounts.map((account) => account.parentCode).filter(Boolean)), [accounts]);
  const byCode = useMemo(() => new Map(accounts.map((account) => [account.code, account])), [accounts]);
  const isUnder = (code: string, root: string) => {
    let current = byCode.get(code)?.parentCode ?? "";
    for (let depth = 0; current && depth < 20; depth += 1) {
      if (current === root) return true;
      current = byCode.get(current)?.parentCode ?? "";
    }
    return false;
  };
  // حسابات فرعية تحت «النقد وما يعادله» غير مربوطة (عدا 1112 شيكات تحت التحصيل)
  const existingOptions = accounts.filter((account) => account.code.startsWith("111") && account.code !== "1112" && !parentCodes.has(account.code) && !linkedCodes.has(account.code) && isUnder(account.code, "111"));
  // الحساب المقابل للرصيد الافتتاحي (TR-02): حقوق الملكية، والأصول المتداولة التي فيها رصيد (يُنقل منها).
  // من الخادم بقواعده نفسها؛ وقبل تطبيق TR-02 حقوق الملكية فقط كما كانت
  const [counterAccounts, setCounterAccounts] = useState<OpeningCounterAccount[] | null>(null);
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    void supabase.rpc("treasury_opening_counter_accounts").then(({ data, error: loadError }) => {
      if (cancelled) return;
      setCounterAccounts(loadError || !Array.isArray(data) ? null : (data as Record<string, unknown>[]).map((row) => ({
        code: String(row.code ?? ""), nameAr: String(row.nameAr ?? ""), nameEn: String(row.nameEn ?? ""),
        kind: row.kind === "current" ? "current" : "equity", balance: Number(row.balance ?? 0),
      })));
    });
    return () => { cancelled = true; };
  }, [editing]);
  const equityOptions: OpeningCounterAccount[] = counterAccounts
    ? counterAccounts.filter((account) => account.kind === "equity")
    : accounts.filter((account) => account.code.startsWith("3") && !parentCodes.has(account.code))
        .map((account) => ({ code: account.code, nameAr: account.nameAr, nameEn: account.nameEn, kind: "equity" as const, balance: 0 }));
  const currentOptions = (counterAccounts ?? []).filter((account) => account.kind === "current" && !(accountMode === "existing" && account.code === accountCode));
  const defaultEquity = equityOptions.find((account) => account.code === "321")?.code ?? equityOptions[0]?.code ?? "";
  const counterCode = equityCode && (equityOptions.some((a) => a.code === equityCode) || currentOptions.some((a) => a.code === equityCode)) ? equityCode : defaultEquity;
  const counterCurrent = currentOptions.find((account) => account.code === counterCode) ?? null;
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const counterLabel = (account: OpeningCounterAccount) => `${account.code} — ${locale === "en" && account.nameEn ? account.nameEn : account.nameAr}`;
  const branchLabel = (branch: Branch) => (locale === "en" && branch.nameEn ? branch.nameEn : branch.name);

  const save = async () => {
    setError("");
    const cleanIban = iban.replace(/\s/g, "").toUpperCase();
    if (!name.trim()) { setError(t("اكتب الاسم")); return; }
    if (kind === "bank" && cleanIban && !/^SA\d{22}$/.test(cleanIban)) { setError(t("الآيبان غير صحيح: يبدأ بـ SA ويليه 22 رقمًا")); return; }
    if (!editing && accountMode === "existing" && !accountCode) { setError(t("اختر الحساب")); return; }
    const opening = openingAmount.trim();
    if (!editing && opening && !isAmount(opening)) { setError(t("مبلغ الرصيد الافتتاحي غير صحيح")); return; }
    if (!editing && opening && !openingDate) { setError(t("اختر تاريخ الرصيد الافتتاحي")); return; }
    if (!editing && opening && !counterCode) { setError(t("اختر الحساب المقابل للرصيد الافتتاحي")); return; }
    if (!editing && opening && counterCurrent && Number(opening) > counterCurrent.balance) {
      setError(`${t("المبلغ أكبر من رصيد الحساب المقابل")}: ${money(counterCurrent.balance)}`); return;
    }
    const payload: Record<string, unknown> = {
      id: treasury?.id ?? null,
      kind,
      name: name.trim(),
      nameEn: nameEn.trim(),
      bankName: kind === "bank" ? bankName.trim() : "",
      iban: kind === "bank" ? cleanIban : "",
      accountNumber: kind === "bank" ? accountNumber.trim() : "",
      notes: notes.trim(),
      branchIds,
      userIds,
    };
    if (!editing) {
      payload.accountMode = accountMode;
      payload.accountCode = accountMode === "existing" ? accountCode : "";
      if (opening) {
        payload.openingAmount = opening;
        payload.openingDate = openingDate;
        payload.openingEquityCode = counterCode;
      }
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const { error: saveError } = await supabase.rpc("save_treasury", { p_treasury: payload });
    inFlight.current = false;
    setBusy(false);
    if (saveError) { setError(t(treasuryErrorText(saveError.message))); return; }
    onSaved(editing ? t("تم حفظ التعديل") : kind === "cash" ? t("تمت إضافة الخزينة وحسابها في شجرة الحسابات") : t("تمت إضافة الحساب البنكي وحسابه في شجرة الحسابات"));
  };

  const title = editing
    ? (kind === "cash" ? t("تعديل خزينة نقدية") : t("تعديل حساب بنكي"))
    : (kind === "cash" ? t("إضافة خزينة نقدية") : t("إضافة حساب بنكي"));

  return (
    <TreasuryModal title={title} subtitle={editing ? `${t("الحساب")}: ${treasury?.accountCode}` : t("يُنشأ له حساب فرعي تحت «النقد وما يعادله» في شجرة الحسابات")} onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("حفظ")} />}>
      <ErrorBox message={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("الاسم")} required><input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className={inputClass} placeholder={kind === "cash" ? t("مثال: خزينة فرع مكة") : t("مثال: مصرف الراجحي — الحساب الجاري")} /></Field>
        <Field label={t("الاسم بالإنجليزية")} hint={t("اختياري؛ يظهر في الواجهة الإنجليزية")}><input value={nameEn} onChange={(event) => setNameEn(event.target.value)} maxLength={120} dir="ltr" className={inputClass} /></Field>

        {editing ? null : (
          <div className="md:col-span-2">
          <Field label={t("الحساب المحاسبي")} hint={accountMode === "new" ? t("يُنشأ حساب فرعي جديد بالاسم نفسه برمز تلقائي") : t("حساب فرعي موجود تحت «النقد وما يعادله» وغير مربوط بخزينة")}>
            <select value={accountMode === "new" ? "__new__" : accountCode} onChange={(event) => {
              if (event.target.value === "__new__") { setAccountMode("new"); setAccountCode(""); } else { setAccountMode("existing"); setAccountCode(event.target.value); }
            }} className={inputClass}>
              <option value="__new__">{t("حساب جديد")}</option>
              {existingOptions.map((account) => <option key={account.code} value={account.code}>{accountLabel(account)}</option>)}
            </select>
          </Field>
          </div>
        )}

        {kind === "bank" ? (
          <div className="grid gap-4 md:col-span-2 md:grid-cols-3">
            <Field label={t("اسم البنك")}><input value={bankName} onChange={(event) => setBankName(event.target.value)} maxLength={120} className={inputClass} /></Field>
            <Field label={t("الآيبان")} hint={t("SA ثم 22 رقمًا؛ اختياري")}><input value={iban} onChange={(event) => setIban(normalizeIban(event.target.value))} dir="ltr" className={`${inputClass} font-mono`} placeholder="SA0000000000000000000000" /></Field>
            <Field label={t("رقم الحساب")}><input value={accountNumber} onChange={(event) => setAccountNumber(normalizeAmountInput(event.target.value).replace(/\./g, ""))} maxLength={40} dir="ltr" className={`${inputClass} font-mono`} /></Field>
          </div>
        ) : null}

        <Field label={t("الفروع")} hint={t("الخزينة تظهر في السداد والتحصيل لمستخدمي هذه الفروع")}>
          <MultiCheck options={branches.map((branch) => ({ id: branch.id, label: branchLabel(branch) }))} selected={branchIds} onChange={setBranchIds} emptyHint={t("بدون اختيار: متاحة لكل الفروع")} />
        </Field>
        <Field label={t("المستخدمون")} hint={t("ولهؤلاء المستخدمين أيًّا كان فرعهم")}>
          <MultiCheck searchable options={users.map((user) => ({ id: user.authUserId, label: user.name, detail: user.empId }))} selected={userIds} onChange={setUserIds} emptyHint={t("بدون اختيار: متاحة لكل من له الصلاحية")} />
        </Field>

        <div className="md:col-span-2"><Field label={t("ملاحظات")}><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} rows={2} className={inputClass} /></Field></div>
      </div>

      {editing ? null : (
        <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h3 className="mb-1 text-sm font-bold text-slate-700">{t("الرصيد الافتتاحي (اختياري)")}</h3>
          <p className="mb-3 text-[11px] leading-relaxed text-slate-500">{t("للمبلغ الموجود فعلًا قبل استعمال النظام (مقابل حقوق الملكية)، أو لنقله من حساب في الأصول المتداولة. يُرحَّل قيد: مدين هذه الخزينة / دائن الحساب المقابل المختار.")}</p>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t("المبلغ")} hint={counterCurrent ? `${t("رصيد الحساب المقابل")}: ${money(counterCurrent.balance)}` : undefined}><input value={openingAmount} onChange={(event) => setOpeningAmount(normalizeAmountInput(event.target.value))} inputMode="decimal" dir="ltr" className={inputClass} placeholder="0.00" /></Field>
            <Field label={t("التاريخ")}><input type="date" value={openingDate} max={riyadhDateString()} onChange={(event) => setOpeningDate(event.target.value)} className={inputClass} /></Field>
            <Field label={t("الحساب المقابل")} hint={counterCurrent ? t("يُنقل المبلغ من رصيد هذا الحساب إلى الخزينة") : undefined}>
              <select value={counterCode} onChange={(event) => setEquityCode(event.target.value)} className={inputClass}>
                <optgroup label={t("حقوق الملكية")}>
                  {equityOptions.map((account) => <option key={account.code} value={account.code}>{counterLabel(account)}</option>)}
                </optgroup>
                {currentOptions.length > 0 ? (
                  <optgroup label={t("الأصول المتداولة (نقل رصيد)")}>
                    {currentOptions.map((account) => <option key={account.code} value={account.code}>{`${counterLabel(account)} (${money(account.balance)})`}</option>)}
                  </optgroup>
                ) : null}
              </select>
            </Field>
          </div>
        </div>
      )}
    </TreasuryModal>
  );
}

/* ───────────────────────────── عهدة موظف ───────────────────────────── */

export function CustodyFormDialog({ custody, employees, takenEmployeeIds, accounts, linkedCodes, custodyGroupCode, onClose, onSaved }: {
  custody: Custody | null;
  employees: EmployeeOption[];
  takenEmployeeIds: Set<string>;
  accounts: ChartAccount[];
  linkedCodes: Set<string>;
  custodyGroupCode: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const editing = Boolean(custody);
  const [employeeId, setEmployeeId] = useState(custody?.employeeId ?? "");
  const [query, setQuery] = useState("");
  const [name, setName] = useState(custody?.name ?? "");
  const [nameTouched, setNameTouched] = useState(Boolean(custody));
  const [nameEn, setNameEn] = useState(custody?.nameEn ?? "");
  const [accountMode, setAccountMode] = useState<"new" | "existing">("new");
  const [accountCode, setAccountCode] = useState("");
  const [notes, setNotes] = useState(custody?.notes ?? "");
  const [busy, setBusy] = useState(false);
  // يمنع الإرسال المكرر بالنقر السريع قبل أن يتعطل الزر
  const inFlight = useRef(false);
  const [error, setError] = useState("");

  const available = employees.filter((employee) => employee.active && !takenEmployeeIds.has(employee.id));
  const visible = available.filter((employee) => !query.trim() || `${employee.name} ${employee.empId}`.toLowerCase().includes(query.trim().toLowerCase()));
  const parentCodes = useMemo(() => new Set(accounts.map((account) => account.parentCode).filter(Boolean)), [accounts]);
  const existingOptions = custodyGroupCode
    ? accounts.filter((account) => account.parentCode === custodyGroupCode && !parentCodes.has(account.code) && !linkedCodes.has(account.code))
    : [];
  const employeeName = (id: string) => employees.find((employee) => employee.id === id)?.name ?? "";

  const pickEmployee = (id: string) => {
    setEmployeeId(id);
    // الاسم بيانات تُحفظ بالعربية («عهدة» واسم الموظف) أيًّا كانت لغة الواجهة؛ وللإنجليزية حقلها
    if (!nameTouched) setName(id ? `عهدة ${employeeName(id)}` : "");
  };

  const save = async () => {
    setError("");
    if (!editing && !employeeId) { setError(t("اختر الموظف")); return; }
    if (editing && !name.trim()) { setError(t("اكتب الاسم")); return; }
    if (!editing && accountMode === "existing" && !accountCode) { setError(t("اختر الحساب")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const { error: saveError } = await supabase.rpc("save_employee_custody", {
      p_custody: {
        id: custody?.id ?? null,
        employeeId: editing ? undefined : employeeId,
        name: name.trim(),
        nameEn: nameEn.trim(),
        accountMode: editing ? undefined : accountMode,
        accountCode: !editing && accountMode === "existing" ? accountCode : "",
        notes: notes.trim(),
      },
    });
    inFlight.current = false;
    setBusy(false);
    if (saveError) { setError(t(treasuryErrorText(saveError.message))); return; }
    onSaved(editing ? t("تم حفظ التعديل") : t("تمت إضافة العهدة وحسابها في شجرة الحسابات"));
  };

  return (
    <TreasuryModal title={editing ? t("تعديل عهدة موظف") : t("إضافة عهدة موظف")}
      subtitle={editing ? `${t("الحساب")}: ${custody?.accountCode}` : t("يُنشأ للعهدة حساب فرعي تحت «عهد الموظفين» في الأصول المتداولة")}
      onClose={onClose} size="lg" footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("حفظ")} />}>
      <ErrorBox message={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label={t("الموظف")} required hint={editing ? undefined : t("عهدة واحدة لكل موظف، من الموظفين النشطين")}>
            {editing ? (
              <input value={employeeName(employeeId) || employeeId} disabled className={inputClass} />
            ) : (
              <div className="rounded-lg border border-slate-300">
                <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("ابحث بالاسم أو الرقم الوظيفي")} className="w-full bg-transparent py-1 text-xs outline-none" />
                </div>
                <div className="max-h-44 overflow-y-auto p-1">
                  {visible.length === 0 ? <p className="px-2 py-3 text-xs text-slate-400">{t("لا توجد نتائج")}</p> : visible.slice(0, 200).map((employee) => (
                    <button type="button" key={employee.id} onClick={() => pickEmployee(employee.id)}
                      className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-start text-xs ${employeeId === employee.id ? "bg-indigo-50 font-semibold text-indigo-700" : "hover:bg-slate-50"}`}>
                      <span>{employee.name}</span>
                      <span className="font-mono text-slate-400" dir="ltr">{employee.empId}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Field>
        </div>
        <Field label={t("اسم العهدة")} hint={editing ? undefined : t("تلقائيًا: «عهدة» واسم الموظف")}>
          <input value={name} onChange={(event) => { setName(event.target.value); setNameTouched(true); }} maxLength={120} className={inputClass} />
        </Field>
        <Field label={t("الاسم بالإنجليزية")} hint={t("اختياري؛ يظهر في الواجهة الإنجليزية")}><input value={nameEn} onChange={(event) => setNameEn(event.target.value)} maxLength={120} dir="ltr" className={inputClass} /></Field>
        {editing ? null : (
          <Field label={t("الحساب المحاسبي")} hint={accountMode === "new" ? t("يُنشأ حساب فرعي جديد برمز تلقائي") : t("حساب فرعي موجود تحت «عهد الموظفين»")}>
            <select value={accountMode === "new" ? "__new__" : accountCode} onChange={(event) => {
              if (event.target.value === "__new__") { setAccountMode("new"); setAccountCode(""); } else { setAccountMode("existing"); setAccountCode(event.target.value); }
            }} className={inputClass}>
              <option value="__new__">{t("حساب جديد")}</option>
              {existingOptions.map((account) => <option key={account.code} value={account.code}>{`${account.code} — ${locale === "en" && account.nameEn ? account.nameEn : account.nameAr}`}</option>)}
            </select>
          </Field>
        )}
        <div className="md:col-span-2"><Field label={t("ملاحظات")}><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} rows={2} className={inputClass} /></Field></div>
      </div>
    </TreasuryModal>
  );
}

/* ───────────────────────────── سند تحويل ───────────────────────────── */

export type TransferOption = { code: string; label: string; group: string; balance: number; checkBalance: boolean };

export function TransferDialog({ options, initialFrom, onClose, onSaved }: {
  options: TransferOption[];
  initialFrom?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t, formatNumber } = useI18n();
  const [fromCode, setFromCode] = useState(initialFrom ?? "");
  const [toCode, setToCode] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(riyadhDateString());
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  // يمنع الإرسال المكرر بالنقر السريع قبل أن يتعطل الزر
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const money = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const from = options.find((option) => option.code === fromCode);
  const to = options.find((option) => option.code === toCode);
  const groups = Array.from(new Set(options.map((option) => option.group)));
  const overBalance = Boolean(from && from.checkBalance && isAmount(amount) && Number(amount) > from.balance + 0.0001);

  const select = (value: string, onChange: (value: string) => void, exclude: string) => (
    <select value={value} onChange={(event) => { onChange(event.target.value); setConfirmed(false); }} className={inputClass}>
      <option value="">{t("اختر")}</option>
      {groups.map((group) => (
        <optgroup key={group} label={group}>
          {options.filter((option) => option.group === group && option.code !== exclude).map((option) => (
            <option key={option.code} value={option.code}>{`${option.label} — ${option.code} (${money(option.balance)})`}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );

  const save = async () => {
    setError("");
    if (!fromCode || !toCode) { setError(t("اختر الحساب المحوَّل منه والمحوَّل إليه")); return; }
    if (fromCode === toCode) { setError(t("لا يكون التحويل من الحساب إلى نفسه")); return; }
    if (!isAmount(amount)) { setError(t("المبلغ غير صحيح (أكبر من صفر وبخانتين عشريتين على الأكثر)")); return; }
    if (!date) { setError(t("اختر التاريخ")); return; }
    if (overBalance && !confirmed) { setError(t("المبلغ أكبر من رصيد المصدر في الدفاتر؛ أكّد التحويل أولًا")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const { data, error: saveError } = await supabase.rpc("post_treasury_transfer", {
      p_transfer: { fromCode, toCode, amount, date, reference: reference.trim(), notes: notes.trim() },
    });
    inFlight.current = false;
    setBusy(false);
    if (saveError) { setError(t(treasuryErrorText(saveError.message))); return; }
    onSaved(`${t("تم ترحيل سند التحويل")} ${String((data as Record<string, unknown> | null)?.number ?? "")}`.trim());
  };

  return (
    <TreasuryModal title={t("سند تحويل بين الخزائن")} subtitle={t("بين الخزائن النقدية والحسابات البنكية وعهد الموظفين، بقيد مرحّل")} onClose={onClose} size="lg"
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("ترحيل التحويل")} />}>
      <ErrorBox message={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("من")} required>{select(fromCode, setFromCode, toCode)}</Field>
        <Field label={t("إلى")} required>{select(toCode, setToCode, fromCode)}</Field>
        <Field label={t("المبلغ")} required hint={from ? `${t("رصيد المصدر في الدفاتر")}: ${money(from.balance)}` : undefined}>
          <input value={amount} onChange={(event) => { setAmount(normalizeAmountInput(event.target.value)); setConfirmed(false); }} inputMode="decimal" dir="ltr" className={inputClass} placeholder="0.00" />
        </Field>
        <Field label={t("التاريخ")} required><input type="date" value={date} max={riyadhDateString()} onChange={(event) => setDate(event.target.value)} className={inputClass} /></Field>
        <Field label={t("المرجع")} hint={t("رقم إيصال الإيداع أو الحوالة؛ اختياري")}><input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} className={inputClass} /></Field>
        <Field label={t("ملاحظات")}><input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} className={inputClass} /></Field>
      </div>
      {from && to && isAmount(amount) ? (
        <div className="mt-4 rounded-lg border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-xs text-slate-700">
          <p className="mb-1 font-bold text-indigo-800">{t("القيد المحاسبي")}</p>
          <p>{t("مدين")}: {to.label} ({to.code}) — {money(Number(amount))}</p>
          <p>{t("دائن")}: {from.label} ({from.code}) — {money(Number(amount))}</p>
        </div>
      ) : null}
      {overBalance ? (
        <label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-amber-600" />
          <span>{t("المبلغ أكبر من رصيد المصدر في الدفاتر، وسيصبح رصيده سالبًا. أؤكد التحويل (مثلًا لأن رصيده الافتتاحي لم يُسجَّل بعد).")}</span>
        </label>
      ) : null}
    </TreasuryModal>
  );
}

/* ───────────────────────────── عكس سند تحويل ───────────────────────────── */

export function ReverseTransferDialog({ transferId, number, minDate, onClose, onSaved }: {
  transferId: string;
  number: string;
  minDate: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(riyadhDateString());
  const [busy, setBusy] = useState(false);
  // يمنع الإرسال المكرر بالنقر السريع قبل أن يتعطل الزر
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const save = async () => {
    setError("");
    if (!reason.trim()) { setError(t("اكتب سبب العكس")); return; }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const { error: saveError } = await supabase.rpc("reverse_treasury_transfer", { p_id: transferId, p_reason: reason.trim(), p_date: date });
    inFlight.current = false;
    setBusy(false);
    if (saveError) { setError(t(treasuryErrorText(saveError.message))); return; }
    onSaved(`${t("تم عكس سند التحويل")} ${number}`);
  };
  return (
    <TreasuryModal title={`${t("عكس سند التحويل")} ${number}`} subtitle={t("يُرحَّل قيد عكسي بتاريخ العكس، ويبقى السند الأصلي في السجل")} onClose={onClose}
      footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void save()} saveLabel={t("عكس التحويل")} danger />}>
      <ErrorBox message={error} />
      <div className="grid gap-4">
        <Field label={t("سبب العكس")} required><textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} className={inputClass} /></Field>
        <Field label={t("تاريخ العكس")} required><input type="date" value={date} min={minDate} max={riyadhDateString()} onChange={(event) => setDate(event.target.value)} className={inputClass} /></Field>
      </div>
    </TreasuryModal>
  );
}

/* ───────────────────────────── تأكيد ───────────────────────────── */

export function ConfirmDialog({ title, message, confirmLabel, danger, onConfirm, onClose }: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // يمنع الإرسال المكرر بالنقر السريع قبل أن يتعطل الزر
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const run = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const failure = await onConfirm();
    inFlight.current = false;
    setBusy(false);
    if (failure) setError(failure);
  };
  return (
    <TreasuryModal title={title} onClose={onClose} footer={<FooterButtons busy={busy} onCancel={onClose} onSave={() => void run()} saveLabel={confirmLabel} danger={danger} />}>
      <ErrorBox message={error} />
      <p className="text-sm leading-relaxed text-slate-700">{message}</p>
    </TreasuryModal>
  );
}

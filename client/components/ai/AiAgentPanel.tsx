import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Bot, ExternalLink, FileText, Loader2, Mic, Paperclip, RotateCcw, Send, Sparkles, Square, Trash2, X } from "lucide-react";
import { useI18n } from "@/i18n";
import { supabase } from "@/lib/supabaseClient";
import { cn } from "@/lib/utils";
import {
  AI_CHAT_STORAGE_PREFIX,
  AI_ERROR_TEXT,
  AiAgentError,
  actionContext,
  clearAiChats,
  aiWarningText,
  blobToBase64,
  callAiAgent,
  pickRecorderMime,
  prepareAttachment,
  type AiAction,
  type AiAttachment,
  type AiScopeLevels,
} from "@/lib/aiAgent";

type ChatItem = {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  actions?: AiAction[];
  files?: { kind: "image" | "pdf"; name: string; preview?: string }[];
  voice?: boolean;
};

const MAX_RECORD_SECONDS = 120;
const MAX_TOTAL_ATTACHMENT_CHARS = 20_000_000; // نفس حد الدالة لمجموع المرفقات في الرسالة
const latin = (value: string) =>
  value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

function loadStored(key: string): ChatItem[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) || "[]");
    return Array.isArray(parsed) ? (parsed as ChatItem[]).slice(-40) : [];
  } catch {
    return [];
  }
}


/** نص المساعد: أسطر وقوائم وخط عريض فقط (بلا HTML) */
function RichText({ text }: { text: string }) {
  const inline = (line: string, key: string): ReactNode[] =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
        <strong key={`${key}-${index}`}>{part.slice(2, -2)}</strong>
      ) : (
        <span key={`${key}-${index}`}>{part}</span>
      ),
    );
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, index) => <li key={index}>{inline(item, `li${blocks.length}-${index}`)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={`b${blocks.length}`} className="list-decimal space-y-0.5 ps-5">{items}</ol>
      ) : (
        <ul key={`b${blocks.length}`} className="list-disc space-y-0.5 ps-5">{items}</ul>
      ),
    );
    list = null;
  };
  text.split("\n").forEach((raw, index) => {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = !!numbered;
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
      return;
    }
    flush();
    if (!line.trim()) {
      blocks.push(<div key={`s${index}`} className="h-1.5" />);
      return;
    }
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(
      <p key={`p${index}`} className={heading ? "font-bold" : undefined}>
        {inline(heading ? heading[1] : line, `p${index}`)}
      </p>,
    );
  });
  flush();
  return <div className="space-y-1 leading-7">{blocks}</div>;
}

export default function AiAgentPanel({ variant = "card" }: { variant?: "card" | "page" }) {
  const { t, locale, direction, formatNumber } = useI18n();
  const navigate = useNavigate();
  const formatAmount = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [items, setItems] = useState<ChatItem[]>([]);
  const [storageKey, setStorageKey] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<AiAttachment[]>([]);
  const [busy, setBusy] = useState<"thinking" | "transcribing" | "attaching" | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [scope, setScope] = useState<AiScopeLevels | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "no_access" | "not_configured" | "missing">("loading");
  const [dragging, setDragging] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const discardRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // محادثة هذا المستخدم فقط؛ وعند الخروج تُمسح كل المحادثات المحفوظة في التبويب
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const uid = data.session?.user?.id;
      if (!uid) return;
      const key = `${AI_CHAT_STORAGE_PREFIX}${uid}`;
      // محادثات مستخدمين سابقين في التبويب نفسه تُمسح
      clearAiChats(key);
      setItems(loadStored(key));
      setStorageKey(key);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        clearAiChats();
        setItems([]);
        setStorageKey(null);
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    callAiAgent<{ scope: AiScopeLevels; configured: boolean }>({ action: "scope", locale })
      .then((data) => {
        if (!active) return;
        setScope(data.scope);
        setStatus(data.configured ? "ready" : "not_configured");
      })
      .catch((error: unknown) => {
        if (!active) return;
        const code = error instanceof AiAgentError ? error.code : "AI_INTERNAL";
        setStatus(code === "AI_NO_ACCESS" ? "no_access" : code === "AI_FUNCTION_MISSING" ? "missing" : "ready");
      });
    return () => {
      active = false;
    };
  }, [locale]);

  useEffect(() => {
    if (storageKey) {
      try {
        const storable = items.slice(-40).map((item) => ({ ...item, files: item.files?.map((file) => ({ kind: file.kind, name: file.name })) }));
        sessionStorage.setItem(storageKey, JSON.stringify(storable));
      } catch {
        // التخزين المؤقت غير متاح: المحادثة تبقى في الصفحة فقط
      }
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [items, busy, storageKey]);

  // مغادرة الصفحة أثناء التسجيل: يُلغى التسجيل ولا يُرسل شيء
  useEffect(
    () => () => {
      discardRef.current = true;
      if (timerRef.current) window.clearInterval(timerRef.current);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recorder?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const errorText = useCallback((error: unknown) => {
    const code = error instanceof AiAgentError ? error.code : "AI_INTERNAL";
    const base = t(AI_ERROR_TEXT[code] ?? AI_ERROR_TEXT.AI_INTERNAL);
    return error instanceof AiAgentError && error.detail && code === "AI_PROVIDER_ERROR" ? `${base} (${error.detail})` : base;
  }, [t]);

  const addFiles = async (list: FileList | File[]) => {
    // لا إرفاق أثناء طلب جارٍ أو تسجيل (حتى لا تُمسح الحالة أو يُرسل طلب ثانٍ)
    if (busy || recording) return;
    const incoming = Array.from(list).slice(0, 5);
    if (incoming.length === 0) return;
    setBusy("attaching");
    const prepared: AiAttachment[] = [];
    for (const file of incoming) {
      try {
        prepared.push(await prepareAttachment(file));
      } catch (error) {
        setItems((prev) => [...prev, { id: newId(), role: "error", content: `${file.name}: ${errorText(error)}` }]);
      }
    }
    setFiles((prev) => {
      const next = [...prev, ...prepared];
      const images = next.filter((file) => file.kind === "image").slice(0, 4);
      const pdf = next.filter((file) => file.kind === "pdf").slice(-1);
      return [...images, ...pdf];
    });
    setBusy(null);
  };

  const send = async (override?: string, voice = false) => {
    if (busy && busy !== "transcribing") return;
    const message = latin((override ?? input).trim());
    const attachments = files;
    if (!message && attachments.length === 0) return;
    if (attachments.reduce((sum, file) => sum + file.dataUrl.length, 0) > MAX_TOTAL_ATTACHMENT_CHARS) {
      setItems((prev) => [...prev, { id: newId(), role: "error", content: t("مجموع المرفقات كبير؛ أرسلها على دفعتين") }]);
      return;
    }
    const history = items
      .filter((item) => item.role !== "error")
      .slice(-24)
      .map((item) => ({ role: item.role as "user" | "assistant", content: `${item.content}${item.role === "assistant" ? actionContext(item.actions) : ""}` }));
    setItems((prev) => [
      ...prev,
      {
        id: newId(),
        role: "user",
        content: message,
        voice,
        files: attachments.map((file) => ({ kind: file.kind, name: file.name, preview: file.kind === "image" ? file.dataUrl : undefined })),
      },
    ]);
    setInput("");
    setFiles([]);
    setBusy("thinking");
    try {
      const data = await callAiAgent<{ reply: string; actions: AiAction[]; exhausted?: boolean; incomplete?: boolean }>({ action: "chat", message, attachments, history, locale });
      const replyText = data.reply?.trim() || "";
      setItems((prev) => [
        ...prev,
        {
          id: newId(),
          role: "assistant",
          content: replyText
            ? `${replyText}${data.incomplete ? `\n\n${t("(الرد مقطوع لطوله؛ اطلب الباقي أو قسّم السؤال)")}` : ""}`
            : t(data.exhausted || data.incomplete ? "الطلب طويل؛ قسّمه إلى خطوات أصغر" : "لم أتمكن من الرد؛ أعد صياغة السؤال"),
          actions: Array.isArray(data.actions) ? data.actions : [],
        },
      ]);
    } catch (error) {
      setItems((prev) => [...prev, { id: newId(), role: "error", content: errorText(error) }]);
    } finally {
      setBusy(null);
      window.setTimeout(() => textareaRef.current?.focus(), 50);
    }
  };

  // التسجيل الصوتي يرسل بأحدث نسخة من send (المرفقات الحالية لا نسخة بداية التسجيل)
  const sendRef = useRef(send);
  sendRef.current = send;

  const stopTimer = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const startRecording = async () => {
    if (recording || busy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setItems((prev) => [...prev, { id: newId(), role: "error", content: t("المتصفح لا يدعم التسجيل الصوتي") }]);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickRecorderMime();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        stopTimer();
        setRecording(false);
        recorderRef.current = null;
        if (discardRef.current) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
        if (blob.size < 1500) {
          setItems((prev) => [...prev, { id: newId(), role: "error", content: t("التسجيل قصير جدًا؛ اضغط الميكروفون وتكلم ثم اضغط إيقاف") }]);
          return;
        }
        setBusy("transcribing");
        try {
          const audio = await blobToBase64(blob);
          const data = await callAiAgent<{ text: string }>({ action: "transcribe", audio, mime: blob.type, locale });
          const spoken = String(data.text ?? "").trim();
          if (!spoken) {
            setItems((prev) => [...prev, { id: newId(), role: "error", content: t("لم يُفهم الصوت؛ حاول مرة أخرى بصوت أوضح") }]);
            setBusy(null);
            return;
          }
          if (discardRef.current) {
            setBusy(null);
            return;
          }
          await sendRef.current(spoken, true);
        } catch (error) {
          setItems((prev) => [...prev, { id: newId(), role: "error", content: errorText(error) }]);
          setBusy(null);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= MAX_RECORD_SECONDS) recorderRef.current?.stop();
          return value + 1;
        });
      }, 1000);
    } catch {
      setItems((prev) => [...prev, { id: newId(), role: "error", content: t("لم يُسمح باستخدام الميكروفون؛ اسمح به من إعدادات المتصفح") }]);
    }
  };

  const stopRecording = (discard = false) => {
    discardRef.current = discard;
    recorderRef.current?.stop();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files ?? []).filter((file) => file.type.startsWith("image/") || file.type === "application/pdf");
    if (pasted.length) {
      event.preventDefault();
      void addFiles(pasted);
    }
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files?.length) void addFiles(event.dataTransfer.files);
  };

  const suggestions = useMemo(() => {
    const list: string[] = [];
    if (!scope) return list;
    if (scope.sales >= 1) list.push("كم مبيعات هذا الشهر وكم المتبقي على العملاء؟");
    if (scope.purchases >= 2) list.push("أدخل فاتورة مورد من صورة");
    if (scope.sales >= 2) list.push("أنشئ فاتورة مبيعات لعميل");
    if (scope.accounting >= 1) list.push("كم ضريبة القيمة المضافة المتوقعة هذا الشهر؟");
    if (scope.hr >= 1) list.push("من تنتهي إقامته أو عقده خلال 30 يومًا؟");
    if (scope.hr >= 1) list.push("كم عدد الموظفين حسب القسم؟");
    return list.slice(0, 5);
  }, [scope]);

  if (status === "no_access") return null;

  const openDraft = (action: AiAction) => {
    if (action.type === "navigate") navigate(action.path);
    else if (action.type === "sales_invoice_draft") navigate("/sales/invoices", { state: { aiDraft: action.draft } });
    else navigate("/purchases/invoices", { state: { aiDraft: action.draft } });
  };

  const renderAction = (action: AiAction, index: number) => {
    if (action.type === "navigate") {
      return (
        <button
          key={index}
          type="button"
          onClick={() => openDraft(action)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-white px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/5"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          {t("فتح")}: {t(action.label)}
        </button>
      );
    }
    const draft = action.draft;
    const isSales = draft.kind === "sales_invoice";
    const partyName = isSales ? draft.customer.name : draft.vendor.name;
    const isNew = isSales ? draft.customer.isNew : draft.vendor.isNew;
    return (
      <div key={index} className="w-full rounded-xl border border-violet-200 bg-white p-3 text-xs shadow-sm" data-testid="ai-draft-card">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <FileText className="h-4 w-4 text-violet-600" />
          <span className="text-sm font-bold text-foreground">{isSales ? t("مسودة فاتورة مبيعات") : t("مسودة فاتورة مشتريات")}</span>
          {isSales ? (
            <span className="rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
              {draft.invoiceType === "standard" ? t("ضريبية (B2B)") : t("مبسطة")}
            </span>
          ) : (
            <span className={cn("rounded-full px-2 py-0.5 font-semibold", draft.payment === "cash" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-700")}>
              {draft.payment === "cash" ? t("نقدي") : t("آجل")}
            </span>
          )}
        </div>
        <div className="space-y-1 text-muted-foreground">
          <div>
            <span className="font-semibold text-foreground">{isSales ? t("العميل") : t("المورد")}:</span> {partyName}{" "}
            {isNew && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">{t("غير مسجل")}</span>}
          </div>
          {!isSales && draft.supplierInvoiceNo && (
            <div>
              <span className="font-semibold text-foreground">{t("رقم فاتورة المورد")}:</span> <bdi dir="ltr">{draft.supplierInvoiceNo}</bdi> — <bdi dir="ltr">{draft.date}</bdi>
            </div>
          )}
          <ul className="space-y-0.5">
            {draft.lines.slice(0, 6).map((line, lineIndex) => (
              <li key={lineIndex} className="flex justify-between gap-2">
                <span className="truncate">{line.description || "-"}</span>
                <span className="shrink-0 tabular-nums" dir="ltr">
                  {formatNumber(line.quantity)} × {formatAmount(line.unitPrice)}
                </span>
              </li>
            ))}
            {draft.lines.length > 6 && <li>{t("و")} {formatNumber(draft.lines.length - 6)} {t("بنود أخرى")}</li>}
          </ul>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border/50 pt-1.5 text-foreground">
            <span>{t("قبل الضريبة")}: <b className="tabular-nums">{formatAmount(draft.totals.subtotal)}</b></span>
            <span>{t("الضريبة")}: <b className="tabular-nums">{formatAmount(draft.totals.tax)}</b></span>
            <span>{t("الإجمالي")}: <b className="tabular-nums">{formatAmount(draft.totals.total)}</b> {t("ريال")}</span>
          </div>
          {draft.warnings.length > 0 && (
            <ul className="space-y-0.5 text-amber-800">
              {draft.warnings.slice(0, 5).map((code, warningIndex) => (
                <li key={warningIndex}>• {aiWarningText(code, t, formatAmount)}</li>
              ))}
              {draft.warnings.length > 5 && (
                <li className="font-semibold">
                  • {t("ملاحظات أخرى")}: <bdi dir="ltr">+{draft.warnings.length - 5}</bdi> — {t("تظهر كلها أعلى نموذج الفاتورة")}
                </li>
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          onClick={() => openDraft(action)}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-bold text-white hover:bg-violet-700"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          {t("فتح الفاتورة للمراجعة والحفظ")}
        </button>
      </div>
    );
  };

  const height = variant === "page" ? "h-[calc(100vh-260px)] min-h-[420px]" : "h-[380px]";

  return (
    <section
      dir={direction}
      className={cn("relative mb-8 overflow-hidden rounded-2xl border border-border/50 bg-white shadow-sm", dragging && "ring-2 ring-violet-400")}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      data-testid="ai-agent-panel"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border/40 bg-gradient-to-l from-violet-50 via-white to-blue-50 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-blue-600 text-white shadow-md shadow-violet-500/20">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">{t("المساعد الذكي")}</h2>
            <p className="text-xs text-muted-foreground">{t("اسأل بالكتابة أو بالصوت، أو أرفق صورة فاتورة ليُدخلها لك")}</p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setItems([]);
              setFiles([]);
            }}
            disabled={!!busy || recording}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted/40 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("محادثة جديدة")}
          </button>
        )}
      </div>

      {(status === "not_configured" || status === "missing") && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs font-medium text-amber-900">
          {t(status === "missing" ? AI_ERROR_TEXT.AI_FUNCTION_MISSING : AI_ERROR_TEXT.AI_NOT_CONFIGURED)}
        </div>
      )}

      <div ref={listRef} className={cn("space-y-3 overflow-y-auto px-5 py-4", height)}>
        {items.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <Sparkles className="h-8 w-8 text-violet-500" />
            <p className="max-w-md text-sm text-muted-foreground">
              {t("أنا مساعدك داخل النظام: أجيب من بياناتك الفعلية، وأجهّز الفواتير من صورة أو صوت أو كتابة لتراجعها وتحفظها بنفسك.")}
            </p>
            <div className="flex max-w-2xl flex-wrap justify-center gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    if (suggestion === "أدخل فاتورة مورد من صورة") fileInputRef.current?.click();
                    setInput(t(suggestion));
                    textareaRef.current?.focus();
                  }}
                  className="rounded-full border border-violet-200 bg-violet-50/60 px-3 py-1.5 text-xs font-medium text-violet-800 hover:bg-violet-100"
                >
                  {t(suggestion)}
                </button>
              ))}
            </div>
          </div>
        )}
        {items.map((item) => (
          <div key={item.id} className={cn("flex", item.role === "user" ? "justify-start" : "justify-end")}>
            <div
              className={cn(
                "max-w-[88%] rounded-2xl px-4 py-2.5 text-sm",
                item.role === "user" && "rounded-ss-md bg-primary text-primary-foreground",
                item.role === "assistant" && "rounded-se-md border border-border/50 bg-slate-50 text-foreground",
                item.role === "error" && "rounded-se-md border border-red-200 bg-red-50 text-red-800",
              )}
              data-testid={`ai-msg-${item.role}`}
            >
              {item.files && item.files.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {item.files.map((file, index) =>
                    file.preview ? (
                      <img key={index} src={file.preview} alt={file.name} className="h-16 w-16 rounded-lg border border-white/40 object-cover" />
                    ) : (
                      <span key={index} className="inline-flex items-center gap-1 rounded-md bg-white/20 px-2 py-1 text-xs">
                        <FileText className="h-3.5 w-3.5" /> {file.name}
                      </span>
                    ),
                  )}
                </div>
              )}
              {item.voice && <Mic className="mb-1 inline h-3.5 w-3.5 opacity-80" />}{" "}
              {item.role === "assistant" ? <RichText text={item.content} /> : <span className="whitespace-pre-wrap leading-7">{item.content}</span>}
              {item.actions && item.actions.length > 0 && <div className="mt-2.5 flex flex-wrap gap-2">{item.actions.map(renderAction)}</div>}
            </div>
          </div>
        ))}
        {busy && busy !== "attaching" && (
          <div className="flex justify-end">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-border/50 bg-slate-50 px-4 py-2.5 text-sm text-muted-foreground" data-testid="ai-busy">
              <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
              {busy === "transcribing" ? t("جارٍ تحويل الصوت إلى نص…") : t("المساعد يعمل على طلبك…")}
            </div>
          </div>
        )}
      </div>

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-border/40 px-5 pt-3">
          {files.map((file, index) => (
            <div key={index} className="relative">
              {file.kind === "image" ? (
                <img src={file.dataUrl} alt={file.name} className="h-14 w-14 rounded-lg border object-cover" />
              ) : (
                <div className="flex h-14 items-center gap-1 rounded-lg border bg-slate-50 px-2 text-xs">
                  <FileText className="h-4 w-4 text-red-600" /> {file.name}
                </div>
              )}
              <button
                type="button"
                onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                disabled={!!busy || recording}
                className="absolute -top-1.5 -end-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-white"
                aria-label={t("إزالة")}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2 border-t border-border/40 px-4 py-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="hidden"
          data-testid="ai-file-input"
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={!!busy || recording}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted/40 disabled:opacity-50"
          title={t("إرفاق صورة أو PDF")}
          aria-label={t("إرفاق صورة أو PDF")}
        >
          {busy === "attaching" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
        </button>
        {recording ? (
          <div className="flex h-10 flex-1 items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 text-sm text-red-700">
            <span className="inline-flex items-center gap-2 font-semibold">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
              {t("يسجّل…")} <span className="tabular-nums" dir="ltr">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</span>
            </span>
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => stopRecording(true)} className="rounded-lg p-1.5 hover:bg-red-100" title={t("إلغاء التسجيل")} aria-label={t("إلغاء التسجيل")}>
                <Trash2 className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => stopRecording(false)} className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-xs font-bold text-white" aria-label={t("إيقاف وإرسال")}>
                <Square className="h-3 w-3" /> {t("إيقاف وإرسال")}
              </button>
            </span>
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            disabled={busy === "thinking" || busy === "transcribing"}
            placeholder={t("اكتب سؤالك أو طلبك… (Enter للإرسال)")}
            className="max-h-36 min-h-10 flex-1 resize-none rounded-xl border border-border px-3 py-2 text-sm leading-6 outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-300 disabled:bg-muted/30"
            style={{ height: Math.min(144, 40 + Math.max(0, input.split("\n").length - 1) * 24) }}
            data-testid="ai-input"
          />
        )}
        {!recording && (
          <button
            type="button"
            onClick={() => void startRecording()}
            disabled={!!busy}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted/40 disabled:opacity-50"
            title={t("سؤال بالصوت")}
            aria-label={t("سؤال بالصوت")}
          >
            <Mic className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => void send()}
          disabled={!!busy || recording || (!input.trim() && files.length === 0)}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-l from-violet-600 to-blue-600 px-4 text-sm font-bold text-white shadow-md shadow-violet-500/20 disabled:opacity-50"
          data-testid="ai-send"
        >
          {busy === "thinking" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 rtl:rotate-180" />}
          {t("إرسال")}
        </button>
      </div>
    </section>
  );
}

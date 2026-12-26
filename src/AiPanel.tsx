import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { copyText } from "./clipboard";
import type { PDFDocumentProxy } from "./pdf";
import { getAiHistory, saveAiHistory } from "./recent";
import { ocrSession } from "./lib/ocr";
import { AGY_URL, CLAUDE_CODE_URL, PROVIDERS, savedGeminiMode, savedProvider, saveAiPreference, signInChatGPT, subscribeAiPreferences, USAGE_URL } from "./ai";
import { Modal } from "./Dialogs";
import { readSetting } from "./preferences";

const AiMarkdown = lazy(() => import("./AiMarkdown").then((module) => ({ default: module.AiMarkdown })));

export interface AiContext {
  text: string;
  page: number;
}

interface Message extends AiMessage {
  context?: AiContext;
  error?: { message: string; code?: string; link?: string };
}

const MAX_DOC_CHARS = 400_000;
const CLAUDE_MODELS = [
  { id: "", name: "默认模型" },
  { id: "sonnet", name: "Sonnet" },
  { id: "opus", name: "Opus" },
  { id: "haiku", name: "Haiku" },
];

// ── Document text ───────────────────────────────────────────────────────────────────────
export type DocText = { text: string; truncated: boolean; recognized: boolean };
// Keyed by the OCR version too: pages of a scan gain text while it is being recognized.
const textCache = new WeakMap<PDFDocumentProxy, { version: number; text: Promise<DocText> }>();

export function documentText(pdf: PDFDocumentProxy) {
  const session = ocrSession(pdf);
  const version = session?.version ?? 0;
  const hit = textCache.get(pdf);
  if (hit?.version === version) return hit.text;
  const text = (async () => {
    let text = "";
    let truncated = false;
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      const page = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("")
        .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      const block = `[Page ${n}]\n${page}\n\n`;
      if (text.length + block.length > MAX_DOC_CHARS) {
        truncated = true;
        break;
      }
      text += block;
    }
    // OCR can finish while extraction is awaiting a page; use the final state for the safety caveat.
    const recognized = !!session && (session.embedded.size > 0 || [...session.pages.values()].some((items) => items.length));
    return { text, truncated, recognized };
  })();
  textCache.set(pdf, { version, text });
  return text;
}

// ── Panel ─────────────────────────────────────────────────────────────────────────────────
// Keep partial replies and provider errors when the panel closes. Protected documents are session-only.
const conversations = new Map<string, { messages: Message[]; generation: number; persist: boolean }>();
let lastChatClear = 0;
export function forgetClearedChats(generation: number) {
  lastChatClear = Math.max(lastChatClear, generation);
  for (const [id, chat] of conversations) {
    if (chat.persist && chat.generation < generation) conversations.delete(id);
  }
}

function rememberChat(id: string, persist: boolean, messages: Message[], generation: number) {
  if (!persist || generation >= lastChatClear) conversations.set(id, { messages, generation, persist });
}

function CopyResponse({ text }: { text: string }) {
  const [label, setLabel] = useState("复制回答");
  useEffect(() => {
    if (label === "复制回答") return;
    const timer = window.setTimeout(() => setLabel("复制回答"), 2200);
    return () => window.clearTimeout(timer);
  }, [label]);

  return (
    <button className="link small copy-response" title="以 Markdown 格式复制回答"
      onClick={async () => setLabel(await copyText(text) ? "已复制" : "复制失败")}>
      <Icon name={label === "已复制" ? "check" : "copy"} size={13} />
      <span aria-live="polite">{label}</span>
    </button>
  );
}

// Failed and empty answers aren't kept.
const storedMessages = (messages: Message[]) =>
  messages.filter((m) => !m.error && m.content).map(({ role, content, context }) => ({ role, content, ...(context ? { context } : {}) }));

function NewConversationDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return <div onMouseDownCapture={event => {
    // The backdrop closes on mousedown; its default action must not blur the restored button.
    if (event.target === event.currentTarget.querySelector(".modal-backdrop")) event.preventDefault();
  }} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); onCancel(); }
    if (event.key !== "Tab") return;
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }}>
    <Modal title="开始新对话？" onClose={onCancel}>
      <div className="password-form">
        <p>这篇文档的当前对话将被删除，且无法恢复。</p>
        <div className="form-actions">
          <button className="btn ghost" autoFocus onClick={onCancel}>取消</button>
          <button className="btn primary" onClick={onConfirm}>删除对话</button>
        </div>
      </div>
    </Modal>
  </div>;
}

interface Props {
  pdf: PDFDocumentProxy;
  docId: string;
  /** Save the conversation with the document (off for password-protected documents). */
  persist: boolean;
  docName: string;
  context: AiContext | null;
  onClearContext: () => void;
  onGoToPage: (n: number) => void;
  onSettings: () => void;
  onClose: () => void;
}

export function AiPanel({ pdf, docId, persist, docName, context, onClearContext, onGoToPage, onSettings, onClose }: Props) {
  const ai = window.folioDesktop?.ai;
  const [status, setStatus] = useState<AiStatus | null>(null);
  const provider = useSyncExternalStore(subscribeAiPreferences, savedProvider);
  const geminiMode = useSyncExternalStore(subscribeAiPreferences, savedGeminiMode);
  const askProvider = provider === "gemini" && geminiMode === "agy" ? "agy" : provider;
  const keyRevision = useSyncExternalStore(subscribeAiPreferences, () => readSetting("folio:ai-key-revision"));
  const [models, setModels] = useState<{ id: string; name: string }[]>([]);
  const agyModels = useMemo(() => [{ id: "", name: "默认模型" }, ...(status?.agy?.models ?? [])], [status?.agy?.models]);
  const modelKey = `folio:ai-model:${askProvider}`;
  const savedModel = useSyncExternalStore(subscribeAiPreferences, () => readSetting(modelKey) ?? "");
  const model = askProvider === "chatgpt" && models.length && !models.some(m => m.id === savedModel) ? models[0].id
    : askProvider === "agy" && savedModel && !agyModels.some(m => m.id === savedModel) ? "" : savedModel;
  const [messages, setMessages] = useState<Message[]>(() => conversations.get(docId)?.messages ?? []);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const busyRef = useRef<string | null>(null);
  const preparing = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const newConversationRef = useRef<HTMLButtonElement>(null);
  const cancelNew = () => { setConfirmNew(false); newConversationRef.current?.focus(); };

  // The panel is mounted per document (keyed by docId in App), so this conversation always belongs to docId.
  const [generation, setGeneration] = useState<number | null>(() => conversations.get(docId)?.generation ?? (persist ? null : 0));
  const loaded = generation !== null;
  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    void getAiHistory(docId).then(({ messages, generation }) => {
      if (cancelled) return;
      setMessages(messages);
      setGeneration(generation);
    });
    return () => { cancelled = true; };
  }, [docId, loaded]);
  useEffect(() => {
    if (generation === null) return;
    rememberChat(docId, persist, messages, generation);
    // Save once an answer has finished (not on every streamed word).
    if (persist && !busy) void saveAiHistory(docId, storedMessages(messages), generation);
  }, [docId, messages, busy, generation, persist]);
  useEffect(() => {
    let current = true;
    void ai?.status().then(value => { if (current) setStatus(value); }).catch(() => { if (current) setSetupError("无法检查 AI 连接。"); });
    return () => { current = false; };
  }, [ai, keyRevision]);
  useEffect(() => { if (context) inputRef.current?.focus(); }, [context]);

  // ChatGPT's model list depends on the signed-in account.
  const chatgptConnected = !!status?.chatgpt.connected;
  useEffect(() => {
    setSetupError(null);
    if (!ai || provider !== "chatgpt" || !chatgptConnected) return;
    let current = true;
    void ai.chatgptModels().then((result) => {
      if (!current) return;
      if (!result.ok) {
        if (result.code === "signed_out") void ai.status().then(setStatus);
        setSetupError(result.error ?? null);
        return;
      }
      setModels(result.models ?? []);
    });
    return () => { current = false; };
  }, [ai, provider, chatgptConnected]);

  // Stream answers into the last assistant message.
  useEffect(() => {
    if (!ai) return;
    return ai.onEvent((event) => {
      if (event.id !== busyRef.current) return;
      setMessages((list) => {
        const next = list.slice();
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant") return list;
        if (event.type === "delta") next[next.length - 1] = { ...last, content: last.content + (event.text ?? "") };
        if (event.type === "error") next[next.length - 1] = { ...last, error: { message: event.message ?? "出了点问题。", code: event.code, link: event.link } };
        return next;
      });
      if (event.type !== "delta") {
        busyRef.current = null;
        setBusy(null);
        if (event.code === "signed_out") void ai.status().then(setStatus);
      }
    });
  }, [ai]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const connected = {
    chatgpt: chatgptConnected,
    claude: !!status?.claude.installed && status.claude.loggedIn,
    agy: !!status?.agy?.installed && !!status.agy.loggedIn,
    gemini: !!status?.gemini?.configured && !!model,
    openrouter: !!status?.openrouter?.configured && !!model,
    custom: !!status?.custom?.configured && !!model,
  };
  const ready = loaded && connected[askProvider];

  // Closing the panel, entering focus mode, or opening another document ends an answer in progress the way Stop does.
  // Otherwise it keeps running unseen, holds one of the two answers allowed at a time, and comes back never finishing.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  useEffect(() => () => {
    preparing.current = null;
    const id = busyRef.current;
    if (!id) return;
    busyRef.current = null;
    void ai?.cancel(id);
    const list = messagesRef.current;
    const last = list[list.length - 1];
    const kept = last?.role === "assistant" && !last.content && !last.error ? list.slice(0, -1) : list;
    if (generation !== null) {
      rememberChat(docId, persist, kept, generation);
      if (persist) void saveAiHistory(docId, storedMessages(kept), generation);
    }
  }, [ai, docId, persist, generation]);
  const stop = () => {
    if (!busy) return;
    if (preparing.current !== busy) { void ai?.cancel(busy); return; }
    preparing.current = null;
    busyRef.current = null;
    setBusy(null);
    setMessages(list => list.slice(0, -1));
  };

  const send = useCallback(async (question: string) => {
    if (!ai || !question.trim() || busyRef.current || !ready) return;
    const turn: Message = { role: "user", content: question.trim(), ...(context ? { context } : {}) };
    const history = [...messages.filter((m) => !m.error && m.content), turn];
    const id = crypto.randomUUID();
    preparing.current = id;
    busyRef.current = id;
    setBusy(id);
    setMessages([...messages, turn, { role: "assistant", content: "" }]);
    setInput("");
    onClearContext();
    try {
      const session = ocrSession(pdf);
      const doc = (askProvider === "gemini" || askProvider === "openrouter" || askProvider === "custom") && context
        ? { text: "", truncated: true, recognized: !!session && (session.embedded.has(context.page) || !!session.pages.get(context.page)?.length) }
        : await documentText(pdf);
      if (preparing.current !== id) return;
      preparing.current = null;
      await ai.ask({ id, provider: askProvider, model, document: { name: docName, ...doc },
        messages: history.map(({ role, content, context }) => ({ role, content, ...(context ? { context } : {}) })) });
    } catch {
      if (busyRef.current !== id) return;
      preparing.current = null;
      busyRef.current = null;
      setBusy(null);
      setMessages((list) => {
        const next = list.slice();
        next[next.length - 1] = { role: "assistant", content: "", error: { message: "Folio 无法发送这个问题。" } };
        return next;
      });
    }
  }, [ai, pdf, context, messages, askProvider, model, docName, onClearContext, ready]);

  const signIn = async () => {
    if (!ai) return;
    setSigningIn(true);
    setSetupError(null);
    const result = await signInChatGPT(ai);
    setSigningIn(false);
    setSetupError(result.error);
    setStatus(result.status);
  };

  const placeholder = !ready ? "连接 AI 服务商后即可提问"
    : context ? "问问选中段落…" : "问问这篇文档…";

  return (
    <aside className="ai-panel" aria-label="向 AI 提问">
      <header className="ai-head">
        <div className="ai-title"><Icon name="sparkle" size={16} /> 向 AI 提问</div>
        {ai && <select className="ai-provider" aria-label="AI 服务商" value={provider} disabled={!!busy}
          onChange={event => saveAiPreference("folio:ai-provider", event.target.value)}>
          {Object.entries(PROVIDERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>}
        <div className="ai-head-actions">
          <button ref={newConversationRef} className="pill-btn" title="新对话" aria-label="新对话" disabled={!messages.length || !!busy} onClick={() => setConfirmNew(true)}>
            <Icon name="plus" size={15} />
          </button>
          <button className="pill-btn" title="关闭" aria-label="关闭向 AI 提问" onClick={onClose}>
            <Icon name="close" size={15} />
          </button>
        </div>
      </header>

      <div className="ai-body" ref={listRef}>
        {!ai ? (
          <div className="ai-card"><p>向 AI 提问功能可在 Folio 桌面应用中使用。</p></div>
        ) : !status ? (
          <p className="ai-checking">正在检查连接…</p>
        ) : provider === "chatgpt" && !chatgptConnected ? (
          <div className="ai-card">
            <h3>使用你的 ChatGPT 套餐</h3>
            <p>用 ChatGPT 登录，即可使用你现有的 ChatGPT 套餐（Go、Plus 或 Pro）提问，无需 API 密钥。</p>
            {/* Stays clickable while waiting: a closed browser tab is opened again. */}
            <button className="btn primary chatgpt-btn" onClick={signIn}>
              {signingIn ? "重新打开登录页面" : "用 ChatGPT 继续"}
            </button>
            {signingIn && <p className="fine">请在浏览器中完成登录，然后回到这里。</p>}
            <p className="fine">提问时，Folio 会将你的问题和文档文本发送到 OpenAI，其他情况下不会发送任何内容。</p>
          </div>
        ) : provider === "claude" && !(status.claude.installed && status.claude.loggedIn) ? (
          <div className="ai-card">
            <h3>使用你的 Claude 订阅</h3>
            {!status.claude.installed ? (
              <p>Folio 使用 Anthropic 官方应用 Claude Code，并使用你自己的 Claude Pro 或 Max 账号登录。请安装 Claude Code，登录一次，然后重新检查。</p>
            ) : (
              <p>Claude Code 已安装，但尚未登录。请打开终端，运行 <code>claude</code>，并使用你的 Claude 账号登录。</p>
            )}
            <div className="ai-card-actions">
              {!status.claude.installed && <a className="btn ghost" href={CLAUDE_CODE_URL} target="_blank" rel="noreferrer">获取 Claude Code</a>}
              <button className="btn primary" onClick={async () => setStatus({ ...status, claude: await ai.recheckClaude() })}>重新检查</button>
            </div>
            <p className="fine">Folio 不会获取你的 Claude 密码或令牌。提问时，它会通过 Claude Code 将你的问题和文档文本发送到 Anthropic。</p>
          </div>
        ) : askProvider === "agy" && !connected.agy ? (
          <div className="ai-card">
            <h3>使用你的 Antigravity 订阅</h3>
            {!status.agy?.installed ? (
              <p>Folio 使用 Antigravity CLI（<code>agy</code>），并使用你的 Google AI 或 Antigravity 订阅登录。请安装它，登录一次，然后重新检查。</p>
            ) : (
              <p>Antigravity CLI 已安装，但尚未登录。请打开终端，运行 <code>agy</code>，并使用你的 Google 账号登录。</p>
            )}
            <div className="ai-card-actions">
              {!status.agy?.installed && <a className="btn ghost" href={AGY_URL} target="_blank" rel="noreferrer">获取 Antigravity</a>}
              <button className="btn primary" onClick={async () => setStatus({ ...status, agy: await ai.recheckAgy() })}>重新检查</button>
            </div>
            <button className="link small" onClick={() => { saveAiPreference("folio:ai-gemini-mode", "api"); onSettings(); }}>或使用 Gemini API 密钥</button>
            <p className="fine">Folio 不会获取你的 Google 密码或令牌。提问时，它会通过 Antigravity CLI（屏蔽工具）发送你的问题和文档文本。</p>
          </div>
        ) : askProvider === "gemini" && !connected.gemini ? (
          <div className="ai-card">
            <h3>连接 Gemini API</h3>
            <p>{status.gemini?.configured ? "为你的问题选择一个模型。" : "使用你自己的 Gemini API 密钥，并在设置中选择一个模型。"}</p>
            <div className="ai-card-actions">
              <button className="btn primary" onClick={onSettings}>打开 AI 设置</button>
            </div>
            <button className="link small" onClick={() => saveAiPreference("folio:ai-gemini-mode", "agy")}>或使用你的 Antigravity 订阅</button>
          </div>
        ) : provider === "openrouter" && !connected.openrouter ? (
          <div className="ai-card">
            <h3>连接 OpenRouter</h3>
            <p>{status.openrouter?.configured ? "为你的问题选择一个模型。" : "使用你自己的 API 密钥，并在设置中选择一个模型。"}</p>
            <button className="btn primary" onClick={onSettings}>打开 AI 设置</button>
          </div>
        ) : provider === "custom" && !connected.custom ? (
          <div className="ai-card">
            <h3>连接自定义端点</h3>
            <p>{status.custom?.configured ? "为你的问题选择一个模型。" : "在设置中输入服务器地址、可选密钥和模型。"}</p>
            <button className="btn primary" onClick={onSettings}>打开 AI 设置</button>
          </div>
        ) : (
          <>
            {provider === "chatgpt" && !status.chatgpt.welcomeSeen && (
              <div className="ai-card ai-welcome">
                <p><strong>已连接{status.chatgpt.email ? `（${status.chatgpt.email}）` : ""}。</strong>你在 Folio 中的提问将使用你的 ChatGPT 套餐。你可以在 ChatGPT 设置中管理用量。</p>
                <div className="ai-card-actions">
                  <a className="btn ghost" href={USAGE_URL} target="_blank" rel="noreferrer">管理用量</a>
                  <button className="btn primary" onClick={async () => { await ai.chatgptWelcomeSeen(); setStatus(await ai.status()); }}>知道了</button>
                </div>
              </div>
            )}
            {messages.length === 0 && (
              <div className="ai-empty">
                <p>可以向 <strong>{docName.replace(/\.pdf$/i, "")}</strong> 提问任何问题，或在文档中选中文本并选择 <em>向 AI 提问</em>。</p>
                <div className="suggestions">
                  {(context ? ["用简单的语言解释一下这段内容", "这为什么重要？", "总结这段内容"]
                    : ["总结这篇文档", "有哪些关键要点？", "还有哪些待解答的问题？"]).map((q) => (
                    <button key={q} className="suggestion" onClick={() => void send(q)}>{q}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.role === "user" ? (
                  <>
                    {m.context && <blockquote>第 {m.context.page} 页：{m.context.text.length > 220 ? m.context.text.slice(0, 220) + "…" : m.context.text}</blockquote>}
                    <p>{m.content}</p>
                  </>
                ) : m.error ? (
                  <div className="msg-error">
                    <p>{m.error.message}</p>
                    {m.error.code === "usage_limit" && provider === "chatgpt" && (
                      <a className="btn primary" href={m.error.link || USAGE_URL} target="_blank" rel="noreferrer">管理用量</a>
                    )}
                    {m.error.code === "signed_out" && provider === "chatgpt" && (
                      <button className="btn primary" onClick={signIn}>用 ChatGPT 继续</button>
                    )}
                  </div>
                ) : m.content ? (
                  <>
                    <Suspense fallback={<p style={{ whiteSpace: "pre-wrap" }}>{m.content}</p>}>
                      <AiMarkdown text={m.content} onPage={onGoToPage} />
                    </Suspense>
                    {(!busy || i < messages.length - 1) && <CopyResponse text={m.content} />}
                  </>
                ) : (
                  <div className="typing" aria-label="正在思考"><span /><span /><span /></div>
                )}
              </div>
            ))}
          </>
        )}
        {setupError && <div className="msg-error"><p>{setupError}</p></div>}
      </div>

      <footer className="ai-foot">
        {context && (
          <div className="context-chip">
            <span>第 {context.page} 页：“{context.text.length > 90 ? context.text.slice(0, 90) + "…" : context.text}”</span>
            <button onClick={onClearContext} aria-label="改为询问整篇文档" title="改为询问整篇文档">
              <Icon name="close" size={12} />
            </button>
          </div>
        )}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <textarea
            ref={inputRef}
            value={input}
            rows={2}
            disabled={!ready}
            placeholder={placeholder}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
          />
          {busy ? (
            <button type="button" className="send-btn" onClick={stop} title="停止" aria-label="停止">
              <Icon name="stop" size={15} />
            </button>
          ) : (
            <button type="submit" className="send-btn" disabled={!ready || !input.trim()} title="发送（Enter）" aria-label="发送">
              <Icon name="send" size={16} />
            </button>
          )}
        </form>
        {ready && (
          <div className="ai-meta">
            {askProvider === "gemini" || askProvider === "openrouter" || askProvider === "custom" ? <button className="link small router-model-link" title={model} onClick={onSettings}>{model}</button> :
            <select value={model} onChange={(e) => saveAiPreference(modelKey, e.target.value)} aria-label="模型">
              {(askProvider === "chatgpt" ? models : askProvider === "agy" ? agyModels : CLAUDE_MODELS).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>}
            {askProvider === "chatgpt" ? (
              <span>使用 ChatGPT 套餐 · <a href={USAGE_URL} target="_blank" rel="noreferrer">管理用量</a></span>
            ) : askProvider === "agy" ? <span>使用 Antigravity</span> : askProvider === "gemini" ? <span>由 Google 计费</span> : askProvider === "openrouter" ? <span>由 OpenRouter 计费</span> : askProvider === "custom" ? (
              <span title={status?.custom.baseUrl}>发送到 {status?.custom.configured ? new URL(status.custom.baseUrl).host : "你的端点"}</span>
            ) : (
              <span>{status?.claude.subscription ? "通过 Claude Code 使用你的 Claude 订阅" : "使用 Claude Code"}</span>
            )}
          </div>
        )}
      </footer>
      {confirmNew && createPortal(<NewConversationDialog onCancel={cancelNew} onConfirm={() => {
        setConfirmNew(false);
        setMessages([]);
        inputRef.current?.focus();
      }} />, document.body)}
    </aside>
  );
}

import { clearRecognizedText } from "./recent";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal } from "./Dialogs";
import { AGY_URL, CLAUDE_CODE_URL, PROVIDERS, savedGeminiMode, savedProvider, saveAiPreference, signInChatGPT, subscribeAiPreferences, USAGE_URL, type AiProvider } from "./ai";
import { OpenRouterSettings } from "./OpenRouterSettings";
import { GeminiSettings } from "./GeminiSettings";
import { CustomEndpointSettings } from "./CustomEndpointSettings";
import { updateSummary } from "./updates";
import { readSignatures } from "./signatures";
import { ScanLanguagePicker } from "./ScanLanguagePicker";
import type { ScanLanguage } from "./scanLanguage";
import { Icon } from "./icons";
import { clearStoredData, countStoredData, onStoredDataCleared, type StoredCategory } from "./recent";

/** One place for every Folio preference. */
interface Props {
  initialSection?: "General" | "Ask AI";
  theme: string;
  onTheme: (theme: "light" | "dark") => void;
  night: boolean;
  onNight: (on: boolean) => void;
  wheelPaging: boolean;
  onWheelPaging: (on: boolean) => void;
  scanLanguages: ScanLanguage[];
  onScanLanguages: (languages: ScanLanguage[]) => void;
  onOpenChangelog: () => void;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { id: T; name: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented small" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

const storedCategories = {
  notes: { label: "已保存的批注", action: "清除批注", question: "要清除所有已保存的批注吗？",
    detail: "这将永久移除 Folio 在此设备上保存的高亮、绘图、文本框、备注和书签。您的 PDF 文件将保留。" },
  ai: { label: "AI 问答对话", action: "清除聊天记录", question: "要清除所有已保存的聊天记录吗？",
    detail: "这将永久移除 Folio 在此设备上保存的 AI 问答对话。" },
} as const;

function StoredData() {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof countStoredData>> | null>(null);
  const [confirm, setConfirm] = useState<StoredCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const refresh = async () => {
      try {
        const next = await countStoredData();
        if (active) setCounts(next);
      } catch {
        if (active) setError("无法统计已存储的文档。请关闭后重新打开此分区再试。");
      }
    };
    void refresh();
    const stop = onStoredDataCleared(() => void refresh());
    return () => { active = false; stop(); };
  }, [open]);

  const cancel = () => { setConfirm(null); trigger.current?.focus(); };
  const clear = async (kind: StoredCategory) => {
    setBusy(true);
    setError("");
    try {
      await clearStoredData(kind);
      setCounts(current => current && { ...current, [kind]: 0 });
      setConfirm(null);
      summary.current?.focus();
    } catch { setError("无法清除已保存的数据。请重试。"); }
    finally { setBusy(false); }
  };

  return <details className="settings-section stored-data" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) { setConfirm(null); setError(""); setCounts(null); }
  }}>
    <summary ref={summary}><Icon name="chevronRight" size={15} />已存储数据</summary>
    {open && <div className="stored-body">
      <p className="stored-hint">包括已不在“最近使用”中的文档。</p>
      {(["notes", "ai"] as const).map(kind => {
        const { label, action } = storedCategories[kind];
        const count = counts?.[kind];
        return <Row key={kind} label={label} hint={count === undefined ? "…" : `${count} 个文档`}>
          <button className="btn ghost" disabled={!count || busy} onClick={event => {
            trigger.current = event.currentTarget;
            setError("");
            setConfirm(kind);
          }}>{action}…</button>
        </Row>;
      })}
      {confirm && <div key={confirm} className="stored-confirm" role="alertdialog" aria-labelledby="stored-question" aria-describedby="stored-detail"
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) cancel(); } }}>
        <strong id="stored-question">{storedCategories[confirm].question}</strong>
        <p id="stored-detail">{storedCategories[confirm].detail}</p>
        <button className="btn ghost" autoFocus disabled={busy} onClick={cancel}>取消</button>
        <button className="btn primary" disabled={busy} onClick={() => void clear(confirm)}>{storedCategories[confirm].action}</button>
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>}
  </details>;
}

export function SettingsDialog({ initialSection = "General", theme, onTheme, night, onNight, wheelPaging, onWheelPaging, scanLanguages, onScanLanguages, onOpenChangelog, onClose }: Props) {
  const desktop = window.folioDesktop;
  const ai = desktop?.ai;
  const [error, setError] = useState<string | null>(null);
  const [ocrCleared, setOcrCleared] = useState(false);
  const [section, setSection] = useState<"General" | "Ask AI" | "Storage">(initialSection);

  // Updates
  const [info, setInfo] = useState<Awaited<ReturnType<FolioDesktop["getAppInfo"]>> | null>(null);
  const [status, setStatus] = useState<UpdateStatus>({ state: "idle" });
  const [autoUpdate, setAutoUpdate] = useState<boolean | null>(null);
  const [savingUpdate, setSavingUpdate] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    desktop.getAppInfo().then((i) => { if (!cancelled) setInfo(i); }).catch(() => {});
    desktop.getAutoUpdateEnabled().then((on) => { if (!cancelled) setAutoUpdate(on); }).catch(() => {});
    const unsubscribe = desktop.onUpdateStatus(setStatus);
    return () => { cancelled = true; unsubscribe?.(); };
  }, [desktop]);
  // Installed Windows copies and Linux AppImages update themselves; Macs check and offer the download.
  const updatable = info?.mode === "installed" || info?.mode === "appimage";
  // Unsigned Mac builds only announce updates (with a download link); signed ones install them.
  const notifyOnly = !!info?.notifyOnly;

  // Ask AI
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [provider, setProvider] = useState(savedProvider);
  const geminiMode = useSyncExternalStore(subscribeAiPreferences, savedGeminiMode);
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => {
    if (section !== "Ask AI") return;
    let current = true;
    void ai?.status().then(value => { if (current) setAiStatus(value); })
      .catch(() => { if (current) setError("无法检查服务商连接。"); });
    return () => { current = false; };
  }, [ai, section]);

  const [signatures, setSignatures] = useState(readSignatures);

  return (
    <Modal title="设置" onClose={onClose}>
      <div className="settings">
        <nav className="settings-nav" aria-label="设置分区">
          {(["General", "Ask AI", "Storage"] as const).filter(name => name !== "Ask AI" || ai).map(name =>
            <button key={name} type="button" aria-current={section === name ? "page" : undefined}
              onClick={() => { setSection(name); setError(null); }}>{ { General: "通用", "Ask AI": "AI 问答", Storage: "存储" }[name] }</button>)}
        </nav>
        {section === "General" && <><Section title="外观">
          <Row label="主题">
            <Choice label="主题" value={theme === "dark" ? "dark" : "light"} onChange={onTheme}
              options={[{ id: "light", name: "浅色" }, { id: "dark", name: "深色" }]} />
          </Row>
          <Row label="PDF 深色模式" hint="夜间阅读时调暗明亮页面，图片颜色保持不变。">
            <Switch label="PDF 深色模式" checked={night} onChange={onNight} />
          </Row>
        </Section>

        <Section title="阅读">
          <Row label="每次滚动一页" hint="每滚一次滚轮或轻触板滑动就翻一页。">
            <Switch label="每次滚动一页" checked={wheelPaging} onChange={onWheelPaging} />
          </Row>
          <Row label="扫描语言" hint="下载一次语言包，即可离线识别扫描文档。">
            <ScanLanguagePicker value={scanLanguages} onChange={onScanLanguages} />
          </Row>
        </Section>

        </>}

        {ai && section === "Ask AI" && (
          <section className="settings-section">
            <Row label="服务商">
              <select aria-label="AI 问答服务商" className="ai-provider" value={provider} onChange={event => {
                const next = event.target.value as AiProvider;
                setProvider(next); setError(null); saveAiPreference("folio:ai-provider", next);
              }}>{Object.entries(PROVIDERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
            </Row>
            {provider === "chatgpt" && <Row
              label="ChatGPT"
              hint={!aiStatus ? "正在检查…" : aiStatus.chatgpt.connected
                ? <>已登录{aiStatus.chatgpt.email ? `（${aiStatus.chatgpt.email}）` : ""}。使用您的 ChatGPT 套餐 · <a href={USAGE_URL} target="_blank" rel="noreferrer">管理用量</a></>
                : "使用您的 ChatGPT 套餐（Go、Plus 或 Pro）。无需 API 密钥。"}
            >
              {aiStatus?.chatgpt.connected ? (
                <button className="btn ghost" onClick={async () => setAiStatus({ ...aiStatus, chatgpt: await ai!.signOutChatGPT() })}>退出登录</button>
              ) : (
                <button className="btn primary" disabled={!aiStatus} onClick={async () => {
                  setSigningIn(true);
                  setError(null);
                  const result = await signInChatGPT(ai!);
                  setSigningIn(false);
                  setError(result.error);
                  setAiStatus(result.status);
                }}>{signingIn ? "再次打开登录页面" : "使用 ChatGPT 继续"}</button>
              )}
            </Row>}
            {provider === "claude" && <Row
              label="Claude"
              hint={!aiStatus ? "正在检查…" : !aiStatus.claude.installed
                ? <>通过 <a href={CLAUDE_CODE_URL} target="_blank" rel="noreferrer">Claude Code</a> 使用您的 Claude 订阅。安装后登录一次即可。</>
                : aiStatus.claude.loggedIn
                  ? `Claude Code ${aiStatus.claude.version ?? ""} 已登录${aiStatus.claude.subscription ? "，使用您的 Claude 订阅" : ""}。`
                  : "Claude Code 已安装但尚未登录。请在终端运行 claude 并登录。"}
            >
              <button className="btn ghost" disabled={!aiStatus} onClick={async () => setAiStatus({ ...aiStatus!, claude: await ai!.recheckClaude() })}>重新检查</button>
            </Row>}
            {provider === "gemini" && <>
              <Row label="连接">
                <Choice label="Gemini 连接" value={geminiMode} onChange={next => { setError(null); saveAiPreference("folio:ai-gemini-mode", next); }}
                  options={[{ id: "agy", name: "Antigravity" }, { id: "api", name: "API 密钥" }]} />
              </Row>
              {geminiMode === "agy" ? <Row
                label="Antigravity"
                hint={!aiStatus ? "正在检查…" : !aiStatus.agy?.installed
                  ? <>通过 <a href={AGY_URL} target="_blank" rel="noreferrer">Antigravity CLI</a> (<code>agy</code>) 使用您的 Google AI 订阅。安装后登录一次即可。</>
                  : aiStatus.agy.loggedIn
                    ? `${`Antigravity CLI ${aiStatus.agy.version ?? ""}`.trim()} 已登录。`
                    : "Antigravity CLI 已安装但尚未登录。请在终端运行 agy 并登录。"}
              >
                <button className="btn ghost" disabled={!aiStatus} onClick={async () => setAiStatus({ ...aiStatus!, agy: await ai!.recheckAgy() })}>重新检查</button>
              </Row> : (aiStatus ? <GeminiSettings ai={ai} configured={!!aiStatus.gemini?.configured}
                onConfigured={configured => setAiStatus({ ...aiStatus, gemini: { configured } })} /> : <p className="settings-hint">正在检查连接…</p>)}
            </>}
            {provider === "openrouter" && (aiStatus ? <OpenRouterSettings ai={ai} configured={!!aiStatus.openrouter?.configured}
              onConfigured={configured => setAiStatus({ ...aiStatus, openrouter: { configured } })} /> : <p className="settings-hint">正在检查连接…</p>)}
            {provider === "custom" && (aiStatus ? <CustomEndpointSettings ai={ai} status={aiStatus.custom}
              onStatus={custom => setAiStatus({ ...aiStatus, custom })} /> : <p className="settings-hint">正在检查连接…</p>)}
          </section>
        )}

        {section === "Storage" && <><StoredData /><Section title="识别文本">
          <Row label="已保存的识别文本" hint={ocrCleared ? "已保存的识别文本已移除。" : "识别文本存储在此设备上，以便之后搜索。"}>
            <button className="btn ghost" onClick={async () => {
              try { await clearRecognizedText(); setOcrCleared(true); setError(null); }
              catch { setError("无法清除已保存的识别文本。请重试。"); }
            }}>清除已保存的文本</button>
          </Row>
        </Section>

        <Section title="签名">
          <p className="search-hint">{signatures.length ? "已保存在此设备上，未加密。" : "暂无已保存的签名。签署文档时可以记住一个签名。"}</p>
          {signatures.map(signature => <Row key={signature.key} label={signature.name}
            hint={<img className="settings-signature-preview" src={signature.url} alt="" />}>
            <button className="btn ghost" aria-label={`忘记 ${signature.name}`} onClick={() => {
              try { localStorage.removeItem(signature.key); setSignatures(readSignatures()); setError(null); }
              catch { setError("无法忘记该签名。请重试。"); }
            }}>忘记</button>
          </Row>)}
        </Section></>}

        {desktop && section === "General" && (
          <Section title="更新">
            {updatable && (
              <Row label="自动更新" hint={autoUpdate === false
                ? "已关闭：不会在后台检查或下载。您仍可手动检查。"
                : notifyOnly
                  ? "Folio 会检查新版本并通知您；可从发布页面下载。"
                  : "在后台下载更新，并在 Folio 关闭时安装。"}>
                <Switch label="自动更新" checked={autoUpdate === true} disabled={autoUpdate === null || savingUpdate} onChange={async (on) => {
                  setSavingUpdate(true);
                  setError(null);
                  try { setAutoUpdate(await desktop.setAutoUpdateEnabled(on)); }
                  catch { setError("无法保存更新设置。请重试。"); }
                  finally { setSavingUpdate(false); }
                }} />
              </Row>
            )}
            <Row label={`Folio ${info?.version ?? ""}`.trim()} hint={updateSummary(status) || (status.checkedAt ? `上次检查于 ${new Date(status.checkedAt).toLocaleString()}` : undefined)}>
              {updatable ? (
                <button className="btn ghost" disabled={status.state === "checking" || status.state === "downloading"}
                  onClick={() => status.state === "ready" ? desktop.installUpdate() : status.state === "available" ? void desktop.openDownload() : desktop.checkForUpdates()}>
                  {status.state === "ready" ? "重启并更新" : status.state === "available" ? `下载 ${status.version}` : "检查更新"}
                </button>
              ) : null}
            </Row>
          </Section>
        )}

        {section === "General" && <Section title="关于">
          <Row label="最新更新" hint="Folio 每个版本的变更。">
            <button className="btn ghost" onClick={onOpenChangelog}>查看更新日志</button>
          </Row>
        </Section>}

        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  );
}

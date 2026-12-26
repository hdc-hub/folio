import { useEffect, useRef, useState } from "react";
import { saveAiPreference } from "./ai";
import { readSetting } from "./preferences";

const ROUTER_ID = /^[a-z\d_~@.-]+\/[a-z\d_:./~@-]+$/i;

interface PickerProps {
  /** Where the chosen model is saved; the Ask AI panel reads the same key. */
  storageKey: string;
  load: () => Promise<{ models?: OpenRouterModel[]; error?: string }>;
  validId: (id: string) => boolean;
  idExample: string;
}

/** Searches the provider's models, or takes a typed model ID. Shared by Gemini, OpenRouter and custom endpoints. */
export function ModelPicker({ storageKey, load, validId, idExample }: PickerProps) {
  const [model, setModel] = useState(() => readSetting(storageKey) ?? "");
  const [editing, setEditing] = useState(!model);
  const [query, setQuery] = useState("");
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!editing) return;
    let current = true;
    setLoading(true);
    setError("");
    load().then(result => {
      if (!current) return;
      setModels(result.models ?? []);
      setError(result.error ?? "");
    }).catch(() => { if (current) setError("无法加载模型。您可以输入模型 ID。"); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [load, editing]);
  const select = (id: string) => {
    saveAiPreference(storageKey, id);
    setModel(id); setEditing(false); setQuery("");
  };
  const typed = query.trim();
  const matches = models.filter(m => (m.name + " " + m.id).toLowerCase().includes(typed.toLowerCase()));
  const custom = validId(typed) && !models.some(m => m.id === typed);
  if (!editing) return <div className="settings-row"><div className="settings-label"><span>模型</span><small>{model}</small></div>
    <button className="btn ghost" onClick={() => setEditing(true)}>更换模型</button></div>;
  return <div className="router-model-picker">
    <label htmlFor="router-model">模型</label>
    <input id="router-model" type="search" placeholder="搜索模型或输入 ID" maxLength={256} value={query}
      onChange={event => setQuery(event.target.value)} />
    <div className="router-models" aria-label="可用模型">
      {matches.map(m => <button key={m.id} onClick={() => select(m.id)}>
        <span>{m.name}<small>{m.id}</small></span>
        {m.contextLength && <small title="上下文窗口（token）">{m.contextLength.toLocaleString()} token</small>}
      </button>)}
      {custom && <button onClick={() => select(typed)}>使用 {typed}</button>}
    </div>
    {loading && <small role="status">正在加载模型…</small>}
    {!loading && !error && !matches.length && !custom && <small>暂无匹配的模型。您可以输入 ID，例如 {idExample}。</small>}
    {error && <small role="status">{error}</small>}
    {model && <button className="link small" onClick={() => { setEditing(false); setQuery(""); }}>取消</button>}
  </div>;
}

export function OpenRouterSettings({ ai, configured, onConfigured }: { ai: FolioAi; configured: boolean; onConfigured: (configured: boolean) => void }) {
  const key = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const act = async (action: "save" | "check" | "remove") => {
    const value = action === "save" ? key.current?.value.trim() : undefined;
    if (key.current) key.current.value = "";
    setNotice(""); setError(""); setBusy(true);
    try {
      const result = await ai.openRouterKey(action, value);
      if (!result.ok) { setError(result.error || "无法更新 OpenRouter 密钥。"); return; }
      onConfigured(!!result.configured);
      setEditing(false);
      setNotice(action === "check" ? "连接已验证。" : "");
      if (action !== "check") saveAiPreference("folio:ai-key-revision", crypto.randomUUID());
    } catch { setError("无法更新 OpenRouter 密钥。请重试。"); }
    finally { setBusy(false); }
  };
  return <div className="router-settings">
    <p className="settings-hint">OpenRouter 会向您的账户收费。您提问时，OpenRouter 及为您提供模型的服务商会接收您所问的文本及对话内容。</p>
    {configured && !editing ? <div className="settings-row">
      <div className="settings-label"><span>API 密钥</span><small>安全地存储在此设备上。</small></div>
      <button className="link small" disabled={busy} onClick={() => { setEditing(true); setNotice(""); setError(""); }}>管理密钥</button>
      <button className="btn ghost" disabled={busy} onClick={() => void act("check")}>{busy ? "正在检查…" : "检查连接"}</button>
    </div> : <form className="router-key" onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <label htmlFor="router-key">{configured ? "替换的 API 密钥" : "API 密钥"}</label>
      <div><input ref={key} id="router-key" type="password" autoComplete="off" spellCheck={false} maxLength={512} required
        placeholder="粘贴您的 OpenRouter 密钥" disabled={busy} />
        <button className="btn primary" disabled={busy}>{busy ? "正在检查…" : "验证并保存"}</button></div>
      {configured && <div className="router-key-actions">
        <button type="button" className="link small" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>取消</button>
        <button type="button" className="link small" disabled={busy} onClick={() => void act("remove")}>移除已保存的密钥</button>
      </div>}
    </form>}
    {notice && <p role="status" className="settings-hint">{notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {configured && <ModelPicker storageKey="folio:ai-model:openrouter" load={ai.openRouterModels} validId={id => ROUTER_ID.test(id)} idExample="provider/model" />}
  </div>;
}

import { useRef, useState } from "react";
import { GEMINI_KEYS_URL, saveAiPreference } from "./ai";
import { ModelPicker } from "./OpenRouterSettings";

const GEMINI_ID = /^[a-z\d][a-z\d._-]{0,127}$/i;

export function GeminiSettings({ ai, configured, onConfigured }: { ai: FolioAi; configured: boolean; onConfigured: (configured: boolean) => void }) {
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
      const result = await ai.geminiKey(action, value);
      if (!result.ok) { setError(result.error || "无法更新 Gemini 密钥。"); return; }
      onConfigured(!!result.configured);
      setEditing(false);
      setNotice(action === "check" ? "连接已验证。" : "");
      if (action !== "check") saveAiPreference("folio:ai-key-revision", crypto.randomUUID());
    } catch { setError("无法更新 Gemini 密钥。请重试。"); }
    finally { setBusy(false); }
  };
  return <div className="router-settings">
    <p className="settings-hint">Google 会对您的 Gemini API 密钥收费。您提问时，Google 会接收您所问的文本及对话内容。{" "}
      <a href={GEMINI_KEYS_URL} target="_blank" rel="noreferrer">在 Google AI Studio 获取密钥</a>。</p>
    {configured && !editing ? <div className="settings-row">
      <div className="settings-label"><span>API 密钥</span><small>安全地存储在此设备上。</small></div>
      <button className="link small" disabled={busy} onClick={() => { setEditing(true); setNotice(""); setError(""); }}>管理密钥</button>
      <button className="btn ghost" disabled={busy} onClick={() => void act("check")}>{busy ? "正在检查…" : "检查连接"}</button>
    </div> : <form className="router-key" onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <label htmlFor="gemini-key">{configured ? "替换的 API 密钥" : "API 密钥"}</label>
      <div><input ref={key} id="gemini-key" type="password" autoComplete="off" spellCheck={false} maxLength={512} required
        placeholder="粘贴您的 Gemini API 密钥" disabled={busy} />
        <button className="btn primary" disabled={busy}>{busy ? "正在检查…" : "验证并保存"}</button></div>
      {configured && <div className="router-key-actions">
        <button type="button" className="link small" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>取消</button>
        <button type="button" className="link small" disabled={busy} onClick={() => void act("remove")}>移除已保存的密钥</button>
      </div>}
    </form>}
    {notice && <p role="status" className="settings-hint">{notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {configured && <ModelPicker storageKey="folio:ai-model:gemini" load={ai.geminiModels}
      validId={id => GEMINI_ID.test(id) && !id.includes("..")} idExample="gemini-2.5-flash" />}
  </div>;
}

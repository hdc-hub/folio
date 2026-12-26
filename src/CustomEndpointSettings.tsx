import { useRef, useState } from "react";
import { saveAiPreference } from "./ai";
import { ModelPicker } from "./OpenRouterSettings";

// Model IDs vary by server ("llama3.1:8b", "glm-5", "accounts/x/models/y"); only spaces and control characters are ruled out.
const MODEL_ID = /^[\x21-\x7e]{1,256}$/;

export function CustomEndpointSettings({ ai, status, onStatus }: { ai: FolioAi; status: CustomEndpointStatus; onStatus: (status: CustomEndpointStatus) => void }) {
  const address = useRef<HTMLInputElement>(null);
  const key = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const act = async (action: "save" | "check" | "remove") => {
    const input = action === "save" ? { baseUrl: address.current?.value.trim() ?? "", key: key.current?.value.trim() ?? "" } : undefined;
    if (key.current) key.current.value = "";
    setNotice(""); setError(""); setBusy(true);
    try {
      const result = await ai.customEndpoint(action, input);
      if (!result.ok || !result.status) { setError(result.error || "无法更新端点。"); return; }
      // A model ID belongs to one server, so a new address starts with a fresh choice.
      if (result.status.baseUrl !== status.baseUrl) saveAiPreference("folio:ai-model:custom", "");
      onStatus(result.status);
      setEditing(false);
      setNotice(action === "check" ? "连接已验证。" : "");
      if (action !== "check") saveAiPreference("folio:ai-key-revision", crypto.randomUUID());
    } catch { setError("无法更新端点。请重试。"); }
    finally { setBusy(false); }
  };
  return <div className="router-settings">
    <p className="settings-hint">可使用任何接受 OpenAI 风格 Chat Completions 的服务器：服务商的 API、公司网关，或运行在此计算机上的模型。除此计算机或本地网络外，地址必须使用 https；在后者范围内，Folio 会先询问。您提问时，该服务器会接收您所问的文本及对话内容，并适用该服务器自身的条款与收费。</p>
    {status.configured && !editing ? <div className="settings-row">
      <div className="settings-label"><span>端点</span><small title={status.baseUrl}>{status.baseUrl}{status.hasKey ? " · 密钥安全地存储在此设备上" : ""}</small></div>
      <button className="link small" disabled={busy} onClick={() => { setEditing(true); setNotice(""); setError(""); }}>更改端点</button>
      <button className="btn ghost" disabled={busy} onClick={() => void act("check")}>{busy ? "正在检查…" : "检查连接"}</button>
    </div> : <form className="router-key" onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <label htmlFor="endpoint-url">基础 URL</label>
      <input ref={address} id="endpoint-url" type="url" autoComplete="off" spellCheck={false} maxLength={512} required disabled={busy}
        placeholder="https://api.example.com/v1" defaultValue={status.baseUrl} />
      <label htmlFor="endpoint-key">API 密钥（可选）</label>
      <div><input ref={key} id="endpoint-key" type="password" autoComplete="off" spellCheck={false} maxLength={1024} disabled={busy}
        placeholder={status.hasKey ? "再次输入密钥以继续使用" : "如果服务器不需要，可留空"} />
        <button className="btn primary" disabled={busy}>{busy ? "正在检查…" : "连接"}</button></div>
      {status.configured && <div className="router-key-actions">
        <button type="button" className="link small" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>取消</button>
        <button type="button" className="link small" disabled={busy} onClick={() => void act("remove")}>移除端点</button>
      </div>}
    </form>}
    {notice && <p role="status" className="settings-hint">{notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {status.configured && <ModelPicker key={status.baseUrl} storageKey="folio:ai-model:custom" load={ai.customModels}
      validId={id => MODEL_ID.test(id)} idExample="llama3.1:8b" />}
  </div>;
}

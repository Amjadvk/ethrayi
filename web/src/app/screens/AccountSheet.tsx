import { useEffect, useRef, useState } from "react";
import { api, ApiError, signedOutEvent } from "../api";
import { Avatar, Icon, NavButton, noAutocorrect, Notice, Sheet, Toggle } from "../components/ui";
import { addPasskey, keepPrepared, passkeysSupported } from "../passkey";
import { providerOf } from "../providers";
import { pop, setSoundOn, soundOn } from "../sound";
import { useStore } from "../store";

export function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [sound, setSound] = useState(soundOn);
  const [model, setModel] = useState(store.me.model ?? "");
  const [savedModel, setSavedModel] = useState(store.me.model ?? "");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const kind = store.me.kind;
  const provider = providerOf(kind);
  const onPhone = store.me.storage === "device";
  const canFaceId = kind !== "chatgpt" && passkeysSupported();
  const [passkeys, setPasskeys] = useState(store.me.passkeys ?? 0);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceNote, setFaceNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => (open && canFaceId ? keepPrepared("register") : undefined), [open, canFaceId]);

  /** Must run inside the tap: Safari only opens Face ID from a fresh gesture. */
  const setUpFaceId = async () => {
    setFaceBusy(true); setFaceNote(null);
    const result = await addPasskey();
    if (result === "ok") { setPasskeys((n) => n + 1); setFaceNote({ tone: "ok", text: "Face ID sign-in is on. Next time, tap Sign in with Face ID, no key needed." }); }
    else if (result !== "cancelled") setFaceNote({ tone: result.startsWith("Face ID sign-in is already") ? "ok" : "error", text: result });
    setFaceBusy(false);
  };

  const leave = async (path: "/auth/signout" | "/auth/forget") => {
    await fetch(path, { method: "POST", credentials: "same-origin" }).catch(() => {});
    store.setFlow(null);
    window.dispatchEvent(new Event(signedOutEvent));
  };
  const saveName = async () => {
    if (!name.trim()) return;
    if (store.you) await store.renamePerson(store.you.id, name); else await store.setYou(name);
    setEditing(false);
  };
  const saveModel = async (value: string) => {
    const next = value.trim();
    setMessage(null);
    try {
      await api("/api/settings", { method: "PUT", body: { model: next || null } });
      setModel(next); setSavedModel(next);
      setMessage({ tone: "ok", text: next ? `Bills are now read with ${next}.` : `Back to the default, ${store.me.defaultModel}.` });
    } catch (e) { setMessage({ tone: "error", text: (e as ApiError).message }); }
  };

  /** Saves everything to a file: the share sheet on iPhone (Save to Files), a download elsewhere. */
  const exportBackup = async () => {
    setMessage(null);
    const backup = store.exportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 1)], { type: "application/json" });
    const fileName = `ethrayi-backup-${backup.exportedAt.slice(0, 10)}.json`;
    const asFile = new File([blob], fileName, { type: "application/json" });
    try {
      if (navigator.canShare?.({ files: [asFile] })) { await navigator.share({ files: [asFile], title: "Ethrayi backup" }); return; }
    } catch (e) { if ((e as Error).name === "AbortError") return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = fileName; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const importBackup = async (picked: File | undefined) => {
    if (!picked) return;
    setMessage(null);
    try {
      const count = await store.importBackup(await picked.text());
      setMessage({ tone: "ok", text: `Restored. ${count} ${count === 1 ? "split" : "splits"} in that backup, merged with what's here.` });
    } catch (e) { setMessage({ tone: "error", text: (e as Error).message }); }
    if (file.current) file.current.value = "";
  };

  return (
    <Sheet open={open} title="Account" onDismiss={onClose} right={<NavButton bold onClick={onClose}>Done</NavButton>}>
      <div className="group-label">You</div>
      <div className="group">
        {editing ? (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void saveName(); }}>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoCapitalize="words" {...noAutocorrect} />
            <button type="submit" className="btn sm primary" disabled={!name.trim()}>Save</button>
          </form>
        ) : (
          <button type="button" className="row with-avatar" onClick={() => { setName(store.you?.name ?? ""); setEditing(true); }}>
            {store.you ? <Avatar name={store.you.name} colorIndex={store.you.colorIndex} you /> : <span className="icon-btn"><Icon name="person" /></span>}
            <span className="grow">{store.you?.name ?? "Add your name"}</span>
            <span className="t-foot c2">Added to every split</span>
          </button>
        )}
      </div>

      {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}

      <div className="group-label">Reading bills</div>
      <div className="group">
        <div className="row"><span className="grow">Connected with</span><span className="value">{kind === "chatgpt" ? store.me.email ?? "ChatGPT" : `${provider?.name ?? "API"} key`}</span></div>
        {kind !== "chatgpt" && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void saveModel(model); }}>
            <span className="none">Model</span>
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={store.me.defaultModel || "Default"} aria-label="Model"
              autoCapitalize="off" autoComplete="off" {...noAutocorrect} className="right" />
            {model.trim() !== savedModel && <button type="submit" className="btn sm primary">Save</button>}
          </form>
        )}
        {provider && (
          <div className="row">
            <div className="chips">
              {provider.models.map((m) => (
                <button key={m} type="button" className={`chip text${(savedModel || store.me.defaultModel) === m ? " on" : ""}`} onClick={() => void saveModel(m === store.me.defaultModel ? "" : m)}>{m}</button>
              ))}
            </div>
          </div>
        )}
        {provider && <a className="row action" href={provider.usageUrl} target="_blank" rel="noreferrer"><span className="grow">Manage usage</span><Icon name="external" /></a>}
      </div>
      <p className="group-note">Any model name your provider offers works here. Empty means the default, {store.me.defaultModel || "the provider's own"}.</p>

      {canFaceId && (<>
        <div className="group-label">Sign-in</div>
        <div className="group">
          <button type="button" className="row action" disabled={faceBusy} onClick={() => void setUpFaceId()}>
            <Icon name="faceId" /><span className="grow">Face ID sign-in</span>
            <span className="value">{faceBusy ? <span className="spinner" /> : passkeys > 0 ? "On" : "Set up"}</span>
          </button>
        </div>
        {faceNote && <div className="mt-2"><Notice tone={faceNote.tone}>{faceNote.text}</Notice></div>}
        <p className="group-note">Signs you back into this account with Face ID, without pasting your key. Works on any iPhone with your iCloud Keychain.</p>
      </>)}

      <div className="group-label">Your data</div>
      <div className="group">
        <div className="row"><span className="grow">Saved</span><span className="value">{onPhone ? "On this phone only" : "On your Ethrayi server"}</span></div>
        <button type="button" className="row action" onClick={() => void exportBackup()}><Icon name="download" /><span className="grow">Export backup</span></button>
        {onPhone && (
          <button type="button" className="row action" onClick={() => file.current?.click()}><Icon name="upload" /><span className="grow">Restore from backup</span></button>
        )}
      </div>
      <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void importBackup(e.target.files?.[0])} />
      <p className="group-note">{onPhone
        ? "Your people, groups and history never leave this phone. Export a backup to keep a copy or move to a new phone."
        : "Your people, groups and history are stored on your Ethrayi server."}</p>

      <div className="group-label">Feel</div>
      <div className="group">
        <div className="row"><span className="grow">Sounds<span className="t-foot c2 block">Whooshes and pops. Follows the silent switch.</span></span>
          <Toggle label="Sounds" checked={sound} onChange={(on) => { setSoundOn(on); setSound(on); if (on) pop(); }} />
        </div>
      </div>

      <div className="group-label">Install</div>
      <div className="group"><div className="row t-sub c2">In Safari, tap Share, then Add to Home Screen. Ethrayi opens full-screen like an app.</div></div>

      <div className="group spaced">
        <button type="button" className="row action" onClick={() => void leave("/auth/signout")}>Sign Out</button>
        {kind === "chatgpt" && <button type="button" className="row action" onClick={() => void leave("/auth/forget")}>Use a Different Account</button>}
      </div>
      <p className="group-note">{onPhone ? "Signing out keeps this phone's data. Sign in with Face ID or the same key to see it again." : "Bill photos are never stored."}</p>
      <p className="group-note">Version {__BUILD__}</p>
    </Sheet>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import type { Status } from "./types";

export function Dialog({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={box}
      className={wide ? "dialog wide" : "dialog"}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => e.target === box.current && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button className="quiet" onClick={onClose}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Notice({ text, onClose, close = "Dismiss" }: {
  text: string; onClose: () => void; close?: string;
}) {
  return (
    <div className="notice" role="alert">
      <p>{text}</p>
      <button onClick={onClose}>{close}</button>
    </div>
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="choice" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FilePick({ accept, onPick, children, disabled }: {
  accept: string; onPick: (file: File) => void; children: ReactNode; disabled?: boolean;
}) {
  return (
    <label className={disabled ? "button off" : "button"}>
      {children}
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

export function Keys({ status, onStatus, onClose }: {
  status: Status; onStatus: (status: Status) => void; onClose: () => void;
}) {
  const [google, setGoogle] = useState("");
  const [pexels, setPexels] = useState("");
  const [error, setError] = useState("");
  const save = async (keys: { google?: string; pexels?: string }) => {
    try {
      onStatus(await api.keys(keys));
      setGoogle("");
      setPexels("");
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const row = (
    name: "google" | "pexels", title: string, on: boolean, use: string, site: string,
    value: string, set: (v: string) => void,
  ) => (
    <section className="key">
      <h3>{title}</h3>
      <p>{use} <a href={site} target="_blank" rel="noreferrer">Get a free key</a></p>
      {on ? (
        <div className="row">
          <span className="grow">A key is saved.</span>
          <button onClick={() => save({ [name]: "" })}>Remove key</button>
        </div>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) void save({ [name]: value.trim() });
          }}
        >
          <input
            type="password" autoComplete="off" aria-label={`${title} key`} placeholder="Paste the key"
            value={value} onChange={(e) => set(e.target.value)}
          />
          <button className="dark" disabled={!value.trim()}>Save key</button>
        </form>
      )}
    </section>
  );
  return (
    <Dialog title="Keys" onClose={onClose}>
      <p className="hint">Both are optional. They are stored in a file on this computer and only sent to the service they belong to.</p>
      {row("google", "Gemini", status.gemini,
        "Writes scripts, and picks better scenes and picture searches.",
        "https://aistudio.google.com/apikey", google, setGoogle)}
      {row("pexels", "Pexels", status.pexels,
        "Finds better photos, and video clips. Without it, free photo searches stop at 10 a day.",
        "https://www.pexels.com/api/", pexels, setPexels)}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}

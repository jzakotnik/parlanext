"use client";
import { useEffect, useRef, useState } from "react";

export default function EmailDraftDialog({ initialText, anzahlFundstellen, onClose }: {
  initialText: string; anzahlFundstellen: number; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initialText);
  const [message, setMessage] = useState("");
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  async function copy() {
    setCopying(true); setMessage("");
    try {
      await navigator.clipboard.writeText(text);
      setMessage("E-Mail-Text kopiert.");
    } catch {
      textarea.current?.focus();
      textarea.current?.select();
      setMessage("Automatisches Kopieren ist hier nicht möglich. Der Text ist markiert – bitte mit der Kopierfunktion deines Geräts kopieren.");
    } finally { setCopying(false); }
  }

  return (
    <dialog ref={dialog} className="email-dialog" aria-labelledby="email-title" aria-describedby="email-help" onClose={onClose}>
      <div className="row">
        <h2 id="email-title">E-Mail-Entwurf</h2>
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={() => dialog.current?.close()}>Schließen</button>
      </div>
      <p id="email-help">
        Dein Template mit allen Teilfragen und {anzahlFundstellen} Fundstelle{anzahlFundstellen === 1 ? "" : "n"}.
        {" "}Du kannst den gesamten Text bearbeiten, etwa Anrede, Frist, Federführung und Name.
      </p>
      <label className="sr" htmlFor="email-text">E-Mail-Text</label>
      <textarea ref={textarea} id="email-text" value={text} spellCheck lang="de"
        onChange={(e) => { setText(e.target.value); setMessage(""); }} />
      <div className="row">
        <button type="button" className="btn primary" onClick={copy} disabled={copying || !text.trim()}>
          {copying ? "Wird kopiert …" : "E-Mail-Text kopieren"}
        </button>
        <span className="email-copy-status" role="status">{message}</span>
      </div>
    </dialog>
  );
}

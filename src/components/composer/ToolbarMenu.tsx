"use client";

import { handleSignIn } from "@/app/actions/auth";
import LRButton from "@/components/ui/LRButton";
import { FEEDBACK_MAX_LENGTH } from "@/lib/feedback";
import { useEffect, useRef, useState } from "react";
import { MdMoreHoriz } from "react-icons/md";
import ModalShell from "../applications/ModalShell";

const menuItem = "block w-full cursor-pointer default-radius px-3 py-1.5 text-left text-sm text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40";

// The "⋯" menu at the right end of the composer toolbar: Send feedback,
// Keyboard shortcuts, Clear circuit.
export default function ToolbarMenu({
  buttonClassName,
  isAuthenticated,
  userEmail,
  canClear,
  onShortcuts,
  onClear,
}: {
  buttonClassName: string;
  /** Feedback is for signed-in users; signed out, the form is replaced by a log-in link. */
  isAuthenticated: boolean;
  /** Prefills the feedback form's email. */
  userEmail: string | null;
  canClear: boolean;
  onShortcuts: () => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        className={buttonClassName}
        aria-label="More"
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MdMoreHoriz />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-52 default-radius border border-gray-200 bg-white p-1 shadow-lg">
          <button type="button" role="menuitem" className={menuItem} onClick={choose(() => setFeedbackOpen(true))}>
            Send feedback
          </button>
          <button type="button" role="menuitem" className={menuItem} onClick={choose(onShortcuts)}>
            Keyboard shortcuts
          </button>
          <button type="button" role="menuitem" className={menuItem} onClick={choose(onClear)} disabled={!canClear}>
            Clear circuit
          </button>
        </div>
      )}
      {feedbackOpen &&
        (isAuthenticated ? (
          <FeedbackModal userEmail={userEmail} onClose={() => setFeedbackOpen(false)} />
        ) : (
          <ModalShell title="Send feedback" onClose={() => setFeedbackOpen(false)} maxWidth="max-w-md">
            <p className="mt-6 text-sm text-gray-600" data-feedback-login>
              <button type="button" onClick={() => handleSignIn()} className="brand-link cursor-pointer" autoFocus>
                Log in
              </button>{" "}
              to send feedback
            </p>
          </ModalShell>
        ))}
    </div>
  );
}

function FeedbackModal({ userEmail, onClose }: { userEmail: string | null; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState(userEmail ?? "");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!message.trim() || status === "sending") return;
    setStatus("sending");
    setError(null);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, email: email.trim() || undefined, page: window.location.pathname }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Feedback can't be sent right now.");
      }
      setStatus("sent");
    } catch (err) {
      setStatus("idle");
      setError(err instanceof Error ? err.message : "Feedback can't be sent right now.");
    }
  }

  return (
    <ModalShell title="Send feedback" onClose={onClose} maxWidth="max-w-md">
      {status === "sent" ? (
        <div className="mt-6 space-y-4" data-feedback-sent>
          <p className="text-sm text-gray-700">Thanks, feedback sent.</p>
          <LRButton variant="primary" onClick={onClose}>
            Close
          </LRButton>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Message</span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={FEEDBACK_MAX_LENGTH}
              rows={5}
              required
              autoFocus
              className="default-radius w-full border border-gray-200 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Email (optional)</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="default-radius w-full border border-gray-200 px-3 py-2 text-sm"
            />
          </label>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <LRButton variant="primary" type="submit" className="w-full" disabled={!message.trim() || status === "sending"}>
            {status === "sending" ? "Sending…" : "Send"}
          </LRButton>
        </form>
      )}
    </ModalShell>
  );
}

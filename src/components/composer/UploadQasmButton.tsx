"use client";

// Upload circuit: opens an OpenQASM 2 or 3 file (.qasm only) and hands the
// circuit it describes to the caller (lib/composer/qasm.ts reads it).
//
// Not on the composer page yet. To add it, in Composer.tsx:
//
//   const [uploadNotice, setUploadNotice] = useState<UploadNotice | null>(null);
//
//   // In the toolbar, after <TemplatesMenu> (whose onLoad should also call setUploadNotice(null)):
//   <UploadQasmButton
//     className={toolButton}
//     maxQubits={maxQubits}
//     onLoad={(loaded, notes) => {
//       // No name: an uploaded file isn't a template, so jobs don't record one.
//       dispatch({ type: "template", circuit: loaded });
//       setSelectedId(null);
//       setPending(null);
//       setUploadNotice(notes.length ? { kind: "info", text: notes.join(" ") } : null);
//     }}
//     onError={(text) => setUploadNotice({ kind: "error", text })}
//   />
//
//   // Under the toolbar, above the palette and grid:
//   {uploadNotice && (
//     <UploadNoticeBanner notice={uploadNotice} onDismiss={() => setUploadNotice(null)} />
//   )}

import type { Circuit } from "@/lib/composer/circuit";
import { newGateId } from "@/lib/composer/editor";
import {
  isQasmFileName,
  parseQasm,
  QASM_MAX_BYTES,
  QasmImportError,
} from "@/lib/composer/qasm";
import LRButton from "@/components/ui/LRButton";
import { useRef } from "react";
import { MdUploadFile } from "react-icons/md";

/** Result of the last upload worth showing: why it failed, or what changed on the way in. */
export interface UploadNotice {
  kind: "error" | "info";
  text: string;
}

export default function UploadQasmButton({
  maxQubits,
  onLoad,
  onText,
  onError,
  className,
  label = "Upload circuit",
}: {
  /** The editor's qubit limit; larger circuits are refused. */
  maxQubits: number;
  /** A circuit was read; `notes` say what changed on the way in (empty when nothing did). */
  onLoad?: (circuit: Circuit, notes: string[]) => void;
  /** Hands over the file's text unparsed instead (the OpenQASM panel applies it like an edit). */
  onText?: (text: string) => void;
  onError: (message: string) => void;
  /** Classes for a plain button, e.g. the composer toolbar's `toolButton`; without them it is an outlined LRButton. */
  className?: string;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File) {
    // `accept` only filters the picker; check again here.
    if (!isQasmFileName(file.name)) {
      onError(`"${file.name}" isn't a .qasm file.`);
      return;
    }
    if (file.size > QASM_MAX_BYTES) {
      onError("The file is too large (over 1 MB).");
      return;
    }
    try {
      const text = await file.text();
      if (onText) {
        onText(text);
        return;
      }
      const { circuit, notes } = parseQasm(text, maxQubits, newGateId);
      onLoad?.(circuit, notes);
    } catch (e) {
      onError(e instanceof QasmImportError ? e.message : "The file couldn't be read.");
    }
  }

  return (
    <>
      {className !== undefined ? (
        <button
          type="button"
          className={className}
          onClick={() => inputRef.current?.click()}
          title="Load an OpenQASM 2 or 3 file (.qasm); replaces the current circuit"
        >
          <MdUploadFile /> {label}
        </button>
      ) : (
        <LRButton
          type="button"
          variant="secondary-outline"
          icon={<MdUploadFile />}
          iconPosition="left"
          onClick={() => inputRef.current?.click()}
          title="Load an OpenQASM 2 or 3 file (.qasm); replaces the current circuit"
        >
          {label}
        </LRButton>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".qasm"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Reset so choosing the same file again still fires onChange.
          e.target.value = "";
          if (file) void handleFile(file);
        }}
      />
    </>
  );
}

/** The red (failed) or grey (loaded, with changes) message shown after an upload. */
export function UploadNoticeBanner({
  notice,
  onDismiss,
}: {
  notice: UploadNotice;
  onDismiss: () => void;
}) {
  return (
    <div
      role={notice.kind === "error" ? "alert" : "status"}
      className={`mb-4 flex items-start gap-3 default-radius border px-3 py-2 text-sm ${
        notice.kind === "error"
          ? "border-red-200 bg-red-50 text-red-700"
          : "border-gray-200 bg-gray-50 text-gray-700"
      }`}
    >
      <span className="min-w-0 flex-1">
        {notice.kind === "error"
          ? `Couldn't load the circuit. ${notice.text}`
          : `Circuit loaded. ${notice.text}`}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        className="cursor-pointer text-xs hover:underline"
      >
        Dismiss
      </button>
    </div>
  );
}

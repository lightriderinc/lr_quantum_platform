"use client";

import CopyButton from "@/components/ui/CopyButton";
import DownloadButton from "@/components/ui/DownloadButton";
import { gateDef, type Circuit } from "@/lib/composer/circuit";
import { newGateId } from "@/lib/composer/editor";
import { applyQasmEdit, gateOnLine, qasmFor, qasmStatusLine, type QasmVersion } from "@/lib/composer/qasm";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { GATE_COLORS } from "./gateStyles";
import UploadQasmButton from "./UploadQasmButton";

/** Editor line height in px: the gutter, the error band and the textarea all step by it. */
const LINE_H = 20;
/** The textarea's vertical padding (p-3). */
const PAD = 12;
const MAX_HEIGHT = 320;
const MIN_LINES = 6;
/** Typing pauses this long before the text is checked and applied. */
const APPLY_DELAY_MS = 400;

/** The background class of a gate's palette colour, for the line marker. */
function markerClass(line: string): string {
  const name = gateOnLine(line);
  if (!name) return "bg-transparent";
  return GATE_COLORS[gateDef(name).color].box.split(" ").find((c) => c.startsWith("bg-")) ?? "bg-transparent";
}

// The circuit as OpenQASM, editable both ways. Grid edits rewrite the text;
// typing (or an imported .qasm file) is checked after a short pause and, when
// it describes a different circuit, replaces the circuit as one undo step.
// Text that can't be applied stays as typed, with the line marked, and the
// circuit is left unchanged. Reformatting or retyping the same program never
// moves gates on the grid (lib/composer/qasm.ts, applyQasmEdit).
export default function QasmPanel({
  circuit,
  maxQubits,
  onCircuitChange,
}: {
  circuit: Circuit;
  /** The editor's qubit limit: larger circuits are refused. */
  maxQubits: number;
  /** Replace the circuit with one read from the text. */
  onCircuitChange: (circuit: Circuit) => void;
}) {
  const [version, setVersion] = useState<QasmVersion>("3.0");
  const [text, setText] = useState(() => qasmFor(circuit, "3.0"));
  // The circuit and version the text was last written from or applied to.
  const [synced, setSynced] = useState({ circuit, version });
  // Typed but not checked yet.
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState<{ line: number | null; message: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const gutterRef = useRef<HTMLDivElement>(null);

  // The circuit changed elsewhere (grid, undo, template) or the version
  // switched: rewrite the text from the circuit (set during render).
  if (synced.circuit !== circuit || synced.version !== version) {
    setSynced({ circuit, version });
    setText(qasmFor(circuit, version));
    setDirty(false);
    setProblem(null);
    setNote(null);
  }

  function check(source: string) {
    setDirty(false);
    const edit = applyQasmEdit(source, circuit, maxQubits, newGateId);
    if (edit.kind === "error") {
      setProblem({ line: edit.line, message: edit.message });
      return;
    }
    setProblem(null);
    if (edit.kind === "same") {
      setNote(null);
      return;
    }
    // Something changed on the way in (e.g. a measurement's bit): show the
    // circuit as it now is, so the text never disagrees with the grid.
    if (edit.notes.length > 0) setText(qasmFor(edit.circuit, version));
    setNote(edit.notes.length > 0 ? edit.notes.join(" ") : null);
    setSynced({ circuit: edit.circuit, version });
    onCircuitChange(edit.circuit);
  }

  const checkLater = useEffectEvent(() => check(text));
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(checkLater, APPLY_DELAY_MS);
    return () => clearTimeout(t);
  }, [text, dirty]);

  const lines = text.replace(/\n$/, "").split("\n");
  const height = Math.min(Math.max(lines.length, MIN_LINES) * LINE_H + 2 * PAD, MAX_HEIGHT);
  // Shown truncated; the whole line is the hover title.
  const statusLine = qasmStatusLine(lines.length, problem, dirty, note);

  return (
    <section className="flex min-w-0 flex-col default-radius border border-gray-50 bg-gray-50 p-4" aria-label="OpenQASM">
      {/* The status truncates (full text on hover) so a long error never pushes the controls onto a new line. */}
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="block text-md font-semibold text-gray-400">OpenQASM {version === "2.0" ? "2" : "3"}</h2>
          <p
            id="qasm-status"
            className={`truncate text-xs ${problem ? "text-red-600" : "text-gray-500"}`}
            title={statusLine}
            aria-live="polite"
            data-qasm-status={problem ? "error" : dirty ? "editing" : "synced"}
          >
            {statusLine}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2" data-qasm-controls>
          <select
            className="default-radius cursor-pointer border border-gray-200 bg-white px-2 py-1 text-sm text-gray-700"
            value={version}
            onChange={(e) => setVersion(e.target.value as QasmVersion)}
            aria-label="OpenQASM version"
          >
            <option value="3.0">3.0</option>
            <option value="2.0">2.0</option>
          </select>
          <UploadQasmButton
            label="Import"
            maxQubits={maxQubits}
            onText={(fileText) => {
              setText(fileText);
              check(fileText);
            }}
            onError={(message) => setProblem({ line: null, message })}
          />
          <CopyButton value={text} label="Copy" />
          <DownloadButton value={text} filename="circuit.qasm" mimeType="text/plain" label="Download" />
        </div>
      </div>

      <div
        className="relative flex min-w-0 flex-1 overflow-hidden default-radius border border-gray-100 bg-white font-mono text-xs"
        style={{ height }}
      >
        {/* Line numbers, each with its gate's palette colour; scrolls with the text. */}
        <div ref={gutterRef} className="shrink-0 select-none overflow-hidden border-r border-gray-100 text-right text-gray-400" aria-hidden>
          <div style={{ paddingTop: PAD, paddingBottom: PAD }}>
            {lines.map((line, i) => (
              <div
                key={i}
                className={`flex items-center gap-1.5 pl-1.5 pr-2 ${problem?.line === i + 1 ? "bg-red-50 text-red-600" : ""}`}
                style={{ height: LINE_H }}
                data-qasm-line={i + 1}
              >
                <span className={`h-3 w-1 shrink-0 rounded-sm ${markerClass(line)}`} />
                <span className="min-w-[2ch] tabular-nums">{i + 1}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="relative min-w-0 flex-1">
          {problem?.line != null && (
            <div
              className="pointer-events-none absolute inset-x-0 bg-red-50"
              style={{ top: PAD + (problem.line - 1) * LINE_H - scrollTop, height: LINE_H }}
              data-qasm-error-line={problem.line}
            >
              <span className="absolute right-2 top-1/2 -translate-y-1/2 default-radius bg-red-100 px-1.5 text-[11px] leading-4 text-red-700">
                {problem.message}
              </span>
            </div>
          )}
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setDirty(true);
            }}
            onBlur={() => {
              if (dirty) check(text);
            }}
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              if (gutterRef.current) gutterRef.current.scrollTop = top;
              setScrollTop(top);
            }}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="OpenQASM"
            aria-invalid={problem !== null}
            aria-describedby="qasm-status"
            className="relative block h-full w-full resize-none overflow-auto whitespace-pre bg-transparent text-gray-700 outline-none"
            style={{ padding: PAD, lineHeight: `${LINE_H}px` }}
            data-qasm-editor
          />
        </div>
      </div>
    </section>
  );
}

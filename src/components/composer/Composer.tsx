"use client";

import { handleSignIn } from "@/app/actions/auth";
import { useJobDoneAlerts } from "@/hooks/useJobDoneAlerts";
import { useRunnableBackends } from "@/hooks/useRunnableBackends";
import { backendCondition } from "@/lib/backends/availability";
import {
  CIRCUIT_SECTIONS,
  GHZ_ALL_TEMPLATE_NAME,
  ghzPayload,
  templatesForQubits,
  UNIFORM_TEMPLATE_NAME,
  uniformPayload,
} from "@/lib/circuits/templates";
import {
  browserStorage,
  loadAutosave,
  saveAutosave,
} from "@/lib/composer/autosave";
import {
  circuitStats,
  formatAngle,
  fromLrCircuit,
  gateDef,
  gatesAfterMeasure,
  maxQubitsFor,
  MIN_QUBITS,
  parseAngle,
  PREVIEW_MAX_QUBITS,
  runBlockers,
  toLrCircuit,
  toQasm3,
  type Circuit,
  type GateName,
  type PlacedGate,
} from "@/lib/composer/circuit";
import {
  applyEdit,
  copyGroup,
  editorReducer,
  initialEditorState,
  newGateId,
  type CopiedGroupGate,
} from "@/lib/composer/editor";
import {
  arrowDirection,
  boxFrom,
  cellOfGate,
  delta,
  gateAt,
  gatesInBox,
  gridColumns,
  hotkeyGate,
  moveFocus,
  type Box,
  type Cell,
} from "@/lib/composer/gridNav";
import {
  historyReducer,
  initialHistory,
  loadHistory,
  loadHistoryOpen,
  saveHistory,
  saveHistoryOpen,
  tabStorage,
  type SessionRun,
} from "@/lib/composer/sessionHistory";
import {
  outcomeProbabilities,
  qubitSummaries,
  simulate,
} from "@/lib/composer/statevector";
import type { QuantumCircuitPayload } from "@/lib/quantum/client";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  MdAdd,
  MdDeleteOutline,
  MdExpandMore,
  MdPlayArrow,
  MdPlaylistAddCheck,
  MdRedo,
  MdRemove,
  MdUndo,
} from "react-icons/md";
import ModalShell from "../applications/ModalShell";
import DownloadButton from "../ui/DownloadButton";
import LRButton from "../ui/LRButton";
import CircuitGrid, { type PendingGate } from "./CircuitGrid";
import RunHistory from "./RunHistory";
import type { CompareRun } from "./RunResults";
import GatePalette, { type DragPayload } from "./GatePalette";
import ProbabilityPanel from "./ProbabilityPanel";
import QasmPanel from "./QasmPanel";
import RunPanel, { type RunMode } from "./RunPanel";
import ShortcutsModal from "./ShortcutsModal";
import StatePanel from "./StatePanel";
import ToolbarMenu from "./ToolbarMenu";

// A Bell pair to start from, so the preview and QASM show something useful
// straight away. Fixed ids keep the server and client render identical.
const STARTER: Circuit = {
  numQubits: 2,
  gates: [
    { id: "start-h", name: "h", qubits: [0], column: 0 },
    { id: "start-cx", name: "cx", qubits: [0, 1], column: 1 },
    { id: "start-m0", name: "measure", qubits: [0], column: 2 },
    { id: "start-m1", name: "measure", qubits: [1], column: 2 },
  ],
};

const AUTOSAVE_DELAY_MS = 500;

const toolButton =
  "inline-flex h-8 shrink-0 items-center gap-1 default-radius border border-gray-200 bg-white px-2 text-sm text-gray-700 transition-colors hover:border-gray-400 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer";
const iconButton = `${toolButton} w-8 justify-center px-0`;

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

export default function Composer({
  isAuthenticated,
  userEmail = null,
  initialCircuit,
  initialTemplateName,
}: {
  isAuthenticated: boolean;
  /** The signed-in user's email, to prefill the feedback form. */
  userEmail?: string | null;
  /** Circuit to start from instead of the Bell pair, e.g. a template opened from a submit popup. */
  initialCircuit?: Circuit;
  /** The template initialCircuit was built from, if any. */
  initialTemplateName?: string;
}) {
  const [state, dispatch] = useReducer(
    editorReducer,
    initialCircuit ?? STARTER,
    (c) => ({
      ...initialEditorState(c),
      loaded: initialTemplateName
        ? { name: initialTemplateName, circuit: c }
        : null,
    }),
  );
  const circuit = state.present;
  const [tool, setTool] = useState<GateName | null>(null);
  const [angleText, setAngleText] = useState("pi/2");
  const [pending, setPending] = useState<PendingGate | null>(null);
  // Selected gates: one (the inspector edits it) or several (a box
  // selection, or Shift+click), which Delete, copy, paste, duplicate and
  // Alt+Arrows act on together, as one undo step.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null;
  const setSelectedId = (id: string | null) => setSelectedIds(id ? [id] : []);
  // The keyboard's cell on the grid (arrow keys), the corner a Shift+arrow
  // box grows from, and the box being drawn.
  const [focusCell, setFocusCell] = useState<Cell | null>(null);
  const boxAnchor = useRef<Cell | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  // The Templates menu, also opened from the empty grid.
  const [templatesOpen, setTemplatesOpen] = useState(false);
  // The template last loaded, and the exact circuit it produced: the
  // Templates button shows its name until the circuit changes (any edit or
  // clear makes a new circuit object).
  const loadedName =
    state.loaded?.circuit === circuit ? state.loaded.name : null;

  // Autosave (lib/composer/autosave.ts): restore once on load, unless a
  // ?template= link chose the circuit; then save every change, debounced.
  // Restoring after mount keeps the server render and hydration identical.
  useEffect(() => {
    if (initialCircuit) return;
    const saved = loadAutosave(browserStorage(), maxQubitsFor(null));
    if (!saved) return;
    dispatch({
      type: "restore",
      circuit: saved.circuit,
      templateName: saved.templateName,
    });
  }, [initialCircuit]);
  useEffect(() => {
    const t = setTimeout(
      () => saveAutosave(browserStorage(), circuit, loadedName),
      AUTOSAVE_DELAY_MS,
    );
    return () => clearTimeout(t);
  }, [circuit, loadedName]);
  // Backend chosen in the run panel: its qubit count is the editor's limit.
  const [backendId, setBackendId] = useState<string | null>(null);
  // Single run or Compare; Compare checks several backends instead (each too
  // small for the circuit is greyed out there), so the single choice limits nothing.
  const [runMode, setRunMode] = useState<RunMode>("single");
  // Runs sent from this tab, newest first (lib/composer/sessionHistory.ts):
  // restored after mount, like the autosave, and saved on every change.
  const [history, historyDispatch] = useReducer(historyReducer, initialHistory);
  // The run just sent, for the history to open (and scroll to, for Compare).
  const [revealRun, setRevealRun] = useState<{ id: string; scroll: boolean } | null>(null);
  useEffect(() => {
    const store = tabStorage();
    historyDispatch({ type: "load", runs: loadHistory(store, maxQubitsFor(null)), open: loadHistoryOpen(store) });
  }, []);
  useEffect(() => {
    if (history.loaded) saveHistory(tabStorage(), history.runs);
  }, [history.loaded, history.runs]);
  useEffect(() => {
    if (history.loaded) saveHistoryOpen(tabStorage(), history.open);
  }, [history.loaded, history.open]);
  // The "Configure & run" modal holding the run panel.
  const [runOpen, setRunOpen] = useState(false);
  // The keyboard shortcuts list, opened with "?".
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Sound and notification when a submitted job finishes in a background tab.
  const jobAlerts = useJobDoneAlerts();
  const { runnable } = useRunnableBackends();
  const chosenBackend =
    runMode === "single"
      ? (runnable.find((b) => b.id === backendId) ?? null)
      : null;
  // The chosen backend went Offline or Unavailable: drop the choice, so
  // nothing can be submitted to it (set during render, no effect needed).
  if (chosenBackend && backendCondition(chosenBackend).blocked)
    setBackendId(null);
  const maxQubits = maxQubitsFor(chosenBackend);

  const angle = parseAngle(angleText);
  const selectedGate = circuit.gates.find((g) => g.id === selectedId) ?? null;

  const payload = useMemo(() => toLrCircuit(circuit), [circuit]);
  const payloadKey = useMemo(() => JSON.stringify(payload), [payload]);
  const qasm = useMemo(() => toQasm3(circuit), [circuit]);
  const stats = useMemo(() => circuitStats(circuit), [circuit]);
  // One simulation feeds both the chart and the per-qubit indicators; none
  // above the preview limit.
  const simulation = useMemo(() => {
    if (circuit.numQubits > PREVIEW_MAX_QUBITS) return null;
    const sv = simulate(circuit);
    return {
      state: sv,
      preview: outcomeProbabilities(circuit, sv),
      qubits: qubitSummaries(sv),
    };
  }, [circuit]);
  const lateMeasures = useMemo(() => gatesAfterMeasure(circuit), [circuit]);
  // The bit each character of an outcome label stands for, left to right
  // (measured bits, highest first), for the probabilities search; undefined
  // with no measurements, when labels cover every qubit.
  const labelBits = useMemo(() => {
    const measured = [...new Set(circuit.gates.filter((g) => g.name === "measure").map((g) => g.qubits[0]))];
    return measured.length > 0 ? measured.sort((a, b) => b - a) : undefined;
  }, [circuit]);
  // The ideal distribution for Compare's reference card (outcome -> probability).
  const ideal = useMemo(
    () =>
      simulation
        ? Object.fromEntries(
            simulation.preview.outcomes.map((o) => [o.outcome, o.probability]),
          )
        : null,
    [simulation],
  );

  /** Adds a run just sent to the history (with the circuit as it ran) and opens it there. */
  function recordRun(kind: SessionRun["kind"], run: CompareRun, scroll: boolean) {
    const id = `${kind}:${run.submittedAt}:${run.jobs.map((j) => j.jobId ?? j.backend).join(",")}`;
    historyDispatch({ type: "add", run: { ...run, id, kind, circuit, templateName: loadedName } });
    setRevealRun({ id, scroll });
  }

  function placeAt(name: GateName, qubit: number, column: number) {
    const def = gateDef(name);
    if (def.arity === 2) {
      if (
        pending &&
        pending.name === name &&
        pending.column === column &&
        pending.first !== qubit
      ) {
        dispatch({
          type: "place",
          name,
          qubits: [pending.first, qubit],
          column,
        });
        setPending(null);
      } else {
        setPending({ name: name as PendingGate["name"], column, first: qubit });
      }
      return;
    }
    setPending(null);
    if (def.angle && angle === null) return; // the palette shows why
    dispatch({
      type: "place",
      name,
      qubits: def.arity === 0 ? [] : [qubit],
      column,
      params: def.angle ? [angle!] : undefined,
    });
  }

  function handleCellClick(qubit: number, column: number) {
    setSelectedId(null);
    setFocusCell({ qubit, column });
    boxAnchor.current = null;
    if (pending && pending.column === column)
      placeAt(pending.name, qubit, column);
    else if (tool) placeAt(tool, qubit, column);
    else setPending(null);
  }

  function handleDrop(drop: DragPayload, qubit: number, column: number) {
    if (drop.kind === "new") {
      setTool(drop.name);
      placeAt(drop.name, qubit, column);
      return;
    }
    const gate = circuit.gates.find((g) => g.id === drop.id);
    if (!gate) return;
    const shift = qubit - drop.grabbedQubit;
    dispatch({
      type: "move",
      id: gate.id,
      qubits: gate.qubits.map((q) => q + shift),
      column,
    });
  }

  function removeGate(id: string) {
    dispatch({ type: "remove", id });
    setSelectedIds((ids) => ids.filter((x) => x !== id));
  }

  // Copy and paste: Ctrl+C keeps the selected gates (names, qubits, angles,
  // and their steps relative to each other); Ctrl+V puts a copy in the first
  // free steps after the copied ones, on the same qubits. Duplicate (Ctrl+D)
  // does both at once. The copy is selected, so repeating continues along
  // the line. One undo step each, however many gates.
  const clipboard = useRef<{ gates: CopiedGroupGate[]; lastColumn: number } | null>(null);

  function paste(group: { gates: CopiedGroupGate[]; lastColumn: number }) {
    if (group.gates.length === 0) return;
    const ids = group.gates.map(() => newGateId());
    dispatch({ type: "pasteMany", gates: group.gates, after: group.lastColumn, ids });
    setSelectedIds(ids);
    setPending(null);
  }

  function duplicate(gates: PlacedGate[]) {
    paste(copyGroup(gates));
  }

  function removeSelected() {
    if (selectedIds.length === 0) return;
    dispatch({ type: "removeMany", ids: selectedIds });
    setSelectedIds([]);
  }

  function selectBox(b: Box) {
    setSelectedIds(gatesInBox(circuit, b));
    setPending(null);
  }

  // Keyboard (all listed in ShortcutsModal, "?"): undo/redo, copy, paste and
  // duplicate, Delete, Escape; gate hotkeys (H X Y Z S T M B arm a gate,
  // Enter places it at the focused cell); arrows move that cell, Shift+arrows
  // grow a box selection from it, Alt+arrows move the selected gates. None of
  // it runs while typing in a field or with a dialog open. An effect event,
  // so it always sees the current circuit and selection without re-adding
  // the listener.
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    // The run modal handles its own keys (Escape closes it); don't edit the
    // circuit hidden behind it, or behind any other dialog.
    if (runOpen || shortcutsOpen || isTyping(e.target)) return;
    if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const selected = circuit.gates.filter((g) => selectedIds.includes(g.id));
    if (e.key === "?" && !mod && !e.altKey) {
      e.preventDefault();
      setShortcutsOpen(true);
      return;
    }

    const dir = arrowDirection(e.key);
    if (dir && !mod) {
      if (e.altKey) {
        // Move the selection one qubit or step.
        if (selected.length === 0) return;
        e.preventDefault();
        const { dq, dc } = delta(dir);
        const action = { type: "moveMany" as const, ids: selectedIds, dq, dc };
        // Off the grid: nothing moves, and the focus stays with the gates.
        if (applyEdit(circuit, action) === circuit) return;
        dispatch(action);
        if (focusCell) setFocusCell(moveFocus(focusCell, dir, circuit.numQubits, gridColumns(circuit) + 1));
        return;
      }
      // Arrows only drive the grid once it has been clicked (or a gate
      // selected), so they still scroll the page otherwise.
      const from =
        focusCell ??
        (selectedIds.length > 0 ? cellOfGate(circuit, selectedIds[selectedIds.length - 1]) : null);
      if (!from) return;
      e.preventDefault();
      const next = moveFocus(from, dir, circuit.numQubits, gridColumns(circuit));
      setFocusCell(next);
      if (e.shiftKey) {
        boxAnchor.current ??= from;
        const b = boxFrom(boxAnchor.current, next);
        setBox(b);
        selectBox(b);
      } else {
        boxAnchor.current = null;
        setBox(null);
      }
      return;
    }

    if (e.key === "Enter" && !mod && focusCell) {
      e.preventDefault();
      if (tool || pending) {
        handleCellClick(focusCell.qubit, focusCell.column);
        return;
      }
      const at = gateAt(circuit, focusCell);
      if (at) setSelectedId(at);
      return;
    }

    if (!mod && !e.altKey && !e.shiftKey) {
      const armed = hotkeyGate(e.key);
      if (armed) {
        e.preventDefault();
        setTool(armed);
        setPending(null);
        return;
      }
    }

    if (mod && key === "c" && selected.length > 0) {
      e.preventDefault();
      clipboard.current = copyGroup(selected);
    } else if (mod && key === "v" && clipboard.current) {
      e.preventDefault();
      paste(clipboard.current);
    } else if (mod && key === "d" && selected.length > 0) {
      e.preventDefault();
      duplicate(selected);
    } else if (mod && key === "z") {
      e.preventDefault();
      dispatch({ type: e.shiftKey ? "redo" : "undo" });
    } else if (mod && key === "y") {
      e.preventDefault();
      dispatch({ type: "redo" });
    } else if ((e.key === "Delete" || e.key === "Backspace") && selected.length > 0) {
      e.preventDefault();
      removeSelected();
    } else if (e.key === "Escape") {
      setPending(null);
      setSelectedIds([]);
      setTool(null);
      setBox(null);
      boxAnchor.current = null;
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyDown(e);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
  // A click outside the editor hands the arrow keys back to the page.
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (editorRef.current && !editorRef.current.contains(e.target as Node)) {
        setFocusCell(null);
        boxAnchor.current = null;
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const hint = pending
    ? pending.name === "cx"
      ? `Click the target qubit in the same step (control is q[${pending.first}]).`
      : `Click the second qubit in the same step (first is q[${pending.first}]).`
    : tool
      ? `Click a qubit line to place ${gateDef(tool).label}.`
      : "Pick a gate, then click a qubit line. Drag gates to place or move them.";
  const multiHint = selectedIds.length > 1 ? `${selectedIds.length} gates selected` : null;

  return (
    // Each panel is its own bordered frame and adapts to its own width
    // (container queries), so nothing spills out of it. The run panel opens
    // in a modal from the toolbar's "Configure & run" button.
    <div className="flex flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-6">
        <section
          ref={editorRef}
          className="@container min-w-0 default-radius border-2 border-gray-50 p-4"
          aria-label="Circuit editor"
        >
          <div className="-m-4 p-4 mb-4 border-b-2 border-gray-50 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div
              className="flex min-w-0 flex-wrap items-center gap-1.5"
              role="toolbar"
              aria-label="Circuit tools"
            >
              <button
                type="button"
                className={iconButton}
                onClick={() => dispatch({ type: "undo" })}
                disabled={state.past.length === 0}
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
              >
                <MdUndo />
              </button>
              <button
                type="button"
                className={iconButton}
                onClick={() => dispatch({ type: "redo" })}
                disabled={state.future.length === 0}
                aria-label="Redo"
                title="Redo (Ctrl+Shift+Z)"
              >
                <MdRedo />
              </button>
              <span
                className="mx-1 h-6 w-px shrink-0 bg-gray-200"
                aria-hidden
              />
              <button
                type="button"
                className={iconButton}
                onClick={() => dispatch({ type: "removeQubit" })}
                disabled={circuit.numQubits <= MIN_QUBITS}
                aria-label="Remove the last qubit"
                title="Remove the last qubit and its gates"
              >
                <MdRemove />
              </button>
              <span className="min-w-16 shrink-0 text-center text-sm tabular-nums text-gray-700">
                {circuit.numQubits}{" "}
                {circuit.numQubits === 1 ? "qubit" : "qubits"}
              </span>
              <button
                type="button"
                className={iconButton}
                onClick={() => dispatch({ type: "addQubit", max: maxQubits })}
                disabled={circuit.numQubits >= maxQubits}
                aria-label="Add a qubit"
                title={
                  circuit.numQubits >= maxQubits
                    ? chosenBackend
                      ? `${chosenBackend.name} supports up to ${maxQubits} qubits`
                      : `Up to ${maxQubits} qubits until you choose a backend`
                    : "Add a qubit"
                }
              >
                <MdAdd />
              </button>
              <span
                className="mx-1 h-6 w-px shrink-0 bg-gray-200"
                aria-hidden
              />
              <button
                type="button"
                className={toolButton}
                onClick={() => dispatch({ type: "measureAll" })}
                title="Measure every unmeasured qubit"
              >
                <MdPlaylistAddCheck /> Measure all
              </button>
              <TemplatesMenu
                open={templatesOpen}
                onOpenChange={setTemplatesOpen}
                maxQubits={maxQubits}
                numQubits={circuit.numQubits}
                loadedName={loadedName}
                onLoad={(templatePayload, name) => {
                  // Built by the menu, not the reducer: Haar templates draw new angles on each load.
                  const loaded = fromLrCircuit(templatePayload, newGateId);
                  dispatch({ type: "template", circuit: loaded, name });
                  setSelectedId(null);
                  setPending(null);
                }}
              />
              <button
                type="button"
                className={iconButton}
                onClick={() => {
                  dispatch({ type: "clear" });
                  setSelectedIds([]);
                  setPending(null);
                }}
                disabled={circuit.gates.length === 0}
                aria-label="Clear the circuit"
                title="Clear the circuit"
              >
                <MdDeleteOutline />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ToolbarMenu
                buttonClassName={iconButton}
                isAuthenticated={isAuthenticated}
                userEmail={userEmail}
                canClear={circuit.gates.length > 0}
                onShortcuts={() => setShortcutsOpen(true)}
                onClear={() => {
                  dispatch({ type: "clear" });
                  setSelectedIds([]);
                  setPending(null);
                }}
              />
              <DownloadButton
                value={qasm}
                filename="circuit.qasm"
                mimeType="text/plain"
                label="Save circuit"
              />
              {isAuthenticated ? (
                <LRButton
                  variant="primary"
                  icon={<MdPlayArrow className="text-lg" />}
                  onClick={() => setRunOpen(true)}
                >
                  Configure &amp; run
                </LRButton>
              ) : (
                <p className="text-sm text-gray-600">
                  <button
                    type="button"
                    onClick={() => handleSignIn()}
                    className="brand-link cursor-pointer"
                  >
                    Log in
                  </button>{" "}
                  to run this circuit.
                </p>
              )}
            </div>
          </div>

          {/* Palette beside the grid when the editor is wide enough, above it otherwise. */}
          <div className="flex flex-col gap-8 @3xl:flex-row">
            <div className="@container @3xl:border-r-2 @3xl:border-b-0 border-b-2 p-4 border-gray-50 -m-4 shrink-0 @3xl:w-52">
              <GatePalette
                tool={tool}
                onPick={(name) => {
                  setTool(name);
                  setPending(null);
                }}
                angleText={angleText}
                onAngleTextChange={setAngleText}
                angleError={angle === null}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 @3xl:pl-2 pt-2">
              <div className="flex justify-end">
                <dl
                  className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                  aria-label="Circuit size"
                >
                  <Stat label="Gates" value={stats.gates} />
                  <Stat label="Depth" value={stats.depth} />
                  <Stat label="Measurements" value={stats.measurements} />
                </dl>
              </div>

              <CircuitGrid
                circuit={circuit}
                pending={pending}
                placing={tool !== null || pending !== null}
                selectedIds={selectedIds}
                focusCell={focusCell}
                box={box}
                onCellClick={handleCellClick}
                onDropPayload={handleDrop}
                onSelectGate={(id, additive) => {
                  if (additive) {
                    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
                  } else {
                    setSelectedId(id);
                  }
                  setPending(null);
                  setFocusCell(cellOfGate(circuit, id));
                  boxAnchor.current = null;
                }}
                onRemoveGate={removeGate}
                onBoxChange={setBox}
                onBoxSelect={selectBox}
                qubitStates={simulation?.qubits ?? null}
                emptyAction={
                  <button
                    type="button"
                    className={toolButton}
                    onClick={() => setTemplatesOpen(true)}
                    data-start-template
                  >
                    Start with a template
                  </button>
                }
              />
              {selectedGate ? (
                <GateInspector
                  key={`${selectedGate.id}:${selectedGate.params?.[0] ?? ""}`}
                  gate={selectedGate}
                  onAngle={(params) =>
                    dispatch({ type: "setParams", id: selectedGate.id, params })
                  }
                  onRemove={() => removeGate(selectedGate.id)}
                  onDuplicate={() => duplicate([selectedGate])}
                  onDone={() => setSelectedId(null)}
                />
              ) : (
                <p className="text-xs text-gray-500" aria-live="polite">
                  {multiHint ?? hint}
                </p>
              )}
            </div>
          </div>
        </section>

        {isAuthenticated && history.runs.length > 0 && (
          <RunHistory
            runs={history.runs}
            open={history.open}
            onOpenChange={(open) => historyDispatch({ type: "setOpen", open })}
            reveal={revealRun}
            currentCircuitKey={payloadKey}
            onOpenInEditor={(run) => {
              dispatch({ type: "template", circuit: run.circuit, name: run.templateName ?? undefined });
              setSelectedIds([]);
              setPending(null);
              editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            onRemove={(id) => historyDispatch({ type: "remove", id })}
            onClear={() => historyDispatch({ type: "clear" })}
          />
        )}
        <ProbabilityPanel
          preview={simulation?.preview ?? null}
          measuredMidCircuit={lateMeasures}
          qubits={simulation?.qubits ?? null}
          labelBits={labelBits}
        />
        {/* Side by side on wide screens, stacked otherwise. */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <QasmPanel
            circuit={circuit}
            maxQubits={maxQubits}
            onCircuitChange={(next) => {
              dispatch({ type: "template", circuit: next });
              setSelectedIds([]);
              setPending(null);
            }}
          />
          <StatePanel state={simulation?.state ?? null} />
        </div>
      </div>
      {runOpen && isAuthenticated && (
        <ModalShell
          title="Configure & run"
          onClose={() => setRunOpen(false)}
        >
          {/* What will run, so there's no need to close the modal to check. */}
          <p className="mt-1 text-sm text-gray-500">
            {loadedName ?? "Your circuit"}: <span className="font-semibold">{circuit.numQubits}</span>{" "}
            {circuit.numQubits === 1 ? "Qubit" : "Qubits"} - <span className="font-semibold">{stats.gates}</span>{" "}
            {stats.gates === 1 ? "gate" : "Gates"} - depth <span className="font-semibold">{stats.depth}</span>
          </p>
          <div className="mt-6">
            <RunPanel
              payload={payload}
              templateName={loadedName}
              isAuthenticated={isAuthenticated}
              selectedId={backendId}
              onSelect={setBackendId}
              blockers={(backend) => runBlockers(circuit, backend)}
              onMeasureAll={() => dispatch({ type: "measureAll" })}
              mode={runMode}
              onModeChange={setRunMode}
              ideal={ideal}
              onSingleRun={(run) => {
                if (run.jobs[0].jobId) jobAlerts.watch({ id: run.jobs[0].jobId, name: run.jobs[0].name });
                // The result shows in the modal; the history keeps it for later.
                recordRun("single", run, false);
              }}
              onCompareRun={(run) => {
                for (const job of run.jobs) if (job.jobId) jobAlerts.watch({ id: job.jobId, name: job.name });
                // Results show on the page, beneath the editor.
                recordRun("compare", run, true);
                setRunOpen(false);
              }}
            />
          </div>
        </ModalShell>
      )}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  );
}

// Templates: the shared list (lib/circuits/templates.ts), plus the
// composer-only "Uniform superposition" and "GHZ (all qubits)" across the
// circuit's current qubit count. Opened from the toolbar, or from the empty
// grid's "Start with a template".
// Each replaces the circuit as one undo step.
function TemplatesMenu({
  open,
  onOpenChange: setOpen,
  maxQubits,
  numQubits,
  loadedName,
  onLoad,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  maxQubits: number;
  numQubits: number;
  /** Name of the template the circuit still matches, shown on the button. */
  loadedName: string | null;
  onLoad: (payload: QuantumCircuitPayload, name: string) => void;
}) {
  const templates = templatesForQubits(maxQubits);
  const ref = useRef<HTMLDivElement>(null);
  const item = (
    key: string,
    name: string,
    description: string,
    build: () => QuantumCircuitPayload,
  ) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      onClick={() => {
        onLoad(build(), name);
        setOpen(false);
      }}
      className="block w-full cursor-pointer default-radius px-3 py-1.5 text-left hover:bg-gray-50"
    >
      <span className="block text-sm font-medium text-gray-900">{name}</span>
      <span className="block text-xs text-gray-500">{description}</span>
    </button>
  );

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, setOpen]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        className={`${toolButton} max-w-64`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={loadedName ? `Templates: ${loadedName}` : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="truncate">
          {loadedName ? `Templates: ${loadedName}` : "Templates"}
        </span>
        <MdExpandMore className="shrink-0" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-30 mt-1 max-h-[70vh] w-80 overflow-y-auto default-radius border border-gray-200 bg-white p-1 shadow-lg"
        >
          <p className="px-3 pb-1 pt-2 text-xs text-gray-500">
            Loading a template replaces the current circuit.
          </p>
          {CIRCUIT_SECTIONS.map((section) => {
            const inSection = templates.filter((t) => t.section === section);
            if (inSection.length === 0) return null;
            return (
              <div key={section} role="group" aria-label={section}>
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                  {section}
                </p>
                {inSection.flatMap((t) => {
                  const entry = item(
                    t.id,
                    t.name,
                    t.description,
                    () => t.build().payload,
                  );
                  if (t.id === "h") {
                    return [
                      entry,
                      item(
                        "uniform-all",
                        UNIFORM_TEMPLATE_NAME,
                        `All ${numQubits} ${numQubits === 1 ? "qubit" : "qubits"} in an equal mix.`,
                        () => uniformPayload(numQubits),
                      ),
                    ];
                  }
                  if (t.id !== "ghz") return [entry];
                  return [
                    entry,
                    item(
                      "ghz-all",
                      GHZ_ALL_TEMPLATE_NAME,
                      `All ${numQubits} ${numQubits === 1 ? "qubit" : "qubits"} entangled: all 0s or all 1s.`,
                      () => ghzPayload(numQubits),
                    ),
                  ];
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline gap-1.5 whitespace-nowrap">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="font-semibold tabular-nums text-gray-900">{value}</dd>
    </div>
  );
}

function GateInspector({
  gate,
  onAngle,
  onRemove,
  onDuplicate,
  onDone,
}: {
  gate: PlacedGate;
  onAngle: (params: number[]) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onDone: () => void;
}) {
  const def = gateDef(gate.name);
  const [text, setText] = useState(
    gate.params?.length ? formatAngle(gate.params[0]) : "",
  );
  const parsed = parseAngle(text);
  const where =
    gate.name === "barrier"
      ? "every qubit"
      : gate.qubits.map((q) => `q[${q}]`).join(" and ");

  function commit() {
    if (parsed !== null) onAngle([parsed]);
  }

  return (
    <div className="flex flex-wrap items-center gap-3 default-radius border border-gray-200 bg-white px-3 py-2 text-sm">
      <span className="font-medium text-gray-900">
        {def.fullName} on {where}
      </span>
      {def.angle && (
        <label className="flex items-center gap-2 text-xs text-gray-500">
          Angle
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            spellCheck={false}
            aria-invalid={parsed === null}
            className={`w-28 default-radius border px-2 py-1 font-mono text-sm text-gray-800 focus:outline-none focus:ring-1 ${
              parsed === null
                ? "border-red-300 focus:ring-red-300"
                : "border-gray-200 focus:ring-gray-300"
            }`}
          />
        </label>
      )}
      <span className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={onDuplicate}
          title="Duplicate (Ctrl+D)"
          className="cursor-pointer text-xs font-medium text-gray-700 hover:underline"
        >
          Duplicate
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="cursor-pointer text-xs font-medium text-red-600 hover:underline"
        >
          Remove
        </button>
        <button
          type="button"
          onClick={onDone}
          className="cursor-pointer text-xs text-gray-500 hover:underline"
        >
          Done
        </button>
      </span>
    </div>
  );
}

"use client";

import { formatAngle, gateDef, gateSpan, type Circuit, type PlacedGate } from "@/lib/composer/circuit";
import { boxFrom, gridColumns, type Box, type Cell } from "@/lib/composer/gridNav";
import type { QubitSummary } from "@/lib/composer/statevector";
import {
  fitZoom,
  formatZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  stepZoom,
  subscribeZoom,
  wheelZoom,
  writeZoom,
  zoomSnapshot,
} from "@/lib/composer/zoom";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { MdAdd, MdClose, MdRemove } from "react-icons/md";
import { DRAG_TYPE, type DragPayload } from "./GatePalette";
import { GATE_COLORS, MULTI_INK } from "./gateStyles";

const CELL = 48;
const LABEL = 52;
const BOX = 36;
/** Height of the step numbers above the wires. */
const HEADER = 18;
/** Width of the per-qubit state column at the right end of the lines. */
const STATE_COL = 48;
/** Pointer travel before a press on the grid becomes a box selection. */
const DRAG_THRESHOLD = 4;

/** A two-qubit gate waiting for its second qubit: first qubit picked in `column`. */
export interface PendingGate {
  name: "cx" | "cz" | "swap";
  column: number;
  first: number;
}

const zoomButton =
  "inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center default-radius border border-gray-200 bg-white px-1.5 text-xs text-gray-700 transition-colors hover:border-gray-400 disabled:cursor-not-allowed disabled:opacity-40";

// The circuit grid: one row per qubit, one column per step, numbered above.
// Empty cells place the picked gate (or a dropped one); placed gates can be
// selected, dragged to another spot, or removed with their x. While a gate is
// picked (`placing`), clicking or dropping on a placed gate places there
// instead, replacing it (see editor.ts). Dragging across empty cells, or
// Shift+dragging anywhere, draws a box that selects every gate in it; a
// press that doesn't move is an ordinary click. Drawn with positioned
// elements rather than SVG so every cell and gate is a real button, on a
// plane scaled by the zoom in the bottom bar (also Ctrl+scroll), which is
// remembered. When the circuit is small enough to simulate, each line ends in
// a circle filled by that qubit's probability of reading 1.
export default function CircuitGrid({
  circuit,
  pending,
  placing,
  selectedIds,
  focusCell,
  box,
  onCellClick,
  onDropPayload,
  onSelectGate,
  onRemoveGate,
  onBoxChange,
  onBoxSelect,
  qubitStates,
  emptyAction,
}: {
  circuit: Circuit;
  /** Per-qubit state from the preview simulation; null above the preview limit (no indicators). */
  qubitStates: QubitSummary[] | null;
  pending: PendingGate | null;
  /** A palette gate is picked (or a two-qubit gate waits for its second qubit): clicks on placed gates place, not select. */
  placing: boolean;
  selectedIds: string[];
  /** The keyboard's cell (arrow keys), or null. */
  focusCell: Cell | null;
  /** A box selection being drawn (pointer or Shift+arrows), or null. */
  box: Box | null;
  onCellClick: (qubit: number, column: number) => void;
  onDropPayload: (payload: DragPayload, qubit: number, column: number) => void;
  /** `additive`: Shift+click, add or remove this gate from the selection. */
  onSelectGate: (id: string, additive: boolean) => void;
  onRemoveGate: (id: string) => void;
  /** The box while the pointer draws it. */
  onBoxChange: (box: Box | null) => void;
  /** The pointer let go of a box. */
  onBoxSelect: (box: Box) => void;
  /** Shown over an empty circuit (the "Start with a template" button). */
  emptyAction?: React.ReactNode;
}) {
  const { numQubits, gates } = circuit;
  const columns = gridColumns(circuit);
  const width = LABEL + columns * CELL;
  const height = numQubits * CELL;
  const planeHeight = HEADER + height + 8;
  const rowCenter = (q: number) => q * CELL + CELL / 2;
  const colLeft = (c: number) => LABEL + c * CELL;

  const zoom = useSyncExternalStore(subscribeZoom, zoomSnapshot, () => 1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  // A box drag swallows the click that ends it.
  const suppressClick = useRef(false);

  // Ctrl+scroll zooms (a listener that can cancel the page zoom needs passive: false).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      writeZoom(wheelZoom(zoomSnapshot(), e.deltaY));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /** The cell under a point, kept on the grid. */
  function cellAt(clientX: number, clientY: number): Cell {
    const rect = planeRef.current!.getBoundingClientRect();
    const x = (clientX - rect.left) / zoom - LABEL;
    const y = (clientY - rect.top) / zoom - HEADER - 4;
    return {
      qubit: Math.min(numQubits - 1, Math.max(0, Math.floor(y / CELL))),
      column: Math.min(columns - 1, Math.max(0, Math.floor(x / CELL))),
    };
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0 || !planeRef.current) return;
    const onEmptyCell = (e.target as HTMLElement).dataset.gridCell !== undefined;
    if (!onEmptyCell && !e.shiftKey) return;
    const start = { x: e.clientX, y: e.clientY, cell: cellAt(e.clientX, e.clientY) };
    let active = false;
    let current: Box | null = null;
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      active = true;
      current = boxFrom(start.cell, cellAt(ev.clientX, ev.clientY));
      onBoxChange(current);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!active || !current) return;
      onBoxSelect(current);
      onBoxChange(null);
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  const lastUsed = gates.reduce((max, g) => Math.max(max, g.column), -1);
  function fit(kind: "all" | "width") {
    const available = scrollRef.current?.clientWidth ?? 0;
    const contentWidth = kind === "width" ? width : LABEL + (lastUsed + 2) * CELL;
    let z = fitZoom(available, contentWidth);
    if (kind === "all") {
      const top = scrollRef.current?.getBoundingClientRect().top ?? 0;
      const roomBelow = Math.max(200, window.innerHeight - Math.max(0, top) - 80);
      z = Math.min(z, fitZoom(roomBelow, planeHeight));
    }
    writeZoom(z);
  }

  function readDrop(e: React.DragEvent): DragPayload | null {
    try {
      return JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as DragPayload;
    } catch {
      return null;
    }
  }

  const scale = zoom === 1 ? undefined : `scale(${zoom})`;

  return (
    <div className="flex flex-col default-radius border border-gray-100 bg-white">
      <div className="relative flex">
        <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto" data-grid-scroll>
          <div style={{ width: width * zoom, height: planeHeight * zoom }}>
            <div
              ref={planeRef}
              className="relative origin-top-left select-none"
              style={{ width, height: planeHeight, transform: scale }}
              onPointerDown={onPointerDown}
            >
              {/* Step numbers */}
              <div className="absolute inset-x-0 top-0" style={{ height: HEADER }} aria-hidden data-grid-steps>
                {Array.from({ length: columns }, (_, c) => (
                  <span
                    key={`step-${c}`}
                    className="absolute flex items-end justify-center font-mono text-[10px] text-gray-400"
                    style={{ left: colLeft(c), width: CELL, height: HEADER }}
                  >
                    {c + 1}
                  </span>
                ))}
              </div>

              <div className="absolute inset-x-0" style={{ top: HEADER + 4, height }}>
                {/* Qubit labels and wires */}
                {Array.from({ length: numQubits }, (_, q) => (
                  <div key={`wire-${q}`}>
                    <span
                      className="absolute flex items-center justify-end pr-2 font-mono text-xs text-gray-500"
                      style={{ left: 0, width: LABEL, top: q * CELL, height: CELL }}
                    >
                      q[{q}]
                    </span>
                    <span className="absolute h-px bg-gray-300" style={{ left: LABEL, right: 0, top: rowCenter(q) }} />
                  </div>
                ))}

                {/* Empty cells: click or drop to place */}
                {Array.from({ length: numQubits }, (_, q) =>
                  Array.from({ length: columns }, (_, c) => {
                    const isPendingFirst = pending?.column === c && pending.first === q;
                    const isPendingTarget = pending?.column === c && pending.first !== q;
                    return (
                      <button
                        key={`cell-${q}-${c}`}
                        type="button"
                        tabIndex={-1}
                        data-grid-cell
                        aria-label={`Qubit ${q}, step ${c + 1}`}
                        onClick={() => {
                          if (!suppressClick.current) onCellClick(q, c);
                        }}
                        onDragOver={(e) => {
                          if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const payload = readDrop(e);
                          if (payload) onDropPayload(payload, q, c);
                        }}
                        className={`absolute cursor-pointer rounded transition-colors hover:bg-gray-100 ${
                          isPendingFirst ? "bg-[var(--brand-primary)]/15 ring-2 ring-[var(--brand-primary)]" : ""
                        } ${isPendingTarget ? "bg-[var(--brand-primary)]/5" : ""}`}
                        style={{ left: colLeft(c) + 2, top: q * CELL + 2, width: CELL - 4, height: CELL - 4 }}
                      />
                    );
                  }),
                )}

                {/* Placed gates */}
                {gates.map((gate) => (
                  <GateMark
                    key={gate.id}
                    gate={gate}
                    numQubits={numQubits}
                    zoom={zoom}
                    selected={selectedIds.includes(gate.id)}
                    left={colLeft(gate.column)}
                    rowCenter={rowCenter}
                    onSelect={(qubit, additive) => {
                      if (suppressClick.current) return;
                      if (placing && !additive) onCellClick(qubit, gate.column);
                      else onSelectGate(gate.id, additive);
                    }}
                    onDrop={(e, qubit) => {
                      const payload = readDrop(e);
                      if (payload) onDropPayload(payload, qubit, gate.column);
                    }}
                    onRemove={() => onRemoveGate(gate.id)}
                  />
                ))}

                {/* Keyboard focus */}
                {focusCell && (
                  <span
                    className="pointer-events-none absolute rounded ring-2 ring-[var(--brand-primary)]/60"
                    style={{ left: colLeft(focusCell.column) + 1, top: focusCell.qubit * CELL + 1, width: CELL - 2, height: CELL - 2 }}
                    data-grid-focus
                    aria-hidden
                  />
                )}

                {/* Box selection */}
                {box && (
                  <span
                    className="pointer-events-none absolute rounded border border-[var(--brand-primary)]/60 bg-[var(--brand-primary)]/10"
                    style={{
                      left: colLeft(box.c0),
                      top: box.q0 * CELL,
                      width: (box.c1 - box.c0 + 1) * CELL,
                      height: (box.q1 - box.q0 + 1) * CELL,
                    }}
                    data-grid-box
                    aria-hidden
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {qubitStates && (
          <div className="shrink-0 border-l border-gray-100" style={{ width: STATE_COL * zoom }} aria-label="Qubit states">
            <div className="relative origin-top-left" style={{ width: STATE_COL, height: planeHeight, transform: scale }}>
              {qubitStates.map((s) => (
                <QubitStateDot key={s.qubit} state={s} top={HEADER + 4 + s.qubit * CELL} />
              ))}
            </div>
          </div>
        )}

        {emptyAction && gates.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="pointer-events-auto">{emptyAction}</div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-gray-100 px-2 py-1.5" role="group" aria-label="Zoom">
        <button type="button" className={zoomButton} onClick={() => writeZoom(stepZoom(zoom, -1))} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
          <MdRemove />
        </button>
        <span className="w-11 text-center text-xs tabular-nums text-gray-600" data-zoom-level>
          {formatZoom(zoom)}
        </span>
        <button type="button" className={zoomButton} onClick={() => writeZoom(stepZoom(zoom, 1))} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
          <MdAdd />
        </button>
        <button type="button" className={zoomButton} onClick={() => fit("all")}>
          Fit
        </button>
        <button type="button" className={zoomButton} onClick={() => fit("width")}>
          Fit width
        </button>
      </div>
    </div>
  );
}

// A circle filled from the bottom by P(1), with the qubit's numbers on hover
// or keyboard focus.
function QubitStateDot({ state, top }: { state: QubitSummary; top: number }) {
  const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
  const rows: [string, string][] = [
    ["Prob of |0⟩", pct(state.p0)],
    ["Prob of |1⟩", pct(state.p1)],
    ["Phase φ", state.phase === null ? "not defined" : formatAngle(state.phase)],
    ["Purity", state.purity.toFixed(2)],
  ];
  const tipId = `qubit-state-${state.qubit}`;
  return (
    <div className="group absolute inset-x-0 flex items-center justify-center" style={{ top, height: CELL }}>
      <span
        tabIndex={0}
        aria-describedby={tipId}
        aria-label={`q[${state.qubit}]: probability of 1 is ${pct(state.p1)}`}
        className="relative block h-6 w-6 overflow-hidden rounded-full border-2 border-gray-400 bg-white outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
      >
        <span className="absolute inset-x-0 bottom-0 bg-blue-500 transition-all duration-300" style={{ height: `${state.p1 * 100}%` }} />
      </span>
      <span
        id={tipId}
        role="tooltip"
        className="pointer-events-none absolute right-full top-1/2 z-30 mr-1 hidden w-44 -translate-y-1/2 default-radius bg-gray-900 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block"
      >
        <span className="mb-1 block font-semibold">q[{state.qubit}]</span>
        {rows.map(([k, v]) => (
          <span key={k} className="flex justify-between gap-3">
            <span className="text-gray-300">{k}</span>
            <span className="font-mono tabular-nums">{v}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

function GateMark({
  gate,
  numQubits,
  zoom,
  selected,
  left,
  rowCenter,
  onSelect,
  onDrop,
  onRemove,
}: {
  gate: PlacedGate;
  numQubits: number;
  zoom: number;
  selected: boolean;
  left: number;
  rowCenter: (q: number) => number;
  /** With the qubit row under the pointer; `additive` on Shift+click. */
  onSelect: (qubit: number, additive: boolean) => void;
  onDrop: (e: React.DragEvent, qubit: number) => void;
  onRemove: () => void;
}) {
  const def = gateDef(gate.name);
  const [lo, hi] = gateSpan(gate, numQubits);
  const top = lo * CELL;
  const spanHeight = (hi - lo + 1) * CELL;
  const ring = selected ? "ring-2 ring-[var(--brand-primary)] ring-offset-1" : "";
  const label =
    gate.name === "measure" ? "Measure" : `${def.label}${gate.params?.length ? `(${formatAngle(gate.params[0])})` : ""}`;
  const where = gate.qubits.map((q) => `q[${q}]`).join(", ");
  // The qubit row under the pointer, within the gate's span.
  const rowAt = (el: Element, clientY: number) => {
    const rect = el.getBoundingClientRect();
    return lo + Math.min(hi - lo, Math.max(0, Math.floor((clientY - rect.top) / (CELL * zoom))));
  };

  return (
    <div
      className="group absolute"
      style={{ left, top, width: CELL, height: spanHeight }}
      draggable
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(e, rowAt(e.currentTarget, e.clientY));
      }}
      onDragStart={(e) => {
        // Shift+drag draws a selection box instead (see CircuitGrid).
        if (e.shiftKey) {
          e.preventDefault();
          return;
        }
        const grabbedQubit = rowAt(e.currentTarget, e.clientY);
        const payload: DragPayload = { kind: "move", id: gate.id, grabbedQubit };
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload));
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <button
        type="button"
        onClick={(e) => onSelect(e.clientY ? rowAt(e.currentTarget, e.clientY) : lo, e.shiftKey)}
        aria-label={`${label} on ${gate.name === "barrier" ? "every qubit" : where}`}
        aria-pressed={selected}
        className="absolute inset-0 cursor-pointer"
      >
        {gate.name === "barrier" ? (
          <span
            className={`absolute inset-y-1 left-1/2 w-3 -translate-x-1/2 rounded-sm border-x-2 border-dashed border-gray-400 bg-gray-100/70 ${ring}`}
          />
        ) : def.arity === 2 ? (
          <TwoQubitMark gate={gate} lo={lo} rowCenter={rowCenter} ring={ring} />
        ) : (
          <span
            className={`absolute flex items-center justify-center default-radius border font-mono font-semibold ${
              gate.name === "measure" ? "border-gray-500 bg-gray-700 text-white" : GATE_COLORS[def.color].box
            } ${ring}`}
            style={{
              left: (CELL - BOX) / 2,
              top: (CELL - BOX) / 2,
              width: BOX,
              height: BOX,
              fontSize: def.label.length > 2 || def.angle ? 11 : 13,
            }}
            title={`${def.fullName}${gate.params?.length ? ` (${formatAngle(gate.params[0])})` : ""}: ${def.description}`}
          >
            {gate.name === "measure" ? <MeterIcon /> : def.label}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className={`absolute z-10 h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-gray-200 bg-white text-xs text-gray-500 shadow-sm hover:text-red-600 ${
          selected ? "flex" : "hidden group-hover:flex group-focus-within:flex"
        }`}
        style={{ left: (CELL + BOX) / 2 - 10, top: (CELL - BOX) / 2 - 8 }}
      >
        <MdClose />
      </button>
    </div>
  );
}

function TwoQubitMark({
  gate,
  lo,
  rowCenter,
  ring,
}: {
  gate: PlacedGate;
  lo: number;
  rowCenter: (q: number) => number;
  ring: string;
}) {
  const offset = lo * CELL;
  const y = (q: number) => rowCenter(q) - offset;
  const [a, b] = gate.qubits;
  const top = Math.min(y(a), y(b));
  const bottom = Math.max(y(a), y(b));
  const dot = (q: number) => (
    <span key={`dot-${q}`} className={`absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${MULTI_INK.fill}`} style={{ left: CELL / 2, top: y(q) }} />
  );
  const cross = (q: number) => (
    <span
      key={`x-${q}`}
      className={`absolute -translate-x-1/2 -translate-y-1/2 text-lg font-bold leading-none ${MULTI_INK.text}`}
      style={{ left: CELL / 2, top: y(q) }}
    >
      ×
    </span>
  );
  const target = (q: number) => (
    <span
      key={`t-${q}`}
      className={`absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-white text-base font-bold leading-none ${MULTI_INK.border} ${MULTI_INK.text}`}
      style={{ left: CELL / 2, top: y(q) }}
    >
      +
    </span>
  );
  return (
    <span className={`absolute inset-0 rounded ${ring}`} title={`${gateDef(gate.name).fullName}: ${gateDef(gate.name).description}`}>
      <span className={`absolute w-0.5 -translate-x-1/2 ${MULTI_INK.fill}`} style={{ left: CELL / 2, top, height: bottom - top }} />
      {gate.name === "cx" && [dot(a), target(b)]}
      {gate.name === "cz" && [dot(a), dot(b)]}
      {gate.name === "swap" && [cross(a), cross(b)]}
    </span>
  );
}

function MeterIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path d="M4 17 A8 8 0 0 1 20 17" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12 17 L17 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

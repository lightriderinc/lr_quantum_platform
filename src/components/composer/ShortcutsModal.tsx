"use client";

import ModalShell from "../applications/ModalShell";

/** The composer's keyboard shortcuts, as handled in Composer.tsx and CircuitGrid.tsx. */
export const COMPOSER_SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["H", "X", "Y", "Z", "S", "T"], action: "Pick a gate" },
  { keys: ["M"], action: "Pick Measure" },
  { keys: ["B"], action: "Pick Barrier" },
  { keys: ["Enter"], action: "Place at the focused cell" },
  { keys: ["Esc"], action: "Drop the gate, clear the selection" },
  { keys: ["Arrows"], action: "Move between cells" },
  { keys: ["Shift+Arrows"], action: "Extend the selection" },
  { keys: ["Drag", "Shift+drag"], action: "Select a box of gates" },
  { keys: ["Shift+click"], action: "Add a gate to the selection" },
  { keys: ["Alt+Arrows"], action: "Move the selected gates" },
  { keys: ["Ctrl+C"], action: "Copy the selection" },
  { keys: ["Ctrl+V"], action: "Paste" },
  { keys: ["Ctrl+D"], action: "Duplicate the selection" },
  { keys: ["Delete", "Backspace"], action: "Remove the selection" },
  { keys: ["Ctrl+Z"], action: "Undo" },
  { keys: ["Ctrl+Shift+Z", "Ctrl+Y"], action: "Redo" },
  { keys: ["Ctrl+scroll"], action: "Zoom the grid" },
  { keys: ["Enter"], action: "Apply an angle (in the angle field)" },
  { keys: ["?"], action: "Show shortcuts" },
];

// Opened with "?" in the composer.
export default function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell title="Keyboard shortcuts" onClose={onClose} maxWidth="max-w-md">
      <dl className="mt-6 divide-y divide-gray-100 text-sm" data-composer-shortcuts>
        {COMPOSER_SHORTCUTS.map(({ keys, action }) => (
          <div key={action} className="flex items-center justify-between gap-4 py-2">
            <dt className="text-gray-700">{action}</dt>
            <dd className="flex shrink-0 flex-wrap justify-end gap-1">
              {keys.map((k) => (
                <kbd key={k} className="default-radius border border-gray-200 bg-gray-50 px-1.5 py-0.5 font-mono text-xs text-gray-700">
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </ModalShell>
  );
}

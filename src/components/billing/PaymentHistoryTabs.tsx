"use client";

import PurchaseHistoryTable from "@/components/billing/PurchaseHistoryTable";
import UsageHistory from "@/components/billing/UsageHistory";
import { useState } from "react";

const TABS = [
  { id: "purchases", label: "Purchase History" },
  { id: "usage", label: "Usage History" },
] as const;

type Tab = (typeof TABS)[number]["id"];

/** Payment & History's two history views, in the same underline tabs as Share Credits' Sent/Received. */
export default function PaymentHistoryTabs() {
  const [tab, setTab] = useState<Tab>("purchases");

  return (
    <div>
      <div role="tablist" className="mb-6 flex gap-1 border-b border-gray-100">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`shrink-0 px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
              tab === t.id
                ? "border-b-2 border-[var(--brand-primary)] text-[var(--brand-primary)]"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel">{tab === "purchases" ? <PurchaseHistoryTable /> : <UsageHistory />}</div>
    </div>
  );
}

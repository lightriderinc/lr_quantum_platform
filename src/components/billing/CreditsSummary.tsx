"use client";

import HintIcon from "@/components/HintIcon";
import LRButton from "@/components/ui/LRButton";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { MdArrowForward, MdLockOutline } from "react-icons/md";

export type Credits = {
  purchasedCents: number;
  usedCents: number;
  remainingCents: number;
  /**
   * Credits received from other customers via Share Credits. Display only —
   * use `hasUnlocked` to decide whether anything is locked.
   */
  receivedTransferCents?: number;
  /**
   * Whether this account's credits are usable on real hardware: a purchase
   * OR a received transfer. The single signal every gate and banner reads,
   * mirroring hasUnlockedCredits() on the server.
   *
   * Optional, and callers must treat `undefined` as LOCKED: a response
   * cached from before this field existed would otherwise read as unlocked
   * and briefly offer real-hardware actions the server will refuse.
   */
  hasUnlocked?: boolean;
};

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function formatUsd(cents: number): string {
  return (cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

/**
 * Displays a cents balance as a whole credit count — 1 credit = $0.01 = 1
 * cent, so no conversion is needed (unlike formatUsd, which divides by 100
 * for an actual dollar figure). Compact notation (10K, 10M, …) since credit
 * counts can run into the billions at this unit size.
 */
export function formatCreditsCompact(cents: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact" }).format(cents);
}

/** A bare credit count, "1,750", for billing pages that print the unit themselves. Prices use lib/billing/formatCredits. */
export function formatCreditNumber(cents: number): string {
  return cents.toLocaleString();
}

export function ProgressBar({ fraction }: { fraction: number }) {
  const clamped = Math.min(1, Math.max(0, fraction));
  return (
    <div className="h-2 w-full default-radius bg-gray-200">
      <div
        className="h-2 default-radius bg-[var(--brand-primary)]"
        style={{ width: `${clamped * 100}%` }}
      />
    </div>
  );
}

/**
 * Credit ledger balance, displayed as "Light Rider credits remaining" with a
 * "Buy Light Rider credits" button (used on its own on the Payment page, composed into
 * UsageSummary on the Billing page, and in the run panel when credits block
 * a run). The underlying CreditLedgerEntry/creditsBalanceCents fields are
 * unchanged.
 */
export default function CreditsSummary({
  historyLink = false,
}: {
  historyLink?: boolean;
}) {
  const credits = useQuery({
    queryKey: ["billing", "credits"],
    queryFn: () => fetchJson<Credits>("/api/billing/credits"),
  });

  if (!credits.data) {
    return (
      <div className="animate-pulse">
        <div className="bg-gray-100 default-radius flex-col gap-2 flex p-4">
          <div className="h-5 bg-gray-200 w-40 rounded"></div>
          <div className="h-3 bg-gray-200 w-full rounded"></div>
          <div className="h-3 bg-gray-200 w-3/4 rounded"></div>
        </div>
      </div>
    );
  }

  // The signup grant is locked until the account is unlocked by a purchase
  // or by receiving a transfer — the same `hasUnlocked` signal every gate
  // reads, so this banner can never disagree with what the server allows.
  if (!credits.data.hasUnlocked) {
    return (
      <div className="default-radius border border-gray-50 bg-gray-50 p-4">
        <p className="mb-1 flex items-center gap-1.5 font-medium text-gray-800 opacity-80">
          <MdLockOutline className="text-gray-400" />
          Unlock {formatCreditNumber(credits.data.remainingCents)} bonus Light Rider credits
        </p>
        <p className="text-xs text-gray-500">
          Complete your first purchase to claim your credits.
        </p>
        <div className="flex mt-6">
          <a href="/settings/manage-credits/purchase">
            <LRButton variant="primary">Buy Light Rider credits</LRButton>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="default-radius border border-gray-50 bg-gray-50 p-4">
      <p className="mb-2 flex items-end gap-1.5 text-gray-800">
        <span className="text-4xl font-medium mr-1">
          {formatCreditNumber(credits.data.remainingCents)}
        </span>{" "}
        <span className="pb-1">
          Light Rider credits remaining{" "}
          <HintIcon text="Simulator (mock) jobs are free and never deduct credits. QPU jobs (Garnet, Emerald, Sirius) deduct credits per shot at submission time." />
        </span>
      </p>

      <div className="flex w-full justify-between items-end mt-8">
        <a href="/settings/manage-credits/purchase">
          <LRButton variant="primary">Buy Light Rider credits</LRButton>
        </a>
        {historyLink && (
          <Link
            href="/settings/payment-and-history"
            className="text-sm font-medium text-gray-700 inline-flex items-center gap-2 hover:text-[var(--brand-primary)]"
          >
            View payment history <MdArrowForward />
          </Link>
        )}
      </div>
    </div>
  );
}

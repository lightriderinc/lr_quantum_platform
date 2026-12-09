"use client";

import LRButton from "@/components/ui/LRButton";
import type { WalletPage } from "@/lib/billing/entropyWallet";
import { useInfiniteQuery } from "@tanstack/react-query";
import { formatCredits, ledgerLabel } from "./ledgerLabels";

async function fetchWalletPage(cursor: string | null): Promise<WalletPage> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const res = await fetch(`/api/billing/wallet${qs}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? data.error ?? `HTTP ${res.status}`);
  return data as WalletPage;
}

const HEADERS = ["Date", "Activity", "Credits"];

function UsageRowSkeleton() {
  return (
    <tr className="border-b border-gray-100 last:border-0">
      {HEADERS.map((h) => (
        <td key={h} className="px-4 py-3">
          <div className="h-4 w-20 rounded bg-gray-100" />
        </td>
      ))}
    </tr>
  );
}

/**
 * Ledger history of the shared wallet, newest first, paged by cursor - every
 * credit movement on every Light Rider platform. Same data as the entropy
 * platform's UsageHistory, styled like this platform's other history tables.
 */
export default function UsageHistory() {
  const { data, error, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["billing", "wallet"],
    queryFn: ({ pageParam }) => fetchWalletPage(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const entries = data?.pages.flatMap((p) => p.entries) ?? [];

  if (error) {
    return (
      <p className="text-sm text-red-500">
        {error instanceof Error ? error.message : "Failed to load usage history."}
      </p>
    );
  }

  if (!isLoading && entries.length === 0) {
    return (
      <div className="default-radius border border-dashed border-gray-200 bg-gray-50 p-16 text-center text-sm text-gray-500">
        No activity yet.
      </div>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto default-radius border border-gray-100">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-100">
            <tr>
              {HEADERS.map((h) => (
                <th key={h} className="whitespace-nowrap px-4 py-2 font-medium text-gray-700">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={isLoading ? "animate-pulse" : undefined}>
            {isLoading
              ? Array.from({ length: 5 }).map((_, i) => <UsageRowSkeleton key={i} />)
              : entries.map((e) => (
                  <tr key={e.id} className="border-b border-gray-100 bg-white last:border-0">
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700">
                      {new Date(e.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-gray-700">{ledgerLabel(e)}</td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 font-medium ${
                        e.amountCents < 0 ? "text-gray-800" : "text-green-700"
                      }`}
                    >
                      {e.amountCents > 0 ? "+" : "−"}
                      {formatCredits(Math.abs(e.amountCents))}
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>

      {hasNextPage && (
        <div className="mt-3 flex justify-center">
          <LRButton
            type="button"
            variant="secondary-outline"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </LRButton>
        </div>
      )}
    </div>
  );
}

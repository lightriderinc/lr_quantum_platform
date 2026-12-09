import { requireLogtoUser } from "@/lib/auth/session";
import { getOrCreateCustomer } from "@/lib/billing/customer";
import { sweepStaleEntropyCharges } from "@/lib/billing/entropyCharges";
import { getWalletPage } from "@/lib/billing/entropyWallet";
import { NextResponse } from "next/server";

/**
 * GET /api/billing/wallet?cursor=<ledgerEntryId>
 *
 * The caller's own shared wallet: balance and one page of the whole credit
 * ledger, newest first (every platform's activity). Mirrors LR Cloud's
 * /api/billing/wallet, including refunding this user's own abandoned entropy
 * charges first so history never shows a draw stuck as spent.
 */
export async function GET(request: Request) {
  let user;
  try {
    user = await requireLogtoUser();
  } catch {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const customer = await getOrCreateCustomer(user.sub, user.email);
  await sweepStaleEntropyCharges(customer.id);
  const cursor = new URL(request.url).searchParams.get("cursor");
  return NextResponse.json(await getWalletPage(customer.id, cursor), {
    headers: { "Cache-Control": "no-store" },
  });
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { CONTAINER } from "@/components/ui/page";
import { SellerAuctionManager } from "@/components/dashboard/SellerAuctionManager";

export const metadata: Metadata = { title: "Manage bids", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ManageBidsPage(props: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await props.params;
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect(`/login?callbackUrl=${encodeURIComponent(`/dashboard/my-listings/${listingId}/bids`)}`);
  // Ownership is checked by the API on every request; this page holds no private data itself.
  return (
    <main className={`${CONTAINER} py-8 md:py-10`}>
      <SellerAuctionManager listingId={listingId} />
    </main>
  );
}

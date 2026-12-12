import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Clock, Gavel, Lock, ShieldCheck, UserCheck } from "lucide-react";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { Listing } from "@/lib/models/Listing";
import { PageHero, CONTAINER } from "@/components/ui/page";
import { CarImage } from "@/components/CarImage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AuctionStatusPill, Countdown } from "@/components/auction/shared";
import { effectiveStatus, publicAuction, type PublicAuction } from "@/lib/auction/rules";
import { formatTaka, listingImageUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Car Auctions & Bidding in Bangladesh | CarHat BD",
  description: "Bid on used and reconditioned cars in Bangladesh. Live highest bids, anti-sniping protection, and sellers who choose to accept bids only from buyers CarHat has verified.",
};

type Card = { auction: PublicAuction; car: { _id: string; title: string; slug: string; price: number; location: string; mileage: number; transmission?: string; paperVerified?: boolean; image: string } };

async function load(): Promise<{ live: Card[]; upcoming: Card[] }> {
  await connectToDatabase();
  const now = new Date();
  const auctions = await Auction.find({ status: { $in: ["ACTIVE", "SCHEDULED"] } }).select("+reservePrice").sort({ endsAt: 1 }).limit(80).lean();
  const listings = await Listing.find({ _id: { $in: auctions.map((a) => a.listingId) }, status: "active" })
    .select("title slug price location mileage transmission paperVerified images").lean();
  const byId = new Map(listings.map((l) => [String(l._id), l]));
  const cards = auctions.flatMap((a): Card[] => {
    const l = byId.get(String(a.listingId));
    if (!l) return [];
    return [{
      auction: publicAuction(a, now),
      car: { _id: String(l._id), title: l.title, slug: l.slug, price: l.price, location: l.location, mileage: l.mileage, transmission: l.transmission, paperVerified: l.paperVerified, image: listingImageUrl(l._id, l.images?.[0]) || "" },
    }];
  });
  return {
    live: cards.filter((c) => effectiveStatus({ status: c.auction.status, startsAt: new Date(c.auction.startsAt), endsAt: new Date(c.auction.endsAt) }, now) === "ACTIVE"),
    upcoming: cards.filter((c) => c.auction.status === "SCHEDULED" && new Date(c.auction.startsAt) > now),
  };
}

export default async function AuctionsPage() {
  const { live, upcoming } = await load();
  return (
    <div className="bg-white pb-20">
      <PageHero
        eyebrow="Bidding"
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Auctions" }]}
        title={<>Bid on cars across <span className="text-gradient-electric">Bangladesh</span></>}
        description="See the live highest bid, bid in BDT, and get told the moment you're outbid. Sellers review the winning bid before any sale, and you inspect the car before paying."
      />

      <div className={CONTAINER}>
        <div className="my-8 grid gap-4 rounded-3xl border border-hairline bg-mist/50 p-6 sm:grid-cols-3">
          <Trust icon={UserCheck} title="Verified buyers, when the seller asks" body="CarHat staff check the buyer's NID or driving licence by hand. Sellers never see the document." />
          <Trust icon={Clock} title="Anti-sniping" body="A bid in the closing minutes extends the clock, so everyone gets a fair last chance." />
          <Trust icon={Lock} title="Private reserve" body="Sellers can set a hidden minimum. You see whether it's met, never the amount." />
        </div>

        <Section title={`Live now (${live.length})`} subtitle="Ending soonest first" cards={live} empty={
          <div className="rounded-3xl border border-dashed border-hairline bg-mist/50 p-12 text-center">
            <Gavel size={36} className="mx-auto text-slate-text/50" aria-hidden />
            <p className="mt-4 text-base font-extrabold text-night">No live auctions right now</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-text">Check back soon, or browse cars at fixed prices. Sellers can turn on bidding from their dashboard.</p>
            <div className="mt-5 flex justify-center gap-3">
              <Button asChild><Link href="/cars">Browse all cars</Link></Button>
              <Button asChild variant="secondary"><Link href="/sell">Sell your car</Link></Button>
            </div>
          </div>
        } />
        {upcoming.length > 0 && <Section title={`Starting soon (${upcoming.length})`} subtitle="Bidding opens at the time shown" cards={upcoming} />}

        <p className="mt-10 flex items-start gap-2 text-xs text-slate-text">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
          Identity checks are manual reviews by CarHat staff, not checks against government databases. A winning bid becomes a sale only when the seller accepts it and you both complete the deal.
        </p>
      </div>
    </div>
  );
}

function Trust({ icon: Icon, title, body }: { icon: typeof Clock; title: string; body: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white text-electric shadow-soft"><Icon size={20} aria-hidden /></span>
      <div>
        <p className="text-sm font-bold text-night">{title}</p>
        <p className="text-xs text-slate-text">{body}</p>
      </div>
    </div>
  );
}

function Section({ title, subtitle, cards, empty }: { title: string; subtitle: string; cards: Card[]; empty?: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="flex items-center gap-2 text-xl font-extrabold text-night sm:text-2xl"><Gavel size={22} className="text-electric" aria-hidden /> {title}</h2>
      <p className="mt-1 text-xs text-slate-text">{subtitle}</p>
      {cards.length === 0 ? <div className="mt-6">{empty}</div> : (
        <ul className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map(({ auction: a, car }) => (
            <li key={a._id}>
              <Link href={`/cars/${car.slug}#bidding`} className="group flex h-full flex-col overflow-hidden rounded-3xl border border-hairline bg-white shadow-soft transition hover:-translate-y-1 hover:border-electric/40 hover:shadow-float">
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-mist">
                  <CarImage src={car.image} alt={car.title} sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw" className="object-cover transition-transform duration-500 group-hover:scale-105" />
                  <div className="absolute left-3 top-3"><AuctionStatusPill status={a.status} className="bg-white/95 shadow-sm" /></div>
                  <div className="absolute right-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-night shadow-sm">
                    <Countdown to={a.status === "SCHEDULED" ? a.startsAt : a.endsAt} prefix={a.status === "SCHEDULED" ? "Starts in " : ""} />
                  </div>
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {car.paperVerified && <Badge variant="verified" className="border border-verified/20 text-[10px]">Paper Verified</Badge>}
                    {a.requireVerification && <Badge variant="outline" className="text-[10px]">Verified bidders</Badge>}
                    {a.directOffersEnabled && <Badge variant="soft" className="text-[10px]">Takes offers</Badge>}
                  </div>
                  <h3 className="line-clamp-1 text-base font-extrabold text-night group-hover:text-electric">{car.title}</h3>
                  <p className="mt-1 text-xs text-slate-text">{car.location} · {car.mileage?.toLocaleString("en-IN")} km · {car.transmission}</p>
                  <div className="mt-4 rounded-2xl bg-mist/70 p-3">
                    <div className="flex items-center justify-between text-xs text-slate-text">
                      <span>{a.bidCount ? "Highest bid" : "Starting bid"}</span>
                      <span className="font-bold tabular text-night">{a.bidCount} bid{a.bidCount === 1 ? "" : "s"}</span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between">
                      <span className="text-xl font-black tabular text-electric">{formatTaka(a.currentHighestBid ?? a.startingPrice)}</span>
                      <span className="text-[11px] text-slate-text">Asking {formatTaka(car.price)}</span>
                    </div>
                  </div>
                  <span className="mt-4 flex items-center justify-between text-xs font-bold text-electric group-hover:underline">{a.status === "ACTIVE" ? "Place a bid" : "View car"} <ArrowRight size={15} aria-hidden /></span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

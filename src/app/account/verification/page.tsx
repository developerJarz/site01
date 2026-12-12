import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { CONTAINER, Breadcrumbs } from "@/components/ui/page";
import { VerificationCenter } from "@/components/verification/VerificationCenter";

export const metadata: Metadata = { title: "Verify your identity", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function VerificationPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login?callbackUrl=/account/verification");
  return (
    <main className={`${CONTAINER} py-8 md:py-12`}>
      <Breadcrumbs items={[{ label: "Dashboard", href: "/dashboard" }, { label: "Identity verification" }]} />
      <div className="mx-auto mt-6 max-w-3xl">
        <h1 className="text-3xl font-extrabold tracking-tight text-night md:text-4xl">Verify your identity to bid</h1>
        <p className="mt-2 text-[15px] text-slate-text">
          Many sellers only take bids from buyers CarHat has checked. Our team looks at your NID or driving licence by hand,
          usually within one working day. Sellers never see your document or its number.
        </p>
        <VerificationCenter />
      </div>
    </main>
  );
}

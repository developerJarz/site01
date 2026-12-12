import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { FraudReport } from "@/lib/models/FraudReport";
import { Listing } from "@/lib/models/Listing";

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Missing report information." }, { status: 400 });
    }

    const { listingId, reason, details, reporterName, reporterContact } = body as {
      listingId?: string;
      reason?: string;
      details?: string;
      reporterName?: string;
      reporterContact?: string;
    };

    if (!listingId || !reason || !details?.trim()) {
      return NextResponse.json(
        { error: "Listing, reason and a brief explanation are required." },
        { status: 400 }
      );
    }

    await connectToDatabase();

    const listing = await Listing.findById(listingId).select("_id title").lean();
    if (!listing) {
      return NextResponse.json({ error: "Listing not found." }, { status: 404 });
    }

    const report: any = await FraudReport.create({
      listingId: listing._id,
      reporterId: (session?.user as { id?: string })?.id || undefined,
      reporterName: reporterName || session?.user?.name || "Anonymous",
      reporterContact: reporterContact || session?.user?.email || "",
      reason: reason as any,
      details: details.trim(),
      status: "pending",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Thank you for helping keep CarHat safe. Our Trust & Safety team will review this listing immediately.",
        reportId: String(report._id),
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

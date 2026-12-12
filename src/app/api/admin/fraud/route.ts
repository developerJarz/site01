import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";
import { FraudReport } from "@/lib/models/FraudReport";
import { Listing } from "@/lib/models/Listing";
import { logActivity } from "@/lib/activity";

export async function GET(req: Request) {
  try {
    const gate = await requireAdmin("fraud.manage", "listings.manage");
    if (!gate.ok) return gate.response;

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") || "pending";

    await connectToDatabase();

    const query: any = {};
    if (status !== "all") query.status = status;

    const reports = await FraudReport.find(query)
      .populate({
        path: "listingId",
        select: "title slug price make model year images status location sellerId",
        populate: { path: "sellerId", select: "name email phone role isVerified" },
      })
      .populate("reporterId", "name email")
      .populate("resolvedBy", "name email")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const counts = {
      pending: await FraudReport.countDocuments({ status: "pending" }),
      investigating: await FraudReport.countDocuments({ status: "investigating" }),
      resolved: await FraudReport.countDocuments({ status: { $in: ["action_taken", "dismissed"] } }),
    };

    return NextResponse.json({ reports, counts }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const gate = await requireAdmin("fraud.manage", "listings.manage");
    if (!gate.ok) return gate.response;
    const session = gate.session;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Missing payload" }, { status: 400 });
    }

    const { reportId, status: inputStatus, action, adminNotes, removeListing: inputRemove } = body as {
      reportId?: string;
      status?: "investigating" | "dismissed" | "action_taken";
      action?: "resolve" | "dismiss" | "remove_listing";
      adminNotes?: string;
      removeListing?: boolean;
    };

    let status = inputStatus;
    let removeListing = inputRemove;

    if (action === "remove_listing") {
      status = "action_taken";
      removeListing = true;
    } else if (action === "dismiss") {
      status = "dismissed";
    } else if (action === "resolve") {
      status = "action_taken";
    }

    if (!reportId || !status) {
      return NextResponse.json({ error: "reportId and valid status/action are required." }, { status: 400 });
    }

    await connectToDatabase();

    const report = await FraudReport.findById(reportId);
    if (!report) {
      return NextResponse.json({ error: "Report not found." }, { status: 404 });
    }

    report.status = status;
    if (adminNotes) report.adminNotes = adminNotes;
    report.resolvedBy = (session?.user as { id?: string })?.id as any;
    report.resolvedAt = new Date();
    await report.save();

    if (removeListing && report.listingId) {
      await Listing.findByIdAndUpdate(report.listingId, { status: "removed" });
    }

    await logActivity(
      session!,
      {
        action: "listing.status",
        summary: `Updated fraud report #${reportId} status to ${status}${removeListing ? " and removed listing" : ""}`,
        targetId: String(report.listingId),
      },
      req
    );

    return NextResponse.json({ success: true, message: "Report updated successfully." }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

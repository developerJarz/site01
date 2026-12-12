import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { DealRoom } from "@/lib/models/DealRoom";
import { isStaffRole } from "@/lib/permissions";
import { finishSale } from "@/lib/auction/service";

export async function GET(
  req: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params;
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Sign in to view this deal room." }, { status: 401 });
    }

    const userId = (session.user as { id?: string }).id;
    const isStaff = isStaffRole((session.user as { role?: string }).role);

    await connectToDatabase();

    const deal = await DealRoom.findById(id)
      .populate({
        path: "listingId",
        select: "title slug price make model year mileage fuelType transmission images location registrationNumberMasked chassisNumber ownerAuthorityVerified paperVerified inspection",
      })
      .populate("sellerId", "name email phone whatsappNumber avatar ")
      .populate("buyerId", "name email phone whatsappNumber avatar ")
      .lean();

    if (!deal) {
      return NextResponse.json({ error: "Deal room not found." }, { status: 404 });
    }

    const isSeller = String((deal.sellerId as any)?._id || deal.sellerId) === String(userId);
    const isBuyer = String((deal.buyerId as any)?._id || deal.buyerId) === String(userId);

    if (!isSeller && !isBuyer && !isStaff) {
      return NextResponse.json({ error: "Access denied to this deal room." }, { status: 403 });
    }

    return NextResponse.json(
      {
        deal,
        viewerRole: isSeller ? "seller" : isBuyer ? "buyer" : "staff",
      },
      { status: 200 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params;
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Sign in to update this deal room." }, { status: 401 });
    }

    const userId = (session.user as { id?: string }).id;
    const isStaff = isStaffRole((session.user as { role?: string }).role);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
    }

    const { status, note, inspectionDate, inspectionLocation } = body as {
      status?: string;
      note?: string;
      inspectionDate?: string;
      inspectionLocation?: string;
    };

    await connectToDatabase();

    const deal = await DealRoom.findById(id);
    if (!deal) {
      return NextResponse.json({ error: "Deal room not found." }, { status: 404 });
    }

    const isSeller = String(deal.sellerId) === String(userId);
    const isBuyer = String(deal.buyerId) === String(userId);

    if (!isSeller && !isBuyer && !isStaff) {
      return NextResponse.json({ error: "Access denied." }, { status: 403 });
    }

    const STEPS = ["offer_accepted", "inspection_scheduled", "document_verification", "payment_transfer", "completed", "cancelled"];
    const finished = deal.status === "completed" || deal.status === "cancelled";
    if (status) {
      if (!STEPS.includes(status)) return NextResponse.json({ error: "Unknown deal step." }, { status: 400 });
      if (finished) return NextResponse.json({ error: "This deal is already closed." }, { status: 409 });
      // Only the seller (or staff) confirms the handover; either side may call the deal off.
      if (status === "completed" && !isSeller && !isStaff) {
        return NextResponse.json({ error: "Only the seller can mark the sale as completed." }, { status: 403 });
      }
      deal.status = status as typeof deal.status;
    }
    if (inspectionDate) {
      const when = new Date(inspectionDate);
      if (Number.isNaN(when.getTime())) return NextResponse.json({ error: "Choose a valid inspection date." }, { status: 400 });
      deal.inspectionDate = when;
    }
    if (typeof inspectionLocation === "string" && inspectionLocation.trim()) {
      deal.inspectionLocation = inspectionLocation.trim().slice(0, 200);
    }

    if (typeof note === "string" && note.trim()) {
      deal.timeline.push({
        status: status || deal.status,
        date: new Date(),
        note: note.trim().slice(0, 1000),
        updatedBy: isSeller ? "seller" : isBuyer ? "buyer" : "staff",
      });
    }

    await deal.save();
    if (!finished && (deal.status === "completed" || deal.status === "cancelled")) {
      await finishSale(String(deal._id), deal.status === "completed");
    }

    return NextResponse.json({ success: true, deal }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { DealRoom } from "@/lib/models/DealRoom";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Sign in to view your deals." }, { status: 401 });
    }

    const userId = (session.user as { id?: string }).id;
    await connectToDatabase();

    const deals = await DealRoom.find({
      $or: [{ sellerId: userId }, { buyerId: userId }],
    })
      .populate({
        path: "listingId",
        select: "title slug price make model year images location",
      })
      .populate("sellerId", "name email phone whatsappNumber avatar")
      .populate("buyerId", "name email phone whatsappNumber avatar")
      .sort({ updatedAt: -1 })
      .lean();

    return NextResponse.json({ deals }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * Sales are agreed through the auction engine (accepting the closed result, or an offer), which
 * opens the deal room atomically. This old entry point is kept only to tell stale clients so.
 */
export async function POST() {
  return NextResponse.json({ error: "Accept bids from your car's bidding page." }, { status: 410 });
}

import mongoose, { Schema, Model } from "mongoose";
import "./User";

export interface IListing {
  title: string;
  slug: string;
  description: string;
  price: number;
  condition: "new" | "used" | "reconditioned";
  make: string;
  model: string;
  year: number;
  mileage: number;
  /** Primary fuel, always fuelTypes[0] on newer listings. */
  fuelType: "petrol" | "diesel" | "cng" | "hybrid" | "electric" | "octane";
  /** Every fuel the car runs on, e.g. ["octane", "cng"]. Older listings may not have it. */
  fuelTypes?: string[];
  transmission: "manual" | "automatic" | "semi-automatic";
  engineSize: number;
  color: string;
  location: string;
  /** Sale and transaction format */
  saleType: "fixed" | "auction" | "both";
  /** Masked vehicle registration, e.g. 'Dhaka Metro GA-**-****' */
  registrationNumber?: string;
  registrationNumberMasked?: string;
  chassisNumber?: string;
  engineNumber?: string;
  ownershipType?: "first_owner" | "second_owner" | "third_owner_plus" | "dealer" | "authorized_agent";
  ownerAuthorityVerified?: boolean;
  ownerAuthorityVerifiedAt?: Date;
  ownerAuthorityNote?: string;
  taxTokenExpiry?: Date;
  fitnessExpiry?: Date;
  /** Professional physical inspection report */
  inspection?: {
    inspected: boolean;
    inspectedAt?: Date;
    inspectorName?: string;
    overallScore?: number;
    engineRating?: number;
    bodyChassisRating?: number;
    electricalInteriorRating?: number;
    accidentIndicators?: boolean;
    odometerTampered?: boolean;
    summary?: string;
    reportUrl?: string;
  };
  auctionId?: mongoose.Types.ObjectId;
  /** Per-car contact numbers set by staff; when present they replace the seller account's numbers. */
  contactPhone?: string;
  contactWhatsApp?: string;
  sellerId: mongoose.Types.ObjectId;
  images: string[];
  documents: string[];
  paperVerified?: boolean;
  paperVerifiedAt?: Date;
  paperVerificationNote?: string;
  videos?: string[];
  features: string[];
  /** Optional search overrides; empty means generated from the car details (lib/seo-text). */
  seoTitle?: string;
  seoDescription?: string;
  /** Alt text per photo, same order as images. Empty entries are generated. */
  imageAlts?: string[];
  views: number;
  status: "active" | "pending" | "sold" | "removed";
  featured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const ListingSchema: Schema<IListing> = new Schema(
  {
    title: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, required: true },
    price: { type: Number, required: true },
    condition: { type: String, enum: ["new", "used", "reconditioned"], required: true },
    make: { type: String, required: true },
    model: { type: String, required: true },
    year: { type: Number, required: true },
    mileage: { type: Number, required: true },
    fuelType: {
      type: String,
      enum: ["petrol", "diesel", "cng", "hybrid", "electric", "octane"],
      required: true,
    },
    fuelTypes: [{ type: String, enum: ["petrol", "diesel", "cng", "hybrid", "electric", "octane"] }],
    transmission: {
      type: String,
      enum: ["manual", "automatic", "semi-automatic"],
      required: true,
    },
    engineSize: { type: Number, required: true },
    color: { type: String, required: true },
    location: { type: String, required: true },
    saleType: { type: String, enum: ["fixed", "auction", "both"], default: "fixed" },
    registrationNumber: { type: String, trim: true },
    registrationNumberMasked: { type: String, trim: true },
    chassisNumber: { type: String, trim: true, select: false },
    engineNumber: { type: String, trim: true, select: false },
    ownershipType: {
      type: String,
      enum: ["first_owner", "second_owner", "third_owner_plus", "dealer", "authorized_agent"],
      default: "first_owner",
    },
    ownerAuthorityVerified: { type: Boolean, default: false },
    ownerAuthorityVerifiedAt: { type: Date },
    ownerAuthorityNote: { type: String },
    taxTokenExpiry: { type: Date },
    fitnessExpiry: { type: Date },
    inspection: {
      inspected: { type: Boolean, default: false },
      inspectedAt: { type: Date },
      inspectorName: { type: String },
      overallScore: { type: Number },
      engineRating: { type: Number },
      bodyChassisRating: { type: Number },
      electricalInteriorRating: { type: Number },
      accidentIndicators: { type: Boolean, default: false },
      odometerTampered: { type: Boolean, default: false },
      summary: { type: String },
      reportUrl: { type: String },
    },
    auctionId: { type: Schema.Types.ObjectId, ref: "Auction" },
    contactPhone: { type: String, trim: true },
    contactWhatsApp: { type: String, trim: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    images: [{ type: String }],
    documents: [{ type: String }],
    paperVerified: { type: Boolean, default: false },
    paperVerifiedAt: { type: Date },
    paperVerificationNote: { type: String },
    videos: [{ type: String }],
    features: [{ type: String }],
    seoTitle: { type: String, trim: true, maxlength: 120 },
    seoDescription: { type: String, trim: true, maxlength: 320 },
    imageAlts: [{ type: String, trim: true, maxlength: 200 }],
    views: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["active", "pending", "sold", "removed"],
      default: "pending",
    },
    featured: { type: Boolean, default: false },
  },
  { timestamps: true, strict: false }
);

if (mongoose.models.Listing) {
  delete (mongoose.models as any).Listing;
}

export const Listing: Model<IListing> =
  mongoose.models.Listing || mongoose.model<IListing>("Listing", ListingSchema);



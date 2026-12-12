# site01

## Image storage

Install dependencies with `npm install`. Set the server-only `CLOUDINARY_URL` in
`.env` for development and in your hosting provider's environment settings for
production, then restart/redeploy the app. Use the URL from your Cloudinary
console; never prefix it with `NEXT_PUBLIC_` or commit real credentials.

Profile settings include a photo preview, upload, replacement and removal.
Only the signed-in account can change its photo; old Cloudinary avatars are
removed after a successful replacement. Listing photos also use Cloudinary.
Existing image URLs continue to work, and verification papers retain their
existing storage flow.

Raster photos up to 25 MB are accepted. Large photos are reduced in the browser
before transfer, then validated and processed with sharp on the server. Profile
photos are square, up to 512 px; listing photos fit within 2048 × 2048 px.
The stored output is high-quality WebP (quality 85, effort 6), with phone
orientation corrected and EXIF/location metadata removed. Animated uploads
become still images. This aims for a small file with good visual quality;
resizing and lossy compression are not mathematically lossless.

The Cloudinary hostname is allowed in `next.config.ts` and `netlify.toml`.
If you change the cloud name, update the Cloudinary path in `next.config.ts`
and `src/components/CarImage.tsx` as well. No unsigned upload preset is needed.

## Bidding and buyer verification

Sellers can turn on bidding per car (Dashboard → My listings → Bidding, or right after posting).
Buyers verify with an NID or driving licence at `/account/verification`; staff review it at
Admin → Buyer verification. Vehicle paper checks are a separate system.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `IDENTITY_ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts document numbers and dates of birth (AES-256-GCM). |
| `IDENTITY_HASH_KEY` | 32 random bytes, base64. Keyed hash used to spot one document on two accounts. |
| `CRON_SECRET` | Long random string. Protects `/api/cron/auctions`; the Netlify scheduled function sends it. |

Generate keys with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
Without the two identity keys, verification submissions are refused (nothing falls back to a default
key). Keep them safe: losing `IDENTITY_ENCRYPTION_KEY` makes stored numbers unreadable.

### Lifecycle

Auctions start and close on their own: every read settles an overdue auction, and
`netlify/functions/auction-sweep.mts` calls `/api/cron/auctions` every minute to close auctions,
expire offers and seller decisions, expire verifications and delete identity images past retention.
A winning bid is never a completed sale: the seller accepts it, a deal room opens, and the auction
becomes SOLD only when the deal room is completed.

### Tests

- `npm test`: unit tests (no database).
- `npm run test:integration`: bidding, concurrency, settlement and verification tests against a
  throwaway in-memory MongoDB replica set. They never read `.env` and refuse non-local databases.

### Upgrading from the earlier draft

Run `npm run migrate:bidding` (dry run) and then `npm run migrate:bidding -- --apply` once. It maps
old auction/bid statuses and removes the draft's plaintext NID fields from user records.

/**
 * Seed script — writes 10 products with size variants to DynamoDB.
 * Uses PutCommand to overwrite existing items (delete-and-reseed).
 *
 * Usage:
 *   AWS_PROFILE=cairn npx tsx scripts/seed-product.ts
 *
 * Environment variables:
 *   TABLE_NAME   — DynamoDB table name (default: teesh-art-data)
 *   AWS_PROFILE  — AWS credentials profile (or use --profile flag)
 *   AWS_REGION   — AWS region (or use --region flag)
 *
 * Flags:
 *   --region <region>   — AWS region (default: us-east-1)
 *   --profile <profile> — AWS credentials profile
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import designs from "../src/frontend/src/designs/manifest.json" with { type: "json" };

function parseArgs(args: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--region" && args[i + 1]) {
      result.region = args[++i];
    } else if (args[i] === "--profile" && args[i + 1]) {
      result.profile = args[++i];
    }
  }
  return result;
}

const ALL_SIZES_AVAILABLE = {
  S: { available: true },
  M: { available: true },
  L: { available: true },
  XL: { available: true },
};

// Old placeholder products, hidden from the catalog (status "draft"). test-tee-001 stays
// active because the E2E tests use it.
const RETIRED = new Set(["test-tee-002", "test-tee-003", "test-tee-004", "test-tee-005", "test-tee-006"]);

const products = [
  {
    productId: "test-tee-001",
    name: "Neon Skull Tee",
    description: "A glowing skull design on premium black cotton.",
    priceCents: 2500,
    sizes: { S: { available: true }, M: { available: true }, L: { available: true }, XL: { available: true } },
    images: ["https://placehold.co/600x600/111/0f0?text=Neon+Skull"],
  },
  {
    productId: "test-tee-002",
    name: "Vaporwave Sunset",
    description: "Retro gradient sunset with palm silhouettes.",
    priceCents: 2800,
    sizes: { S: { available: true }, M: { available: true }, L: { available: true }, XL: { available: false } },
    images: ["https://placehold.co/600x600/301934/ff6fd8?text=Vaporwave"],
  },
  {
    productId: "test-tee-003",
    name: "Minimal Cat",
    description: "Single-line cat illustration on white.",
    priceCents: 2500,
    sizes: { S: { available: false }, M: { available: true }, L: { available: true }, XL: { available: true } },
    images: ["https://placehold.co/600x600/fff/222?text=Cat"],
  },
  {
    productId: "test-tee-004",
    name: "Glitch Grid",
    description: "Digital artifact pattern in cyan and magenta.",
    priceCents: 3000,
    sizes: { S: { available: true }, M: { available: true }, L: { available: true }, XL: { available: true } },
    images: ["https://placehold.co/600x600/0a0a2a/0ff?text=Glitch"],
  },
  {
    productId: "test-tee-005",
    name: "Mountain Line",
    description: "Continuous line drawing of a mountain range.",
    priceCents: 2700,
    sizes: { S: { available: true }, M: { available: false }, L: { available: true }, XL: { available: true } },
    images: ["https://placehold.co/600x600/f5f0e8/333?text=Mountain"],
  },
  {
    productId: "test-tee-006",
    name: "404 Tee",
    description: "Design not found.",
    priceCents: 3200,
    sizes: { S: { available: false }, M: { available: false }, L: { available: false }, XL: { available: false } },
    images: ["https://placehold.co/600x600/333/c00?text=404"],
  },
  // Placeholder streetwear designs. designImage/shirtColor come from the manifest
  // (src/frontend/src/designs/manifest.json), which also drives scripts/make-mockups.mjs.
  // `images` keeps a placehold.co fallback so older consumers (checkout) keep working.
  {
    productId: "test-tee-101",
    name: "Stay Loud Tee",
    description: "Heavy stacked type in bone and red on a black tee. Placeholder art.",
    priceCents: 2800,
    sizes: ALL_SIZES_AVAILABLE,
    images: ["https://placehold.co/600x600/111/f4f1ea?text=Stay+Loud"],
  },
  {
    productId: "test-tee-102",
    name: "Full Voltage Tee",
    description: "Lightning bolt through a halftone wheel on a white tee. Placeholder art.",
    priceCents: 3200,
    sizes: ALL_SIZES_AVAILABLE,
    images: ["https://placehold.co/600x600/f5f5f2/111?text=Full+Voltage"],
  },
  {
    productId: "test-tee-103",
    name: "Downtown Skate Club Tee",
    description: "Round club badge in navy and rust on a heather gray tee. Placeholder art.",
    priceCents: 3400,
    sizes: ALL_SIZES_AVAILABLE,
    images: ["https://placehold.co/600x600/b4b6ba/1b2a41?text=Skate+Club"],
  },
  {
    productId: "test-tee-104",
    name: "Checkmate Tee",
    description: "Checkerboard and zigzag pattern block on a black tee. Placeholder art.",
    priceCents: 3000,
    sizes: ALL_SIZES_AVAILABLE,
    images: ["https://placehold.co/600x600/111/ff2e88?text=Checkmate"],
  },
].map((p) => ({ ...p, ...(designs as Record<string, { designImage: string; shirtColor: string }>)[p.productId] }));

async function main() {
  const flags = parseArgs(process.argv.slice(2));

  const region = flags.region ?? process.env.AWS_REGION ?? "us-east-1";
  const tableName = process.env.TABLE_NAME ?? "teesh-art-data";

  const clientConfig: ConstructorParameters<typeof DynamoDBClient>[0] = { region };
  if (flags.profile) {
    process.env.AWS_PROFILE = flags.profile;
  }

  const client = new DynamoDBClient(clientConfig);
  const docClient = DynamoDBDocumentClient.from(client);

  const now = new Date().toISOString();

  for (const product of products) {
    const item = {
      PK: `PRODUCT#${product.productId}`,
      SK: "METADATA",
      GSI1PK: "PRODUCTS",
      GSI1SK: now,
      productId: product.productId,
      name: product.name,
      description: product.description,
      priceCents: product.priceCents,
      currency: "usd",
      images: product.images,
      ...("designImage" in product && { designImage: product.designImage, shirtColor: product.shirtColor }),
      sizes: product.sizes,
      status: RETIRED.has(product.productId) ? "draft" : "active",
      createdAt: now,
      updatedAt: now,
    };

    await docClient.send(
      new PutCommand({
        TableName: tableName,
        Item: item,
      })
    );

    console.log(`✓ Seeded: ${product.productId} — ${product.name}`);
  }

  console.log(`\n✓ All ${products.length} products seeded → ${tableName} (${region})`);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

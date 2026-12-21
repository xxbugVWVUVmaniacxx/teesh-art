# teesh-art — Low-Level Design

## Table of Contents

1. [Data Model](#1-data-model)
2. [API Contracts](#2-api-contracts)
3. [Stripe Integration](#3-stripe-integration)
4. [Order Lifecycle](#4-order-lifecycle)
5. [Frontend Architecture](#5-frontend-architecture)
6. [Infrastructure (SAM)](#6-infrastructure-sam)
7. [CI/CD Pipeline](#7-cicd-pipeline)
8. [Monitoring & Alerting](#8-monitoring--alerting)
9. [Cost Model](#9-cost-model)

---

## 1. Data Model

### Overview

All application data lives in a single DynamoDB table using a single-table design. This keeps infrastructure simple, reduces cross-table coordination, and allows all access patterns to be served from one provisioned resource.

### Table: `teesh-art-data`

| Setting | Value |
|---------|-------|
| Billing mode | On-demand (PAY_PER_REQUEST) |
| Partition key | `PK` (String) |
| Sort key | `SK` (String) |
| GSI-1 | `GSI1PK` / `GSI1SK` |
| Point-in-Time Recovery | Enabled |

### Entity schemas

#### Product

Represents a t-shirt design available for purchase.

| Attribute | Type | Example |
|-----------|------|---------|
| `PK` | String | `PRODUCT#tee-001` |
| `SK` | String | `METADATA` |
| `GSI1PK` | String | `PRODUCTS` |
| `GSI1SK` | String | `2026-08-10T00:00:00Z` (createdAt for sort) |
| `productId` | String | `tee-001` |
| `name` | String | `Midnight Owl` |
| `description` | String | `A hand-drawn owl...` |
| `priceCents` | Number | `2500` |
| `currency` | String | `usd` |
| `images` | List<String> | `["s3://teesh-art-media/tee-001/front.png"]` |
| `status` | String | `active` \| `draft` \| `archived` |
| `createdAt` | String (ISO 8601) | `2026-08-10T00:00:00Z` |
| `updatedAt` | String (ISO 8601) | `2026-08-12T14:30:00Z` |
| `sizes` | Map | `{ "S": { "available": true }, "M": { "available": true }, "L": { "available": true }, "XL": { "available": false } }` |

#### Order

Represents a customer purchase.

| Attribute | Type | Example |
|-----------|------|---------|
| `PK` | String | `ORDER#ord-abc123` |
| `SK` | String | `METADATA` |
| `GSI1PK` | String | `ORDERS` |
| `GSI1SK` | String | `2026-08-13T22:00:00Z` (createdAt) |
| `orderId` | String | `ord-abc123` |
| `stripeSessionId` | String | `cs_live_...` |
| `customerEmail` | String | `buyer@example.com` |
| `shippingAddress` | Map | `{name, line1, line2, city, state, zip, country}` |
| `items` | List<Map> | `[{productId, name, priceCents, quantity}]` |
| `totalCents` | Number | `2500` |
| `status` | String | `paid` \| `submitted` \| `in_production` \| `shipped` \| `delivered` \| `failed` |
| `fulfillmentId` | String | (provider's reference, when assigned) |
| `trackingNumber` | String | (when shipped) |
| `createdAt` | String (ISO 8601) | |
| `updatedAt` | String (ISO 8601) | |

#### Order line items (denormalized into Order)

Line items are stored as a list within the Order entity. At current scale (single-digit items per order), this avoids an extra query per order read.

### Access patterns

| Pattern | Key condition | Index |
|---------|--------------|-------|
| Get product by ID | `PK = PRODUCT#<id>, SK = METADATA` | Table |
| List all active products (sorted by date) | `GSI1PK = PRODUCTS` | GSI-1 |
| Get order by ID | `PK = ORDER#<id>, SK = METADATA` | Table |
| List all orders (sorted by date) | `GSI1PK = ORDERS` | GSI-1 |

### Future access patterns (not built yet)

| Pattern | Notes |
|---------|-------|
| Orders by customer email | Add GSI-2 if needed |
| Orders by status | Filter on GSI-1 query (acceptable at low volume) |

---

## 2. API Contracts

### Base URL

```
https://api.teesh-art.com  (→ API Gateway HTTP API → CloudFront custom domain)
```

### Endpoints

#### `GET /products`

Returns all active products for the catalog.

**Response 200:**
```json
{
  "products": [
    {
      "productId": "tee-001",
      "name": "Midnight Owl",
      "description": "A hand-drawn owl...",
      "priceCents": 2500,
      "currency": "usd",
      "images": ["https://cdn.teesh-art.com/tee-001/front.png"],
      "sizes": { "S": { "available": true }, "M": { "available": true }, "L": { "available": true }, "XL": { "available": true } },
      "createdAt": "2026-08-10T00:00:00Z"
    }
  ]
}
```

**Lambda:** `teesh-art-get-products`
**Notes:** This endpoint is called at build time by Astro (not at runtime by customers). Caching is handled by the static build.

---

#### `GET /products/:productId`

Returns a single product by ID.

**Response 200:**
```json
{
  "productId": "tee-001",
  "name": "Midnight Owl",
  "description": "A hand-drawn owl...",
  "priceCents": 2500,
  "currency": "usd",
  "images": ["https://cdn.teesh-art.com/tee-001/front.png"],
  "sizes": { "S": { "available": true }, "M": { "available": true }, "L": { "available": true }, "XL": { "available": true } },
  "status": "active",
  "createdAt": "2026-08-10T00:00:00Z"
}
```

**Response 404:**
```json
{ "error": "Product not found" }
```

**Lambda:** `teesh-art-get-products` (same function, routed by path)

---

#### `POST /checkout`

Creates a Stripe Checkout Session and returns the URL for redirect.

**Request body:**
```json
{
  "items": [
    { "productId": "tee-001", "size": "M", "quantity": 1 }
  ]
}
```

**Response 200:**
```json
{
  "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_live_..."
}
```

**Response 400:**
```json
{ "error": "Invalid product ID or quantity" }
```

**Lambda:** `teesh-art-checkout`
**Notes:** Validates product IDs against DynamoDB, constructs Stripe line items from stored prices (never trusts client-provided prices), creates CheckoutSession with shipping address collection enabled. Validates that the requested size exists and is available for each product.

---

#### `POST /webhooks/stripe`

Receives Stripe webhook events. Not called by the frontend.

**Headers:** `Stripe-Signature` (verified by Lambda)

**Handled events:**
- `checkout.session.completed` → Create order record, send confirmation email via SES (Simple Email Service), trigger fulfillment
- `checkout.session.expired` → No action (log only)

**Response:** `200` (always, to avoid Stripe retries on non-retriable errors)

**Lambda:** `teesh-art-webhook`
**Notes:** Email sending is non-blocking — failures are logged but do not affect order creation or the 200 response to Stripe.

---

### Error shape (all endpoints)

```json
{
  "error": "Human-readable description"
}
```

HTTP status codes: 200 (success), 400 (bad request), 404 (not found), 500 (internal error).

---

## 3. Stripe Integration

### Flow

```
Customer clicks "Buy"
        │
        ▼
Frontend calls POST /checkout with cart items
        │
        ▼
Lambda validates items against DynamoDB prices
        │
        ▼
Lambda calls stripe.checkout.sessions.create()
  - line_items (from DB, not client)
  - shipping_address_collection: { allowed_countries: ["US"] }
  - success_url: https://teesh-art.com/order-confirmed?session_id={CHECKOUT_SESSION_ID}
  - cancel_url: https://teesh-art.com/cart
  - mode: "payment"
        │
        ▼
Lambda returns { checkoutUrl } to frontend
        │
        ▼
Frontend redirects customer to Stripe Checkout
        │
        ▼
Customer completes payment on Stripe-hosted page
        │
        ▼
Stripe sends checkout.session.completed webhook to POST /webhooks/stripe
        │
        ▼
Webhook Lambda:
  1. Verifies Stripe signature
  2. Retrieves full session (including shipping address)
  3. Writes Order to DynamoDB (status: "paid")
  4. Sends confirmation email via SES (non-blocking)
  5. Triggers fulfillment (future: calls provider API)
```

### Key design decisions

| Decision | Rationale |
|----------|-----------|
| Stripe Checkout (hosted page) | Eliminates PCI scope. No card data touches our infrastructure. |
| Server-side price enforcement | Frontend sends product IDs + quantities only. Lambda looks up real prices from DynamoDB. Prevents price manipulation. |
| Webhook as source of truth for orders | Orders are only created after confirmed payment. No "pending" orders that might never pay. |
| Idempotency on webhook | Use `stripeSessionId` as idempotency key — if an order with that session already exists, skip creation. |

### Stripe resources needed

| Resource | Purpose |
|----------|---------|
| API key (secret) | Server-side session creation |
| Publishable key | Frontend redirect (not secret) |
| Webhook signing secret | Verify webhook authenticity |
| Webhook endpoint | Register `checkout.session.completed` and `checkout.session.expired` |

### Security

- Secret key and webhook secret stored in AWS Secrets Manager (not environment variables, not source code).
- Publishable key can be in environment variable or baked into frontend build.
- Webhook endpoint validates `Stripe-Signature` header before processing.

---

## 4. Order Lifecycle

### State machine

```
                ┌──────────────────────────────────────────────────────────┐
                │                                                          │
    ┌───────┐   │   ┌───────────┐   ┌───────────────┐   ┌─────────┐   ┌──▼───────┐
    │ (new) │──▶│   │   paid    │──▶│  submitted    │──▶│ shipped │──▶│delivered │
    └───────┘   │   └─────┬─────┘   └───────┬───────┘   └─────────┘   └──────────┘
                │         │                  │
                │         ▼                  ▼
                │   ┌───────────┐     ┌───────────┐
                │   │  failed   │     │  failed   │
                │   └───────────┘     └───────────┘
                └──────────────────────────────────────────────────────────┘
```

### State definitions

| State | Meaning | Trigger |
|-------|---------|---------|
| `paid` | Stripe confirmed payment. Order recorded in DynamoDB. Confirmation email sent. | `checkout.session.completed` webhook |
| `submitted` | Order sent to fulfillment provider. | Fulfillment API call returns success |
| `in_production` | Provider confirmed the order is being manufactured. | Provider webhook/poll (future) |
| `shipped` | Provider shipped the product. Tracking number available. | Provider webhook/poll (future) |
| `delivered` | Package delivered to customer. | Carrier confirmation (future) |
| `failed` | Something went wrong (payment dispute, fulfillment rejection). | Various |

### Transitions

- `paid → submitted`: Automatic. The webhook Lambda that creates the order immediately attempts to submit to the fulfillment provider. If the provider integration isn't built yet, the order stays in `paid` and a manual process handles it.
- `submitted → in_production → shipped → delivered`: Driven by the fulfillment provider's callbacks (webhook or polling).
- `Any → failed`: Triggered by payment disputes (Stripe webhook) or fulfillment failures.

### Post-payment actions

After writing the order to DynamoDB, the webhook Lambda sends a confirmation email to the customer via Amazon SES. This is non-blocking — if SES fails, the error is logged but the order is still created and a 200 is returned to Stripe. SES is currently in sandbox mode (verified recipients only).

### Provider-agnostic design

The fulfillment submission is isolated in a single function: `submitToFulfillment(order)`. Today this function is a no-op that logs the order. When a provider is selected, only this function changes. The rest of the order lifecycle is provider-independent.

---

## 5. Frontend Architecture

### Technology

- **Framework:** Astro v4+
- **Interactive islands:** React (via `@astrojs/react`)
- **Styling:** CSS with responsive breakpoints at 480px and 600px
- **Build output:** Static HTML/CSS/JS → deployed to S3
- **Build requirement:** Node.js 22

### Page structure

```
/                       → Catalog page (grid of products)
/products/:productId    → Product detail page (template, filled with product data)
/cart                   → Cart page (React island, client-side state)
/order-confirmed        → Post-purchase confirmation (reads session_id from URL, clears cart)
/error                  → Generic error page
/404                    → Not found page
/refund                 → Refund policy
/privacy                → Privacy policy
/terms                  → Terms of service
```

### Site-wide layout

All pages include a footer with links to policy pages (/refund, /privacy, /terms).

### Data flow

```
Build time (Astro):
  1. Astro calls GET /products during build
  2. Generates static HTML for catalog page and each product detail page
  3. Product images served from CloudFront (origin: S3 media bucket)

Runtime (React islands):
  1. Cart state managed in localStorage (no backend cart)
  2. "Add to cart" button updates localStorage + React state
  3. "Checkout" button calls POST /checkout with cart contents
  4. Redirect to Stripe Checkout URL
  5. On /order-confirmed, cart is cleared from localStorage
```

### Island boundaries

| Component | Type | Reason |
|-----------|------|--------|
| Product grid | Static (Astro) | No interactivity needed — just HTML |
| Product detail content | Static (Astro) | Same — static rendering |
| "Add to cart" button | React island | Needs client-side state interaction |
| Size selector | React island | Interactive selection, feeds into cart |
| Cart page | React island | Dynamic — reads/writes localStorage, calls checkout API |
| Cart quantity controls | React island (within cart) | +/- quantity, remove items |
| Checkout button | React island (within cart) | Triggers API call |
| Nav cart badge | React island | Listens for localStorage changes across tabs |

### Shared libraries

Common code is extracted into `src/frontend/src/lib/`:

| Module | Exports | Used by |
|--------|---------|---------|
| `types.ts` | `CartItem`, `Product` | All components and pages |
| `cart.ts` | `CART_KEY`, `getCart()`, `setCart()` | CartIsland, AddToCart, CartCount |
| `format.ts` | `formatPrice()` | CartIsland, index.astro, [productId].astro |
| `sizes.ts` | `SIZE_DISPLAY_ORDER`, `SIZE_DEFAULT_PREFERENCE` | SizeSelector, ProductActions |
| `gtag.d.ts` | `Window.gtag` type | CartIsland, AddToCart |

### Build trigger

When a product is added/updated in DynamoDB, a rebuild of the static site is needed. Options:

1. Manual: operator runs deploy command or triggers workflow dispatch
2. Automated: DynamoDB Stream → Lambda → triggers GitHub Actions build

Currently using option 1 (manual dispatch via GitHub Actions).

---

## 6. Infrastructure (SAM)

### Resources

| Resource | Logical name | Purpose |
|----------|-------------|---------|
| DynamoDB table | `TeeshArtData` | Single-table for products + orders (PITR enabled) |
| S3 bucket (static) | `TeeshArtStatic` | Hosts built Astro site |
| CloudFront distribution | `TeeshArtCDN` | Serves static site + media, terminates TLS, custom error responses |
| API Gateway (HTTP API) | `TeeshArtApi` | Routes API requests to Lambda |
| Lambda: get-products | `GetProductsFunction` | Serves product data |
| Lambda: checkout | `CheckoutFunction` | Creates Stripe sessions |
| Lambda: webhook | `WebhookFunction` | Processes Stripe webhooks, sends confirmation emails |
| IAM role | `TeeshArtLambdaRole` | Scoped permissions for Lambda execution |
| Secrets Manager | `TeeshArtStripeSecrets` | Stripe API key + webhook secret |
| SNS topic | `TeeshArtAlarms` | Alarm notification target (email subscription) |
| CloudWatch alarms | (5 alarms) | Error/latency/throttle monitoring |
| SES domain | `teesh-art.com` | Verified domain with DKIM for transactional email (sandbox) |

### CloudFront custom error responses

| HTTP Error Code | Response Page | TTL |
|-----------------|--------------|-----|
| 403 | `/404.html` | 60s |
| 404 | `/404.html` | 60s |

### IAM permissions (least-privilege)

```yaml
# teesh-art-lambda-role
Policies:
  - DynamoDB:
      - dynamodb:GetItem, dynamodb:Query (all functions)
      - dynamodb:PutItem, dynamodb:UpdateItem (webhook function only)
  - SecretsManager:
      - secretsmanager:GetSecretValue (checkout + webhook functions)
  - SES:
      - ses:SendEmail (webhook function only)
  - S3:
      - s3:GetObject on teesh-art-media/* (get-products for signed URLs, if needed)
  - CloudWatch Logs:
      - logs:CreateLogGroup, logs:CreateLogStream, logs:PutLogEvents
```

### Lambda configuration

| Function | Runtime | Memory | Timeout | Trigger |
|----------|---------|--------|---------|---------|
| get-products | Node.js 20.x | 128 MB | 10s | API Gateway GET /products, GET /products/{id} |
| checkout | Node.js 20.x | 128 MB | 15s | API Gateway POST /checkout |
| webhook | Node.js 20.x | 128 MB | 30s | API Gateway POST /webhooks/stripe |

All functions share CodeUri `src/functions/` with individual entry points. This allows shared `lib/` imports while maintaining independent deployment artifacts.

### Build configuration

All three Lambda functions use esbuild with `External: ['@aws-sdk/*']` to exclude the AWS SDK from the bundle (provided by the Lambda runtime). Source code is organized under a shared `src/functions/` CodeUri with per-function entry points. A shared `lib/` directory provides common utilities (response helper, type definitions) that esbuild bundles into each function independently.

### Environment variables

| Variable | Source | Functions |
|----------|--------|-----------|
| `TABLE_NAME` | SAM !Ref | All |
| `STRIPE_SECRET_ARN` | SAM parameter | checkout, webhook |
| `SITE_URL` | SAM parameter | checkout, webhook |

### SAM template structure

```
teesh-art/
├── template.yaml          # SAM template (all resources)
├── src/
│   ├── functions/
│   │   ├── lib/
│   │   │   ├── response.ts   # Shared API response helper
│   │   │   └── types.ts      # Shared Product type
│   │   ├── package.json      # Shared deps (stripe only)
│   │   ├── get-products/
│   │   │   └── index.ts
│   │   ├── checkout/
│   │   │   └── index.ts
│   │   └── webhook/
│   │       └── index.ts
│   └── frontend/
│       └── src/
│           ├── lib/           # Shared types, cart, format, sizes
│           ├── components/    # React islands
│           ├── pages/         # Astro pages
│           └── layouts/       # Base layout
├── scripts/
│   └── seed-product.ts
├── tests/
│   ├── api/                   # 12 API tests (Vitest)
│   └── e2e/                   # 4 E2E tests (Playwright)
└── docs/
    ├── HLD.md
    └── LLD.md
```

---

## 7. CI/CD Pipeline

### Tool: GitHub Actions

Chosen for simplicity — repo is already on GitHub, no additional service to configure.

### Workflows

#### 1. `deploy-infra.yml` — Infrastructure deployment

**Trigger:** Push to `main` that modifies `template.yaml` or `src/functions/**`

**Steps:**
1. Checkout code
2. Set up Node.js 22
3. `sam build`
4. `sam deploy --no-confirm-changeset --stack-name teesh-art`
5. Output API Gateway URL

#### 2. `deploy-site.yml` — Frontend deployment

**Trigger:** Push to `main` that modifies `src/frontend/**`, OR manual dispatch (for product catalog changes)

**Steps:**
1. Checkout code
2. Set up Node.js 22
3. Install frontend dependencies
4. Fetch product data from API (build-time data fetching)
5. `npm run build` (Astro generates static site)
6. Sync `dist/` to S3 static bucket
7. Invalidate CloudFront cache

#### 3. `preview-site.yml` — PR preview deploys

See [Preview deploys](#preview-deploys).

#### 4. `test.yml` — PR validation

**Trigger:** Pull request to `main`

**Steps:**
1. Set up Node.js 22
2. Type check (tsc --noEmit)
3. Run read-only product API tests against the live stack (no AWS access). Checkout and webhook tests are manual.

### Tests

| Type | Framework | Count | Target |
|------|-----------|-------|--------|
| API tests | Vitest | 12 | Live deployed stack |
| E2E tests | Playwright (Firefox) | 4 | Live deployed stack |

The test suite runs against the actual deployed infrastructure, not mocks.

### AWS access (GitHub Actions)

No long-lived keys. Each deploy workflow assumes its own role through OIDC. The roles are defined in `infra/github-oidc.yml`.

| Role | Trusted for | Purpose |
|------|-------------|---------|
| `teesh-art-github-backend-deploy` | `main`, `deploy-infra.yml` | SAM deploy of code, config and routes |
| `teesh-art-github-site-deploy` | `main`, `deploy-site.yml` | S3 sync + CloudFront invalidation |
| `teesh-art-github-preview-deploy` | `pull_request` events, `preview-site.yml` | Write/delete `pr-*` in the preview bucket + invalidate the preview distribution |

IAM and table changes are deployed by an admin. See [rollout and limits](github-oidc-rollout.md).

### Preview deploys

Every same-repo PR that touches `src/frontend/**` gets its own copy of the site at
`https://<PREVIEW_DOMAIN>/pr-<N>/`, linked from one sticky PR comment. Fork PRs are skipped.

- **Hosting:** `infra/preview-site.yml` (stack `teesh-art-preview-site`): private bucket
  `teesh-art-preview-411974344834` (OAC only), its own CloudFront distribution with the same
  index-rewrite function as production, and `X-Robots-Tag: noindex`. Objects under `pr-` expire
  after 30 days as a backstop for missed cleanups. There is no custom 404: a missing page returns
  S3's 403.
- **Base path:** the build sets `ASTRO_BASE=/pr-<N>`; `astro.config.mjs` uses it as `base`
  (default `/`). Internal links go through `withBase()` in `src/lib/url.ts`, so production output
  is unchanged. New internal links must use it too.
- **Workflow:** `build` (contents: read, no AWS) → artifact → `deploy` (id-token: write, no
  checkout; `s3 sync --delete` to `pr-<N>/`, invalidate `/pr-<N>/*`) → `comment`
  (pull-requests: write only). On close, `cleanup` deletes `pr-<N>/`.
- **API:** `template.yaml` adds the preview origin to the HttpApi CORS list by importing
  `teesh-art-preview-site-DomainName`. Previews use the live API and live Stripe; Stripe returns
  to `SiteUrl` (production) because the backend builds the success and cancel URLs.
- **Trust:** any collaborator who can push a branch can change the workflow that assumes the
  preview role, so the role can only touch the preview bucket's `pr-*` keys and the preview
  distribution.

**One-time setup (admin, before merging the PR that adds this):**

1. Deploy the hosting stack:

   ```powershell
   aws cloudformation deploy --template-file infra/preview-site.yml --stack-name teesh-art-preview-site --region us-east-1
   ```

2. Redeploy the OIDC stack to add the preview role (same command as
   [rollout step 1](github-oidc-rollout.md#rollout)).
3. Store the distribution ID and domain as repo variables, from the stack outputs:

   ```powershell
   gh variable set PREVIEW_DISTRIBUTION_ID --body (aws cloudformation describe-stacks --stack-name teesh-art-preview-site --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" --output text)
   ```

   ```powershell
   gh variable set PREVIEW_DOMAIN --body (aws cloudformation describe-stacks --stack-name teesh-art-preview-site --region us-east-1 --query "Stacks[0].Outputs[?OutputKey=='DomainName'].OutputValue" --output text)
   ```

4. Merge. `deploy-infra.yml` then adds the CORS origin; it fails if step 1 hasn't run.

The hosting stack can't be deleted while `teesh-art` or `teesh-art-github-oidc` imports its
exports.

---

## 8. Monitoring & Alerting

### Logging

All Lambda functions log structured JSON to CloudWatch Logs:

```json
{
  "level": "info",
  "function": "teesh-art-checkout",
  "requestId": "abc-123",
  "action": "create_checkout_session",
  "productIds": ["tee-001"],
  "totalCents": 2500
}
```

Log groups follow the pattern: `/aws/lambda/teesh-art-<function-name>`

### CloudWatch Alarms

| Alarm name | Metric | Threshold | Period |
|------------|--------|-----------|--------|
| `teesh-art-checkout-errors` | Checkout Lambda errors | > 3 | 5 minutes |
| `teesh-art-webhook-errors` | Webhook Lambda errors | > 3 | 5 minutes |
| `teesh-art-api-5xx` | API Gateway 5xx count | > 5 | 5 minutes |
| `teesh-art-dynamo-throttle` | DynamoDB throttled requests | > 0 | 5 minutes |
| `teesh-art-checkout-duration` | Checkout Lambda p95 duration | > 10000ms | 5 minutes (2 consecutive) |

### Alerting

**SNS topic:** `teesh-art-alarms`
**Notification:** Email subscription. All 5 alarms publish to this topic.

### What we don't monitor (yet)

- Frontend performance (consider CloudWatch RUM or a lightweight alternative)
- Business metrics (daily orders, revenue) — derive from DynamoDB queries when needed
- Fulfillment provider health — depends on provider selection

---

## 9. Cost Model

### Fixed costs (monthly, pre-revenue)

| Resource | Cost | Notes |
|----------|------|-------|
| S3 (static site) | ~$0.50 | Negligible storage + requests |
| S3 (media) | ~$0.50 | Scales with number of product images |
| CloudFront | ~$1.00 | First 1TB free tier; minimal traffic at launch |
| DynamoDB (on-demand) | $0 | Free tier covers 25 WCU / 25 RCU |
| Lambda | $0 | Free tier covers 1M requests + 400K GB-seconds/month |
| API Gateway | $0 | First 1M requests free (HTTP API) |
| Secrets Manager | ~$0.40 | $0.40/secret/month |
| SES | $0 | Free tier covers 200 emails/day (sandbox) |
| **Total pre-revenue** | **~$2.50/month** | |

### Variable costs (per transaction)

Assuming a $25 retail shirt:

| Component | Cost | Notes |
|-----------|------|-------|
| Stripe fee | $1.03 | 2.9% + $0.30 |
| Fulfillment (shirt + print) | ~$11–16 | Provider-dependent; Printful Bella+Canvas is ~$11.69 |
| Shipping | ~$4–5 | Domestic US, passed to customer or absorbed |
| Lambda + API GW per order | < $0.01 | Negligible |
| **Margin per shirt (free shipping)** | **~$8–12** | 32–48% depending on provider |
| **Margin per shirt (customer pays ship)** | **~$12–13** | ~49–52% |

### Break-even analysis

| Monthly fixed costs | ~$2.50 |
|---|---|
| Margin per unit (conservative) | $8 |
| Break-even volume | 1 order/month |

The infrastructure cost is effectively zero at low volume. The real cost is your time designing shirts and the Stripe per-transaction fee.

### Scaling considerations

| Threshold | What changes | Action |
|-----------|-------------|--------|
| 100 orders/month | Nothing technical. Fulfillment logistics may need attention. | Monitor fulfillment SLA. |
| 1,000 orders/month | DynamoDB exits free tier (~$5/mo). Lambda still in free tier. | Review on-demand vs. provisioned capacity. |
| 10,000 orders/month | CloudFront costs rise (~$10–20/mo). May want reserved capacity. | Evaluate CloudFront price class, caching headers. |
| 100,000 orders/month | You have a real business. Re-evaluate everything. | Consider dedicated infrastructure review. |

### Cost risks

| Risk | Mitigation |
|------|-----------|
| DynamoDB hot partition | Single-table design with well-distributed keys. On-demand mode absorbs bursts. |
| CloudFront bill spike (viral traffic) | Price class restriction (PriceClass_100 = US/EU only). Budget alarm in AWS. |
| Lambda cold starts impacting UX | Minimal bundle size. Consider provisioned concurrency if checkout latency matters. |
| Stripe disputes | Fourthwall-style "merchant of record" not available; we handle disputes. Budget $20/dispute fee. |

---

## Appendix: What's deferred

| Topic | Status / Blocked on |
|-------|-----------|
| ~~Custom domain (teesh-art.com)~~ | ✅ Done |
| ~~Email notifications (order confirmation)~~ | ✅ Done (SES sandbox) |
| ~~CI/CD pipeline~~ | ✅ Done (GitHub Actions) |
| Fulfillment provider integration | Provider selection |
| ~~Product variants (size, color)~~ | ✅ Done (sizes: S/M/L/XL with per-product availability) |
| Customer accounts / order history | Not needed for MVP |
| Admin UI for product management | CLI/script approach first |
| ~~Analytics / conversion tracking~~ | ✅ Done (GA4 e-commerce funnel events) |

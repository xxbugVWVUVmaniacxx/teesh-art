import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, QueryCommand, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import Stripe from 'stripe';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { submitPrintfulOrder, PrintfulItem } from '../lib/printful';

const dynamoClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const secretsClient = new SecretsManagerClient({});
const sesClient = new SESClient({});

const TABLE_NAME = process.env.TABLE_NAME!;
const STRIPE_SECRET_ARN = process.env.STRIPE_SECRET_ARN!;

// Cache secrets across warm invocations
let cachedSecrets: { stripeKey: string; webhookSecret: string; printfulToken: string } | null = null;

async function getSecrets() {
  if (cachedSecrets) return cachedSecrets;

  const result = await secretsClient.send(
    new GetSecretValueCommand({ SecretId: STRIPE_SECRET_ARN })
  );
  const parsed = JSON.parse(result.SecretString!);
  cachedSecrets = {
    stripeKey: parsed.STRIPE_SECRET_KEY,
    webhookSecret: parsed.STRIPE_WEBHOOK_SECRET,
    printfulToken: parsed.PRINTFUL_TOKEN ?? '',
  };
  return cachedSecrets;
}

function generateOrderId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'ord-';
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

async function orderExistsForSession(stripeSessionId: string): Promise<boolean> {
  const result = await dynamoClient.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: 'GSI-1',
      KeyConditionExpression: 'GSI1PK = :pk',
      FilterExpression: 'stripeSessionId = :sid',
      ExpressionAttributeValues: {
        ':pk': 'ORDERS',
        ':sid': stripeSessionId,
      },
    })
  );
  return (result.Items?.length ?? 0) > 0;
}

async function submitToFulfillment(
  printfulToken: string,
  order: {
    orderId: string;
    shippingAddress: any;
    items: Array<{ name: string; quantity: number; priceCents: number; productId: string | null; size: string | null }>;
  },
): Promise<void> {
  // Guard: no token configured → skip (log). Keeps non-prod/sandbox safe.
  if (!printfulToken) {
    console.warn('No Printful token configured, skipping fulfillment:', order.orderId);
    return;
  }
  // Guard: missing shipping address → can't fulfill.
  if (!order.shippingAddress) {
    console.warn('No shipping address, skipping fulfillment:', order.orderId);
    return;
  }

  try {
    // Resolve each item to a Printful variant_id + print file URL via the product record.
    const printfulItems: PrintfulItem[] = [];
    for (const item of order.items) {
      if (!item.productId || !item.size) {
        console.warn('Item missing productId/size, cannot resolve to Printful variant:', order.orderId, item.name);
        // Skip fulfillment entirely if any item can't be resolved (don't partially fulfill).
        console.warn('Aborting fulfillment for order (unresolvable item):', order.orderId);
        return;
      }
      const result = await dynamoClient.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: { PK: `PRODUCT#${item.productId}`, SK: 'METADATA' },
        })
      );
      const product = result.Item as { printfulVariantIds?: Record<string, number>; printFileUrl?: string } | undefined;
      const variantId = product?.printfulVariantIds?.[item.size];
      const fileUrl = product?.printFileUrl;
      if (!variantId || !fileUrl) {
        console.warn('Product missing Printful mapping, aborting fulfillment:', order.orderId, item.productId);
        return;
      }
      printfulItems.push({
        variant_id: variantId,
        quantity: item.quantity ?? 1,
        files: [{ url: fileUrl }],
      });
    }

    const addr = order.shippingAddress;
    const confirm = process.env.PRINTFUL_CONFIRM === 'true';

    const result = await submitPrintfulOrder(
      printfulToken,
      {
        external_id: order.orderId,
        recipient: {
          name: addr.name ?? '',
          address1: addr.line1 ?? '',
          address2: addr.line2 ?? '',
          city: addr.city ?? '',
          state_code: addr.state ?? '',
          country_code: addr.country ?? '',
          zip: addr.zip ?? '',
        },
        items: printfulItems,
      },
      confirm,
    );

    // Success → status submitted + store fulfillmentId
    await dynamoClient.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: `ORDER#${order.orderId}`, SK: 'METADATA' },
        UpdateExpression: 'SET #s = :submitted, fulfillmentId = :fid, updatedAt = :now',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':submitted': 'submitted',
          ':fid': String(result.printfulOrderId),
          ':now': new Date().toISOString(),
        },
      })
    );
    console.log('Fulfillment submitted (draft=' + String(!confirm) + '):', order.orderId, 'printfulOrderId=' + result.printfulOrderId);
  } catch (err) {
    // Non-blocking: log, mark failed, do NOT throw.
    console.error('Fulfillment submission failed:', order.orderId, err);
    try {
      await dynamoClient.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { PK: `ORDER#${order.orderId}`, SK: 'METADATA' },
          UpdateExpression: 'SET #s = :failed, updatedAt = :now',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':failed': 'failed', ':now': new Date().toISOString() },
        })
      );
    } catch (updateErr) {
      console.error('Also failed to mark order failed:', order.orderId, updateErr);
    }
  }
}

async function sendOrderConfirmation(order: Record<string, unknown>): Promise<void> {
  const email = order.customerEmail as string;
  if (!email) {
    console.warn('No customer email, skipping confirmation:', order.orderId);
    return;
  }

  const orderId = order.orderId as string;
  const items = order.items as Array<{ name: string; quantity: number; priceCents: number }>;
  const totalCents = order.totalCents as number;

  const itemLines = items
    .map((item) => `• ${item.name} × ${item.quantity} — $${((item.priceCents ?? 0) / 100).toFixed(2)}`)
    .join('\n');

  const textBody = [
    `Hi there!`,
    ``,
    `Your order ${orderId} has been confirmed. Here's a summary:`,
    ``,
    itemLines || '(items will appear on your receipt)',
    ``,
    `Total: $${(totalCents / 100).toFixed(2)}`,
    ``,
    `We'll send you another email once your order ships.`,
    ``,
    `Thanks for shopping with teesh-art!`,
    `— teesh-art`,
  ].join('\n');

  const htmlBody = [
    `<h2>Order Confirmed</h2>`,
    `<p>Hi there!</p>`,
    `<p>Your order <strong>${orderId}</strong> has been confirmed.</p>`,
    `<table style="border-collapse:collapse;margin:1rem 0;">`,
    ...items.map(
      (item) =>
        `<tr><td style="padding:4px 12px 4px 0;">${item.name} × ${item.quantity}</td><td style="padding:4px 0;">$${((item.priceCents ?? 0) / 100).toFixed(2)}</td></tr>`
    ),
    `<tr style="border-top:1px solid #ccc;"><td style="padding:8px 12px 4px 0;font-weight:bold;">Total</td><td style="padding:8px 0;font-weight:bold;">$${(totalCents / 100).toFixed(2)}</td></tr>`,
    `</table>`,
    `<p>We'll send you another email once your order ships.</p>`,
    `<p>Thanks for shopping with teesh-art!</p>`,
  ].join('');

  try {
    await sesClient.send(
      new SendEmailCommand({
        Source: 'orders@teesh-art.com',
        Destination: { ToAddresses: [email] },
        Message: {
          Subject: { Data: `Order Confirmed — ${orderId}` },
          Body: {
            Text: { Data: textBody },
            Html: { Data: htmlBody },
          },
        },
      })
    );
    console.log('Confirmation email sent to:', email);
  } catch (err) {
    // Don't fail the order if email fails — log and continue
    console.error('Failed to send confirmation email:', err);
  }
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  try {
    const secrets = await getSecrets();
    const stripe = new Stripe(secrets.stripeKey, { apiVersion: '2025-04-30.basil' });

    // Verify webhook signature
    const signature = event.headers['stripe-signature'];
    if (!signature) {
      console.error('Missing Stripe-Signature header');
      return { statusCode: 400, body: 'Missing signature' };
    }

    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body!, 'base64').toString('utf-8')
      : event.body!;

    let stripeEvent: Stripe.Event;
    try {
      stripeEvent = stripe.webhooks.constructEvent(rawBody, signature, secrets.webhookSecret);
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return { statusCode: 400, body: 'Invalid signature' };
    }

    // Handle the event
    if (stripeEvent.type === 'checkout.session.completed') {
      const session = stripeEvent.data.object as Stripe.Checkout.Session;

      // Idempotency check
      const alreadyProcessed = await orderExistsForSession(session.id);
      if (alreadyProcessed) {
        console.log('Order already exists for session, skipping:', session.id);
        return { statusCode: 200, body: 'Already processed' };
      }

      // Retrieve full session with line items and shipping details.
      // Falls back to event data when session can't be fetched (e.g., synthetic stripe trigger events).
      let fullSession: Stripe.Checkout.Session;
      try {
        fullSession = await stripe.checkout.sessions.retrieve(session.id, {
          expand: ['line_items.data.price.product', 'collected_information'],
        });
      } catch (retrieveErr: any) {
        if (retrieveErr?.statusCode === 404) {
          console.warn('Session not found via retrieve, using event payload:', session.id);
          fullSession = session;
        } else {
          throw retrieveErr;
        }
      }

      const now = new Date().toISOString();
      const orderId = generateOrderId();

      const items = (fullSession.line_items?.data ?? []).map((li) => {
        const product = li.price?.product as Stripe.Product | undefined;
        const md = (product && typeof product === 'object' ? product.metadata : undefined) ?? {};
        return {
          name: li.description,
          quantity: li.quantity,
          priceCents: li.amount_total,
          productId: md.productId ?? null,
          size: md.size ?? null,
        };
      });

      const collectedShipping = (fullSession as any).collected_information?.shipping_details;
      const shippingAddress = collectedShipping?.address
        ? {
            name: collectedShipping.name ?? '',
            line1: collectedShipping.address.line1 ?? '',
            line2: collectedShipping.address.line2 ?? '',
            city: collectedShipping.address.city ?? '',
            state: collectedShipping.address.state ?? '',
            zip: collectedShipping.address.postal_code ?? '',
            country: collectedShipping.address.country ?? '',
          }
        : null;

      const order = {
        PK: `ORDER#${orderId}`,
        SK: 'METADATA',
        GSI1PK: 'ORDERS',
        GSI1SK: now,
        orderId,
        stripeSessionId: session.id,
        customerEmail: fullSession.customer_details?.email ?? '',
        shippingAddress,
        items,
        totalCents: fullSession.amount_total ?? 0,
        status: 'paid',
        createdAt: now,
        updatedAt: now,
      };

      await dynamoClient.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: order,
        })
      );

      console.log('Order created:', orderId);
      await sendOrderConfirmation(order);
      await submitToFulfillment(secrets.printfulToken, order as any);
    } else {
      console.log('Unhandled event type:', stripeEvent.type);
    }

    return { statusCode: 200, body: 'OK' };
  } catch (error) {
    console.error('Webhook handler error:', error);
    // Return 200 to prevent Stripe from retrying on non-retriable errors
    return { statusCode: 200, body: 'Error logged' };
  }
};

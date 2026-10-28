export interface PrintfulRecipient {
  name: string;
  address1: string;
  address2?: string;
  city: string;
  state_code: string;
  country_code: string;
  zip: string;
}

export interface PrintfulItem {
  variant_id: number;
  quantity: number;
  files: Array<{ url: string }>;
}

export interface PrintfulOrderRequest {
  external_id: string;
  recipient: PrintfulRecipient;
  items: PrintfulItem[];
}

export interface PrintfulOrderResult {
  printfulOrderId: number;
  status: string;
}

const PRINTFUL_API_BASE = 'https://api.printful.com';

/**
 * Submit an order to Printful.
 * @param token Printful private bearer token
 * @param order The order payload
 * @param confirm If false (default), creates a DRAFT order (not sent to production).
 */
export async function submitPrintfulOrder(
  token: string,
  order: PrintfulOrderRequest,
  confirm: boolean = false,
): Promise<PrintfulOrderResult> {
  const url = `${PRINTFUL_API_BASE}/orders${confirm ? '?confirm=1' : ''}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(order),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Printful API error ${res.status}: ${text}`);
  }

  const body = await res.json() as { result: { id: number; status: string } };
  return { printfulOrderId: body.result.id, status: body.result.status };
}

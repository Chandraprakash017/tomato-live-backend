import "dotenv/config";
import crypto from "node:crypto";

export const BASE_URL =
  process.env.TEST_BASE_URL || "http://localhost:5001";

export async function request(
  method,
  path,
  { token, body, headers = {} } = {}
) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,

    headers: {
      "Content-Type": "application/json",
      ...(token
        ? { Authorization: `Bearer ${token}` }
        : {}),
      ...headers,
    },

    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {}),

    signal: AbortSignal.timeout(30000),
  });

  const data = await response.json();

  return {
    status: response.status,
    data,
  };
}

export function ensureSuccess(result) {
  if (result.status < 200 || result.status >= 300) {
    throw new Error(
      `HTTP ${result.status}: ${JSON.stringify(result.data)}`
    );
  }

  return result.data;
}

export async function createActors(
  riders = 1,
  customers = 1,
  capacity = 2
) {
  const result = await request(
    "POST",
    "/api/eval/actors",
    {
      body: {
        riders,
        restaurants: 1,
        customers,
       near: {
  lat: 28.6139,
  lng: 77.2090,
},
        rider_capacity: capacity,
      },
    }
  );

  return ensureSuccess(result);
}

export async function updateLocation(
  rider,
  lat = 28.6140,
  lng = 77.2091
) {
  return ensureSuccess(
    await request(
      "POST",
      `/api/riders/${rider.id}/location`,
      {
        token: rider.token,
        body: { lat, lng },
      }
    )
  );
}

export async function createOrder(
  customer,
  restaurant,
  key = crypto.randomUUID()
) {
  return ensureSuccess(
    await request("POST", "/api/orders", {
      token: customer.token,

      headers: {
        "Idempotency-Key": key,
      },

      body: {
        restaurantId: restaurant.id,

        items: [
          {
            name: "Paneer Burger",
            quantity: 2,
            price: 120,
          },
        ],

        deliveryLocation: {
  lat: 28.6200,
  lng: 77.2150,
},
      },
    })
  );
}

export async function payOrder(
  order,
  eventId = crypto.randomUUID()
) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;

  if (!secret) {
    throw new Error("Payment webhook secret missing");
  }

  const body = JSON.stringify({
    id: eventId,
    type: "payment.succeeded",
    data: {
      order_id: order.id,
      amount: order.total,
    },
  });

  const timestamp = Math.floor(Date.now() / 1000);

  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");

  const response = await fetch(
    `${BASE_URL}/api/payments/webhook`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "X-Signature": `t=${timestamp},v1=${signature}`,
      },

      body,
      signal: AbortSignal.timeout(30000),
    }
  );

  return ensureSuccess({
    status: response.status,
    data: await response.json(),
  });
}

export async function changeStatus(
  orderId,
  actor,
  status
) {
  return ensureSuccess(
    await request(
      "POST",
      `/api/orders/${orderId}/status`,
      {
        token: actor.token,
        body: { status },
      }
    )
  );
}

export async function getOffers(rider) {
  const data = ensureSuccess(
    await request(
      "GET",
      `/api/riders/${rider.id}/offers`,
      {
        token: rider.token,
      }
    )
  );

  return data.offers;
}

export async function acceptOffer(rider, offerId) {
  return request(
    "POST",
    `/api/riders/${rider.id}/offers/${offerId}/accept`,
    {
      token: rider.token,
    }
  );
}

export function sleep(ms) {
  return new Promise((resolve) =>
    setTimeout(resolve, ms)
  );
}

export async function waitForOffer(
  rider,
  orderId,
  timeout = 25000
) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const offers = await getOffers(rider);

    const offer = offers.find(
      (item) => item.order_id === orderId
    );

    if (offer) return offer;

    await sleep(500);
  }

  throw new Error(
    `Offer not received for order ${orderId}`
  );
}
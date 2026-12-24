import "dotenv/config";
import jwt from "jsonwebtoken";

const BASE_URL = "http://localhost:5001";

const RIDER_ID =
  "6b2a90f09c201b2174f79732";

const ORDER_ID =
  "6b2a95427bfe2c74582e7b87";

const token = jwt.sign(
  {
    sub: RIDER_ID,
    role: "rider",
  },
  process.env.JWT_SECRET,
  {
    expiresIn: "1h",
    algorithm: "HS256",
  }
);

async function request(
  method,
  path,
  body
) {
  const response = await fetch(
    `${BASE_URL}${path}`,
    {
      method,

      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },

      ...(body
        ? { body: JSON.stringify(body) }
        : {}),
    }
  );

  const data = await response.json();

  console.log(
    method,
    path,
    response.status
  );

  console.log(data);

  if (!response.ok) {
    throw new Error(
      `Request failed: ${response.status}`
    );
  }

  return data;
}

async function runTests() {
  console.log("\nTEST 1: Rider online");

  await request(
    "POST",
    `/api/riders/${RIDER_ID}/location`,
    {
      lat: 31.2540,
      lng: 75.7060,
    }
  );

  console.log("\nTEST 2: Find offer");

  let offer;

  for (let i = 0; i < 10; i++) {
    const result = await request(
      "GET",
      `/api/riders/${RIDER_ID}/offers`
    );

    offer = result.offers.find(
      (item) => item.order_id === ORDER_ID
    );

    if (offer) break;

    await new Promise((resolve) =>
      setTimeout(resolve, 2000)
    );
  }

  if (!offer) {
    throw new Error(
      "No offer found for this order"
    );
  }

  console.log("\nTEST 3: Accept offer");

  const acceptPath =
    `/api/riders/${RIDER_ID}/offers/` +
    `${offer.offer_id}/accept`;

  await request("POST", acceptPath);

  console.log("\nTEST 4: Duplicate acceptance");

  await request("POST", acceptPath);

  console.log("\nTEST 5: Get assigned order");

  await request(
    "GET",
    `/api/orders/${ORDER_ID}`
  );

  console.log("\nTEST 6: Pick up order");

  await request(
    "POST",
    `/api/orders/${ORDER_ID}/status`,
    {
      status: "PICKED_UP",
    }
  );

  console.log("\nTEST 7: Deliver order");

  await request(
    "POST",
    `/api/orders/${ORDER_ID}/status`,
    {
      status: "DELIVERED",
    }
  );

  console.log("\nAll dispatch tests completed");
}

runTests().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
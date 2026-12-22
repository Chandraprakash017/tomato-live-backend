import "dotenv/config";
import crypto from "node:crypto";

const BASE_URL = "http://localhost:5001";

const secret = process.env.PAYMENT_WEBHOOK_SECRET;

if (!secret) {
  throw new Error("Payment webhook secret missing");
}

const orderId = "6b2a95427bfe2c74582e7b87";

async function sendPayment(
  eventId,
  amount,
  invalidSignature = false
) {
  const body = JSON.stringify({
    id: eventId,
    type: "payment.succeeded",
    data: {
      order_id: orderId,
      amount,
    },
  });

  const timestamp = Math.floor(Date.now() / 1000);

  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");

  const finalSignature = invalidSignature
    ? "0".repeat(64)
    : signature;

  const response = await fetch(
    `${BASE_URL}/api/payments/webhook`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "X-Signature":
          `t=${timestamp},v1=${finalSignature}`,
      },

      body,
    }
  );

  console.log("HTTP Status:", response.status);
  console.log("Response:", await response.json());
}

async function runTests() {
  console.log("\nTEST 1: Invalid signature");
  await sendPayment("evt_invalid_001", 320, true);

  console.log("\nTEST 2: Incorrect payment amount");
  await sendPayment("evt_wrong_amount_001", 100);

  console.log("\nTEST 3: Valid payment");
  await sendPayment("evt_payment_001", 320);

  console.log("\nTEST 4: Duplicate payment");
  await sendPayment("evt_payment_001", 320);

  console.log("\nTEST 5: Same event ID, different amount");
  await sendPayment("evt_payment_001", 500);
}

runTests().catch(console.error);
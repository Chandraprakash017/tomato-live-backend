import {
  test,
  expect,
} from "@jest/globals";

import {
  BASE_URL,
  request,
  ensureSuccess,
  createOrder,
  payOrder,
  changeStatus,
  updateLocation,
  waitForOffer,
  acceptOffer,
} from "../scripts/test-helpers.js";

test("Customer receives live rider location and order status updates", async () => {
  const actors = ensureSuccess(
    await request("POST", "/api/eval/actors", {
      body: {
        riders: 1,
        restaurants: 1,
        customers: 1,
        near: {
          lat: 26.9124,
          lng: 75.7873,
        },
        rider_capacity: 2,
      },
    })
  );

  const customer = actors.customers[0];
  const restaurant = actors.restaurants[0];
  const rider = actors.riders[0];

  await updateLocation(
    rider,
    26.9125,
    75.7874
  );

  const order = await createOrder(
    customer,
    restaurant
  );

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    60000
  );

  let reader;

  const events = [];
  let buffer = "";

  const decoder = new TextDecoder();

  try {
    const response = await fetch(
      `${BASE_URL}/api/orders/${order.id}/track`,
      {
        headers: {
          Authorization: `Bearer ${customer.token}`,
          Accept: "text/event-stream",
        },
        signal: controller.signal,
      }
    );

    expect(response.status).toBe(200);

    expect(response.headers.get("content-type"))
      .toContain("text/event-stream");

    reader = response.body.getReader();

    async function waitForEvent(predicate) {
      while (true) {
        const existing = events.find(predicate);

        if (existing) return existing;

        const { value, done } = await reader.read();

        if (done) {
          throw new Error(
            "SSE connection closed before expected event"
          );
        }

        buffer += decoder.decode(value, {
          stream: true,
        });

        let separator;

        while (
          (separator = buffer.indexOf("\n\n")) !== -1
        ) {
          const message = buffer.slice(0, separator);

          buffer = buffer.slice(separator + 2);

          const dataLine = message
            .split("\n")
            .find((line) =>
              line.startsWith("data:")
            );

          if (dataLine) {
            events.push(
              JSON.parse(dataLine.slice(5).trim())
            );
          }
        }
      }
    }

    // TEST 1: Initial order snapshot.

    await waitForEvent(
      (event) => event.status === "PLACED"
    );

    console.log("Initial SSE snapshot received");

    // TEST 2: Payment and order preparation.

    await payOrder(order);

    await changeStatus(
      order.id,
      restaurant,
      "ACCEPTED"
    );

    await changeStatus(
      order.id,
      restaurant,
      "READY"
    );

    await waitForEvent(
      (event) => event.status === "READY"
    );

    console.log("READY status received through SSE");

    // TEST 3: Rider assignment.

    const offer = await waitForOffer(
      rider,
      order.id
    );

    const accepted = await acceptOffer(
      rider,
      offer.offer_id
    );

    expect(accepted.status).toBe(200);

    await waitForEvent(
      (event) => event.rider_id === rider.id
    );

    console.log("Rider assignment event received");

    // TEST 4: Rider location movement.

    await updateLocation(
      rider,
      26.9140,
      75.7890
    );

    const movement = await waitForEvent(
      (event) =>
        event.rider_location &&
        Math.abs(
          event.rider_location.lat - 26.9140
        ) < 0.0001
    );

    expect(movement.rider_location.online)
      .toBe(true);

    expect(movement.eta_minutes)
      .not.toBeNull();

    console.log("Live rider movement received");

    // TEST 5: Order picked up.

    await changeStatus(
      order.id,
      rider,
      "PICKED_UP"
    );

    await waitForEvent(
      (event) => event.status === "PICKED_UP"
    );

    console.log("PICKED_UP event received");

    // TEST 6: Order delivered.

    await changeStatus(
      order.id,
      rider,
      "DELIVERED"
    );

    const delivered = await waitForEvent(
      (event) => event.status === "DELIVERED"
    );

    expect(delivered.eta_minutes).toBe(0);
    expect(delivered.distance_km).toBe(0);

    console.log("DELIVERED event received");

    // TEST 7: Stream closes after delivery.

    const finalRead = await reader.read();

    expect(finalRead.done).toBe(true);

    console.log("SSE connection closed successfully");

  } finally {
    clearTimeout(timeout);
    controller.abort();

    if (reader) {
      await reader.cancel().catch(() => {});
    }
  }
}, 90000);
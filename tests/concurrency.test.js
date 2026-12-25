import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
} from "@jest/globals";

import crypto from "node:crypto";
import mongoose from "mongoose";

import Order from "../src/models/Order.js";
import Rider from "../src/models/Rider.js";
import Offer from "../src/models/Offer.js";
import PaymentEvent from "../src/models/PaymentEvent.js";

import {
  request,
  createActors,
  createOrder,
  payOrder,
  changeStatus,
  updateLocation,
  waitForOffer,
  acceptOffer,
  getOffers,
  sleep,
} from "../scripts/test-helpers.js";

let customer;
let restaurant;
let rider;

beforeAll(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  const actors = await createActors(1, 1, 1);

  customer = actors.customers[0];
  restaurant = actors.restaurants[0];
  rider = actors.riders[0];
});

afterAll(async () => {
  await mongoose.disconnect();
});

describe("Tomato Live Concurrency Tests", () => {
  test("20 parallel requests create only one order", async () => {
    const key = crypto.randomUUID();

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        createOrder(customer, restaurant, key)
      )
    );

    const uniqueIds = new Set(
      results.map((order) => order.id)
    );

    expect(uniqueIds.size).toBe(1);

    const count = await Order.countDocuments({
      customerId: customer.id,
      idempotencyKey: key,
    });

    expect(count).toBe(1);

    console.log("20 requests -> 1 unique order");
  });

  test("20 duplicate payment events are processed once", async () => {
    const order = await createOrder(
      customer,
      restaurant
    );

    const eventId = crypto.randomUUID();

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        payOrder(order, eventId)
      )
    );

    const processed = results.filter(
      (result) => result.duplicate === false
    );

    expect(processed.length).toBe(1);

    const count = await PaymentEvent.countDocuments({
      eventId,
    });

    expect(count).toBe(1);

    const updatedOrder = await Order.findById(order.id);

    expect(updatedOrder.paymentStatus).toBe("PAID");

    console.log("20 payment events -> 1 payment record");
  });

  test("Unpaid order cannot be accepted", async () => {
    const order = await createOrder(
      customer,
      restaurant
    );

    const result = await request(
      "POST",
      `/api/orders/${order.id}/status`,
      {
        token: restaurant.token,
        body: { status: "ACCEPTED" },
      }
    );

    expect(result.status).toBe(409);

    expect(result.data.error.code).toBe(
      "PAYMENT_REQUIRED"
    );
  });

  test("20 simultaneous accepts assign rider only once", async () => {
    const order = await createOrder(
      customer,
      restaurant
    );

    await payOrder(order);
    await updateLocation(rider);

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

    const offer = await waitForOffer(
      rider,
      order.id
    );

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        acceptOffer(rider, offer.offer_id)
      )
    );

    const successful = results.filter(
      (result) =>
        result.status === 200 &&
        result.data.replayed === false
    );

    expect(successful.length).toBe(1);

    const updatedOrder = await Order.findById(
      order.id
    );

    expect(updatedOrder.riderId.toString()).toBe(
      rider.id
    );

    const updatedRider = await Rider.findById(
      rider.id
    );

    expect(updatedRider.activeOrders).toBe(1);

    const acceptedOffers = await Offer.countDocuments({
      orderId: order.id,
      status: "ACCEPTED",
    });

    expect(acceptedOffers).toBe(1);

    await changeStatus(
      order.id,
      rider,
      "PICKED_UP"
    );

    await changeStatus(
      order.id,
      rider,
      "DELIVERED"
    );

    const releasedRider = await Rider.findById(
      rider.id
    );

    expect(releasedRider.activeOrders).toBe(0);

    console.log("20 accept requests -> 1 assignment");
  });

 test("Two competing orders respect pending and active rider capacity", async () => {
  await updateLocation(rider);

  const orders = await Promise.all([
    createOrder(customer, restaurant),
    createOrder(customer, restaurant),
  ]);

  await Promise.all(
    orders.map((order) => payOrder(order))
  );

  await Promise.all(
    orders.map((order) =>
      changeStatus(
        order.id,
        restaurant,
        "ACCEPTED"
      )
    )
  );

  const orderIds = new Set(
    orders.map((order) => order.id)
  );

  // Wait until one offer becomes available.
  let offers = [];

  const deadline = Date.now() + 25000;

  while (Date.now() < deadline) {
    offers = (await getOffers(rider)).filter(
      (offer) => orderIds.has(offer.order_id)
    );

    if (offers.length > 0) break;

    await sleep(500);
  }

  expect(offers.length).toBe(1);

  // Allow competing dispatch jobs to execute.
  await sleep(6000);

  const pendingOffers = await Offer.countDocuments({
    riderId: rider.id,

    orderId: {
      $in: [...orderIds],
    },

    status: "PENDING",

    expiresAt: {
      $gt: new Date(),
    },
  });

  expect(pendingOffers).toBe(1);

  console.log(
    "2 competing orders -> only 1 pending offer"
  );

  const firstOffer = offers[0];

  const firstAcceptance = await acceptOffer(
    rider,
    firstOffer.offer_id
  );

  expect(firstAcceptance.status).toBe(200);

  const updatedRider = await Rider.findById(
    rider.id
  );

  expect(updatedRider.activeOrders).toBe(1);

  expect(updatedRider.activeOrders)
    .toBeLessThanOrEqual(updatedRider.capacity);

  // Check that no additional offer is issued
  // while the rider is at full capacity.
  await sleep(6000);

  const remainingOffers = (await getOffers(rider))
    .filter((offer) =>
      orderIds.has(offer.order_id)
    );

  expect(remainingOffers.length).toBe(0);

  const assignedOrders = await Order.find({
    _id: {
      $in: [...orderIds],
    },

    riderId: rider.id,
  });

  expect(assignedOrders.length).toBe(1);

  // Release the occupied rider slot.
  await changeStatus(
    firstOffer.order_id,
    restaurant,
    "CANCELLED"
  );

  const releasedRider = await Rider.findById(
    rider.id
  );

  expect(releasedRider.activeOrders).toBe(0);

  // Verify that the waiting order gets an offer
  // after rider capacity becomes available.
  const secondOrder = orders.find(
    (order) => order.id !== firstOffer.order_id
  );

  await updateLocation(rider);

  const secondOffer = await waitForOffer(
    rider,
    secondOrder.id,
    25000
  );

  const secondAcceptance = await acceptOffer(
    rider,
    secondOffer.offer_id
  );

  expect(secondAcceptance.status).toBe(200);

  const finalRider = await Rider.findById(
    rider.id
  );

  expect(finalRider.activeOrders).toBe(1);

  await changeStatus(
    secondOrder.id,
    restaurant,
    "CANCELLED"
  );

  const cleanedRider = await Rider.findById(
    rider.id
  );

  expect(cleanedRider.activeOrders).toBe(0);

  console.log(
    "Pending capacity, active capacity and slot release verified"
  );
});

  test("Customer cannot access another customer's order", async () => {
    const actors = await createActors(0, 1);

    const anotherCustomer = actors.customers[0];

    const order = await createOrder(
      customer,
      restaurant
    );

    const result = await request(
      "GET",
      `/api/orders/${order.id}`,
      {
        token: anotherCustomer.token,
      }
    );

    expect(result.status).toBe(403);
  });
});
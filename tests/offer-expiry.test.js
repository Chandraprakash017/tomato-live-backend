import {
  test,
  expect,
  beforeAll,
  afterAll,
} from "@jest/globals";

import mongoose from "mongoose";

import Offer from "../src/models/Offer.js";
import Order from "../src/models/Order.js";
import Rider from "../src/models/Rider.js";

import {
  request,
  ensureSuccess,
  createOrder,
  payOrder,
  changeStatus,
  updateLocation,
  waitForOffer,
  acceptOffer,
  sleep,
} from "../scripts/test-helpers.js";

beforeAll(async () => {
  await mongoose.connect(process.env.MONGO_URI);
});

afterAll(async () => {
  await mongoose.disconnect();
});

test("Expired offer is rejected and reassigned to next rider", async () => {
  const actors = ensureSuccess(
    await request("POST", "/api/eval/actors", {
      body: {
        riders: 2,
        restaurants: 1,
        customers: 1,

        near: {
          lat: 19.076,
          lng: 72.8777,
        },

        rider_capacity: 1,
      },
    })
  );

  const riderA = actors.riders[0];
  const riderB = actors.riders[1];

  const customer = actors.customers[0];
  const restaurant = actors.restaurants[0];

  // Rider A is closer to the restaurant.
  await updateLocation(
    riderA,
    19.0761,
    72.8778
  );

  await updateLocation(
    riderB,
    19.0800,
    72.8800
  );

  const order = await createOrder(
    customer,
    restaurant
  );

  await payOrder(order);

  await changeStatus(
    order.id,
    restaurant,
    "ACCEPTED"
  );

  const firstOffer = await waitForOffer(
    riderA,
    order.id
  );

  console.log("Nearest rider received offer");

  // Wait until the actual offer expiration time.
  const remainingTime = Math.max(
    0,
    new Date(firstOffer.expires_at).getTime()
      - Date.now()
  );

  await sleep(remainingTime + 1000);

  // Refresh Rider B's heartbeat.
  await updateLocation(
    riderB,
    19.0800,
    72.8800
  );

  const lateAcceptance = await acceptOffer(
    riderA,
    firstOffer.offer_id
  );

  expect(lateAcceptance.status).toBe(409);

  expect(lateAcceptance.data.error.code)
    .toBe("OFFER_EXPIRED");

  console.log("Late acceptance rejected");

  const secondOffer = await waitForOffer(
    riderB,
    order.id,
    25000
  );

  console.log("Second rider received offer");

  const expiredOffer = await Offer.findById(
    firstOffer.offer_id
  );

  expect(expiredOffer.status).toBe("EXPIRED");

  const acceptance = await acceptOffer(
    riderB,
    secondOffer.offer_id
  );

  expect(acceptance.status).toBe(200);

  const updatedOrder = await Order.findById(
    order.id
  );

  expect(updatedOrder.riderId.toString())
    .toBe(riderB.id);

  const acceptedOffers = await Offer.countDocuments({
    orderId: order.id,
    status: "ACCEPTED",
  });

  expect(acceptedOffers).toBe(1);

  const firstRider = await Rider.findById(
    riderA.id
  );

  const secondRider = await Rider.findById(
    riderB.id
  );

  expect(firstRider.activeOrders).toBe(0);
  expect(secondRider.activeOrders).toBe(1);

  // Release rider capacity after the test.
  await changeStatus(
    order.id,
    restaurant,
    "CANCELLED"
  );

  console.log("Offer expiry and reassignment passed");
});
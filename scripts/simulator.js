import "dotenv/config";
import mongoose from "mongoose";
import crypto from "node:crypto";

import Order from "../src/models/Order.js";
import Rider from "../src/models/Rider.js";
import Offer from "../src/models/Offer.js";

import {
  request,
  ensureSuccess,
  payOrder,
  changeStatus,
  updateLocation,
  getOffers,
  acceptOffer,
  sleep,
} from "./test-helpers.js";

const ORDER_COUNT = Number(process.env.SIM_ORDERS || 200);
const RIDER_COUNT = Number(process.env.SIM_RIDERS || 100);
const RESTAURANT_COUNT = 10;

const TIMEOUT_MS = 120000;
const CAPACITY = 2;

const CENTER = {
  lat: Number(process.env.SIM_LAT || 17.3850),
  lng: Number(process.env.SIM_LNG || 78.4867),
};

const metrics = {
  created: 0,
  paid: 0,
  ready: 0,
  assigned: 0,
  errors: 0,
  locationUpdates: 0,
  capacityViolations: 0,
  duplicateAssignments: 0,
};

const orderIds = new Set();
const readyTimes = new Map();
const assignedIds = new Set();
const dispatchLatencies = [];
const riderPositions = new Map();

let actors;
let running = true;

function randomLocation() {
  return {
    lat: CENTER.lat + (Math.random() - 0.5) * 0.025,
    lng: CENTER.lng + (Math.random() - 0.5) * 0.025,
  };
}

async function runInBatches(items, size, handler) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(
      items.slice(i, i + size).map(handler)
    );
  }
}

async function setupActors() {
  actors = ensureSuccess(
    await request("POST", "/api/eval/actors", {
      body: {
        riders: RIDER_COUNT,
        restaurants: RESTAURANT_COUNT,
        customers: ORDER_COUNT,
        near: CENTER,
        rider_capacity: CAPACITY,
      },
    })
  );

  console.log("Actors created:", {
    riders: actors.riders.length,
    restaurants: actors.restaurants.length,
    customers: actors.customers.length,
  });
}

async function sendLocations() {
  await runInBatches(
    actors.riders,
    25,
    async (rider) => {
      try {
        const previous =
          riderPositions.get(rider.id) ||
          randomLocation();

        const position = {
          lat: previous.lat +
            (Math.random() - 0.5) * 0.001,

          lng: previous.lng +
            (Math.random() - 0.5) * 0.001,
        };

        await updateLocation(
          rider,
          position.lat,
          position.lng
        );

        riderPositions.set(rider.id, position);
        metrics.locationUpdates++;
      } catch {
        metrics.errors++;
      }
    }
  );
}

async function locationLoop() {
  while (running) {
    await sleep(5000);

    if (!running) break;

    await sendLocations();
  }
}

async function generateOrders() {
  await runInBatches(
    actors.customers,
    20,
    async (customer) => {
      try {
        const restaurant =
          actors.restaurants[
            Math.floor(
              Math.random() *
              actors.restaurants.length
            )
          ];

        const order = ensureSuccess(
          await request("POST", "/api/orders", {
            token: customer.token,

            headers: {
              "Idempotency-Key": crypto.randomUUID(),
            },

            body: {
              restaurantId: restaurant.id,

              items: [
                {
                  name: "Tomato Special Burger",
                  quantity: 2,
                  price: 150,
                },
              ],

              deliveryLocation: randomLocation(),
            },
          })
        );

        orderIds.add(order.id);
        metrics.created++;

        await payOrder(order);
        metrics.paid++;

        readyTimes.set(order.id, Date.now());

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

        metrics.ready++;
      } catch (error) {
        metrics.errors++;

        console.error(
          "Order generation failed:",
          error.message
        );
      }
    }
  );
}

async function processRiderOffers(rider) {
  try {
    const offers = await getOffers(rider);

    for (const offer of offers) {
      if (!orderIds.has(offer.order_id)) {
        continue;
      }

      const result = await acceptOffer(
        rider,
        offer.offer_id
      );

      if (result.status === 200) {
        if (!assignedIds.has(offer.order_id)) {
          assignedIds.add(offer.order_id);
          metrics.assigned++;

          const started =
            readyTimes.get(offer.order_id);

          if (started) {
            dispatchLatencies.push(
              Date.now() - started
            );
          }
        }
      } else if (result.status !== 409) {
        metrics.errors++;
      }
    }
  } catch {
    metrics.errors++;
  }
}

async function acceptanceLoop() {
  while (running) {
    await runInBatches(
      actors.riders,
      25,
      processRiderOffers
    );

    await sleep(500);
  }
}

async function verifyDatabase() {
  const riders = await Rider.find({
    _id: {
      $in: actors.riders.map((rider) => rider.id),
    },
  }).lean();

  metrics.capacityViolations = riders.filter(
    (rider) =>
      rider.activeOrders > rider.capacity ||
      rider.activeOrders < 0
  ).length;

  const orders = await Order.find({
    _id: { $in: [...orderIds] },
  }).lean();

  const assignedOrders = orders.filter(
    (order) => order.riderId
  );

  const acceptedOffers = await Offer.aggregate([
    {
      $match: {
        orderId: {
          $in: [...orderIds].map(
            (id) => new mongoose.Types.ObjectId(id)
          ),
        },

        status: "ACCEPTED",
      },
    },
    {
      $group: {
        _id: "$orderId",
        count: { $sum: 1 },
      },
    },
    {
      $match: {
        count: { $gt: 1 },
      },
    },
  ]);

  metrics.duplicateAssignments =
    acceptedOffers.length;

  metrics.assigned = assignedOrders.length;

  let capacityMismatches = 0;

  for (const rider of riders) {
    const actual = assignedOrders.filter(
      (order) =>
        order.riderId.toString() ===
        rider._id.toString() &&
        !["DELIVERED", "CANCELLED"].includes(
          order.status
        )
    ).length;

    if (actual !== rider.activeOrders) {
      capacityMismatches++;
    }
  }

  return { capacityMismatches };
}

function percentile(values, p) {
  if (!values.length) return null;

  const sorted = [...values].sort(
    (a, b) => a - b
  );

  const index =
    Math.ceil((p / 100) * sorted.length) - 1;

  return sorted[Math.max(0, index)];
}

async function main() {
  let locationTask;
  let acceptanceTask;

  try {
    await mongoose.connect(process.env.MONGO_URI);

    console.log("\nTOMATO LIVE LOAD SIMULATOR\n");

    await setupActors();

    await sendLocations();

    locationTask = locationLoop();
    acceptanceTask = acceptanceLoop();

    const startedAt = Date.now();

    await generateOrders();

    console.log("Order generation completed");

    while (
      metrics.assigned < metrics.created &&
      Date.now() - startedAt < TIMEOUT_MS
    ) {
      console.log(
        `Assigned: ${metrics.assigned}/${metrics.created}`
      );

      await sleep(2000);
    }

    running = false;

    await Promise.all([
      locationTask,
      acceptanceTask,
    ]);

    const verification = await verifyDatabase();

    const durationSeconds =
      (Date.now() - startedAt) / 1000;

    const successRate = metrics.created
      ? (metrics.assigned / metrics.created) * 100
      : 0;

    const avgLatency = dispatchLatencies.length
      ? Math.round(
          dispatchLatencies.reduce(
            (sum, value) => sum + value,
            0
          ) / dispatchLatencies.length
        )
      : null;

    console.log("\n========== FINAL REPORT ==========\n");

    console.table({
      requestedOrders: ORDER_COUNT,
      riders: RIDER_COUNT,
      createdOrders: metrics.created,
      paidOrders: metrics.paid,
      readyOrders: metrics.ready,
      assignedOrders: metrics.assigned,

      unassignedOrders:
        metrics.created - metrics.assigned,

      assignmentSuccessRate:
        `${successRate.toFixed(2)}%`,

      locationUpdates: metrics.locationUpdates,
      averageDispatchLatencyMs: avgLatency,

      p95DispatchLatencyMs:
        percentile(dispatchLatencies, 95),

      duplicateAssignments:
        metrics.duplicateAssignments,

      capacityViolations:
        metrics.capacityViolations,

      capacityMismatches:
        verification.capacityMismatches,

      errors: metrics.errors,

      durationSeconds:
        durationSeconds.toFixed(2),
    });

    const passed =
      metrics.created === ORDER_COUNT &&
      metrics.assigned === ORDER_COUNT &&
      metrics.errors === 0 &&
      metrics.capacityViolations === 0 &&
      metrics.duplicateAssignments === 0 &&
      verification.capacityMismatches === 0;

    console.log(
      passed
        ? "\nLOAD TEST PASSED"
        : "\nLOAD TEST NEEDS INVESTIGATION"
    );

    if (!passed) process.exitCode = 1;

  } finally {
    running = false;

    await Promise.allSettled(
      [locationTask, acceptanceTask].filter(Boolean)
    );

    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("Simulator failed:", error.message);
  process.exitCode = 1;
});
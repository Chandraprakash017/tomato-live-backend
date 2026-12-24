import Order from "../models/Order.js";
import Offer from "../models/Offer.js";

import {
  enqueueDispatch,
  enqueueOfferExpiry,
} from "../queues/dispatch.queue.js";

let timer;
let running = false;

export async function recoverDispatchJobs() {
  if (running) return;

  running = true;

  try {
    const orders = await Order.find({
      riderId: null,
      paymentStatus: "PAID",

      status: {
        $in: ["ACCEPTED", "READY"],
      },
    })
      .select("_id")
      .sort({ updatedAt: 1 })
      .limit(1000)
      .lean();

    if (!orders.length) return;

    const pendingOffers = await Offer.find({
      orderId: {
        $in: orders.map((order) => order._id),
      },
      status: "PENDING",
    }).lean();

    const offerMap = new Map(
      pendingOffers.map((offer) => [
        offer.orderId.toString(),
        offer,
      ])
    );

    const timeBucket = Math.floor(
      Date.now() / 10000
    );

    for (const order of orders) {
      const orderId = order._id.toString();

      const offer = offerMap.get(orderId);

      if (offer) {
        await enqueueOfferExpiry(
          offer._id,
          Math.max(
            0,
            offer.expiresAt.getTime() - Date.now()
          )
        );

        continue;
      }

      await enqueueDispatch(
        orderId,
        `recovery-${timeBucket}`
      );
    }
  } catch (error) {
    console.error(
      "Dispatch recovery failed:",
      error.message
    );
  } finally {
    running = false;
  }
}

export function startDispatchRecovery() {
  if (timer) return;

  void recoverDispatchJobs();

  timer = setInterval(() => {
    void recoverDispatchJobs();
  }, 5000);

  console.log("Dispatch recovery started");
}

export function stopDispatchRecovery() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
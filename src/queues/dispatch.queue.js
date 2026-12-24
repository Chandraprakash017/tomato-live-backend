import { Queue } from "bullmq";

import {
  createQueueConnection,
} from "../config/queueRedis.js";

export const DISPATCH_QUEUE_NAME =
  "tomato-dispatch";

const connection = createQueueConnection();

export const dispatchQueue = new Queue(
  DISPATCH_QUEUE_NAME,
  {
    connection,

    defaultJobOptions: {
      attempts: 5,

      backoff: {
        type: "exponential",
        delay: 1000,
      },

      removeOnComplete: {
        age: 3600,
        count: 10000,
      },

      removeOnFail: {
        age: 86400,
        count: 5000,
      },
    },
  }
);

export async function enqueueDispatch(
  orderId,
  triggerId = "initial",
  delay = 0
) {
  return dispatchQueue.add(
    "dispatch-order",
    {
      orderId: String(orderId),
    },
    {
      jobId: `dispatch-${orderId}-${triggerId}`,
      delay,
    }
  );
}

export async function enqueueOfferExpiry(
  offerId,
  delay = 30000
) {
  return dispatchQueue.add(
    "expire-offer",
    {
      offerId: String(offerId),
    },
    {
      jobId: `expire-${offerId}`,
      delay,
    }
  );
}

export async function closeDispatchQueue() {
  await dispatchQueue.close();
  await connection.quit();
}
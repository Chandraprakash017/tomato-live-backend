import { Worker } from "bullmq";

import {
  createQueueConnection,
} from "../config/queueRedis.js";

import {
  DISPATCH_QUEUE_NAME,
} from "../queues/dispatch.queue.js";

import {
  dispatchOrder,
  expireOffer,
} from "../services/dispatch.service.js";

let worker;
let connection;

export function startDispatchWorker() {
  if (worker) {
    return worker;
  }

  connection = createQueueConnection();

  worker = new Worker(
    DISPATCH_QUEUE_NAME,

    async (job) => {
      console.log(
        `Processing job: ${job.name} | ${job.id}`
      );

      switch (job.name) {
        case "dispatch-order":
          return dispatchOrder(job.data.orderId);

        case "expire-offer":
          return expireOffer(job.data.offerId);

        default:
          throw new Error(
            `Unknown job type: ${job.name}`
          );
      }
    },

    {
      connection,
      concurrency: 10,
    }
  );

  worker.on("completed", (job) => {
    console.log(
      `Job completed: ${job.id}`
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      `Job failed: ${job?.id}`,
      error.message
    );
  });

  worker.on("error", (error) => {
    console.error(
      "Dispatch worker error:",
      error.message
    );
  });

  console.log("Dispatch worker started");

  return worker;
}

export async function stopDispatchWorker() {
  if (worker) {
    await worker.close();
    worker = null;
  }

  if (connection) {
    await connection.quit();
    connection = null;
  }
}
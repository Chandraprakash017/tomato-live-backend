import "dotenv/config";
import mongoose from "mongoose";

import app from "./app.js";
import { connectDB } from "./config/database.js";
import redis from "./config/redis.js";

import User from "./models/User.js";
import Rider from "./models/Rider.js";
import Restaurant from "./models/Restaurant.js";
import Order from "./models/Order.js";
import PaymentEvent from "./models/PaymentEvent.js";
import Offer from "./models/Offer.js";

import {
  startDispatchWorker,
  stopDispatchWorker,
} from "./workers/dispatch.worker.js";

import {
  startDispatchRecovery,
  stopDispatchRecovery,
} from "./services/dispatchRecovery.service.js";

import {
  closeDispatchQueue,
} from "./queues/dispatch.queue.js";

const PORT = Number(process.env.PORT || 5001);

let server;
let shuttingDown = false;

async function startServer() {
  try {
    console.log("Starting Tomato Live...");

    await connectDB();

    await Promise.all([
      User.init(),
      Rider.init(),
      Restaurant.init(),
      Order.init(),
      PaymentEvent.init(),
      Offer.init(),
    ]);

    console.log("Database indexes initialized");

    await redis.connect();

    const worker = startDispatchWorker();
    await worker.waitUntilReady();

    startDispatchRecovery();

    server = app.listen(PORT, () => {
      console.log(
        `Tomato Live running on http://localhost:${PORT}`
      );
    });

    server.on("error", (error) => {
      console.error("HTTP server error:", error.message);
      void shutdown(1);
    });

  } catch (error) {
    console.error("Server startup failed:", error);
    await shutdown(1);
  }
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log("Shutting down Tomato Live...");

  const forceExit = setTimeout(() => {
    console.error("Shutdown timed out");
    process.exit(1);
  }, 15000);

  forceExit.unref();

  try {
    stopDispatchRecovery();

    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }

    await stopDispatchWorker();
    await closeDispatchQueue();

    if (redis.status === "ready") {
      await redis.quit();
    } else {
      redis.disconnect();
    }

    await mongoose.disconnect();

    console.log("All connections closed successfully");

  } catch (error) {
    console.error("Shutdown error:", error.message);
    exitCode = 1;
  } finally {
    clearTimeout(forceExit);
    process.exit(exitCode);
  }
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
  void shutdown();
});

startServer();

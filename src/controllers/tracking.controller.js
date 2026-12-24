import redis from "../config/redis.js";

import {
  getTrackingSnapshot,
} from "../services/tracking.service.js";

export async function trackOrder(req, res, next) {
  let subscriber;
  let heartbeat;
  let refreshTimer;
  let closed = false;
  let refreshing = false;
  let pendingRefresh = false;
  let riderChannel = null;
  let lastPayload = null;

  const orderId = req.params.id;
  const orderChannel = `tracking:order:${orderId}`;

  function cleanup() {
    if (closed) return;

    closed = true;

    clearInterval(heartbeat);
    clearInterval(refreshTimer);

    if (subscriber) {
      subscriber.disconnect();
    }
  }

  function sendEvent(event, data) {
    if (closed || res.writableEnded) return;

    const writable = res.write(
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    );

    // Disconnect slow clients to avoid unbounded buffering
    if (!writable) {
      cleanup();
      res.end();
    }
  }

  async function refreshTracking() {
    if (closed) return;

    if (refreshing) {
      pendingRefresh = true;
      return;
    }

    refreshing = true;

    try {
      const snapshot = await getTrackingSnapshot(
        orderId,
        req.user
      );

      if (closed) return;

      const terminal = [
        "DELIVERED",
        "CANCELLED",
      ].includes(snapshot.status);

      const nextRiderChannel =
        snapshot.rider_id && !terminal
          ? `tracking:rider:${snapshot.rider_id}`
          : null;

      // Subscribe when a new rider gets assigned
      if (nextRiderChannel !== riderChannel) {
        if (riderChannel) {
          await subscriber.unsubscribe(riderChannel);
        }

        if (nextRiderChannel) {
          await subscriber.subscribe(nextRiderChannel);
        }

        riderChannel = nextRiderChannel;
      }

      // Avoid sending unchanged snapshots
      const { updated_at, ...stableData } = snapshot;

      const payload = JSON.stringify(stableData);

      if (payload !== lastPayload) {
        lastPayload = payload;
        sendEvent("tracking", snapshot);
      }

      if (terminal) {
        cleanup();
        res.end();
      }

    } catch (error) {
      console.error("Tracking error:", error.message);

      sendEvent("tracking_error", {
        message: "Tracking stream interrupted",
      });

      cleanup();
      res.end();

    } finally {
      refreshing = false;

      if (pendingRefresh && !closed) {
        pendingRefresh = false;
        void refreshTracking();
      }
    }
  }

  try {
    // Validate order and user access before opening SSE
    await getTrackingSnapshot(orderId, req.user);

    res.on("close", cleanup);
    res.on("error", cleanup);

    subscriber = redis.duplicate({
      lazyConnect: true,
    });

    subscriber.on("error", (error) => {
      console.error(
        "Tracking subscriber:",
        error.message
      );
    });

    await subscriber.connect();

    if (closed) return;

    subscriber.on("message", () => {
      void refreshTracking();
    });

    await subscriber.subscribe(orderChannel);

    if (closed) return;

    res.setHeader(
      "Content-Type",
      "text/event-stream"
    );

    res.setHeader(
      "Cache-Control",
      "no-cache, no-transform"
    );

    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    res.flushHeaders();

    // Keep the connection alive
    heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded) {
        if (!res.write(": heartbeat\n\n")) {
          cleanup();
          res.end();
        }
      }
    }, 15000);

    // Recover missed events and detect offline riders
    refreshTimer = setInterval(() => {
      void refreshTracking();
    }, 5000);

    // Send initial snapshot
    await refreshTracking();

  } catch (error) {
    cleanup();

    if (!res.headersSent) {
      return next(error);
    }

    res.end();
  }
}
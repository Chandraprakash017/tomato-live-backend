import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import redis from "./config/redis.js";
import orderRoutes from "./routes/order.routes.js";
import authRoutes from "./routes/auth.routes.js";
import evalRoutes from "./routes/eval.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import riderRoutes from "./routes/rider.routes.js";
import supportRoutes from "./routes/support.routes.js";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { readFileSync } from "node:fs";

const app = express();
const swaggerDocument = YAML.parse(
  readFileSync(
    new URL("../docs/openapi.yaml", import.meta.url),
    "utf8"
  )
);

app.use(cors());
app.use(helmet());

app.use(
  express.json({
    limit: "1mb",
    verify: (req, res, buffer) => {
      if (req.path === "/api/payments/webhook") {
        req.rawBody = Buffer.from(buffer);
      }
    },
  })
);

// Request logger
app.use((req, res, next) => {
  console.log(`${req.method} ${req.originalUrl}`);
  next();
});

// Home route
app.get("/", (req, res) => {
  res.json({
    message: "Welcome to Tomato Live API",
    version: "1.0.0",
  });
});

// Health check
app.get("/health", (req, res) => {
  const mongoReady =
    mongoose.connection.readyState === 1;

  const redisReady = redis.status === "ready";

  const healthy = mongoReady && redisReady;

  res.status(healthy ? 200 : 503).json({
    status: healthy ? "healthy" : "unhealthy",
    mongodb: mongoReady ? "connected" : "disconnected",
    redis: redisReady ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/eval", evalRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/support", supportRoutes);
app.use(
  "/docs",
  swaggerUi.serve,
  swaggerUi.setup(swaggerDocument, {
    customSiteTitle: "Tomato Live API Documentation",
  })
);

app.get("/openapi.json", (req, res) => {
  res.json(swaggerDocument);
});
// 404 handler - always after API routes
app.use((req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "Route not found",
    },
  });
});

// Global error handler
app.use((err, req, res, next) => {
  if (err.name === "ZodError") {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request data",
        details: err.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  if (err.code === 11000) {
    return res.status(409).json({
      error: {
        code: "DUPLICATE_RECORD",
        message: "Record already exists",
      },
    });
  }

  const status = err.status || 500;

  if (status >= 500) {
    console.error(err);
  }

  res.status(status).json({
    error: {
      code:
        typeof err.code === "string"
          ? err.code
          : "REQUEST_ERROR",
      message:
        status >= 500
          ? "Internal server error"
          : err.message,
    },
  });
});

export default app;
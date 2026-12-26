import express from "express";
import { rateLimit } from "express-rate-limit";

import {
  authenticate,
  authorize,
} from "../middleware/auth.js";

import {
  supportAsk,
} from "../controllers/support.controller.js";

const router = express.Router();

const supportLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => req.user._id.toString(),

  message: {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many support requests. Try again later.",
    },
  },
});

router.post(
  "/ask",
  authenticate,
  authorize("customer", "admin"),
  supportLimiter,
  supportAsk
);

export default router;
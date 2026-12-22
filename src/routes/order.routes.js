import express from "express";

import {
  authenticate,
  authorize,
} from "../middleware/auth.js";

import {
  placeOrder,
  getOrder,
  changeOrderStatus,
} from "../controllers/order.controller.js";

const router = express.Router();

router.post(
  "/",
  authenticate,
  authorize("customer"),
  placeOrder
);

router.get(
  "/:id",
  authenticate,
  getOrder
);

router.post(
  "/:id/status",
  authenticate,
  changeOrderStatus
);

export default router;
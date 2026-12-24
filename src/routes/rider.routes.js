import express from "express";

import {
  authenticate,
  authorize,
} from "../middleware/auth.js";

import {
  updateLocation,
  listOffers,
  acceptOffer,
} from "../controllers/rider.controller.js";

const router = express.Router();

// Update rider location
router.post(
  "/:id/location",
  authenticate,
  authorize("rider"),
  updateLocation
);

// Get pending offers
router.get(
  "/:id/offers",
  authenticate,
  authorize("rider"),
  listOffers
);

// Accept an offer
router.post(
  "/:id/offers/:offerId/accept",
  authenticate,
  authorize("rider"),
  acceptOffer
);

export default router;
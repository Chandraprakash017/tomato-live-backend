import { z } from "zod";

import Rider from "../models/Rider.js";
import AppError from "../utils/AppError.js";

import {
  updateRiderLocation,
} from "../services/location.service.js";
import {
  getRiderOffers,
  acceptRiderOffer,
} from "../services/offer.service.js";

const locationSchema = z.object({
  lat: z.number()
    .min(-85.05112878)
    .max(85.05112878),

  lng: z.number()
    .min(-180)
    .max(180),
}).strict();

export async function updateLocation(
  req,
  res,
  next
) {
  try {
    const riderId = req.params.id;

    if (req.user._id.toString() !== riderId) {
      throw new AppError(
        "You cannot update another rider's location",
        403,
        "FORBIDDEN"
      );
    }

    const { lat, lng } =
      locationSchema.parse(req.body);

    const rider = await Rider.findById(
      riderId
    ).select("_id").lean();

    if (!rider) {
      throw new AppError(
        "Rider not found",
        404,
        "RIDER_NOT_FOUND"
      );
    }

    const location = await updateRiderLocation(
      riderId,
      lat,
      lng
    );

    res.status(200).json(location);
  } catch (error) {
    next(error);
  }
}
export async function listOffers(
  req,
  res,
  next
) {
  try {
    const riderId = req.params.id;

    if (req.user._id.toString() !== riderId) {
      throw new AppError(
        "You cannot access another rider's offers",
        403,
        "FORBIDDEN"
      );
    }

    const offers = await getRiderOffers(
      riderId
    );

    res.status(200).json({ offers });
  } catch (error) {
    next(error);
  }
}

export async function acceptOffer(
  req,
  res,
  next
) {
  try {
    const riderId = req.params.id;
    const offerId = req.params.offerId;

    if (req.user._id.toString() !== riderId) {
      throw new AppError(
        "You cannot accept another rider's offer",
        403,
        "FORBIDDEN"
      );
    }

    const result = await acceptRiderOffer(
      riderId,
      offerId
    );

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
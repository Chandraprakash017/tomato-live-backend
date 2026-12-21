import express from "express";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import mongoose from "mongoose";

import User from "../models/User.js";
import Rider from "../models/Rider.js";
import Restaurant from "../models/Restaurant.js";

import AppError from "../utils/AppError.js";
import { generateToken } from "../utils/token.js";

const router = express.Router();

const actorSchema = z.object({
  riders: z.number().int().min(0).max(500),

  restaurants: z.number().int().min(0).max(500),

  customers: z.number().int().min(0).max(1000),

  near: z.object({
    lat: z.number().min(-85).max(85),
    lng: z.number().min(-180).max(180),
  }),

  rider_capacity: z.number().int().min(1).max(10)
    .default(2),
});

router.post("/actors", async (req, res, next) => {
  try {
    if (process.env.ENABLE_EVAL_ACTORS !== "true") {
      throw new AppError(
        "Route not found",
        404,
        "NOT_FOUND"
      );
    }

    const data = actorSchema.parse(req.body);

    const batchId = randomUUID();

    const passwordHash = await bcrypt.hash(
      randomUUID(),
      10
    );

    const result = {
      riders: [],
      restaurants: [],
      customers: [],
    };

    const users = [];
    const riderProfiles = [];
    const restaurantProfiles = [];

    for (const role of [
      "rider",
      "restaurant",
      "customer",
    ]) {
      const count = data[`${role}s`];

      for (let i = 0; i < count; i++) {
        const userId = new mongoose.Types.ObjectId();

        const user = {
          _id: userId,
          name: `${role}-${i + 1}`,
          email: `${role}-${i}-${batchId}@eval.test`,
          passwordHash,
          role,
        };

        users.push(user);

        const actor = {
          id: userId.toString(),
          token: generateToken(user),
        };

        if (role === "rider") {
          riderProfiles.push({
            _id: userId,
            userId,
            capacity: data.rider_capacity,
            activeOrders: 0,
          });

          actor.capacity = data.rider_capacity;
        }

        if (role === "restaurant") {
          restaurantProfiles.push({
            _id: userId,
            userId,
            name: user.name,
            location: {
              lat: data.near.lat,
              lng: data.near.lng,
            },
          });
        }

        result[`${role}s`].push(actor);
      }
    }

    await mongoose.connection.transaction(
      async (session) => {
        if (users.length) {
          await User.insertMany(users, { session });
        }

        if (riderProfiles.length) {
          await Rider.insertMany(
            riderProfiles,
            { session }
          );
        }

        if (restaurantProfiles.length) {
          await Restaurant.insertMany(
            restaurantProfiles,
            { session }
          );
        }
      }
    );

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
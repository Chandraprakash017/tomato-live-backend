import express from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";

import User from "../models/User.js";
import AppError from "../utils/AppError.js";
import { generateToken } from "../utils/token.js";
import { authenticate } from "../middleware/auth.js";

const router = express.Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(72),
}).strict();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(72),
}).strict();

router.post("/register", async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);

    const email = data.email.toLowerCase();

    const existing = await User.findOne({ email });

    if (existing) {
      throw new AppError(
        "Email already registered",
        409,
        "EMAIL_EXISTS"
      );
    }

    const passwordHash = await bcrypt.hash(
      data.password,
      10
    );

    const user = await User.create({
      name: data.name,
      email,
      passwordHash,
      role: "customer",
    });

    res.status(201).json({
      id: user._id,
      role: user.role,
      token: generateToken(user),
    });
  } catch (error) {
    next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);

    const user = await User.findOne({
      email: data.email.toLowerCase(),
    }).select("+passwordHash");

    const valid = user && await bcrypt.compare(
      data.password,
      user.passwordHash
    );

    if (!valid) {
      throw new AppError(
        "Invalid email or password",
        401,
        "INVALID_CREDENTIALS"
      );
    }

    res.json({
      id: user._id,
      role: user.role,
      token: generateToken(user),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/me", authenticate, (req, res) => {
  res.json({
    id: req.user._id,
    name: req.user.name,
    email: req.user.email,
    role: req.user.role,
  });
});

export default router;
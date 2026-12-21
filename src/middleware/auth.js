import jwt from "jsonwebtoken";
import User from "../models/User.js";
import AppError from "../utils/AppError.js";

export const authenticate = async (req, res, next) => {
  try {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
      throw new AppError(
        "Authentication required",
        401,
        "UNAUTHORIZED"
      );
    }

    const token = header.split(" ")[1];

    let decoded;

    try {
      decoded = jwt.verify(
        token,
        process.env.JWT_SECRET,
        {
          algorithms: ["HS256"],
        }
      );
    } catch {
      throw new AppError(
        "Invalid or expired token",
        401,
        "INVALID_TOKEN"
      );
    }

    const user = await User.findById(decoded.sub);

    if (!user) {
      throw new AppError(
        "User not found",
        401,
        "UNAUTHORIZED"
      );
    }

    req.user = user;

    next();
  } catch (error) {
    next(error);
  }
};

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(
        new AppError(
          "You cannot perform this action",
          403,
          "FORBIDDEN"
        )
      );
    }

    next();
  };
};
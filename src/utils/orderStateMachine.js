import AppError from "./AppError.js";

const transitions = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["READY", "CANCELLED"],
  READY: ["PICKED_UP"],
  PICKED_UP: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function validateTransition(
  currentStatus,
  nextStatus
) {
  const allowed = transitions[currentStatus] || [];

  if (!allowed.includes(nextStatus)) {
    throw new AppError(
      `Cannot change order from ${currentStatus} to ${nextStatus}`,
      409,
      "INVALID_STATUS_TRANSITION"
    );
  }

  return true;
}
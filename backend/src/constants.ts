import { config } from "./config/env.js";

export const MAX_TICKETS_PER_USER_PER_EVENT = 2;
export const MIN_TICKETS_PER_RESERVATION = 1;
export const RESERVATION_EXPIRY_MINUTES = config.reservationExpiryMinutes;

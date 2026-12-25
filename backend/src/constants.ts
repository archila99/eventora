import { config } from "./config/env.js";

export const MAX_TICKETS_PER_USER_PER_EVENT = 2;
export const MIN_TICKETS_PER_RESERVATION = 1;
export const RESERVATION_EXPIRY_MINUTES = config.reservationExpiryMinutes;
export const MAX_EVENT_TITLE = 100;
export const MAX_EVENT_DESCRIPTION = 2000;
export const MAX_COMMENT_LENGTH = 500;
/** A comment, a reply to it, a reply to that, and so on. */
export const MAX_COMMENT_DEPTH = 5;
export const EVENTS_PER_PAGE = 24;
/** Lists for administrators, and what customers and artists see of their own. */
export const RECORDS_PER_PAGE = 50;
export const COMMENTS_PER_PAGE = 200;
/** Characters and words of one search. */
export const MAX_SEARCH = 100;
export const MAX_SEARCH_WORDS = 10;
export const MAX_NAME = 100;
export const MAX_VENUE_CAPACITY = 1_000_000;

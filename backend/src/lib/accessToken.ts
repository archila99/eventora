import jwt from "jsonwebtoken";
import { config } from "../config/env.js";

export function getAccessTokenSecret(): string {
  return config.accessTokenSecret;
}

export function signAccessToken(payload: { userId: string; email: string; role: string }): string {
  // A number means seconds to jsonwebtoken.
  return jwt.sign(payload, getAccessTokenSecret(), { expiresIn: config.accessTokenTtlMs / 1000 });
}

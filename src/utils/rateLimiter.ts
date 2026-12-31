import rateLimit from "express-rate-limit";
import { websiteClientKey } from "./websiteProxy";

// Guards public, unauthenticated endpoints (e.g. meter/payment lookups) from
// being scraped or brute-forced. Keyed by IP by default.
const publicTokenLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  keyGenerator: websiteClientKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    statusCode: 429,
    message: "Too many requests. Please try again later.",
  },
});

// Public "buy tokens" form: every request sends a real M-Pesa prompt to a
// phone, so keep it tight to stop people spamming prompts to others.
const publicStkPushLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: websiteClientKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    statusCode: 429,
    message: "Too many payment requests. Please wait a few minutes and try again.",
  },
});

// Status checks while a website customer completes an M-Pesa prompt: the
// website polls every few seconds for up to ~2 minutes per purchase.
const publicStkStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  keyGenerator: websiteClientKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    statusCode: 429,
    message: "Too many requests. Please try again later.",
  },
});

// Partner servers (e.g. Esperanza) reading their own figures. Runs before the
// API key check, so it also slows down anyone guessing keys.
const partnerApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    statusCode: 429,
    message: "Too many requests. Please try again in a minute.",
  },
});

export {
  partnerApiLimiter,
  publicTokenLookupLimiter,
  publicStkPushLimiter,
  publicStkStatusLimiter,
};

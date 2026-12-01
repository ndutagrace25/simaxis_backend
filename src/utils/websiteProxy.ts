import crypto from "crypto";
import { ipKeyGenerator } from "express-rate-limit";

// The public website calls the backend through its own server routes
// (/api/check-token, /api/buy-token), so visitors never see the backend URL.
// That server sends WEBSITE_PROXY_SECRET in X-Website-Proxy-Secret and the
// visitor's IP in X-Website-Client-Ip.
//
// When WEBSITE_PROXY_SECRET is set here, the public website endpoints only
// accept requests carrying it, so they can't be called directly. When it is
// not set, they behave as before (useful while rolling out).

const SECRET_HEADER = "x-website-proxy-secret";
const CLIENT_IP_HEADER = "x-website-client-ip";

const isFromWebsiteProxy = (req: any): boolean => {
  const expected = process.env.WEBSITE_PROXY_SECRET || "";
  const given = String(req.headers?.[SECRET_HEADER] || "");
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Rate-limit key: the real visitor IP when the request came through the
// website's server, otherwise the caller's own IP.
export const websiteClientKey = (req: any): string => {
  const forwarded = isFromWebsiteProxy(req)
    ? String(req.headers?.[CLIENT_IP_HEADER] || "").trim()
    : "";
  return ipKeyGenerator(forwarded || req.ip || "unknown");
};

// Blocks direct calls to the public website endpoints once the secret is
// configured. Answers 404 so the endpoints don't advertise themselves.
export const requireWebsiteProxy = (req: any, res: any, next: any) => {
  if (!process.env.WEBSITE_PROXY_SECRET || isFromWebsiteProxy(req)) {
    return next();
  }
  return res.status(404).json({ statusCode: 404, message: "Not found" });
};

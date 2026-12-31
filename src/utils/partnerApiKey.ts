import crypto from "crypto";
import httpStatus from "http-status";

// Partners' servers identify themselves with a secret key in X-API-Key. The
// accepted keys come from an environment variable; list two, separated by a
// comma, while a partner switches from an old key to a new one.
//
// With no usable key configured every request is refused.
const KEY_HEADER = "x-api-key";
const MIN_KEY_LENGTH = 32;

const digest = (value: string) =>
  crypto.createHash("sha256").update(value).digest();

export const requirePartnerKey =
  (envName: string) => (req: any, res: any, next: any) => {
    const keys = (process.env[envName] || "")
      .split(",")
      .map((key) => key.trim())
      .filter((key) => key.length >= MIN_KEY_LENGTH);
    if (keys.length === 0) {
      console.error(
        `${envName} is not set (or is under ${MIN_KEY_LENGTH} characters): refusing partner request`
      );
    }

    // Compare hashes so the check takes the same time whatever was sent
    const given = digest(String(req.headers?.[KEY_HEADER] || ""));
    const allowed = keys.some((key) =>
      crypto.timingSafeEqual(given, digest(key))
    );
    if (!allowed) {
      return res.status(httpStatus.UNAUTHORIZED).json({
        statusCode: httpStatus.UNAUTHORIZED,
        message: "Missing or invalid API key",
      });
    }
    next();
  };

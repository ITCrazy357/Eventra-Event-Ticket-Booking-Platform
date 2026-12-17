import Joi from "joi";

export interface Environment {
  HOST: string;
  PORT: number;
  CORS_ORIGINS: string;
  TRUST_REVERSE_PROXY?: boolean;
  DATABASE_URL: string;
  REDIS_URL: string;
  QUEUE_REDIS_URL?: string;
  METRICS_TOKEN?: string;
  METRICS_HOST?: string;
  API_METRICS_PORT?: number;
  WORKER_METRICS_PORT?: number;
  AUTH_JWT_SECRET: string;
  TICKET_QR_SECRET: string;
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_FROM: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  S3_BUCKET?: string;
  S3_REGION?: string;
  S3_ENDPOINT?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  VNPAY_TMN_CODE?: string;
  VNPAY_HASH_SECRET?: string;
  VNPAY_RETURN_URL?: string;
}

const environmentSchema = Joi.object<Environment>({
  HOST: Joi.string().hostname().default("127.0.0.1"),
  PORT: Joi.number().integer().port().min(1).default(3000),
  CORS_ORIGINS: Joi.string().default("http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000"),
  TRUST_REVERSE_PROXY: Joi.boolean(),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ["postgresql", "postgres"] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ["redis", "rediss"] })
    .required(),
  QUEUE_REDIS_URL: Joi.string().empty("").uri({ scheme: ["redis", "rediss"] }),
  METRICS_TOKEN: Joi.string().empty("").hex().length(64),
  METRICS_HOST: Joi.string().hostname(),
  API_METRICS_PORT: Joi.number().integer().port().min(1),
  WORKER_METRICS_PORT: Joi.number().integer().port().min(1),
  AUTH_JWT_SECRET: Joi.string().min(32).max(256).required(),
  TICKET_QR_SECRET: Joi.string().hex().length(64).required(),
  SMTP_HOST: Joi.string().hostname().default("127.0.0.1"),
  SMTP_PORT: Joi.number().integer().port().min(1).default(1026),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_FROM: Joi.string().email({ tlds: { allow: false } }).default("no-reply@eventra.test"),
  SMTP_USER: Joi.string().empty(""),
  SMTP_PASSWORD: Joi.string().empty("").when("SMTP_USER", {
    is: Joi.exist(),
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),
  S3_BUCKET: Joi.string().empty("").min(3).max(63),
  S3_REGION: Joi.string().empty(""),
  S3_ENDPOINT: Joi.string().empty("").uri({ scheme: ["http", "https"] }),
  S3_ACCESS_KEY_ID: Joi.string().empty(""),
  S3_SECRET_ACCESS_KEY: Joi.string().empty("").when("S3_ACCESS_KEY_ID", {
    is: Joi.exist(),
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),
  VNPAY_TMN_CODE: Joi.string().empty("").pattern(/^[A-Za-z0-9]{8}$/),
  VNPAY_HASH_SECRET: Joi.string().empty("").max(256),
  VNPAY_RETURN_URL: Joi.string().empty("").min(10).max(255).uri({ scheme: ["http", "https"] }),
});

export class EnvironmentValidationError extends Error {}

export function validateEnvironment(raw: Record<string, unknown>): Environment {
  const { value, error } = environmentSchema.validate(raw, {
    abortEarly: false,
    allowUnknown: true,
  });

  if (error) {
    const keys = [...new Set(error.details.map(({ path }) => path.join(".")))];
    throw new EnvironmentValidationError(
      `Invalid or missing environment variables: ${keys.join(", ")}`,
    );
  }

  const database = new URL(value.DATABASE_URL);
  if (!database.hostname || database.pathname.length <= 1) {
    throw new EnvironmentValidationError("DATABASE_URL must include a host and database name");
  }

  for (const origin of value.CORS_ORIGINS.split(",").map((entry) => entry.trim())) {
    const url = URL.canParse(origin) ? new URL(origin) : undefined;
    if (!url || !["http:", "https:"].includes(url.protocol) || url.origin !== origin) {
      throw new EnvironmentValidationError("CORS_ORIGINS must contain exact HTTP or HTTPS origins");
    }
  }

  for (const key of ["REDIS_URL", "QUEUE_REDIS_URL"] as const) {
    if (!value[key]) continue;
    const redis = new URL(value[key]);
    if (!redis.hostname || !/^\/(?:\d+)?$/.test(redis.pathname || "/")) {
      throw new EnvironmentValidationError(`${key} must include a host and may specify a numeric database index`);
    }
  }

  const vnpay = [value.VNPAY_TMN_CODE, value.VNPAY_HASH_SECRET, value.VNPAY_RETURN_URL];
  if (vnpay.some(Boolean) && !vnpay.every(Boolean)) {
    throw new EnvironmentValidationError("Set VNPAY_TMN_CODE, VNPAY_HASH_SECRET and VNPAY_RETURN_URL together");
  }

  return value;
}

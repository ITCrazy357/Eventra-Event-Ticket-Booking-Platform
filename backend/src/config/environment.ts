import Joi from "joi";

export interface Environment {
  HOST: string;
  PORT: number;
  DATABASE_URL: string;
  REDIS_URL: string;
  AUTH_JWT_SECRET: string;
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_FROM: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
}

const environmentSchema = Joi.object<Environment>({
  HOST: Joi.string().hostname().default("127.0.0.1"),
  PORT: Joi.number().integer().port().min(1).default(3000),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ["postgresql", "postgres"] })
    .required(),
  REDIS_URL: Joi.string()
    .uri({ scheme: ["redis", "rediss"] })
    .required(),
  AUTH_JWT_SECRET: Joi.string().min(32).max(256).required(),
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
});

export function validateEnvironment(raw: Record<string, unknown>): Environment {
  const { value, error } = environmentSchema.validate(raw, {
    abortEarly: false,
    allowUnknown: true,
  });

  if (error) {
    const keys = [...new Set(error.details.map(({ path }) => path.join(".")))];
    throw new Error(
      `Invalid or missing environment variables: ${keys.join(", ")}`,
    );
  }

  const database = new URL(value.DATABASE_URL);
  if (!database.hostname || database.pathname.length <= 1) {
    throw new Error("DATABASE_URL must include a host and database name");
  }

  const redis = new URL(value.REDIS_URL);
  if (!redis.hostname || !/^\/(?:\d+)?$/.test(redis.pathname || "/")) {
    throw new Error(
      "REDIS_URL must include a host and may specify a numeric database index",
    );
  }

  return value;
}

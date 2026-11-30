import Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3100),
  DATABASE_URL: Joi.string()
    .pattern(/^postgres(ql)?:\/\//)
    .required()
    .messages({
      'string.pattern.base': 'DATABASE_URL must be a PostgreSQL connection string',
      'any.required': 'DATABASE_URL is required',
    }),
  CORS_ORIGINS: Joi.string().default(
    'http://localhost:4200,http://127.0.0.1:4200,http://localhost:4300,http://127.0.0.1:4300',
  ),
  /** Public web origin used to build proposal acceptance links. */
  PUBLIC_SITE_URL: Joi.string().uri().default('http://localhost:4300'),
  JWT_ACCESS_SECRET: Joi.string().min(32).required().messages({
    'string.min': 'JWT_ACCESS_SECRET must be at least 32 characters',
    'any.required': 'JWT_ACCESS_SECRET is required',
  }),
  JWT_ACCESS_TTL_SECONDS: Joi.number().integer().min(60).max(3_600).default(900),
  REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).max(365).default(30),
  AUTH_COOKIE_SECURE: Joi.boolean().optional(),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),
});

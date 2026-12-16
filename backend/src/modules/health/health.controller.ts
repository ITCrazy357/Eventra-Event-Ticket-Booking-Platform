import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { DependencyHealthService } from "./dependency-health.service";

const dependencyStatus = { type: "string", enum: ["up", "down"] };
const checksSchema = {
  type: "object",
  required: ["postgres", "redis"],
  properties: {
    postgres: dependencyStatus,
    redis: dependencyStatus,
  },
};

@ApiTags("Health")
@Controller("health")
export class HealthController {
  constructor(private readonly dependencies: DependencyHealthService) {}

  @Get("live")
  @ApiOkResponse({
    schema: { example: { data: { status: "ok" } } },
  })
  live() {
    return { status: "ok" };
  }

  @Get("ready")
  @ApiOkResponse({
    schema: {
      example: {
        data: { status: "ok", checks: { postgres: "up", redis: "up" } },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    schema: {
      type: "object",
      required: ["error"],
      properties: {
        error: {
          type: "object",
          required: ["statusCode", "message", "path", "checks"],
          properties: {
            statusCode: { type: "integer", example: 503 },
            message: { type: "string", example: "Dependencies unavailable" },
            path: { type: "string", example: "/api/v1/health/ready" },
            checks: checksSchema,
          },
        },
      },
    },
  })
  async ready() {
    const checks = await this.dependencies.check();

    if (checks.postgres === "down" || checks.redis === "down") {
      throw new ServiceUnavailableException({
        message: "Dependencies unavailable",
        checks,
      });
    }

    return { status: "ok", checks };
  }
}

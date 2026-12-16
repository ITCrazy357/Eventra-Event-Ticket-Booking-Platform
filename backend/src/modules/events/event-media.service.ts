import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Environment } from "../../config/environment";

export const BANNER_MAX_BYTES = 2 * 1024 * 1024;

const CONTENT_TYPES = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
} as const;

function imageExtension(buffer: Buffer): keyof typeof CONTENT_TYPES {
  if (buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "png";
  if (buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "jpeg";
  if (
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  )
    return "webp";
  throw new BadRequestException("Banner must be a PNG, JPEG or WebP image");
}

@Injectable()
export class EventMediaService implements OnModuleDestroy {
  private readonly logger = new Logger(EventMediaService.name);
  private readonly bucket?: string;
  private readonly client?: S3Client;

  constructor(config: ConfigService<Environment, true>) {
    this.bucket = config.get("S3_BUCKET", { infer: true });
    if (!this.bucket) return;

    const endpoint = config.get("S3_ENDPOINT", { infer: true });
    const accessKeyId = config.get("S3_ACCESS_KEY_ID", { infer: true });
    const secretAccessKey = config.get("S3_SECRET_ACCESS_KEY", { infer: true });
    this.client = new S3Client({
      region: config.get("S3_REGION", { infer: true }) ?? "us-east-1",
      endpoint,
      forcePathStyle: Boolean(endpoint),
      credentials:
        accessKeyId && secretAccessKey
          ? { accessKeyId, secretAccessKey }
          : undefined,
      maxAttempts: 2,
    });
  }

  onModuleDestroy(): void {
    this.client?.destroy();
  }

  async upload(eventId: string, file?: Express.Multer.File): Promise<string> {
    if (!file?.buffer?.length || file.buffer.length > BANNER_MAX_BYTES) {
      throw new BadRequestException("Provide a banner image of at most 2 MiB");
    }
    const extension = imageExtension(file.buffer);
    const key = `events/${eventId}/${randomUUID()}.${extension}`;
    const { client, bucket } = this.storage();
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: file.buffer,
          ContentType: CONTENT_TYPES[extension],
        }),
        { abortSignal: AbortSignal.timeout(5_000) },
      );
      return key;
    } catch {
      await this.remove(key);
      throw new ServiceUnavailableException("Banner upload failed");
    }
  }

  async read(key: string): Promise<StreamableFile> {
    const extension = key.split(".").at(-1) as keyof typeof CONTENT_TYPES;
    if (!Object.hasOwn(CONTENT_TYPES, extension))
      throw new NotFoundException("Event banner not found");
    const { client, bucket } = this.storage();
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
        {
          abortSignal: AbortSignal.timeout(5_000),
        },
      );
      if ((object.ContentLength ?? 0) > BANNER_MAX_BYTES) {
        if (object.Body instanceof Readable) object.Body.destroy();
        throw new Error("Stored banner is oversized");
      }
      const bytes = await object.Body?.transformToByteArray();
      if (!bytes?.length || bytes.length > BANNER_MAX_BYTES)
        throw new Error("Invalid stored banner");
      return new StreamableFile(Buffer.from(bytes), {
        type: CONTENT_TYPES[extension],
      });
    } catch (error) {
      const missing = error instanceof Error && error.name === "NoSuchKey";
      if (missing) throw new NotFoundException("Event banner not found");
      throw new ServiceUnavailableException("Banner storage is unavailable");
    }
  }

  async remove(key: string | null): Promise<void> {
    if (!key) return;
    try {
      const { client, bucket } = this.storage();
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(5_000),
      });
    } catch {
      this.logger.warn("Could not remove an obsolete event banner");
    }
  }

  private storage() {
    if (!this.client || !this.bucket)
      throw new ServiceUnavailableException("Banner storage is not configured");
    return { client: this.client, bucket: this.bucket };
  }
}

import { AppKV } from "@/storage/app-kv";

export class AppFiles {
  constructor(private readonly bucket?: R2Bucket, private readonly kv?: KVNamespace) {}

  async writeJson(path: string, value: unknown) {
    const body = JSON.stringify(value, null, 2);
    if (this.bucket) {
      await this.bucket.put(path, body, {
        httpMetadata: { contentType: "application/json" }
      });
      return;
    }

    await new AppKV(this.kv).set(`file:${path}`, value);
  }

  async readJson<T>(path: string): Promise<T | null> {
    if (this.bucket) {
      const object = await this.bucket.get(path);
      if (!object) return null;
      return object.json<T>();
    }

    return new AppKV(this.kv).get<T>(`file:${path}`);
  }
}

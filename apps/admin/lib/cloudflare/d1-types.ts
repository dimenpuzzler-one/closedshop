export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<Row>(): Promise<Row | null>;
  all<Row>(): Promise<{ results: Row[] }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export interface RateLimiter {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export interface ProductImageObject {
  size: number;
  httpMetadata?: { contentType?: string };
}

export interface ProductImagesBucket {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  head(key: string): Promise<ProductImageObject | null>;
  delete(keys: string | string[]): Promise<void>;
}

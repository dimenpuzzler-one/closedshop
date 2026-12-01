export interface D1Result<Row> {
  results: Row[];
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<Row>(): Promise<D1Result<Row>>;
  first<Row>(): Promise<Row | null>;
  run(): Promise<D1RunResult>;
}

export interface D1RunResult {
  success: boolean;
  meta?: { changes?: number };
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1RunResult[]>;
}

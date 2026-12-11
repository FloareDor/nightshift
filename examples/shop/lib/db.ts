/**
 * Orders live in Postgres behind an HTTP SQL endpoint (the way Neon's serverless driver talks).
 * DATABASE_URL is the endpoint; errors carry the Postgres error code.
 */
import { requestJson } from "./http";

export class DatabaseError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "DatabaseError";
  }
}

export async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new DatabaseError("DATABASE_URL is not set");
  const { status, body } = await requestJson<{ rows?: T[]; code?: string; message?: string }>(`${url.replace(/\/$/, "")}/sql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: sql, params }),
  });
  if (status !== 200 || !body.rows) throw new DatabaseError(body.message ?? `database error ${status}`, body.code);
  return body.rows;
}

export interface Order {
  id: string;
  email: string;
  total: number;
  items: { id: string; qty: number }[];
  created_at: string;
}

export async function insertOrder(o: Omit<Order, "id" | "created_at">): Promise<Order> {
  const [row] = await query<Order>("insert into orders (email, total, items) values ($1, $2, $3) returning *", [o.email, o.total, JSON.stringify(o.items)]);
  return row;
}

export async function getOrder(id: string): Promise<Order | undefined> {
  const rows = await query<Order>("select * from orders where id = $1", [id]);
  return rows[0];
}

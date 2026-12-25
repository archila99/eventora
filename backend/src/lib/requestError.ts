/** An expected refusal. Its message, and the `extra` fields of the reply, are always safe to show to the user. */
export class RequestError extends Error {
  constructor(public status: number, message: string, public retryAfterSeconds?: number, public extra?: Record<string, unknown>) { super(message); }
}

/** An expected refusal. Its message is always safe to show to the user. */
export class RequestError extends Error {
  constructor(public status: number, message: string, public retryAfterSeconds?: number) { super(message); }
}

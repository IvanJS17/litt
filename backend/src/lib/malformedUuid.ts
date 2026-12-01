// Postgres refuses a value that is not a uuid before it looks for a row
// (SQLSTATE 22P02). Such an id names nothing: callers answer it as they answer
// an id that is not there, never as a failure.

export function isMalformedUuidError(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        (error as { code?: unknown }).code === "22P02"
    );
}

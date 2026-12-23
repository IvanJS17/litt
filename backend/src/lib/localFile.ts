/** A file kept on this server's disk instead of in memory: what a writer needs to store it. */
export type LocalFile = {
  path: string;
  size: number;
  /** Hex SHA-256 of the bytes, computed while they were written. */
  sha256: string;
  /** Removes the file. */
  discard(): Promise<void>;
};

import { NotImplementedError } from "./errors.js";

export interface PutArtifactInput {
  key: string;
  body: Uint8Array;
  contentType: string;
}

export interface StoredArtifact {
  uri: string;
  sha256: string;
}

/**
 * Evidence blobs and workspace archives.
 * Self-hosted this is disk or S3/MinIO. Cloudflare this is R2.
 * PR embeds use `signedUrl`.
 */
export interface ArtifactStore {
  readonly id: string;
  put(input: PutArtifactInput): Promise<StoredArtifact>;
  signedUrl(uri: string, ttlSeconds: number): Promise<string>;
  get(uri: string): Promise<Uint8Array>;
}

export abstract class UnimplementedArtifactStore implements ArtifactStore {
  abstract readonly id: string;

  async put(_input: PutArtifactInput): Promise<StoredArtifact> {
    throw new NotImplementedError(`${this.id}.put`);
  }

  async signedUrl(_uri: string, _ttlSeconds: number): Promise<string> {
    throw new NotImplementedError(`${this.id}.signedUrl`);
  }

  async get(_uri: string): Promise<Uint8Array> {
    throw new NotImplementedError(`${this.id}.get`);
  }
}

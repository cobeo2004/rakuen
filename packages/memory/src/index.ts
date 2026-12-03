import { NotImplementedError } from "@rakuen/core";

export {
  type ClassifiedDraft,
  classifyNote,
  type MemoryAudit,
  type MemoryNote,
  MemoryService,
  type NoteDraft,
  type NoteSource,
  type NoteStatus,
  type NoteTrigger,
} from "./review.js";

export type MemoryKind = "note" | "decision" | "fact" | "recap";

export interface MemoryRecord {
  id: string;
  projectId: string;
  kind: MemoryKind;
  body: string;
  createdBy: string;
}

/** Behind the `memory.*` yard-mcp tools. Postgres full-text search plus pgvector. */
export interface MemoryPort {
  suggestNote(input: { projectId: string; body: string; taskId: string }): Promise<MemoryRecord>;
  readNotes(projectId: string): Promise<MemoryRecord[]>;
  logDecision(input: { projectId: string; body: string; taskId: string }): Promise<MemoryRecord>;
  search(input: { projectId: string; query: string }): Promise<MemoryRecord[]>;
}

export class UnimplementedMemory implements MemoryPort {
  async suggestNote(_input: {
    projectId: string;
    body: string;
    taskId: string;
  }): Promise<MemoryRecord> {
    throw new NotImplementedError("memory.suggestNote");
  }

  async readNotes(_projectId: string): Promise<MemoryRecord[]> {
    throw new NotImplementedError("memory.readNotes");
  }

  async logDecision(_input: {
    projectId: string;
    body: string;
    taskId: string;
  }): Promise<MemoryRecord> {
    throw new NotImplementedError("memory.logDecision");
  }

  async search(_input: { projectId: string; query: string }): Promise<MemoryRecord[]> {
    throw new NotImplementedError("memory.search");
  }
}

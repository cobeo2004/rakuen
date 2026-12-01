import { NotImplementedError } from "@rakuen/core";

export interface CodeSymbol {
  name: string;
  path: string;
  kind: string;
}

/**
 * Behind the `cg.*` yard-mcp tools. The MVP wraps an existing code-graph MCP.
 * These names stay put when the backend changes.
 */
export interface CodeGraphPort {
  searchSymbol(input: { repoId: string; query: string }): Promise<CodeSymbol[]>;
  refs(input: { repoId: string; symbol: string }): Promise<CodeSymbol[]>;
  callers(input: { repoId: string; symbol: string }): Promise<CodeSymbol[]>;
  impact(input: { repoId: string; files: readonly string[] }): Promise<CodeSymbol[]>;
  repoMap(input: { repoId: string; budgetTokens: number }): Promise<string>;
  owners(input: { repoId: string; path: string }): Promise<string[]>;
}

export class UnimplementedCodeGraph implements CodeGraphPort {
  async searchSymbol(_input: { repoId: string; query: string }): Promise<CodeSymbol[]> {
    throw new NotImplementedError("cg.search_symbol");
  }

  async refs(_input: { repoId: string; symbol: string }): Promise<CodeSymbol[]> {
    throw new NotImplementedError("cg.refs");
  }

  async callers(_input: { repoId: string; symbol: string }): Promise<CodeSymbol[]> {
    throw new NotImplementedError("cg.callers");
  }

  async impact(_input: { repoId: string; files: readonly string[] }): Promise<CodeSymbol[]> {
    throw new NotImplementedError("cg.impact");
  }

  async repoMap(_input: { repoId: string; budgetTokens: number }): Promise<string> {
    throw new NotImplementedError("cg.repo_map");
  }

  async owners(_input: { repoId: string; path: string }): Promise<string[]> {
    throw new NotImplementedError("cg.owners");
  }
}

import { UnimplementedStore } from "@rakuen/core";

/** Later option only. D1 is SQLite and would be a second dialect, so it must not become the schema we depend on. */
export class D1Store extends UnimplementedStore {
  readonly id = "d1";
}

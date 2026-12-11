import { Link } from "../router/Router";
import { DEFAULT_ORG } from "../router/routes";
import { AppShell } from "../shell/AppShell";
import { Card, EmptyState } from "../ui/primitives";

/** Unknown paths, and pages a role may not see (never a "forbidden" that reveals the page). */
export function NotFoundScreen({ path }: { path: string }) {
  return (
    <AppShell
      org={DEFAULT_ORG}
      crumbs={[{ label: "Acme Labs", to: `/o/${DEFAULT_ORG}` }, { label: "Not found" }]}
    >
      <h1 className="sr-only">Page not found</h1>
      <Card className="mx-auto mt-10 max-w-xl">
        <EmptyState
          title="Page not found"
          body={`Nothing lives at ${path}. It may have moved, or you may not have access to it.`}
          action={
            <Link to={`/o/${DEFAULT_ORG}`} className="btn primary">
              Back to overview
            </Link>
          }
        />
      </Card>
    </AppShell>
  );
}

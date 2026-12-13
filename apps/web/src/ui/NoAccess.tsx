import { Link } from "../router/Router";
import { Icon } from "../workspace/icons";

/**
 * What a member or viewer sees when a list is scoped to a project they aren't
 * granted (B-53), in place of an empty list that would read as "nothing here
 * yet". It names the project, says who can add them, and links to the org's
 * whole list, which shows what they can see.
 */
export function NoAccessState({
  project,
  what,
  allHref,
}: {
  project: string;
  /** The list, as the link names it: "task trees" or "evidence". */
  what: string;
  allHref: string;
}) {
  return (
    <div className="lst-empty" role="status">
      <span className="tile">
        <Icon name="lock" />
      </span>
      <h2 className="text-h2 text-fg-primary">You don't have access to {project}</h2>
      <p>
        You can only see the projects you've been added to. An owner or admin of this org can add
        you to {project}.
      </p>
      <Link to={allHref} className="btn">
        See all {what} you can see
      </Link>
    </div>
  );
}

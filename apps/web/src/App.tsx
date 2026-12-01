import { useQuery } from "@tanstack/react-query";

export function App() {
  const yard = useQuery({
    queryKey: ["placeholder", "yard"],
    queryFn: async () => ({ name: "Rakuen" }),
  });

  return (
    <main className="min-h-dvh bg-bg-canvas px-content-pad py-12 text-fg-primary">
      <div className="mx-auto flex max-w-lg flex-col gap-6">
        <header className="flex flex-col gap-4">
          <img
            className="brand-lockup brand-icon brand-wm brand-on-dark"
            src="/brand/rakuen-lockup-dark.svg"
            alt="楽園 rakuen"
          />
          <img
            className="brand-lockup brand-icon brand-wm brand-on-light"
            src="/brand/rakuen-lockup-light.svg"
            alt=""
          />
          <h1 className="text-h1">{yard.data?.name ?? "Rakuen"}</h1>
          <p className="text-body text-fg-secondary">
            Captain to worker yard.{" "}
            <span className="text-accent-text">Dashboard screens are not built yet.</span>
          </p>
        </header>
        <p className="w-fit rounded-md bg-accent px-3 py-1-5 text-body-sm text-accent-fg shadow-sm">
          {yard.isSuccess ? "Theme tokens are loaded." : "Loading"}
        </p>
      </div>
    </main>
  );
}

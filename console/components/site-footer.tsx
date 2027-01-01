import { REPO, source } from "@/lib/site";

export function SiteFooter() {
  const link = "hover:text-foreground hover:underline underline-offset-4";
  return (
    <footer className="mt-24 border-t">
      <div className="container-page flex flex-wrap items-baseline gap-x-8 gap-y-3 py-8 text-sm text-muted-foreground">
        <p className="mr-auto max-w-xl">
          ContextFence 0.1, a tested reference implementation that has not run in production. Every clinic and store here is fictional.
        </p>
        <a className={link} href={REPO}>Source code</a>
        <a className={link} href={source("SECURITY.md")}>Security</a>
        <a className={link} href={source("LICENSE")}>MIT license</a>
      </div>
    </footer>
  );
}

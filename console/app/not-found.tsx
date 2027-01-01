import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="container-page py-24">
      <h1 className="text-3xl">This page does not exist</h1>
      <p className="mt-3 text-muted-foreground">The address may be mistyped. <Link className="link" href="/">Go to the start page</Link>.</p>
    </main>
  );
}

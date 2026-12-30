import { getDb } from "../src/lib/db";

/**
 * Labelled questions over the Next.js App Router documentation (299 files, shipped
 * with the `next` package). `docs` lists every file accepted as a correct source,
 * by path ending. Questions avoid copying the wording of the file when possible.
 */
export interface Golden {
  q: string;
  kind: "paraphrase" | "identifier" | "french" | "unanswerable" | "tool";
  docs?: string[];
  expect?: () => number;
}

const count = (sql: string, ...args: string[]) => (getDb().prepare(sql).get(...args) as { n: number }).n;
const passagesWith = (text: string) => count("SELECT count(*) AS n FROM chunks WHERE instr(lower(text), lower(?)) > 0", text);

const p = (q: string, ...docs: string[]): Golden => ({ q, kind: "paraphrase", docs });
const id = (q: string, ...docs: string[]): Golden => ({ q, kind: "identifier", docs });
const fr = (q: string, ...docs: string[]): Golden => ({ q, kind: "french", docs });
const no = (q: string): Golden => ({ q, kind: "unanswerable" });
const tool = (q: string, expect: () => number): Golden => ({ q, kind: "tool", expect });

export const golden: Golden[] = [
  // Paraphrases: little word overlap with the target file
  p("How can I run some logging code once the response has already been sent to the visitor?", "functions/after.md"),
  p("I want several separately deployed apps to live under one domain, each handling its own paths", "multi-zones.md"),
  p("How do content editors see unpublished articles on the live site?", "02-guides/draft-mode.md", "functions/draft-mode.md"),
  p("My form input should be cleared every time the user moves to another page, unlike with a layout", "file-conventions/template.md"),
  p("My build runs out of RAM, what can I do?", "memory-usage.md"),
  p("How can I produce a smaller Docker image containing only the files needed to run?", "next-config-js/output.md", "self-hosting.md", "deploying.md"),
  p("Open a photo in a modal while keeping the feed visible behind it", "intercepting-routes.md", "parallel-routes.md"),
  p("Organize folders without affecting the URL", "route-groups.md", "project-structure.md"),
  p("Serve the site from a sub-folder of a domain instead of its root", "basePath.md"),
  p("Show a skeleton placeholder while the data of a page is being fetched", "file-conventions/loading.md", "streaming.md", "fetching-data.md"),
  p("How do I make my site installable on a phone and send push notifications?", "progressive-web-apps.md"),
  p("What is the recommended way to keep secrets from leaking to the browser bundle?", "data-security.md", "environment-variables.md", "server-and-client-components.md", "server-and-client-boundary.md"),
  p("Support several languages with the locale in the URL", "internationalization.md"),
  p("Which hook tells me the current path in the address bar?", "use-pathname.md"),
  p("Tell search engines which pages they may crawl", "01-metadata/robots.md"),
  p("Stop inline scripts that were not authorised by the server from running", "content-security-policy.md"),
  p("How do I see which dependencies make my JavaScript files heavy?", "package-bundling.md", "lazy-loading.md"),
  p("Convert an existing Vite project", "from-vite.md"),
  p("Collect performance measurements such as LCP from real visitors", "use-report-web-vitals.md", "analytics.md"),
  p("Send distributed traces to an observability backend", "open-telemetry.md"),
  p("Wait for an actual visitor request before generating a random number", "functions/connection.md"),
  p("Change the URL permanently with a 308 from server code", "permanentRedirect.md", "redirecting.md"),

  // Identifiers: exact names matter
  id("What does serverExternalPackages do?", "serverExternalPackages.md"),
  id("What is the purpose of allowedDevOrigins?", "allowedDevOrigins.md"),
  id("Explain generateStaticParams", "generate-static-params.md"),
  id("What does unstable_rethrow do?", "unstable_rethrow.md"),
  id("difference between updateTag and revalidateTag", "updateTag.md", "revalidateTag.md", "09-revalidating.md", "how-revalidation-works.md", "version-16.md"),
  id("How do I set poweredByHeader to false?", "poweredByHeader.md"),
  id("When should I use useLinkStatus?", "use-link-status.md"),
  id("optimizePackageImports default libraries", "optimizePackageImports.md"),
  id("What does staleTimes configure?", "staleTimes.md"),
  id("How does cacheMaxMemorySize work?", "cacheMaxMemorySize.md"),

  // French questions on English documents
  fr("Comment limiter la taille des fichiers envoyés à une Server Action ?", "next-config-js/serverActions.md"),
  fr("Comment afficher une page d'erreur personnalisée quand une ressource n'existe pas ?", "not-found.md", "error-handling.md"),
  fr("Comment charger une police Google sans requête externe ?", "fonts.md", "components/font.md"),
  fr("Comment tester mes composants avec Vitest ?", "testing/vitest.md"),
  fr("Comment définir un cookie côté serveur ?", "functions/cookies.md"),
  fr("Comment optimiser le chargement des images distantes ?", "components/image.md", "12-images.md", "next-config-js/images.md"),
  fr("Comment protéger une page réservée aux utilisateurs connectés ?", "authentication.md", "unauthorized.md", "forbidden.md", "authInterrupts.md", "authentication-with-cache-components.md"),
  fr("Comment générer un sitemap ?", "01-metadata/sitemap.md", "generate-sitemaps.md"),

  // Nothing in the corpus answers these. The last four are deliberately close to the topic.
  no("What is the capital of Mongolia?"),
  no("How many days of paid leave do employees get per year?"),
  no("What are the symptoms of iron deficiency?"),
  no("Who won the 2018 football World Cup?"),
  no("Quelle est la recette du couscous tunisien ?"),
  no("How do I change the oil in a Peugeot 208?"),
  no("What is the monthly price of the Vercel Pro plan?"),
  no("How do I declare a Pinia store in Nuxt?"),
  no("How do I write a Kotlin coroutine in Jetpack Compose?"),
  no("How much did Vercel raise in its Series E?"),

  // Only a tool gives the right value; counts are computed from the index itself
  tool("How many documents are in the knowledge base?", () => count("SELECT count(*) AS n FROM documents")),
  tool("How many passages mention cacheLife?", () => passagesWith("cacheLife")),
  tool("How many documents have turbopack in their name?", () => count("SELECT count(*) AS n FROM documents WHERE name LIKE '%turbopack%'")),
  tool("What is 17.5% of 2340?", () => 409.5),
  tool("What is (1200 * 12) / 100?", () => 144),
  tool("How many passages contain the exact text unstable_rethrow?", () => passagesWith("unstable_rethrow")),
];

export const matches = (docName: string, accepted: string[]) => accepted.some((d) => docName.endsWith(d));

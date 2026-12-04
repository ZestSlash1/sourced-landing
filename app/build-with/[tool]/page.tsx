import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { listPublishedIdeas } from "@/lib/idea-drops/repository";
import { absoluteUrl, truncate } from "@/lib/seo";
import {
  BUILD_WITH_TOOL_SLUGS,
  BUILD_WITH_TOOLS,
  filterIdeasForBuildTool,
  getBuildWithTool,
} from "@/lib/seo/build-with";
import type { IdeaDrop } from "@/types/idea-drop";
import Breadcrumbs from "../../breadcrumbs";

export const revalidate = 3600;

export function generateStaticParams() {
  return BUILD_WITH_TOOL_SLUGS.map((tool) => ({ tool }));
}

export async function generateMetadata({
  params,
}: {
  params: { tool: string };
}): Promise<Metadata> {
  const config = getBuildWithTool(params.tool);
  if (!config) {
    return { title: "Tool not found", robots: { index: false, follow: false } };
  }

  const url = absoluteUrl(`/build-with/${config.slug}`);
  return {
    title: config.headline,
    description: config.description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      title: `${config.headline} | Sourced`,
      description: config.description,
      url,
    },
    twitter: {
      card: "summary_large_image",
      title: `${config.headline} | Sourced`,
      description: config.description,
    },
  };
}

async function safeListPublishedIdeas(): Promise<IdeaDrop[]> {
  try {
    return await listPublishedIdeas();
  } catch {
    return [];
  }
}

export default async function BuildWithToolPage({
  params,
}: {
  params: { tool: string };
}) {
  const config = getBuildWithTool(params.tool);
  if (!config) notFound();

  const allIdeas = await safeListPublishedIdeas();
  const ideas = filterIdeasForBuildTool(allIdeas, config);
  const topIdeas = ideas.slice(0, 24);

  return (
    <main style={{ background: "#08090E", color: "#F4F4F6", minHeight: "100vh" }}>
      <BuildWithJsonLd config={config} ideas={topIdeas} />

      <div className="wrap" style={{ paddingTop: 48, paddingBottom: 24 }}>
        <Breadcrumbs
          items={[
            { name: "Feed", path: "/feed" },
            { name: `Build with ${config.name}`, path: `/build-with/${config.slug}` },
          ]}
        />

        {/* Tool Switcher */}
        <nav
          aria-label="AI coding tools"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 22,
          }}
        >
          {BUILD_WITH_TOOL_SLUGS.map((slug) => {
            const item = BUILD_WITH_TOOLS[slug];
            const active = slug === config.slug;
            return (
              <Link
                key={slug}
                href={`/build-with/${slug}`}
                className="mono"
                style={{
                  fontSize: 12,
                  padding: "6px 12px",
                  borderRadius: 999,
                  textDecoration: "none",
                  border: active
                    ? "1px solid rgba(124, 58, 237, 0.7)"
                    : "1px solid rgba(255, 255, 255, 0.1)",
                  background: active ? "rgba(124, 58, 237, 0.18)" : "#10121A",
                  color: active ? "#F4F4F6" : "#9496A6",
                  fontWeight: active ? 600 : 500,
                }}
              >
                {item.name}
              </Link>
            );
          })}
        </nav>

        <div
          className="mono"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 11.5,
            color: "#10B981",
            background: "rgba(16, 185, 129, 0.1)",
            border: "1px solid rgba(16, 185, 129, 0.28)",
            borderRadius: 999,
            padding: "4px 12px",
            marginBottom: 14,
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: "#10B981",
              display: "inline-block",
            }}
            aria-hidden="true"
          />
          {ideas.length} VALIDATED BUILD BRIEF{ideas.length === 1 ? "" : "S"} FOR {config.name.toUpperCase()}
        </div>

        <h1
          className="display"
          style={{
            fontSize: "clamp(28px, 4.2vw, 40px)",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            margin: "0 0 12px",
            lineHeight: 1.12,
          }}
        >
          {config.headline}
        </h1>
        <p style={{ color: "#9496A6", fontSize: 16, maxWidth: 680, margin: 0, lineHeight: 1.6 }}>
          {config.description}
        </p>

        {/* Tool-specific workflow block */}
        <section
          aria-labelledby="workflow-heading"
          style={{
            marginTop: 28,
            background: "#10121A",
            border: "1px solid rgba(255, 255, 255, 0.09)",
            borderRadius: 14,
            padding: "22px 24px",
            boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <h2
              id="workflow-heading"
              className="display"
              style={{ fontSize: 18, fontWeight: 600, margin: 0 }}
            >
              {config.workflowTitle}
            </h2>
            <span
              className="mono"
              style={{
                fontSize: 11,
                color: "#A78BFA",
                background: "rgba(124, 58, 237, 0.14)",
                border: "1px solid rgba(124, 58, 237, 0.32)",
                borderRadius: 6,
                padding: "3px 9px",
              }}
            >
              {config.name} Playbook
            </span>
          </div>
          <p style={{ color: "#9496A6", fontSize: 14, margin: "0 0 14px", lineHeight: 1.55 }}>
            {config.workflowSummary}
          </p>
          <ol
            style={{
              margin: "0 0 16px",
              paddingLeft: 20,
              color: "#E2E4EC",
              fontSize: 13.5,
              display: "grid",
              gap: 6,
            }}
          >
            {config.workflowSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <pre
            className="mono"
            style={{
              margin: 0,
              padding: "11px 14px",
              borderRadius: 8,
              background: "#08090E",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              color: "#10B981",
              fontSize: 12,
              overflowX: "auto",
            }}
          >
            <code>{config.cliSnippet}</code>
          </pre>
        </section>
      </div>

      {/* Drops Grid */}
      <section className="section" style={{ paddingTop: 28 }}>
        <div className="wrap">
          {topIdeas.length === 0 ? (
            <div className="empty-state">
              No published drops indexed yet. <Link href="/feed">Browse the live feed →</Link>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
                gap: 16,
              }}
            >
              {topIdeas.map((idea) => {
                const isFree = idea.tier === "free";
                const rawPrompt = idea.agentPrompts?.[config.promptKey] ?? "";
                const promptPreview = isFree && rawPrompt ? truncate(rawPrompt.replace(/\s+/g, " ").trim(), 130) : null;

                return (
                  <article
                    key={idea.id}
                    className="feed-card"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      background: "#10121A",
                      border: "1px solid rgba(255, 255, 255, 0.09)",
                      borderRadius: 14,
                      overflow: "hidden",
                    }}
                  >
                    <div>
                      <div
                        className="feed-card-cover"
                        style={{
                          background: "linear-gradient(135deg, #7C3AED 0%, #5B4FF7 100%)",
                        }}
                      >
                        <span className="tag">{idea.category}</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          {idea.difficulty?.soloWeekendProject ? (
                            <span
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                color: "#ECFDF5",
                                background: "rgba(16, 185, 129, 0.25)",
                                padding: "2px 8px",
                                borderRadius: 999,
                              }}
                            >
                              Weekend MVP
                            </span>
                          ) : null}
                          <span className="score">{idea.demandScore}% demand</span>
                        </div>
                      </div>

                      <div className="feed-card-body">
                        <h2 className="display" style={{ fontSize: 17, margin: "0 0 8px" }}>
                          <Link href={`/feed/${idea.slug}`} style={{ textDecoration: "none" }}>
                            {idea.title}
                          </Link>
                        </h2>
                        <p style={{ color: "#9496A6", fontSize: 13.5, lineHeight: 1.55, margin: 0 }}>
                          {truncate(idea.problem?.summary ?? "", 170)}
                        </p>

                        {promptPreview ? (
                          <div
                            className="mono"
                            style={{
                              marginTop: 12,
                              padding: "9px 11px",
                              borderRadius: 8,
                              background: "#08090E",
                              border: "1px solid rgba(255, 255, 255, 0.07)",
                              fontSize: 11.5,
                              color: "#A78BFA",
                              lineHeight: 1.45,
                            }}
                          >
                            {config.name} prompt: &ldquo;{promptPreview}&rdquo;
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div
                      style={{
                        padding: "12px 18px",
                        borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <span className="mono" style={{ fontSize: 11, color: "#9496A6" }}>
                        {idea.evidence?.length ?? 0} evidence signals ·{" "}
                        <span style={{ color: isFree ? "#10B981" : "#A78BFA", textTransform: "uppercase" }}>
                          {idea.tier}
                        </span>
                      </span>
                      <Link
                        href={`/feed/${idea.slug}`}
                        className="mono"
                        style={{
                          fontSize: 12,
                          color: "#A78BFA",
                          fontWeight: 600,
                          textDecoration: "none",
                        }}
                      >
                        Open brief →
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <p className="transparency-note" style={{ marginTop: 26 }}>
            <Link href="/feed">View all validated drops in the feed →</Link>
          </p>
        </div>
      </section>
    </main>
  );
}

function BuildWithJsonLd({
  config,
  ideas,
}: {
  config: (typeof BUILD_WITH_TOOLS)[keyof typeof BUILD_WITH_TOOLS];
  ideas: IdeaDrop[];
}) {
  const url = absoluteUrl(`/build-with/${config.slug}`);
  const json = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: config.headline,
    description: config.description,
    url,
    isPartOf: { "@type": "WebSite", name: "Sourced", url: absoluteUrl("/") },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: ideas.length,
      itemListElement: ideas.map((idea, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: idea.title,
        url: absoluteUrl(`/feed/${idea.slug}`),
      })),
    },
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(json) }}
    />
  );
}

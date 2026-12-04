import { getIndexNowKey } from "@/lib/seo/indexnow";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(getIndexNowKey(), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

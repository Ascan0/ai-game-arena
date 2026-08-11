import { authorizeMetricsRequest, renderPrometheusMetrics } from "@/server/operations/metrics";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!process.env.OPS_METRICS_TOKEN) return new NextResponse(null, { status: 404 });
  if (!authorizeMetricsRequest(request)) {
    return NextResponse.json({ error: "运维凭据无效" }, {
      status: 401,
      headers: { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" },
    });
  }
  return new NextResponse(await renderPrometheusMetrics(), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    },
  });
}

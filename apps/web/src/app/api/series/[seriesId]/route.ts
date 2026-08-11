import { mutationSession, optionalAuth } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { seriesIdSchema, seriesMutationSchema } from "@/server/series/schema";
import { deleteSeries, getSeries } from "@/server/series/service";
import { NextResponse } from "next/server";

export async function GET(request: Request, { params }: { params: Promise<{ seriesId: string }> }) {
  try {
    const { seriesId } = await params;
    const auth = await optionalAuth(request);
    return NextResponse.json(await getSeries(seriesIdSchema.parse(seriesId), auth?.userId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ seriesId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "series:delete", limit: 3, windowMs: 60_000 });
    const { seriesId } = await params;
    const input = seriesMutationSchema.parse(await readJsonBody(request, 2_048));
    await deleteSeries(seriesIdSchema.parse(seriesId), session.auth.userId, input.expectedRevision);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}

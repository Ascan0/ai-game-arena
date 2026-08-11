import { mutationSession, sessionJson } from "@/server/auth/http";
import { apiError, readJsonBody } from "@/server/http";
import { seriesIdSchema, seriesMutationSchema } from "@/server/series/schema";
import { advanceSeries } from "@/server/series/service";

export async function POST(request: Request, { params }: { params: Promise<{ seriesId: string }> }) {
  try {
    const session = await mutationSession(request, { scope: "series:advance", limit: 10, windowMs: 60_000 });
    const { seriesId } = await params;
    const input = seriesMutationSchema.parse(await readJsonBody(request, 2_048));
    return sessionJson(await advanceSeries(seriesIdSchema.parse(seriesId), session.auth.userId, input.expectedRevision), session, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}

import { SeriesConsole } from "@/components/series-console";

export default async function SeriesDetailPage({ params }: { params: Promise<{ seriesId: string }> }) {
  const { seriesId } = await params;
  return <SeriesConsole seriesId={seriesId} />;
}

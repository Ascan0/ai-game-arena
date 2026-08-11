import { SeriesCreateForm } from "@/components/series-create-form";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "创建公平系列赛 · AI 博弈场" };

export default function NewSeriesPage() {
  return <PageFrame className="archive-shell"><SiteHeader /><SeriesCreateForm /></PageFrame>;
}

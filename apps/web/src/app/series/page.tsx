import { SeriesHub } from "@/components/series-hub";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "系列赛与分版本评级" };

export default function SeriesPage() {
  return <PageFrame className="archive-shell"><SiteHeader /><SeriesHub /></PageFrame>;
}

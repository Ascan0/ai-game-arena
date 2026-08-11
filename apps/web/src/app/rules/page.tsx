import { CreativeRuleHall } from "@/components/creative-rule-hall";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata = { title: "创意玩法大厅" };

export default function CreativeRulesPage() {
  return <PageFrame className="archive-shell"><SiteHeader /><CreativeRuleHall /></PageFrame>;
}

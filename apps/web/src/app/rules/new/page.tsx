import { RuleStudio } from "@/components/rule-studio";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";
import { classicRulePackConfig, simulateRulePack, validateRulePack } from "@ai-arena/game-core";

export const metadata = { title: "规则工坊" };

export default async function RuleStudioPage({
  searchParams,
}: {
  searchParams: Promise<{ ruleId?: string; version?: string }>;
}) {
  const query = await searchParams;
  const initialConfig = classicRulePackConfig();
  const initialInspection = {
    validation: validateRulePack(initialConfig),
    simulation: simulateRulePack(initialConfig, 8),
  };
  const version = Number(query.version);
  return (
    <PageFrame className="rules-shell">
      <SiteHeader />
      <RuleStudio
        initialConfig={initialConfig}
        initialInspection={initialInspection}
        initialRuleId={query.ruleId}
        initialVersion={Number.isInteger(version) && version > 0 ? version : undefined}
      />
    </PageFrame>
  );
}

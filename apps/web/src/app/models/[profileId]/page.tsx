import type { Metadata } from "next";
import { ModelProfileClient } from "@/components/model-profile-client";
import { SiteHeader } from "@/components/site-header";
import { PageFrame } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "模型档案" };

export default async function ModelProfilePage({ params }: { params: Promise<{ profileId: string }> }) {
  const { profileId } = await params;
  return <PageFrame className="archive-shell"><SiteHeader /><ModelProfileClient profileId={profileId} /></PageFrame>;
}

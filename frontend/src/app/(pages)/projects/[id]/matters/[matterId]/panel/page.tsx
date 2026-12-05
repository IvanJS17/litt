"use client";

import { use } from "react";
import { MatterPanel } from "@/app/components/report/MatterPanel";

interface Props {
  params: Promise<{ id: string; matterId: string }>;
}

export default function MatterPanelPage({ params }: Props) {
  const { id, matterId } = use(params);
  return <MatterPanel key={`${id}:${matterId}`} projectId={id} matterId={matterId} />;
}

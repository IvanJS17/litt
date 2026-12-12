"use client";

import { use } from "react";
import { MatterClientLibrary } from "@/app/components/report/MatterClientLibrary";

interface Props {
  params: Promise<{ id: string; matterId: string }>;
}

export default function MatterClientLibraryPage({ params }: Props) {
  const { id, matterId } = use(params);
  return <MatterClientLibrary key={`${id}:${matterId}`} projectId={id} matterId={matterId} />;
}

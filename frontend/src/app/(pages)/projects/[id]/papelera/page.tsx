"use client";

import { use } from "react";
import { ProjectTrashView } from "@/app/components/projects/ProjectTrashView";

interface Props {
    params: Promise<{ id: string }>;
}

export default function ProjectTrashPage({ params }: Props) {
    const { id } = use(params);
    return <ProjectTrashView key={id} projectId={id} />;
}

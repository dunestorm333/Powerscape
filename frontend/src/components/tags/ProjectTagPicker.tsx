import type { ProjectDTO } from "@powerscape/shared";
import { useCreateProjectTag, useProjectTags, useSetProjectTags } from "../../queries/useProjectTags";
import { TagPickerBase } from "./TagPicker";

/**
 * A project's tags: add, remove and mark one primary (it sets the project's colour). Without
 * `canEdit` it only shows the chips, the primary one marked.
 */
export function ProjectTagPicker({ project, canEdit }: { project: Pick<ProjectDTO, "id" | "tagIds" | "primaryTagId">; canEdit: boolean }) {
  const { data: tags = [] } = useProjectTags();
  const create = useCreateProjectTag();
  const set = useSetProjectTags();
  return (
    <TagPickerBase
      label="Project tags"
      tags={tags}
      create={create}
      value={project.tagIds}
      primaryId={project.primaryTagId}
      readOnly={!canEdit}
      onChange={(tagIds) => set.mutate({ projectId: project.id, tagIds })}
      onMakePrimary={(tagId) => set.mutate({ projectId: project.id, tagIds: project.tagIds, primaryTagId: tagId })}
    />
  );
}

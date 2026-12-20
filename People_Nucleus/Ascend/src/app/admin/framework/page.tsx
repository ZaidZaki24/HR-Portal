import Link from "next/link";
import { Callout, PageHeader } from "@/components/ui";
import { SheetUpload } from "@/components/admin/SheetUpload";
import { getCompetencies, getResources } from "@/lib/store";

export const metadata = { title: "Content library" };

/**
 * The approved content catalogue. Every item is tagged to skills with a
 * level band (v2.0 A-54). The skill list itself is no longer edited here:
 * it belongs to the Skills Intelligence Layer and is run from the Skills
 * console (A-41).
 */
export default async function AdminContentPage() {
  const [competencies, resources] = await Promise.all([getCompetencies(), getResources()]);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Content" title="Content library" />
      <Callout tone="info">
        Each item is tagged to skills from the skills database and the level band it suits. Skills, roles and
        requirements are managed in the <Link href="/admin/skills" className="font-semibold underline">Skills console</Link>.
      </Callout>
      <SheetUpload kind="resources" competencies={competencies} resources={resources} />
    </div>
  );
}

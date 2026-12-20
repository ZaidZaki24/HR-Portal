import { notFound } from "next/navigation";

import { PageHeader } from "@/components/states";
import { getSession } from "@/lib/session";

import { SampleForm } from "./sample-form";

/**
 * Development only: the shared form pattern on a sample form, checked by the
 * backend's dev form check. Phase 2 forms are built the same way.
 */
export default async function FormCheckPage() {
  const session = await getSession();
  if (session.state !== "signed-in" || session.devPeople === null) {
    notFound();
  }

  return (
    <>
      <PageHeader
        title="Form check"
        description="The shared form pattern, with answers checked by the backend. Development only; nothing is saved."
      />
      <SampleForm />
    </>
  );
}

"use client";

/**
 * MS Teams Interview — the interview path for L3 to L7 roles.
 *
 * Senior roles are interviewed on Microsoft Teams: the Interview Agent books
 * the meeting, records it, pulls the transcript and scores it into a report
 * (the same evaluation engine as Moxiv, minus proctoring). This page is HR's
 * window onto those Teams interviews: book one, track its status, and open the
 * scored report once it's evaluated.
 */
import * as React from "react";
import { Video } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { TeamsPanel } from "@/components/shared/teams-panel";

export default function TeamsInterviewsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="MS Teams Interview"
        description="The interview for L3 to L7 roles. The Interview Agent books the Teams meeting, records it, and scores the transcript into a report."
        icon={<Video className="h-5 w-5" />}
      />
      <TeamsPanel />
    </div>
  );
}

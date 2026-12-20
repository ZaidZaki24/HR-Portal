"use client";

import { useActionState } from "react";

import { ActionForm, HiddenField, TextField } from "@/components/forms/form";
import { BOOK_LABELS, bookSchema, type BookValues } from "@/lib/check-ins";
import { initialFormState } from "@/lib/forms";

import { bookCheckIn, type BookState } from "../actions";

/** The time the manager picks (A-61); the backend checks who may book (R-02). */
export function BookForm({
  employeeRef,
  day,
  start = "",
  end = "",
}: {
  employeeRef: string;
  day: string;
  /** From a slot the Feedback Agent suggested (plan R2-2C); still editable. */
  start?: string;
  end?: string;
}) {
  const [state, action, pending] = useActionState(
    bookCheckIn,
    initialFormState({
      employee_ref: employeeRef,
      day,
      start,
      end,
    } satisfies BookValues) as BookState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={bookSchema}
      labels={BOOK_LABELS}
      submitLabel="Book the check-in"
      pendingLabel="Booking…"
      aria-label="Book a check-in"
      className="max-w-xl"
    >
      <HiddenField name="employee_ref" />
      <TextField name="day" type="date" required className="sm:max-w-48" />
      <TextField name="start" type="time" required className="sm:max-w-40" />
      <TextField name="end" type="time" required className="sm:max-w-40" />
    </ActionForm>
  );
}

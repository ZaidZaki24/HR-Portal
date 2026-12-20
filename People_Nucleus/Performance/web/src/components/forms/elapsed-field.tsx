"use client";

import { useEffect, useRef } from "react";

/**
 * Times the form for the 3-minute measure (plan 3A; section 5: "entering or
 * accepting a KPI takes less time than a coffee"). From the moment the page
 * shows the form to the moment it is sent, in whole seconds, added to what
 * the form sends as `elapsed_seconds`. The backend stores it with nobody's
 * name; the CPO sees monthly medians only (owner, 9 Oct 2026).
 *
 * It listens for the form's "formdata" event, which fires whenever the
 * form's answers are gathered, so it works with ActionForm and plain forms.
 */
export function ElapsedField() {
  const marker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = marker.current?.form;
    if (!form) return;
    const opened = performance.now();
    function onFormData(event: FormDataEvent) {
      const seconds = Math.max(
        1,
        Math.round((performance.now() - opened) / 1000),
      );
      event.formData.set("elapsed_seconds", String(seconds));
    }
    form.addEventListener("formdata", onFormData);
    return () => form.removeEventListener("formdata", onFormData);
  }, []);
  // No name: only a way to find the form it sits in.
  return <input ref={marker} type="hidden" aria-hidden />;
}

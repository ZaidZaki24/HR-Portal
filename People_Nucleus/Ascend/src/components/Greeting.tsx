"use client";

import { useEffect, useState } from "react";

/**
 * Greeting follows the learner's local clock, not the server's. The server
 * renders a neutral greeting and the client corrects it on mount, so there is
 * no flash of the wrong time of day for anyone outside the server's timezone.
 */
export function Greeting({ name }: { name: string }) {
  const [salutation, setSalutation] = useState("Hello");

  useEffect(() => {
    const hour = new Date().getHours();
    setSalutation(hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  }, []);

  return (
    <h1 className="text-display leading-[1.12] sm:text-display" suppressHydrationWarning>
      {salutation}, {name}
    </h1>
  );
}

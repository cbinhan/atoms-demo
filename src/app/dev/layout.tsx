import { notFound } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Everything under /dev is a development aid and must not exist in production
 * (SPEC §10). NODE_ENV is known at build time, so the 404 is prerendered.
 */
export default function DevLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === "production") notFound();
  return children;
}

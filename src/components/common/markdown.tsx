import type { ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";

import { cn } from "@/lib/utils";

/**
 * Renders agent text. No raw-HTML plugin is used, so HTML in the text is
 * shown as text and never becomes markup (SPEC §10).
 */

const components: Components = {
  // Links from model output always open elsewhere and get no opener access.
  a: ({ node: _node, ...props }) => {
    void _node;
    return <a {...props} target="_blank" rel="noopener noreferrer nofollow" />;
  },
};

const PROSE = [
  "min-w-0 text-sm leading-relaxed break-words",
  "[&_p+p]:mt-2 [&_ul]:mt-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_li+li]:mt-0.5 [&_strong]:font-semibold [&_a]:underline [&_a]:underline-offset-2",
  "[&_h1]:mt-2 [&_h1]:font-semibold [&_h2]:mt-2 [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:font-medium",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]",
  "[&_pre]:mt-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
].join(" ");

export function Markdown({ children, className }: { children: string } & Pick<ComponentProps<"div">, "className">) {
  return (
    <div className={cn(PROSE, className)}>
      <ReactMarkdown components={components}>{children}</ReactMarkdown>
    </div>
  );
}

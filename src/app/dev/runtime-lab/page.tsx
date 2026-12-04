import { Suspense } from "react";

import { RuntimeLab } from "./runtime-lab";

export default function RuntimeLabPage() {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">正在加载调试页…</p>}>
      <RuntimeLab />
    </Suspense>
  );
}

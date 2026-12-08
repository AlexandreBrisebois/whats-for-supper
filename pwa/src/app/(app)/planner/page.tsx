'use client';

import { PlannerConfirmationBanner, PlannerHeader } from './_components/PlannerHeader';
import { PlannerOverlays } from './_components/PlannerOverlays';
import { PlannerWeekPanel } from './_components/PlannerWeekPanel';
import { usePlannerController } from './_components/usePlannerController';

export default function PlannerPage() {
  const { headerProps, confirmationProps, weekPanelProps, overlayProps } = usePlannerController();

  return (
    <div className="flex flex-col cookbook-bg pb-6">
      {/* Background Blobs */}
      <div className="blob blob-terracotta -top-20 -left-20" />
      <div className="blob blob-sage top-1/2 -right-40" />
      <div className="blob blob-ochre -bottom-20 left-1/4" />

      <PlannerHeader {...headerProps} />

      <PlannerConfirmationBanner {...confirmationProps} />

      <PlannerWeekPanel {...weekPanelProps} />

      <PlannerOverlays {...overlayProps} />
    </div>
  );
}

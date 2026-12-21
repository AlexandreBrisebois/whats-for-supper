'use client';

import type { ComponentProps } from 'react';
import MinimalCapture from './MinimalCapture';
import { PdfCapturePanel } from './PdfCapturePanel';
import { RapidCaptureSessionProvider } from './minimal/useRapidCaptureSession';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { DemoAiActionGate } from '@/components/demo/DemoAiActionGate';
import { useDemoMode } from '@/components/demo/DemoModeProvider';

const resetPhotos = () => {};
export default function CaptureWithPdf(props: ComponentProps<typeof MinimalCapture>) {
  return <CaptureInputs {...props} />;
}

function CaptureInputs(props: ComponentProps<typeof MinimalCapture>) {
  const { mode } = useDemoMode();
  const { aiStatus } = useAiCapability();
  const selection = usePdfCaptureStore((state) => state.selection);
  const aiActive = mode === false && aiStatus === 'active';
  return (
    <RapidCaptureSessionProvider enabled={aiActive}>
      {aiActive ? (
        <PdfCapturePanel
          isGoto={props.intent === 'goto'}
          resetPhotos={resetPhotos}
          initialReturnTo={props.initialReturnTo}
        />
      ) : mode !== false ? (
        <DemoAiActionGate>{null}</DemoAiActionGate>
      ) : null}
      <div hidden={aiActive && Boolean(selection)}>
        <MinimalCapture {...props} preparedOnly={mode !== false} />
      </div>
    </RapidCaptureSessionProvider>
  );
}

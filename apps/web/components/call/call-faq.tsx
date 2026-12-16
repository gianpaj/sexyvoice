'use client';

import { useConnectionState } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';

import { DashboardFaq } from '@/components/dashboard-faq';

export function CallFaq() {
  const connectionState = useConnectionState();
  if (connectionState !== ConnectionState.Disconnected) return null;
  return <DashboardFaq groupId="liveCalling" testId="call-faq" />;
}

import React from 'react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { SafetyLinkLiteApp } from './SafetyLinkLiteApp';

export const RootEntry: React.FC = () => {
  return (
    <ErrorBoundary tabName="SafetyLink Lite">
      <SafetyLinkLiteApp isStandaloneLite={true} />
    </ErrorBoundary>
  );
};

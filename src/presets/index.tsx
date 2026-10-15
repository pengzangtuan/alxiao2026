import { useLaunch } from '@tarojs/taro';
import { View } from '@tarojs/components';
import { PropsWithChildren } from 'react';
import { Toaster } from '@/components/ui/toast';
import { PopAlertHost } from '@/components/pop-alert';
import { PopSheetHost } from '@/components/pop-sheet';
import { injectH5Styles } from './h5-styles';
import { devDebug } from './dev-debug';
import { H5Container } from './h5-container';
import {
  H5ErrorBoundary,
  initializeH5ErrorHandling,
} from './h5-error-boundary';
import { IS_H5_ENV } from './env';

export const Preset = ({ children }: PropsWithChildren) => {
  if (IS_H5_ENV) {
    initializeH5ErrorHandling();
  }

  useLaunch(() => {
    devDebug();
    injectH5Styles();
  });

  if (IS_H5_ENV) {
    return (
      <H5ErrorBoundary>
        <H5Container>
          {children}
          <Toaster />
          <PopAlertHost />
          <PopSheetHost />
        </H5Container>
      </H5ErrorBoundary>
    );
  }

  return (
    <View className="preset-root">
      {children}
      <Toaster />
      <PopAlertHost />
      <PopSheetHost />
    </View>
  );
};

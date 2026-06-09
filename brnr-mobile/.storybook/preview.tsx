import React, { useState } from 'react';
import type { Preview } from '@storybook/react';
import { AppThemeProvider } from '../src/theme/AppThemeContext';
import { THEME_MODE_DARK, type ThemeMode } from '../src/state/preferences';

function ThemeDecorator({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(THEME_MODE_DARK);
  return <AppThemeProvider mode={mode} setMode={setMode}>{children}</AppThemeProvider>;
}

const preview: Preview = {
  parameters: {
    backgrounds: {
      default: 'dark',
      values: [
        { name: 'dark', value: '#0a0a0a' },
        { name: 'light', value: '#f5f5f5' },
      ],
    },
  },
  decorators: [
    (Story) => (
      <ThemeDecorator>
        <Story />
      </ThemeDecorator>
    ),
  ],
};

export default preview;

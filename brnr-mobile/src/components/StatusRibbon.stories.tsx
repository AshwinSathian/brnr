import type { Meta, StoryObj } from '@storybook/react';
import { StatusRibbon } from './StatusRibbon';

const meta = {
  title: 'Components/StatusRibbon',
  component: StatusRibbon,
  args: {
    message: "Connecting… Messages will appear once you're in.",
    visible: true,
  },
} satisfies Meta<typeof StatusRibbon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InfoVisible: Story = {
  args: { kind: 'info' },
};

export const WarningVisible: Story = {
  args: { kind: 'warning', message: 'Connection lost. Reconnecting…' },
};

export const ErrorVisible: Story = {
  args: { kind: 'error', message: 'Connection failed. Tap to retry.', onPress: () => undefined },
};

export const SuccessVisible: Story = {
  args: { kind: 'success', message: 'Reconnected.' },
};

export const Hidden: Story = {
  args: { kind: 'info', visible: false },
};
